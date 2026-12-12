// @env browser
import { cn } from "cn";
import { ArrowDownIcon, RotateCcwIcon, ShieldAlertIcon } from "lucide-react";
import {
  Activity,
  Profiler,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
  type JSX,
  type Ref,
  type RefObject,
} from "react";

import { AssistantReply } from "@renderer/components/ai/assistant-reply";
import { ChatFindBar } from "@renderer/components/ai/chat-find-bar";
import { CompactionMarker } from "@renderer/components/ai/compaction-marker";
import { Composer } from "@renderer/components/ai/composer";
import { LiveFileChanges } from "@renderer/components/ai/file-changes-card";
import { GoalHistoryButton, GoalSummary } from "@renderer/components/ai/goal-summary";
import { HomeStart } from "@renderer/components/ai/home-start";
import { ImageAttachments } from "@renderer/components/ai/image-attachments";
import { MessageActions } from "@renderer/components/ai/message-actions";
import { ModelFailureCard } from "@renderer/components/ai/model-feedback";
import { NextTurnQueue } from "@renderer/components/ai/next-turn-queue";
import { OnboardingDialog } from "@renderer/components/ai/onboarding-dialog";
import { PermissionCard } from "@renderer/components/ai/permission-card";
import { PlanAcceptance } from "@renderer/components/ai/plan-acceptance";
import { PlanReviewCard } from "@renderer/components/ai/plan-review-card";
import { ProjectTrustCard } from "@renderer/components/ai/project-trust-card";
import { QuestionCard } from "@renderer/components/ai/question-card";
import {
  SettingsRecoveryNotice,
  StorageUpgradeNotice,
} from "@renderer/components/ai/settings-recovery-notice";
import { WorkingLine } from "@renderer/components/ai/working-line";
import {
  InlineWorkspaceReference,
  WorkspaceReferenceText,
} from "@renderer/components/ai/workspace-reference";
import { Bubble, BubbleContent } from "@renderer/components/ui/bubble";
import { Button } from "@renderer/components/ui/button";
import { Message, MessageContent } from "@renderer/components/ui/message";
import {
  MessageScroller,
  MessageScrollerButton,
  MessageScrollerContent,
  MessageScrollerItem,
  MessageScrollerProvider,
  MessageScrollerViewport,
  useMessageScroller,
} from "@renderer/components/ui/message-scroller";
import { Trace, TraceIcon, TraceLine, TraceTitle } from "@renderer/components/ui/trace";
import { chatRows } from "@renderer/features/chat/chat-rows";
import { ChatTimeline } from "@renderer/features/chat/chat-timeline";
import { completedGoalOrigins } from "@renderer/features/chat/goal-origins";
import { MessageJump } from "@renderer/features/chat/message-jump";
import { createMatchSelector } from "@renderer/features/chat/search-matches";
import { useDeferredChatHistory } from "@renderer/features/chat/use-deferred-chat-history";
import { useTranscriptLocation } from "@renderer/features/chat/use-transcript-location";
import { useBackgroundCommandResults } from "@renderer/hooks/use-background-command-results";
import {
  CHAT_HISTORY_EAGER_ROW_LIMIT,
  CHAT_HISTORY_INITIAL_ROWS,
  CHAT_SCROLL_EDGE_THRESHOLD,
  CHAT_SETTINGS_RESTORE_MS,
  PERMISSION_ATTENTION_TEXT,
  PROJECT_TRUST_RESULTS,
} from "@renderer/lib/constants";
import { localizeError, t, useLocale } from "@renderer/lib/i18n";
import type {
  ChatReadingPosition,
  ComposerShortcuts,
  VerificationIndicator,
  WorkbenchCommand,
} from "@renderer/lib/types";
import {
  selectActiveSession,
  selectCurrentRun,
  selectPlanReview,
  selectWorkspaceRun,
  useAgentStore,
} from "@renderer/stores/agent";
import type { TranscriptLocation } from "@shared/contract";
import type { SessionGoal, SessionGoalEvidence } from "@shared/goals";
import { visibleMessageText } from "@shared/mentions";
import { isLocalOpenAiProvider } from "@shared/providers";
import { transcriptPartKey, transcriptSegments } from "@shared/transcript-search";

function ChatReadingPositionEffects({
  term,
  location,
  viewportRef,
  contentRef,
  workingDirectory,
}: {
  term: string;
  location?: TranscriptLocation;
  viewportRef: RefObject<HTMLDivElement | null>;
  contentRef: RefObject<HTMLDivElement | null>;
  workingDirectory: string | null;
}): null {
  const { scrollToEnd, scrollToStart } = useMessageScroller();
  useTranscriptLocation(viewportRef, contentRef, term, location);
  const position = useRef<ChatReadingPosition | null>(null);

  useLayoutEffect(() => {
    const viewport = viewportRef.current;
    const content = contentRef.current;
    if (!viewport || !content) return;
    const saved = position.current;
    position.current = null;
    let stopRestoring: (() => void) | undefined;
    if (saved?.workingDirectory === workingDirectory) {
      const row = saved.messageId
        ? content.querySelector<HTMLElement>(`[data-message-id="${CSS.escape(saved.messageId)}"]`)
        : null;
      const restoreOffset = (): void => {
        if (saved.atEnd) {
          scrollToEnd();
          return;
        }
        const part = saved.partKey
          ? row?.querySelector<HTMLElement>(`[data-transcript-part="${CSS.escape(saved.partKey)}"]`)
          : null;
        const partRect = part?.getBoundingClientRect();
        const rowRect = row?.getBoundingClientRect();
        const top = viewport.getBoundingClientRect().top;
        let adjustment = saved.scrollTop - viewport.scrollTop;
        if (partRect?.height) adjustment = partRect.top - top - saved.partOffset;
        else if (rowRect?.height)
          adjustment = rowRect.top - top - Math.max(saved.rowOffset, 1 - rowRect.height);
        if (Math.abs(adjustment) > 0.5) viewport.scrollTop += adjustment;
      };
      // Leave bottom following before restoring a historical reading offset.
      if (!saved.atEnd) scrollToStart();
      restoreOffset();
      // Activity reconnects open traces while the sidebar can change the viewport width.
      const resize = new ResizeObserver(restoreOffset);
      resize.observe(viewport);
      resize.observe(content);
      const events = new AbortController();
      stopRestoring = () => {
        resize.disconnect();
        events.abort();
        window.clearTimeout(timer);
      };
      const timer = window.setTimeout(stopRestoring, CHAT_SETTINGS_RESTORE_MS);
      for (const event of ["pointerdown", "wheel", "keydown"]) {
        viewport.addEventListener(event, stopRestoring, { signal: events.signal });
      }
    }

    const unsubscribe = useAgentStore.subscribe((state, previous) => {
      if (state.view !== "settings" || previous.view !== "chat") return;
      const { top, bottom } = viewport.getBoundingClientRect();
      const atEnd =
        viewport.scrollHeight - viewport.clientHeight - viewport.scrollTop <=
        CHAT_SCROLL_EDGE_THRESHOLD;
      // Save a visible transcript part so height changes above it do not shift the reading position.
      const row = atEnd
        ? undefined
        : Array.from(content.querySelectorAll<HTMLElement>("[data-message-id]")).find(
            (element) => element.getBoundingClientRect().bottom > top,
          );
      const part =
        row &&
        Array.from(row.querySelectorAll<HTMLElement>("[data-transcript-part]")).find((element) => {
          const rect = element.getBoundingClientRect();
          return rect.height > 0 && rect.bottom > top && rect.top < bottom;
        });
      position.current = {
        workingDirectory,
        atEnd,
        messageId: row?.dataset.messageId,
        partKey: part?.dataset.transcriptPart,
        rowOffset: row ? row.getBoundingClientRect().top - top : 0,
        partOffset: part ? part.getBoundingClientRect().top - top : 0,
        scrollTop: viewport.scrollTop,
      };
    });
    return () => {
      unsubscribe();
      stopRestoring?.();
    };
  }, [contentRef, scrollToEnd, scrollToStart, viewportRef, workingDirectory]);

  return null;
}

function ChatContent({
  workingDirectory,
  projectDirectory,
  shortcutRef,
  showStopHint,
  commands,
  verificationByTask,
  onRetrySubtask,
  goals,
  currentGoal,
  goalEvidence,
  onOpenGoal,
}: {
  workingDirectory: string | null;
  projectDirectory: string | null;
  shortcutRef: Ref<ComposerShortcuts>;
  showStopHint: boolean;
  commands: readonly WorkbenchCommand[];
  verificationByTask: ReadonlyMap<string, VerificationIndicator>;
  onRetrySubtask(question: string): void;
  goals?: readonly SessionGoal[];
  currentGoal?: SessionGoal;
  goalEvidence?: SessionGoalEvidence;
  onOpenGoal(id: string, opener: HTMLButtonElement): void;
}): JSX.Element {
  const locale = useLocale();
  const sessionId = useAgentStore((s) => s.sessionId);
  const find = useAgentStore((state) =>
    state.chatFind?.sessionId === state.sessionId ? state.chatFind : null,
  );
  const setFind = useAgentStore((state) => state.setChatFind);
  const term = find?.query ?? "";
  const searching = Boolean(term.trim());
  const messages = useAgentStore((state) => state.streamingLayout ?? state.messages);
  const composerId = useAgentStore((s) => s.composerId);
  const backgroundByRun = useBackgroundCommandResults(sessionId);
  const busy = useAgentStore((s) => s.status !== "idle");
  const session = useAgentStore(selectActiveSession);
  const permission = useAgentStore((s) => s.pendingPermissions[0]);
  const projectTrust = useAgentStore((s) => s.pendingProjectTrust);
  const planReview = useAgentStore(selectPlanReview);
  const question = useAgentStore((s) => s.pendingQuestion);
  const proposal = session?.planMode?.proposal;
  const dockBlocked = Boolean(permission || projectTrust || planReview || question);
  const activeRun = useAgentStore(selectCurrentRun);
  const workspaceBusy = useAgentStore((state) => selectWorkspaceRun(state) !== null);
  const interruptedRun = useAgentStore((s) => s.interruptedRun);
  const failedRun = useAgentStore((s) => s.failedRun);
  const resumeRun = useAgentStore((s) => s.resumeRun);
  const error = useAgentStore((s) => s.error);
  const projectError = useAgentStore((s) => s.projectError);
  const settings = useAgentStore((s) => s.settings);
  const sessionStorageUpgrade = useAgentStore((s) => s.sessionStorageUpgrade);
  const composerUnavailable =
    settings?.recovery?.status === "upgrade" || (sessionStorageUpgrade && !sessionId);
  const setView = useAgentStore((s) => s.setView);
  const rows = useMemo(() => chatRows(messages), [messages]);
  const goalOrigins = useMemo(
    () => completedGoalOrigins(rows, goals, sessionId, workingDirectory),
    [rows, goals, sessionId, workingDirectory],
  );
  // Only the final message can change while the event reducer keeps the same layout.
  const historySegments = useMemo(
    () => (searching ? transcriptSegments(messages.slice(0, -1)) : []),
    [messages, searching],
  );
  const selectMatches = useMemo(
    () => createMatchSelector(historySegments, term),
    [historySegments, term],
  );
  const matches = useAgentStore((state) => selectMatches(state.messages.at(-1)));
  const requested = find?.location;
  const matchIndex = Math.max(
    0,
    matches.findIndex(
      ({ location }) =>
        location.messageId === requested?.messageId &&
        location.partIndex === requested.partIndex &&
        location.field === requested.field &&
        location.occurrence === requested.occurrence,
    ),
  );
  const match = matches[matchIndex];
  const searchRow =
    match &&
    rows.find((row) =>
      row.role === "assistant"
        ? row.messages.some(({ id }) => id === match.location.messageId)
        : row.id === match.location.messageId,
    );
  const isEmpty = rows.length === 0 && !projectTrust;
  // run_started 先于新的用户消息到达。这段间隙里上一回合仍是最后一行，但它已经结束，
  // 不能当作进行中，否则收起的轨迹会闪开。可继续的中断回合除外。
  const lastRow = rows.findLast(({ role }) => role !== "compaction");
  const idleRowKey =
    lastRow && interruptedRun?.sessionId !== sessionId ? sessionId + "/" + lastRow.id : null;
  const [finishedRowKey, setFinishedRowKey] = useState<string | null>(null);
  if (!busy && finishedRowKey !== idleRowKey) setFinishedRowKey(idleRowKey);
  const liveRow =
    busy &&
    lastRow &&
    (sessionId + "/" + lastRow.id !== finishedRowKey ||
      (lastRow.role === "assistant" && lastRow.messages.at(-1)?.streaming))
      ? lastRow
      : undefined;
  const needsSetup =
    isEmpty &&
    settings !== null &&
    !settings.providers.some((p) => p.hasKey || p.kind === "faux" || isLocalOpenAiProvider(p));
  const [onboardingOpen, setOnboardingOpen] = useState(false);
  const viewportRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const initialDeferredCount =
    rows.length > CHAT_HISTORY_EAGER_ROW_LIMIT ? rows.length - CHAT_HISTORY_INITIAL_ROWS : 0;
  const { deferredCount, mounted: mountedHistory } = useDeferredChatHistory(
    viewportRef,
    contentRef,
    sessionId,
    initialDeferredCount,
    searchRow?.id,
  );
  const composerColumn = useRef<HTMLDivElement>(null);
  const wasAwaitingApproval = useRef(false);

  useEffect(() => {
    const restoreFocus = wasAwaitingApproval.current && !dockBlocked;
    wasAwaitingApproval.current = dockBlocked;
    if (restoreFocus && document.activeElement === document.body) {
      composerColumn.current?.querySelector<HTMLElement>("[contenteditable=true]")?.focus({
        preventScroll: true,
      });
    }
  }, [dockBlocked]);

  const fillDraft = (text: string): void => {
    const editor = composerColumn.current?.querySelector<HTMLElement>("[contenteditable=true]");
    if (!editor) return;
    editor.focus();
    // 走浏览器的编辑命令，输入框的 onInput 会接手草稿，Ctrl+Z 也能撤回。
    document.execCommand("selectAll");
    document.execCommand("insertText", false, text);
  };

  const queue =
    sessionId && !composerUnavailable ? (
      <NextTurnQueue
        key={sessionId}
        sessionId={sessionId}
        onReturnFocus={() =>
          composerColumn.current
            ?.querySelector<HTMLElement>(
              dockBlocked ? "[data-composer-request]" : "[data-composer-editor]",
            )
            ?.focus({ preventScroll: true })
        }
      />
    ) : null;

  return (
    <div
      className={cn(
        "@container/chat relative flex min-h-0 flex-1 flex-col",
        isEmpty && "overflow-y-auto",
      )}
    >
      {settings?.recovery && (
        <div className="workspace-column shrink-0 pt-4 pb-2">
          <SettingsRecoveryNotice recovery={settings.recovery} />
        </div>
      )}
      {sessionStorageUpgrade && (
        <div className="workspace-column shrink-0 pt-4 pb-2">
          <StorageUpgradeNotice issue={sessionStorageUpgrade} />
        </div>
      )}
      {find && (
        <ChatFindBar
          sessionId={find.sessionId}
          query={find.query}
          index={matchIndex}
          count={matches.length}
          snippet={match?.snippet}
          onQuery={(query) => setFind({ sessionId: find.sessionId, query })}
          onStep={(offset) => {
            const next = (matchIndex + offset + matches.length) % matches.length;
            setFind({ ...find, location: matches[next]?.location });
          }}
          onClose={() => setFind(null)}
        />
      )}
      {!isEmpty && (
        <div className="relative flex min-h-0 flex-1 flex-col">
          <MessageJump
            key={"jump-" + sessionId}
            messages={messages}
            viewportRef={viewportRef}
            contentRef={contentRef}
          />
          <MessageScrollerProvider
            key={sessionId ?? "draft"}
            autoScroll={!find}
            scrollEdgeThreshold={CHAT_SCROLL_EDGE_THRESHOLD}
          >
            <MessageScroller className="min-h-0 flex-1">
              <MessageScrollerViewport
                ref={viewportRef}
                aria-label={t("对话消息", locale)}
                className={cn(
                  "scrollbar-thin [scrollbar-color:var(--border)_transparent] scrollbar-gutter-both",
                  "outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
                  !deferredCount && "[overflow-anchor:none]",
                )}
              >
                <MessageScrollerContent
                  ref={contentRef}
                  className="workspace-column gap-7 pt-7 pb-5"
                >
                  <ChatTimeline rows={rows} deferredCount={deferredCount}>
                    {(row, historical) => {
                      if (row.role === "compaction") {
                        return (
                          <MessageScrollerItem
                            key={row.id}
                            messageId={row.id}
                            data-transcript-part={transcriptPartKey(row.id, row.partIndex)}
                          >
                            <CompactionMarker
                              compaction={row.part.compaction}
                              reveal={match?.location.messageId === row.id}
                            />
                          </MessageScrollerItem>
                        );
                      }
                      const isUser = row.role === "user";
                      const live = row === liveRow;
                      const trustResult =
                        isUser && row.message.projectTrustTaskId
                          ? session?.projectTrustResults?.[row.message.projectTrustTaskId]
                          : undefined;
                      const trustWaiting =
                        isUser &&
                        Boolean(
                          projectTrust?.taskId &&
                          projectTrust.taskId === row.message.projectTrustTaskId,
                        );
                      if (
                        !isUser &&
                        !live &&
                        !row.messages.some((message) => message.parts.length > 0)
                      )
                        return null;
                      const findLocation = row === searchRow ? match?.location : undefined;
                      const deferred = historical && !mountedHistory.has(row.id);
                      if (deferred && !findLocation) {
                        return (
                          <div
                            key={row.id}
                            id={"msg-" + row.id}
                            data-slot="message-scroller-item"
                            data-message-id={row.id}
                            data-deferred-chat-row={row.id}
                            className={cn("h-40 shrink-0", isUser && "message-scroller-user-item")}
                          />
                        );
                      }
                      const imageParts = isUser
                        ? row.message.parts.flatMap((part, index) =>
                            part.type === "image" ? [{ part, index }] : [],
                          )
                        : [];
                      const hasUserText =
                        isUser &&
                        row.message.parts.some(
                          (part) =>
                            part.type === "mention" ||
                            (part.type === "text" && part.text.length > 0),
                        );
                      return (
                        <MessageScrollerItem
                          key={row.id}
                          id={"msg-" + row.id}
                          messageId={row.id}
                          data-deferred-chat-row={deferred ? row.id : undefined}
                          className={isUser ? "message-scroller-user-item" : undefined}
                        >
                          <Message align={isUser ? "end" : "start"} className="items-start">
                            <MessageContent className="gap-3">
                              {isUser ? (
                                <>
                                  <ImageAttachments
                                    images={imageParts.map(({ part }) => part)}
                                    locations={imageParts.map(({ index }) =>
                                      transcriptPartKey(row.id, index),
                                    )}
                                    className="ms-auto max-w-[88%]"
                                  />
                                  {hasUserText && (
                                    <Bubble align="end" variant="secondary" className="max-w-[88%]">
                                      <BubbleContent className="rounded-[18px] rounded-br-md px-4 py-2.5 text-sm leading-6 whitespace-pre-wrap">
                                        {row.message.parts.map((part, partIndex) => {
                                          if (part.type !== "text" && part.type !== "mention")
                                            return null;
                                          return (
                                            <span
                                              key={partIndex}
                                              data-transcript-part={transcriptPartKey(
                                                row.id,
                                                partIndex,
                                              )}
                                            >
                                              {part.type === "text" ? (
                                                <WorkspaceReferenceText
                                                  text={part.text}
                                                  workingDirectory={workingDirectory}
                                                />
                                              ) : (
                                                <InlineWorkspaceReference
                                                  chip
                                                  kind={part.kind}
                                                  path={part.id}
                                                  line={part.line ?? part.diff?.openLine}
                                                  validateLine={part.line !== undefined}
                                                  previewable={
                                                    part.diff
                                                      ? part.diff.openLine !== undefined
                                                      : undefined
                                                  }
                                                  workingDirectory={part.workingDirectory}
                                                >
                                                  {part.label}
                                                </InlineWorkspaceReference>
                                              )}
                                            </span>
                                          );
                                        })}
                                      </BubbleContent>
                                    </Bubble>
                                  )}
                                  {row.message.confirmedPlan?.criteria.length ? (
                                    <PlanAcceptance
                                      key={row.message.confirmedPlan.taskId}
                                      plan={row.message.confirmedPlan}
                                    />
                                  ) : null}
                                  {(trustWaiting || trustResult) && (
                                    <Trace className="ms-auto w-fit max-w-full">
                                      <TraceLine
                                        className={
                                          trustWaiting ? PERMISSION_ATTENTION_TEXT : undefined
                                        }
                                      >
                                        <TraceIcon>
                                          <ShieldAlertIcon />
                                        </TraceIcon>
                                        <TraceTitle data-reply-request>
                                          {t(
                                            trustWaiting
                                              ? "等待项目信任"
                                              : PROJECT_TRUST_RESULTS[trustResult ?? "waiting"],
                                            locale,
                                          )}
                                        </TraceTitle>
                                      </TraceLine>
                                    </Trace>
                                  )}
                                  {composerId && (
                                    <MessageActions
                                      composerId={composerId}
                                      messageId={row.id}
                                      kind="user"
                                      text={visibleMessageText(row.message.parts)}
                                    />
                                  )}
                                </>
                              ) : (
                                <AssistantReply
                                  onRetrySubtask={dockBlocked ? undefined : onRetrySubtask}
                                  messages={row.messages}
                                  verificationByTask={verificationByTask}
                                  backgroundByRun={backgroundByRun}
                                  sessionId={sessionId}
                                  composerId={composerId}
                                  projectDirectory={projectDirectory}
                                  workingDirectory={workingDirectory}
                                  live={live}
                                  busy={busy}
                                  hasActiveRun={workspaceBusy}
                                  hasLaterMessages={row !== lastRow}
                                  display={settings?.conversationDisplay ?? "standard"}
                                  findLocation={findLocation}
                                  pendingToolRequest={
                                    live ? (permission ?? question ?? undefined) : undefined
                                  }
                                  planReviewKey={proposal?.reviewKey ?? proposal?.id}
                                  planReviewResults={session?.planReviewResults}
                                />
                              )}
                              {goalOrigins.get(row.id)?.map((goal) => (
                                <GoalHistoryButton key={goal.id} goal={goal} onOpen={onOpenGoal} />
                              ))}
                            </MessageContent>
                          </Message>
                        </MessageScrollerItem>
                      );
                    }}
                  </ChatTimeline>
                  {/* 助手回合出现之前，等待提示接在用户消息后面。 */}
                  {liveRow?.role === "user" && (
                    <MessageScrollerItem>
                      <WorkingLine />
                    </MessageScrollerItem>
                  )}
                </MessageScrollerContent>
              </MessageScrollerViewport>
              <MessageScrollerButton
                behavior="auto"
                aria-label={t("回到最新消息", locale)}
                title={t("回到最新消息", locale)}
                className="z-10 shadow-sm motion-reduce:transition-none"
              >
                <ArrowDownIcon aria-hidden="true" />
              </MessageScrollerButton>
            </MessageScroller>
            <ChatReadingPositionEffects
              term={term}
              location={match?.location}
              viewportRef={viewportRef}
              contentRef={contentRef}
              workingDirectory={workingDirectory}
            />
          </MessageScrollerProvider>
        </div>
      )}

      <div
        ref={composerColumn}
        className={cn(
          "workspace-column flex shrink-0 flex-col",
          dockBlocked && "max-h-full min-h-0 shrink",
          isEmpty ? "my-auto gap-6 pt-7 pb-[clamp(1.5rem,12vh,6rem)]" : "gap-2 pt-1.5 pb-4",
        )}
      >
        {isEmpty && !composerUnavailable && (
          <h1 className="text-center text-[clamp(1.375rem,2.5vw,1.75rem)] leading-tight font-semibold tracking-tight text-balance">
            {t("我们要做什么？", locale)}
          </h1>
        )}
        {needsSetup && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border bg-muted p-4">
            <div className="min-w-0">
              <p className="text-sm font-medium">{t("配置模型后即可开始对话", locale)}</p>
              <p className="mt-1 text-xs text-muted-foreground">
                {t("连接模型提供方，或先试用本地演示。", locale)}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-1">
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  useAgentStore.getState().setSettingsSection("providers");
                  setView("settings");
                }}
              >
                {t("设置", locale)}
              </Button>
              <Button size="sm" onClick={() => setOnboardingOpen(true)}>
                {t("配置模型", locale)}
              </Button>
            </div>
          </div>
        )}
        {projectError && (
          <p role="alert" className="text-sm wrap-anywhere text-destructive">
            {localizeError(projectError, locale)}
          </p>
        )}
        {error && (
          <div
            role="alert"
            className="rounded-xl border border-destructive/25 bg-destructive/5 px-4 py-3 text-destructive"
          >
            <p className="text-sm font-medium">{t("请求失败", locale)}</p>
            <p className="text-xs wrap-anywhere">{localizeError(error, locale)}</p>
            <p className="mt-1 text-xs">
              {t("检查网络连接或模型设置，然后重新发送消息。", locale)}
            </p>
          </div>
        )}
        {interruptedRun && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-muted/60 px-3 py-2">
            <output className="min-w-0">
              <span className="block text-sm font-medium">{t("已中断", locale)}</span>
              <span className="block text-xs text-muted-foreground">
                {t("可以从已保存的消息和工具结果继续。", locale)}
              </span>
            </output>
            <Button
              size="sm"
              variant="outline"
              disabled={activeRun !== null}
              onClick={() => void resumeRun(interruptedRun)}
            >
              <RotateCcwIcon data-icon="inline-start" />
              {t("继续任务", locale)}
            </Button>
          </div>
        )}
        {failedRun && (
          <ModelFailureCard
            key={failedRun.runId}
            failure={failedRun.failure}
            disabled={activeRun !== null}
            onOpenSettings={() => {
              useAgentStore.getState().setSettingsSection("providers");
              setView("settings");
            }}
            onRetry={() => {
              composerColumn.current
                ?.querySelector<HTMLElement>("[contenteditable=true]")
                ?.focus({ preventScroll: true });
              void resumeRun(failedRun, failedRun.failure.kind === "context-limit");
            }}
          />
        )}
        {!dockBlocked && sessionId && liveRow?.role === "assistant" && (
          <LiveFileChanges sessionId={sessionId} messages={liveRow.messages} />
        )}
        {currentGoal && (
          <GoalSummary goal={currentGoal} evidence={goalEvidence} onOpen={onOpenGoal} />
        )}
        {dockBlocked && queue}
        {permission && activeRun && (
          <PermissionCard key={permission.requestId} request={permission} run={activeRun} />
        )}
        {projectTrust && activeRun && (
          <ProjectTrustCard key={projectTrust.requestId} request={projectTrust} run={activeRun} />
        )}
        {question && activeRun && (
          <QuestionCard key={question.requestId} request={question} run={activeRun} />
        )}
        {composerId && planReview?.proposal && (
          <PlanReviewCard
            key={composerId}
            composerId={composerId}
            proposal={planReview.proposal}
            executionMode={planReview.executionMode}
            revisionError={planReview.revisionError}
          />
        )}
        <Activity mode={dockBlocked ? "hidden" : "visible"}>
          {composerId && !composerUnavailable && (
            <Composer
              key={JSON.stringify([composerId, workingDirectory])}
              composerId={composerId}
              workingDirectory={workingDirectory}
              projectDirectory={projectDirectory}
              shortcutRef={shortcutRef}
              showStopHint={showStopHint}
              commands={commands}
              queue={dockBlocked ? null : queue}
            />
          )}
        </Activity>
        {isEmpty && !dockBlocked && !interruptedRun && !composerUnavailable && (
          <HomeStart
            projectDirectory={projectDirectory}
            workingDirectory={workingDirectory}
            needsSetup={needsSetup}
            onPick={fillDraft}
          />
        )}
      </div>
      {isEmpty && !composerUnavailable && (
        <OnboardingDialog open={onboardingOpen} onClose={() => setOnboardingOpen(false)} />
      )}
    </div>
  );
}

export const ChatView = PILOT_CHAT_PROFILING
  ? function ProfiledChat(props: ComponentProps<typeof ChatContent>): JSX.Element {
      return (
        <Profiler
          id="chat"
          onRender={(_id, _phase, duration, _baseDuration, start) => {
            performance.measure("pilot:chat-render", { start, duration });
          }}
        >
          <ChatContent {...props} />
        </Profiler>
      );
    }
  : ChatContent;
