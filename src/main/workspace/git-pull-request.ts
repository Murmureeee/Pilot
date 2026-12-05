// @env node
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { z } from "zod";

import type {
  GitPullRequestCheck,
  GitPullRequestChecks,
  GitPullRequestCheckStatus,
  GitPullRequestDraft,
  GitPullRequestPreview,
} from "@shared/contract";

import { GIT_PR_TITLE_LIMIT } from "../../shared/constants";
import { webLink } from "../../shared/web";
import { GIT_BRANCH_REF_PREFIX, GIT_OBJECT_ID } from "./constants";
import { runGitHubCli } from "./gh";
import { readGit, readOptionalGit } from "./git";
import {
  readGitBranchState,
  resolveGitPushTarget,
  sameGitPushTarget,
  validateGitBranch,
} from "./git-branch-actions";
import type { GitPullRequestPlan } from "./types";

const REPOSITORY_NAME = /^[\w.-]+\/[\w.-]+$/;
const GITHUB_HOST = "github.com";
const STALE_PR = "本地分支或 PR 来源已变更，请重新加载确认范围。";
const PR_LOOKUP_FAILED = "无法读取 GitHub PR 和检查。请检查 gh 登录状态、仓库权限和网络连接。";
const PR_LOOKUP_INVALID = "无法识别 GitHub PR 或检查结果。请刷新后重试。";
const PR_LOOKUP_STALE = "本地分支或远端已变更，请刷新 PR 检查。";

export function githubRepository(url: string): string | undefined {
  const scp = /^(?:[^@/]+@)?github\.com:(.+)$/i.exec(url);
  if (scp?.[1]) {
    const name = scp[1].replace(/\.git$/, "");
    if (REPOSITORY_NAME.test(name)) return name;
  } else if (URL.canParse(url)) {
    const parsed = new URL(url);
    if (
      (parsed.hostname === GITHUB_HOST &&
        (parsed.protocol === "https:" || parsed.protocol === "ssh:")) ||
      (parsed.hostname === "ssh.github.com" && parsed.protocol === "ssh:")
    ) {
      const name = parsed.pathname
        .replace(/^\//, "")
        .replace(/\/$/, "")
        .replace(/\.git$/, "");
      if (REPOSITORY_NAME.test(name)) return name;
    }
  }
}

async function readRepository(
  root: string,
  name: string,
): Promise<{ name: string; base: string; parent?: string }> {
  const output = await runGitHubCli(
    root,
    ["repo", "view", GITHUB_HOST + "/" + name, "--json", "nameWithOwner,defaultBranchRef,parent"],
    "无法读取 GitHub 仓库。请检查 gh 登录状态和仓库权限。",
  );
  const data = JSON.parse(output) as {
    nameWithOwner?: string;
    defaultBranchRef?: { name?: string };
    parent?: { nameWithOwner?: string };
  };
  const base = data.defaultBranchRef?.name;
  const parent = data.parent?.nameWithOwner;
  if (
    data.nameWithOwner?.toLowerCase() !== name.toLowerCase() ||
    !base ||
    (parent && !REPOSITORY_NAME.test(parent))
  )
    throw new Error("无法识别 GitHub 仓库或默认分支。请核对远端地址。");
  return { name: data.nameWithOwner, base, parent };
}

async function readPublishedHead(root: string, repo: string, branch: string): Promise<string> {
  const ref = branch.split("/").map(encodeURIComponent).join("/");
  const hash = await runGitHubCli(
    root,
    [
      "api",
      "--hostname",
      GITHUB_HOST,
      "repos/" + repo + "/git/ref/heads/" + ref,
      "--jq",
      ".object.sha",
    ],
    "无法读取 GitHub 分支。请确认分支已推送，并检查 gh 登录状态。",
  );
  if (!GIT_OBJECT_ID.test(hash)) throw new Error("无法确认 GitHub 分支的提交。请重新加载。");
  return hash;
}

async function pullRequestText(
  root: string,
  head: string,
  base: string,
  branch: string,
  task?: string,
): Promise<{ title: string; body: string }> {
  const localBase = await readOptionalGit(root, [
    "rev-parse",
    "--verify",
    "--quiet",
    base + "^{commit}",
  ]);
  const args = localBase ? ["--max-count=20", localBase + ".." + head] : ["-1", head];
  const output = await readGit(root, ["log", "--no-show-signature", "--format=%s", ...args, "--"]);
  const commits = output.trim().split("\n").filter(Boolean);
  const summary = task?.replaceAll("\0", "").trim();
  const title = (summary?.split(/\r?\n/, 1)[0] || commits[0] || branch)
    .slice(0, GIT_PR_TITLE_LIMIT)
    .trim();
  const body = [summary?.slice(0, 3000), commits.map((commit) => "- " + commit).join("\n")]
    .filter(Boolean)
    .join("\n\n");
  return { title, body };
}

export async function previewGitPullRequest(
  directory: string,
  task?: string,
): Promise<{ plan: GitPullRequestPlan; preview: Omit<GitPullRequestPreview, "token"> }> {
  const state = await readGitBranchState(directory);
  const { root } = state;
  const target = await resolveGitPushTarget(state);
  const name = githubRepository(target.url);
  if (!name) throw new Error("当前推送地址无法对应到 GitHub.com 仓库。请检查 Git 远端配置。");
  const source = await readRepository(root, name);
  const branch = target.ref.slice(GIT_BRANCH_REF_PREFIX.length);
  const [published, destination] = await Promise.all([
    readPublishedHead(root, source.name, branch),
    source.parent ? readRepository(root, source.parent) : Promise.resolve(source),
  ]);
  if (published !== target.head) throw new Error("GitHub 分支与本地提交不同。请先推送当前分支。");
  const head = destination.name === source.name ? branch : source.name.split("/")[0] + ":" + branch;
  const baseHash = await readPublishedHead(root, destination.name, destination.base);
  const text = await pullRequestText(root, target.head, baseHash, branch, task);
  return {
    plan: { root, target, sourceRepository: source.name, repository: destination.name, head },
    preview: { ...text, repository: destination.name, head, base: destination.base },
  };
}

const pullCandidates = z.array(
  z.object({
    number: z.number().int().positive(),
    head: z.object({
      ref: z.string(),
      sha: z.string().regex(GIT_OBJECT_ID),
      repo: z.object({ full_name: z.string() }).nullable(),
    }),
  }),
);

const remotePull = z.object({
  number: z.number().int().positive(),
  title: z.string(),
  url: z.string(),
  state: z.string(),
  isDraft: z.boolean(),
  headRefName: z.string(),
  headRefOid: z.string().regex(GIT_OBJECT_ID),
  statusCheckRollup: z.array(z.unknown()).nullable(),
});

const remoteCheck = z.object({
  name: z.string().nullish(),
  context: z.string().nullish(),
  workflowName: z.string().nullish(),
  detailsUrl: z.string().nullish(),
  targetUrl: z.string().nullish(),
  status: z.string().nullish(),
  conclusion: z.string().nullish(),
  state: z.string().nullish(),
});

function readPullJson<S extends z.ZodType>(schema: S, output: string): z.output<S> {
  try {
    return schema.parse(JSON.parse(output));
  } catch (cause) {
    throw new Error(PR_LOOKUP_INVALID, { cause });
  }
}

function checkStatus(value: string | null | undefined): GitPullRequestCheckStatus {
  switch (value) {
    case "SUCCESS":
      return "success";
    case "IN_PROGRESS":
      return "running";
    case "PENDING":
    case "EXPECTED":
    case "QUEUED":
    case "REQUESTED":
    case "WAITING":
      return "pending";
    case "FAILURE":
    case "ERROR":
    case "TIMED_OUT":
    case "ACTION_REQUIRED":
    case "STARTUP_FAILURE":
      return "failure";
    case "CANCELLED":
    case "STALE":
      return "cancelled";
    case "SKIPPED":
    case "NEUTRAL":
      return "skipped";
    default:
      return "unknown";
  }
}

function checkFromRemote(value: unknown): GitPullRequestCheck[] {
  const { data } = remoteCheck.safeParse(value);
  const name = data?.name?.trim() || data?.context?.trim();
  if (!data || !name) return [];
  const location = data.detailsUrl || data.targetUrl;
  return [
    {
      name,
      workflow: data.workflowName?.trim() || undefined,
      status: checkStatus(
        data.state ?? (data.status === "COMPLETED" ? data.conclusion : data.status),
      ),
      url: location ? webLink(location)?.href : undefined,
    },
  ];
}

async function openPullNumber(
  root: string,
  repository: string,
  source: string,
  branch: string,
  commit: string,
): Promise<number | undefined> {
  const qualifiedHead = source.split("/")[0] + ":" + branch;
  const endpoint =
    "repos/" +
    repository +
    "/pulls?" +
    new URLSearchParams({ state: "open", head: qualifiedHead, per_page: "100" }).toString();
  const output = await runGitHubCli(
    root,
    [
      "api",
      "--hostname",
      GITHUB_HOST,
      endpoint,
      "--jq",
      "map({number,head:{ref:.head.ref,sha:.head.sha,repo:(.head.repo | if . then {full_name} else null end)}})",
    ],
    PR_LOOKUP_FAILED,
  );
  const candidates = readPullJson(pullCandidates, output).filter(
    ({ head }) =>
      head.ref === branch && head.repo?.full_name.toLowerCase() === source.toLowerCase(),
  );
  return (candidates.find(({ head }) => head.sha === commit) ?? candidates[0])?.number;
}

export async function readGitPullRequestChecks(directory: string): Promise<GitPullRequestChecks> {
  const state = await readGitBranchState(directory);
  if (!state.ref || !state.commit) return { kind: "unavailable" };
  const target = await resolveGitPushTarget(state);
  const source = githubRepository(target.url);
  if (!source) return { kind: "unavailable" };
  const { root } = state;
  const branch = target.ref.slice(GIT_BRANCH_REF_PREFIX.length);
  const { name, parent } = await readRepository(root, source);
  let repository = parent ?? name;
  let number = await openPullNumber(root, repository, name, branch, target.head);
  if (!number && parent) {
    repository = name;
    number = await openPullNumber(root, name, name, branch, target.head);
  }

  let result: GitPullRequestChecks = { kind: "none", branch: target.branch };
  if (number) {
    const output = await runGitHubCli(
      root,
      [
        "pr",
        "view",
        String(number),
        "--repo",
        GITHUB_HOST + "/" + repository,
        "--json",
        "number,title,url,state,isDraft,headRefName,headRefOid,statusCheckRollup",
      ],
      PR_LOOKUP_FAILED,
    );
    const pull = readPullJson(remotePull, output);
    const url = webLink(pull.url);
    if (
      pull.number !== number ||
      pull.headRefName !== branch ||
      url?.origin !== "https://" + GITHUB_HOST ||
      url.pathname.toLowerCase() !== "/" + repository.toLowerCase() + "/pull/" + number ||
      url.search ||
      url.hash
    )
      throw new Error(PR_LOOKUP_INVALID);
    if (pull.state === "OPEN") {
      result = {
        kind: "open",
        number,
        title: pull.title,
        url: url.href,
        branch: target.branch,
        draft: pull.isDraft,
        remoteHead: pull.headRefOid,
        localHeadMatches: pull.headRefOid === target.head,
        checks: (pull.statusCheckRollup ?? []).flatMap(checkFromRemote),
      };
    }
  }
  const current = await readGitBranchState(directory);
  if (
    current.root !== root ||
    current.ref !== state.ref ||
    current.commit !== state.commit ||
    !sameGitPushTarget(target, await resolveGitPushTarget(current))
  )
    throw new Error(PR_LOOKUP_STALE);
  return result;
}

export async function createGitPullRequest(
  directory: string,
  plan: GitPullRequestPlan,
  draft: GitPullRequestDraft,
  assertCurrent: () => void,
): Promise<string> {
  const { root, target, sourceRepository, repository, head } = plan;
  const state = await readGitBranchState(directory);
  if (
    root !== state.root ||
    state.ref !== GIT_BRANCH_REF_PREFIX + target.branch ||
    state.commit !== target.head
  )
    throw new Error(STALE_PR);
  if (!sameGitPushTarget(target, await resolveGitPushTarget(state))) throw new Error(STALE_PR);
  await validateGitBranch(root, draft.base);
  const sourceBranch = target.ref.slice(GIT_BRANCH_REF_PREFIX.length);
  if (sourceRepository === repository && sourceBranch === draft.base)
    throw new Error("PR 的基准分支必须不同于来源分支。请选择其他分支。");
  const [published] = await Promise.all([
    readPublishedHead(root, sourceRepository, sourceBranch),
    readPublishedHead(root, repository, draft.base),
  ]);
  if (published !== target.head) throw new Error(STALE_PR);

  const temp = await mkdtemp(join(tmpdir(), "pilot-git-pr-"));
  try {
    const body = join(temp, "body.md");
    await writeFile(body, draft.body, { mode: 0o600 });
    assertCurrent();
    // --head keeps gh from offering to push or fork as part of creating the request.
    const output = await runGitHubCli(
      root,
      [
        "pr",
        "create",
        "--repo",
        GITHUB_HOST + "/" + repository,
        "--head",
        head,
        "--base",
        draft.base,
        "--title",
        draft.title.trim(),
        "--body-file",
        body,
      ],
      "PR 创建未确认成功。请检查 GitHub 上的 PR 和 gh 登录状态。",
    );
    const url = output.split(/\r?\n/).at(-1) ?? "";
    const parsed = URL.canParse(url) ? new URL(url) : null;
    if (
      !parsed ||
      parsed.origin !== "https://" + GITHUB_HOST ||
      !parsed.pathname.toLowerCase().startsWith("/" + repository.toLowerCase() + "/pull/") ||
      !/\/pull\/\d+$/.test(parsed.pathname)
    )
      throw new Error("未收到 PR 链接。请在 GitHub 上核对创建结果。");
    return parsed.href;
  } finally {
    await rm(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
}
