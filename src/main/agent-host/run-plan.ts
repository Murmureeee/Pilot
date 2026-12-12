// @env node
import type { AgentMessage } from "@earendil-works/pi-agent-core";

import type { ActiveRun, SessionMeta } from "@shared/contract";

import { PROPOSE_PLAN_TOOL_NAME } from "./tools/constants";
import { readPlanProposal } from "./tools/plan";
import type { RunCheckpoint, SessionRunSettlement } from "./types";

export function proposedPlan(
  messages: AgentMessage[],
  { runId, workingDirectory }: ActiveRun,
  checkpoint: RunCheckpoint,
  session: SessionMeta | null,
): SessionRunSettlement["settings"] {
  const planMode = session?.planMode;
  if (!planMode) return undefined;
  const revision = checkpoint.planRevision;
  if (revision && planMode.proposal?.id !== revision.fromProposalId) return undefined;
  const lastUser = messages.findLastIndex(({ role }) => role === "user");
  const turn = messages.slice(Math.max(checkpoint.startIndex, lastUser + 1));
  const proposal = turn.findLast(
    (message) =>
      message.role === "toolResult" &&
      message.toolName === PROPOSE_PLAN_TOOL_NAME &&
      !message.isError,
  );
  if (proposal?.role !== "toolResult") return undefined;
  const content = readPlanProposal(proposal.details);
  if (!content) return undefined;
  const previous = planMode.proposal;
  return {
    ...(previous && {
      planReviewResults: {
        ...session.planReviewResults,
        [previous.reviewKey ?? previous.id]: "revised",
      },
    }),
    planMode: {
      ...planMode,
      revisionError: undefined,
      proposal: {
        id: runId,
        reviewKey: runId + "/" + proposal.toolCallId,
        ...content,
        workingDirectory,
        revision,
      },
    },
  };
}
