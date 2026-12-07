// @env node
import { existsSync, mkdirSync, mkdtempDisposableSync, realpathSync, renameSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  createModels,
  fauxAssistantMessage,
  fauxProvider,
  fauxText,
  fauxToolCall,
} from "@earendil-works/pi-ai";
import { expect, it, vi } from "vitest";

import { AgentHost } from "../src/main/agent-host/host";
import { McpManager } from "../src/main/agent-host/mcp";
import * as models from "../src/main/agent-host/models";
import { SessionStore } from "../src/main/agent-host/session-store";
import type { Settings } from "../src/main/settings/types";
import { fixtureTitle } from "./model-fixture";

vi.mock("electron", () => ({ safeStorage: {} }));

const previousCriteria = [
  { title: "Existing check", verification: "test", path: "README.md" },
] as const;
const revisedCriteria = [{ title: "Revised check", verification: "build" }] as const;
const newProposal = fauxAssistantMessage([
  fauxToolCall("propose_plan", { markdown: "Revised plan.", criteria: revisedCriteria }),
]);
const complete = fauxAssistantMessage([fauxText("Ready for review.")]);

function fixture(...replies: ReturnType<typeof fauxAssistantMessage>[]) {
  const profile = mkdtempDisposableSync(join(tmpdir(), "pilot-plan-revision-"));
  const root = realpathSync(profile.path);
  const project = join(root, "project");
  mkdirSync(project);
  const settings: Settings = {
    providers: [{ id: "faux", kind: "faux", name: "Faux", modelId: "faux-default" }],
    activeProviderId: "faux",
    approvalMode: "full-access",
  };
  const faux = fauxProvider({ tokensPerSecond: 100_000 });
  faux.appendResponses([
    fauxAssistantMessage([
      fauxToolCall("propose_plan", { markdown: "Original plan.", criteria: previousCriteria }),
    ]),
    complete,
    ...replies,
  ]);
  const catalog = createModels();
  catalog.setProvider(faux.provider);
  const requests: string[] = [];
  const resolveModel = vi.spyOn(models, "resolveModel").mockReturnValue({
    model: faux.getModel()!,
    streamFn: (model, context, options) => {
      const title = fixtureTitle(context);
      if (title) return title;
      requests.push(JSON.stringify(context.messages));
      return catalog.streamSimple(model, context, options);
    },
  });
  const hosts: AgentHost[] = [];
  const reopen = () => {
    const store = new SessionStore(join(root, "sessions"));
    const host = new AgentHost({
      getSettings: () => settings,
      saveSettings: () => {},
      broadcast: () => {},
      store,
      skillsDir: join(root, "skills"),
      mcp: new McpManager(() => settings, "0.0.0"),
    });
    hosts.push(host);
    return { host, store };
  };
  return {
    ...reopen(),
    project,
    requests,
    reopen,
    async [Symbol.asyncDispose]() {
      try {
        await Promise.all(hosts.map((host) => host.stopForExit()));
      } finally {
        resolveModel.mockRestore();
        profile.remove();
      }
    },
  };
}

async function propose(host: AgentHost, store: SessionStore, project: string) {
  const { composerId } = host.openProject(project);
  host.setPlanMode(composerId, true);
  await host.prompt("Plan an implementation.", composerId);
  const proposal = store.getMeta(composerId)?.planMode?.proposal;
  expect(proposal).toMatchObject({ markdown: "Original plan.", criteria: previousCriteria });
  return { id: composerId, proposal: proposal! };
}

it("revises a pending plan with read-only tools and persists the fresh revision", async () => {
  await using scene = fixture(
    fauxAssistantMessage([
      fauxToolCall("write_file", { path: "unexpected.txt", content: "Should not be written" }),
    ]),
    newProposal,
    complete,
    fauxAssistantMessage([fauxText("Executed.")]),
  );
  const { host, store, project } = scene;
  const { id, proposal: original } = await propose(host, store, project);
  host.reviewPlan(id, original.id, { type: "save", markdown: "User-edited original plan." });
  const proposal = store.getMeta(id)!.planMode!.proposal!;
  store.saveDraft(id, ["Unsent draft"]);
  const revision = host.reviewPlan(id, proposal.id, {
    type: "revise",
    feedback: " Focus on the build. ",
  });
  expect(() => host.reviewPlan(id, proposal.id, { type: "execute" })).toThrow("计划已更新");
  expect(() => host.reviewPlan(id, proposal.id, { type: "revise", feedback: "Duplicate" })).toThrow(
    "计划已更新",
  );
  await revision;

  const request = scene.requests[2];
  expect(request).toContain("Focus on the build.");
  expect(request).toContain("User-edited original plan.");
  expect(request).toContain("Existing check");
  expect(existsSync(join(project, "unexpected.txt"))).toBe(false);
  expect(
    store
      .load(id)
      .findLast((message) => message.role === "toolResult" && message.toolName === "write_file"),
  ).toMatchObject({ role: "toolResult", isError: true });
  const restarted = scene.reopen();
  const revised = restarted.store.getMeta(id)?.planMode?.proposal;
  expect(revised?.id).not.toBe(proposal.id);
  expect(revised).toMatchObject({
    markdown: "Revised plan.",
    criteria: revisedCriteria,
    revision: { fromProposalId: proposal.id, feedback: "Focus on the build.", previousCriteria },
  });
  restarted.host.loadSession(id);
  expect(restarted.host.getSnapshot().composerDraft).toEqual(["Unsent draft"]);
  expect(() => restarted.host.reviewPlan(id, proposal.id, { type: "execute" })).toThrow(
    "计划已更新",
  );
  await restarted.host.reviewPlan(id, revised!.id, { type: "execute" });
  expect(
    restarted.host.getSnapshot().messages.find(({ confirmedPlan }) => confirmedPlan)?.confirmedPlan,
  ).toMatchObject({ proposalId: revised!.id, criteria: revisedCriteria });
});

it.each([
  ["does not submit a replacement", complete, "未提交修订后的计划"],
  [
    "returns a model error",
    fauxAssistantMessage([], { stopReason: "error", errorMessage: "401 Unauthorized" }),
    "401",
  ],
] as const)(
  "keeps the original review available when the model %s",
  async (_label, reply, reason) => {
    await using scene = fixture(reply, newProposal, complete);
    const { host, store, project } = scene;
    const { id, proposal } = await propose(host, store, project);
    await host.reviewPlan(id, proposal.id, { type: "revise", feedback: "Try a revised layout." });
    expect(store.getMeta(id)?.planMode).toMatchObject({
      proposal,
      revisionError: expect.stringContaining(reason),
    });
    expect(store.getMeta(id)?.lastRunResult).toBe("failed");
    expect(store.checkpoint(id)).toBeUndefined();
    expect(host.getSnapshot().failedRun).toBeFalsy();
    await host.reviewPlan(id, proposal.id, { type: "revise", feedback: "Try the build instead." });
    expect(store.getMeta(id)?.planMode?.proposal?.id).not.toBe(proposal.id);
    expect(store.getMeta(id)?.planMode?.revisionError).toBeUndefined();
  },
);

it("keeps the original proposal and draft when the revision cannot start", async () => {
  await using scene = fixture();
  const { host, store, project } = scene;
  const { id, proposal } = await propose(host, store, project);
  store.saveDraft(id, ["Unsent draft"]);
  renameSync(project, project + "-moved");
  expect(() =>
    host.reviewPlan(id, proposal.id, { type: "revise", feedback: "Change the draft." }),
  ).toThrow("无法使用该工作目录。");
  expect(store.getMeta(id)?.planMode?.proposal).toEqual(proposal);
  expect(store.checkpoint(id)).toBeUndefined();
  expect(host.getSnapshot().composerDraft).toEqual(["Unsent draft"]);
});

it("returns to the same proposal when the user stops the revision", async () => {
  await using scene = fixture(newProposal, complete);
  const { host, store, project } = scene;
  const { id, proposal } = await propose(host, store, project);
  const revision = host.reviewPlan(id, proposal.id, {
    type: "revise",
    feedback: "Try a different approach.",
  });
  const [active] = host.getSnapshot().activeRuns;
  host.abort({ sessionId: active.sessionId, runId: active.runId });
  await revision;
  expect(store.getMeta(id)?.planMode?.proposal).toEqual(proposal);
  expect(store.getMeta(id)?.lastRunResult).toBe("stopped");
  expect(store.checkpoint(id)).toBeUndefined();
});

it("retains revision identity across interrupted read-only planning", async () => {
  await using scene = fixture(newProposal, complete);
  const { host, store, project } = scene;
  const { id, proposal } = await propose(host, store, project);
  const feedback = "Keep only the build check.";
  const originalRun = host.reviewPlan(id, proposal.id, { type: "revise", feedback });
  await host.stopForExit();
  await originalRun;
  const restarted = scene.reopen();
  restarted.host.loadSession(id);
  const checkpoint = restarted.store.checkpoint(id);
  expect(checkpoint?.planRevision).toMatchObject({ fromProposalId: proposal.id, feedback });
  expect(() => restarted.host.reviewPlan(id, proposal.id, { type: "execute" })).toThrow(
    "计划已更新",
  );
  const interrupted = restarted.host.getSnapshot().interruptedRun;
  expect(interrupted?.sessionId).toBe(id);
  await restarted.host.resume({ sessionId: id, runId: interrupted!.runId });
  expect(restarted.store.getMeta(id)?.planMode?.proposal).toMatchObject({
    markdown: "Revised plan.",
    revision: { fromProposalId: proposal.id, feedback, previousCriteria },
  });
});
