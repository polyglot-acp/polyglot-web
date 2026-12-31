import { useState } from "react";
import {
  ChevronDown,
  ChevronRight,
  Clock,
  CornerDownLeft,
  EyeOff,
  Flag,
  GitBranch,
  Globe,
  ListChecks,
  Paperclip,
  Pause,
  Play,
  Satellite,
  Sparkles,
  Terminal,
  Users,
  X,
} from "lucide-react";

import type {
  BroadcastTargetSlot,
  ComposerAttachment,
  ComposerShellMode,
  ComposerWorkflowModeId,
  HubNodeAgent,
  QueuedPromptItem,
  SteerPhase,
  UiBranchReturnPolicy,
} from "../api/types";
import type { Messages } from "../i18n/messages";
import { BroadcastSlotPicker } from "./BroadcastSlotPicker";
import type { WorkflowModeMeta } from "./composerCatalog";
import { ComposerAttachmentStrip, ComposerQuoteCommentList } from "./ComposerOverlays";
import type { ComposerForkContext, ComposerRemoteContext } from "./composerTypes";

export function WorkflowModeIcon({ id }: { id: ComposerWorkflowModeId }) {
  switch (id) {
    case "goal":
      return <Flag size={12.5} />;
    case "plan":
      return <ListChecks size={12.5} />;
    case "browser":
      return <Globe size={12.5} />;
    case "schedule":
      return <Clock size={12.5} />;
    case "teamwork":
      return <Users size={12.5} />;
    case "boost":
      return <Sparkles size={12.5} />;
  }
}

export interface ComposerBusyStatusStripsProps {
  heroMode: boolean;
  remoteContext: ComposerRemoteContext | null;
  messages: Messages;
}

function SteerBufferStrip({
  steerPhase,
  steerBuffer,
  offline,
  onForceInterruptSteer,
  messages,
}: {
  steerPhase: SteerPhase;
  steerBuffer: QueuedPromptItem[];
  offline: boolean;
  onForceInterruptSteer?: () => void;
  messages: Messages;
}) {
  if (steerPhase === "idle" && steerBuffer.length === 0) return null;
  return (
    <div
      className={`composer-steer-strip ${
        steerPhase === "awaiting_tool_boundary" ? "is-awaiting" : "is-cancelling"
      }`}
      data-testid="steer-buffer-strip"
    >
      <div className="composer-steer-main">
        <CornerDownLeft size={12.5} />
        <span className="composer-steer-status">
          {steerPhase === "awaiting_tool_boundary"
            ? messages.steerAwaitingToolBoundary
            : messages.steerCancelling}
        </span>
        {steerBuffer[0]?.text && (
          <span className="composer-steer-preview" title={steerBuffer[0].text}>
            {steerBuffer[0].text}
          </span>
        )}
        {steerBuffer.length > 1 && (
          <span className="composer-queue-badge">+{steerBuffer.length - 1}</span>
        )}
      </div>
      {steerPhase === "awaiting_tool_boundary" && onForceInterruptSteer && (
        <button
          type="button"
          className="composer-steer-force-btn"
          disabled={offline}
          onClick={onForceInterruptSteer}
        >
          <CornerDownLeft size={11} />
          <span>{messages.steerForceInterruptNow}</span>
        </button>
      )}
    </div>
  );
}

function QueueStrip({
  queuedPrompts,
  isQueuePaused,
  queueCollapsed,
  onToggleCollapse,
  offline,
  onControlQueue,
  messages,
}: {
  queuedPrompts: QueuedPromptItem[];
  isQueuePaused: boolean;
  queueCollapsed: boolean;
  onToggleCollapse: () => void;
  offline: boolean;
  onControlQueue?: ComposerRemoteContext["onControlQueue"];
  messages: Messages;
}) {
  if (queuedPrompts.length === 0) return null;
  return (
    <div className="composer-queue-strip">
      <div className="composer-queue-header">
        <button
          type="button"
          className="composer-queue-toggle"
          aria-expanded={!queueCollapsed}
          onClick={onToggleCollapse}
        >
          {queueCollapsed ? <ChevronRight size={12} /> : <ChevronDown size={12} />}
          <span className="composer-queue-title">
            {messages.queueHeaderCount(queuedPrompts.length)}
          </span>
          <span className={`composer-queue-hint ${isQueuePaused ? "is-paused" : ""}`}>
            {isQueuePaused ? messages.queuePausedLabel : messages.queueAutoSendHint}
          </span>
        </button>

        {onControlQueue && (
          <div className="composer-queue-header-actions">
            <button
              type="button"
              className="composer-queue-ctrl-btn"
              disabled={offline}
              onClick={() => onControlQueue(isQueuePaused ? "resume" : "pause")}
            >
              {isQueuePaused ? <Play size={11} /> : <Pause size={11} />}
              <span>
                {isQueuePaused ? messages.queueResumeAction : messages.queuePauseAction}
              </span>
            </button>
            <button
              type="button"
              className="composer-queue-ctrl-btn danger"
              disabled={offline}
              onClick={() => onControlQueue("clear")}
            >
              <span>{messages.queueClearAction}</span>
            </button>
          </div>
        )}
      </div>

      {!queueCollapsed && (
        <div className="composer-queue-items">
          {queuedPrompts.map((item, idx) => (
            <div key={item.id} className="composer-queue-item">
              <span className="composer-queue-index">{idx + 1}</span>
              <span className="composer-queue-text" title={item.text}>
                {item.workflowModeName ? `/${item.workflowModeName} ` : ""}
                {item.text}
              </span>
              {item.configOverrides?.model && (
                <span className="composer-queue-badge model">{item.configOverrides.model}</span>
              )}
              {item.attachments && item.attachments.length > 0 && (
                <span className="composer-queue-badge">
                  <Paperclip size={10} />
                  {item.attachments.length}
                </span>
              )}
              {onControlQueue && (
                <div className="composer-queue-item-actions">
                  <button
                    type="button"
                    className="composer-queue-icon-btn remove"
                    disabled={offline}
                    title={messages.queueRemoveTooltip}
                    aria-label={messages.queueRemoveTooltip}
                    onClick={() => onControlQueue("remove", { itemId: item.id })}
                  >
                    <X size={11.5} />
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/**
 * Always-mounted busy-status strip rendered outside `.composer-card`.
 * Owns `queueCollapsed` locally and stays mounted even when strips are empty
 * so collapse state persists across queue transitions.
 */
export function ComposerBusyStatusStrips({
  heroMode,
  remoteContext,
  messages,
}: ComposerBusyStatusStripsProps) {
  const [queueCollapsed, setQueueCollapsed] = useState(false);

  if (heroMode) return null;

  const queuedPrompts = (remoteContext?.queuedPrompts ?? []).filter(
    (item) => !item.isChildCompletionNotification,
  );
  const isQueuePaused = Boolean(remoteContext?.isQueuePaused);
  const steerPhase = remoteContext?.steerPhase ?? "idle";
  const steerBuffer = remoteContext?.steerBuffer ?? [];
  const runningBackgroundTasks = (remoteContext?.backgroundTasks ?? []).filter(
    (t) => t.status === "running",
  );
  const offline = Boolean(remoteContext?.offline);

  if (
    runningBackgroundTasks.length === 0 &&
    steerPhase === "idle" &&
    steerBuffer.length === 0 &&
    queuedPrompts.length === 0
  ) {
    return null;
  }

  return (
    <>
      {runningBackgroundTasks.length > 0 && (
        <div className="composer-bg-tasks-strip" data-testid="background-tasks-strip">
          {runningBackgroundTasks.map((task) => (
            <span key={task.id} className="composer-bg-task-chip" title={task.title}>
              <Clock size={11} />
              <span className="composer-bg-task-kind">
                {messages.backgroundTaskRunningLabel}
              </span>
              <span className="composer-bg-task-title">{task.title}</span>
              {remoteContext?.onCancelBackgroundTask && (
                <button
                  type="button"
                  className="composer-bg-task-cancel-btn"
                  disabled={offline}
                  title={messages.backgroundTaskCancelTooltip}
                  aria-label={`${messages.backgroundTaskCancelTooltip}: ${task.title}`}
                  onClick={() => remoteContext.onCancelBackgroundTask?.(task.id)}
                >
                  <X size={10.5} />
                </button>
              )}
            </span>
          ))}
        </div>
      )}
      <SteerBufferStrip
        steerPhase={steerPhase}
        steerBuffer={steerBuffer}
        offline={offline}
        onForceInterruptSteer={remoteContext?.onForceInterruptSteer}
        messages={messages}
      />
      <QueueStrip
        queuedPrompts={queuedPrompts}
        isQueuePaused={isQueuePaused}
        queueCollapsed={queueCollapsed}
        onToggleCollapse={() => setQueueCollapsed((prev) => !prev)}
        offline={offline}
        onControlQueue={remoteContext?.onControlQueue}
        messages={messages}
      />
    </>
  );
}

export interface ComposerModeStripsProps {
  shellMode: ComposerShellMode | null;
  isRemoteShell: boolean;
  remoteShellSub: string;
  onToggleShellPrivacy: () => void;
  onExitShellMode: () => void;
  workflowMode: WorkflowModeMeta | null;
  onExitWorkflowMode: () => void;
  isMultiTargetPanelOpen: boolean;
  forkContext: ComposerForkContext | null;
  availableBroadcastAgents: HubNodeAgent[];
  broadcastSlots: BroadcastTargetSlot[];
  broadcastReturnPolicy: UiBranchReturnPolicy;
  onChangeBroadcastSlots: (slots: BroadcastTargetSlot[]) => void;
  onSelectBroadcastReturnPolicy: (policy: UiBranchReturnPolicy) => void;
  onDismissBroadcastPanel: () => void;
  onDismissForkContext?: () => void;
  offline: boolean;
  nonQuoteAttachments: ComposerAttachment[];
  quoteAttachments: ComposerAttachment[];
  latestAddedQuoteId: string | null;
  onRemoveAttachment: (id: string) => void;
  onRetryAttachment: (id: string) => void;
  onUpdateQuoteComment: (quoteId: string, nextComment: string) => void;
  onPreviewFile?: (path: string) => void;
  onJumpToQuote?: (attachment: ComposerAttachment) => void;
  onSubmit: () => void;
  messages: Messages;
}

function BroadcastModeStrip({
  forkContext,
  availableBroadcastAgents,
  broadcastSlots,
  broadcastReturnPolicy,
  onChangeBroadcastSlots,
  onSelectBroadcastReturnPolicy,
  onDismissBroadcastPanel,
  onDismissForkContext,
  offline,
  messages,
}: Pick<
  ComposerModeStripsProps,
  | "forkContext"
  | "availableBroadcastAgents"
  | "broadcastSlots"
  | "broadcastReturnPolicy"
  | "onChangeBroadcastSlots"
  | "onSelectBroadcastReturnPolicy"
  | "onDismissBroadcastPanel"
  | "onDismissForkContext"
  | "offline"
  | "messages"
>) {
  return (
    <div
      className={`composer-broadcast-strip ${forkContext ? "is-fork-context" : ""}`}
      data-testid={forkContext ? "composer-fork-strip" : "composer-broadcast-strip"}
    >
      {forkContext && (
        <div className="composer-fork-header-row" data-testid="composer-fork-context-banner">
          <span className="composer-fork-badge">
            <GitBranch size={11.5} />
            <span>{messages.composerForkStripTitle(forkContext.turnIndex)}</span>
          </span>
          {forkContext.snippet && (
            <span className="composer-fork-snippet" title={forkContext.snippet}>
              · {forkContext.snippet}
            </span>
          )}
          <button
            type="button"
            className="composer-mode-exit-btn"
            title={messages.composerForkDismissTooltip}
            aria-label={messages.composerForkDismissTooltip}
            onClick={() => onDismissForkContext?.()}
          >
            <X size={12} />
          </button>
        </div>
      )}

      <div className="composer-broadcast-row">
        <span className="composer-broadcast-label">
          {!forkContext && <GitBranch size={11.5} />}
          <span>{messages.composerBroadcastTargetsLabel}</span>
          <span className="composer-broadcast-meta mono">
            {messages.composerBroadcastTargetsCount(broadcastSlots.length)} ·{" "}
            {messages.composerBroadcastMaxTargetsHint}
          </span>
        </span>
        {!forkContext && (
          <button
            type="button"
            className="composer-mode-exit-btn"
            style={{ marginLeft: "auto" }}
            aria-label={messages.cancel}
            onClick={onDismissBroadcastPanel}
          >
            <X size={12} />
          </button>
        )}
      </div>

      <BroadcastSlotPicker
        agents={availableBroadcastAgents}
        slots={broadcastSlots}
        onChangeSlots={onChangeBroadcastSlots}
        disabled={offline}
        messages={messages}
      />

      <div className="composer-broadcast-row composer-broadcast-policy-row">
        <span className="composer-broadcast-label">{messages.composerBroadcastPolicyLabel}</span>
        <div
          className="composer-broadcast-segmented"
          role="group"
          aria-label={messages.composerBroadcastPolicyLabel}
        >
          {(
            [
              { id: "direct", label: messages.composerBroadcastPolicyDirect },
              { id: "manual", label: messages.composerBroadcastPolicyManual },
            ] as const
          ).map((opt) => (
            <button
              key={opt.id}
              type="button"
              className={`composer-broadcast-seg-btn ${broadcastReturnPolicy === opt.id ? "active" : ""}`}
              aria-pressed={broadcastReturnPolicy === opt.id}
              onClick={() => onSelectBroadcastReturnPolicy(opt.id)}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>
      <div className="composer-broadcast-hint">
        {broadcastReturnPolicy === "direct"
          ? messages.composerBroadcastHintDirect
          : messages.composerBroadcastHintManual}
      </div>
    </div>
  );
}

/**
 * In-card mode pills and attachment strips rendered inside `.composer-card`.
 */
export function ComposerModeStrips({
  shellMode,
  isRemoteShell,
  remoteShellSub,
  onToggleShellPrivacy,
  onExitShellMode,
  workflowMode,
  onExitWorkflowMode,
  isMultiTargetPanelOpen,
  forkContext,
  availableBroadcastAgents,
  broadcastSlots,
  broadcastReturnPolicy,
  onChangeBroadcastSlots,
  onSelectBroadcastReturnPolicy,
  onDismissBroadcastPanel,
  onDismissForkContext,
  offline,
  nonQuoteAttachments,
  quoteAttachments,
  latestAddedQuoteId,
  onRemoveAttachment,
  onRetryAttachment,
  onUpdateQuoteComment,
  onPreviewFile,
  onJumpToQuote,
  onSubmit,
  messages,
}: ComposerModeStripsProps) {
  const isLocalOnlyShell = shellMode === "localOnly";
  return (
    <>
      {shellMode !== null && (
        <div className="composer-mode-strip">
          <button
            type="button"
            className={`composer-shell-pill ${isRemoteShell ? "remote" : isLocalOnlyShell ? "private" : "shared"}`}
            title={isLocalOnlyShell ? messages.shellToggleToShared : messages.shellToggleToPrivate}
            onClick={onToggleShellPrivacy}
          >
            {isRemoteShell ? (
              <Satellite size={12.5} />
            ) : isLocalOnlyShell ? (
              <EyeOff size={12.5} />
            ) : (
              <Terminal size={12.5} />
            )}
            <span className="composer-shell-pill-label">
              {isLocalOnlyShell ? messages.shellPrivatePill : messages.shellSharedPill}
            </span>
            <span className="composer-shell-pill-sub">{remoteShellSub}</span>
          </button>
          <button
            type="button"
            className="composer-mode-exit-btn"
            title={messages.shellExitTooltip}
            aria-label={messages.shellExitTooltip}
            onClick={onExitShellMode}
          >
            <X size={12} />
          </button>
        </div>
      )}

      {shellMode === null && workflowMode !== null && (
        <div className="composer-mode-strip">
          <div className="composer-workflow-pill">
            <WorkflowModeIcon id={workflowMode.id} />
            <span className="composer-workflow-pill-label">{workflowMode.label}</span>
            <span className="composer-workflow-pill-sub">{workflowMode.subtitle}</span>
            <button
              type="button"
              className="composer-workflow-exit-btn"
              aria-label={`Exit ${workflowMode.label}`}
              onClick={onExitWorkflowMode}
            >
              <X size={11.5} />
            </button>
          </div>
        </div>
      )}

      {isMultiTargetPanelOpen && (
        <BroadcastModeStrip
          forkContext={forkContext}
          availableBroadcastAgents={availableBroadcastAgents}
          broadcastSlots={broadcastSlots}
          broadcastReturnPolicy={broadcastReturnPolicy}
          onChangeBroadcastSlots={onChangeBroadcastSlots}
          onSelectBroadcastReturnPolicy={onSelectBroadcastReturnPolicy}
          onDismissBroadcastPanel={onDismissBroadcastPanel}
          onDismissForkContext={onDismissForkContext}
          offline={offline}
          messages={messages}
        />
      )}

      {shellMode === null && nonQuoteAttachments.length > 0 && (
        <ComposerAttachmentStrip
          attachments={nonQuoteAttachments}
          messages={messages}
          onRemove={onRemoveAttachment}
          onRetryAttachment={onRetryAttachment}
          onClickAttachment={
            onPreviewFile
              ? (att) => {
                  const targetPath = att.path || att.relativePath;
                  if (targetPath && (att.kind === "file" || att.kind === "image")) {
                    onPreviewFile(targetPath);
                  }
                }
              : undefined
          }
        />
      )}

      {shellMode === null && quoteAttachments.length > 0 && (
        <ComposerQuoteCommentList
          quotes={quoteAttachments}
          messages={messages}
          autoFocusQuoteId={latestAddedQuoteId}
          onCommentChanged={onUpdateQuoteComment}
          onRemove={onRemoveAttachment}
          onJumpToQuote={onJumpToQuote}
          onSubmit={onSubmit}
        />
      )}
    </>
  );
}
