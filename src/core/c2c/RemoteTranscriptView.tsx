import { useEffect, useMemo, useState } from "react";
import type { RefObject } from "react";
import { motion } from "motion/react";
import {
  AlertTriangle,
  FileCode2,
  FileSearch,
  GitBranch,
  Loader2,
  RefreshCw,
  Satellite,
  ShieldAlert,
} from "lucide-react";

import type { HubSocketStatus } from "../api/hubSocket";
import type {
  ApprovalDetailViewSnapshot,
  ApprovalOutcome,
  ComposerAttachment,
  EntryDetailController,
  HubNodeInfo,
  RemoteApprovalRequest,
  RemoteSessionState,
  SideBranchRecord,
} from "../api/types";
import type { Messages } from "../i18n/messages";
import { buildAgentNameMap, resolveBranchDisplayLabel } from "../ui/branchHelpers";
import type { RemoteImageResolver } from "../ui/MarkdownView";
import { AERO_SNAPPY, AeroPresence } from "../ui/motionPresets";
import { TranscriptEntryList, pathBasename } from "../ui/TranscriptEntryList";
import {
  ChildCompletionCapsule,
  ReassembledDetailPartView,
} from "../ui/TranscriptTracePrimitives";
import { EntryDetailReassembler } from "./detailReassembler";
import {
  getUnpersistedChildCompletions,
  isActiveTurnSessionStatus,
  isNeedsPermissionSessionStatus,
  isPermissionOptionAllow,
  isPermissionOptionReject,
  isSettledSessionStatus,
  normalizeSessionStatus,
  toTransientChildCompletionEntry,
} from "./remoteSessionState";

export interface RemoteTranscriptViewProps {
  session: RemoteSessionState;
  node: HubNodeInfo | null;
  nodes?: HubNodeInfo[];
  wsStatus: HubSocketStatus;
  demoMode: boolean;
  decidingApprovalIds: ReadonlySet<string>;
  messages: Messages;
  detailController?: EntryDetailController;
  approvalDetailsById?: ReadonlyMap<string, ApprovalDetailViewSnapshot>;
  onLoadMoreApprovalDetail?: (approval: RemoteApprovalRequest) => void;
  showThoughts?: boolean;
  quickOpenSignal?: number;
  onDecideApproval: (approval: RemoteApprovalRequest, outcome: ApprovalOutcome) => void;
  onOpenChildSession?: (nodeId: string, sessionId: string) => void;
  onOpenFile?: (path: string, line?: number) => void;
  imageResolver?: RemoteImageResolver;
  onOpenLightbox?: (src: string, alt: string, resolvedPath?: string) => void;
  onQuote?: (attachment: ComposerAttachment) => void;
  jumpToEntryRequest?: { entryId: string; nonce: number } | null;
  scrollElementRef?: RefObject<HTMLDivElement | null>;
  onRetrySubscribe?: () => void;
  onLoadEarlier?: () => void;
  streamingBranchIds?: ReadonlySet<string>;
  landingBranchIds?: ReadonlySet<string>;
  onForkBranch?: (anchorEntryId: string) => void;
  onLandBranch?: (branchId: string, options?: { switchAdopted?: boolean }) => void;
  onLandBranches?: (
    branchIds: string[],
    options?: { switchAdopted?: boolean },
  ) => void;
  onPruneBranch?: (branchId: string) => void;
  onTogglePinBranch?: (branchId: string, nextPinned: boolean) => void;
  onCancelBranch?: (branchId: string) => void;
  onInspectBranch?: (branchId: string) => void;
  onReopenBranch?: (branchId: string) => void;
  onOpenTurnGraph?: (sessionId?: string, branchId?: string) => void;
  onUndoMainlineReset?: () => void;
}

function ApprovalPartialBanner({
  approval,
  hasMore,
  isIncomplete,
  isLoadingMore,
  loadError,
  isTimedOut,
  messages,
  onLoadMoreDetail,
}: {
  approval: RemoteApprovalRequest;
  hasMore: boolean;
  isIncomplete: boolean;
  isLoadingMore: boolean;
  loadError: string | null;
  isTimedOut: boolean;
  messages: Messages;
  onLoadMoreDetail?: (approval: RemoteApprovalRequest) => void;
}) {
  if (!hasMore && !isIncomplete && !loadError && !isLoadingMore) {
    return null;
  }
  const notice = loadError
    ? isTimedOut
      ? messages.detailTimeoutNotice
      : loadError
    : isLoadingMore
      ? messages.detailLoadingLabel
      : hasMore
        ? messages.approvalPartialContentNotice
        : messages.detailIncompleteNotice;

  return (
    <div className="approval-partial-banner" role="status">
      {isLoadingMore ? (
        <Loader2 size={12} className="spin" />
      ) : (
        <AlertTriangle size={12} />
      )}
      <span>{notice}</span>
      {!isLoadingMore && onLoadMoreDetail && (loadError || (!hasMore && isIncomplete)) && (
        <button
          type="button"
          className="trace-detail-retry-btn"
          onClick={() => onLoadMoreDetail(approval)}
        >
          <RefreshCw size={11} />
          <span>{messages.detailRetryAction}</span>
        </button>
      )}
      {!isLoadingMore && !loadError && hasMore && onLoadMoreDetail && (
        <button
          type="button"
          className="trace-detail-retry-btn"
          onClick={() => onLoadMoreDetail(approval)}
        >
          <span>{messages.detailLoadMoreAction}</span>
        </button>
      )}
    </div>
  );
}

function ApprovalCard({
  approval,
  disabled,
  branchLabel,
  workspacePath,
  messages,
  approvalDetail,
  detailController,
  imageResolver,
  onOpenFile,
  onOpenLightbox,
  onLoadMoreDetail,
  onDecide,
  onInspectBranch,
}: {
  approval: RemoteApprovalRequest;
  disabled: boolean;
  branchLabel?: string | null;
  workspacePath?: string;
  messages: Messages;
  approvalDetail?: ApprovalDetailViewSnapshot | null;
  detailController?: EntryDetailController;
  imageResolver?: RemoteImageResolver;
  onOpenFile?: (path: string, line?: number) => void;
  onOpenLightbox?: (src: string, alt: string, resolvedPath?: string) => void;
  onLoadMoreDetail?: (approval: RemoteApprovalRequest) => void;
  onDecide: (approval: RemoteApprovalRequest, outcome: ApprovalOutcome) => void;
  onInspectBranch?: (branchId: string) => void;
}) {
  const [answerText, setAnswerText] = useState("");
  const branchBadge =
    approval.branchId && branchLabel ? (
      <button
        type="button"
        className="branch-approval-banner"
        onClick={() => onInspectBranch?.(approval.branchId!)}
      >
        <GitBranch size={11} />
        <span>{messages.branchApprovalTag(branchLabel)}</span>
      </button>
    ) : null;

  const initialPermissionParts = useMemo(() => {
    if (approval.kind !== "permission" || !approval.permission?.inlineDetail?.length) {
      return [];
    }
    const r = new EntryDetailReassembler();
    r.applyInlineApprovalItems({
      items: approval.permission.inlineDetail,
      hasMoreDetail: approval.permission.hasMoreDetail,
      nextDetailCursor: approval.permission.nextDetailCursor,
      preValidated: true,
    });
    return r.parts;
  }, [approval]);

  if (approval.kind === "question" || (!approval.permission && approval.question)) {
    const q = approval.question;
    const primaryItem = q?.questions?.[0];
    const title = q?.title || primaryItem?.header || messages.approvalRequired;
    const promptText = q?.prompt || q?.message || primaryItem?.question || "";
    const options = q?.options ?? primaryItem?.options ?? [];

    return (
      <div className="remote-approval-card" data-approval-id={approval.approvalId}>
        {branchBadge}
        <div className="remote-approval-header">
          <span className="remote-approval-title">
            <ShieldAlert size={15} style={{ color: "var(--accent-primary)", flexShrink: 0 }} />
            <span>{title}</span>
          </span>
          <span className="pill accent mono">question</span>
        </div>

        {promptText && <p className="remote-approval-prompt">{promptText}</p>}

        {options.length > 0 && (
          <div className="remote-approval-actions">
            {options.map((opt, idx) => {
              const label =
                opt.label || opt.name || opt.value || opt.optionId || `Option ${idx + 1}`;
              const val = opt.value ?? opt.optionId ?? label;
              return (
                <button
                  key={`${val}-${idx}`}
                  type="button"
                  className={opt.isRecommended ? "btn-primary" : "btn-secondary"}
                  disabled={disabled}
                  onClick={() =>
                    onDecide(approval, {
                      kind: "elicitation_accept",
                      content: { answer: val },
                    })
                  }
                >
                  {label}
                </button>
              );
            })}
          </div>
        )}

        <form
          className="remote-approval-form"
          onSubmit={(e) => {
            e.preventDefault();
            const trimmed = answerText.trim();
            if (!trimmed || disabled) return;
            onDecide(approval, {
              kind: "elicitation_accept",
              content: { answer: trimmed },
            });
            setAnswerText("");
          }}
        >
          <input
            type="text"
            className="text-input"
            style={{ flex: 1 }}
            value={answerText}
            disabled={disabled}
            onChange={(e) => setAnswerText(e.target.value)}
            placeholder={messages.approveSubmit}
            aria-label={title}
          />
          <button type="submit" className="btn-primary" disabled={disabled || !answerText.trim()}>
            {messages.approveSubmit}
          </button>
          <button
            type="button"
            className="btn-secondary"
            disabled={disabled}
            onClick={() => onDecide(approval, { kind: "elicitation_decline" })}
          >
            {messages.approveDecline}
          </button>
        </form>
      </div>
    );
  }

  if (approval.kind === "cross_session_dispatch" && approval.crossSessionDispatch) {
    const dispatch = approval.crossSessionDispatch;
    const promptText = approvalDetail?.promptText ?? dispatch.prompt;
    const hasMore = approvalDetail ? approvalDetail.hasMore : dispatch.hasMoreDetail;
    const isLoadingMore = Boolean(approvalDetail?.isLoading);
    const loadError = approvalDetail?.error ?? null;
    const isTimedOut = Boolean(approvalDetail?.isTimedOut);

    return (
      <div className="remote-approval-card" data-approval-id={approval.approvalId}>
        {branchBadge}
        <div className="remote-approval-header">
          <span className="remote-approval-title">
            <ShieldAlert size={15} style={{ color: "var(--accent-primary)", flexShrink: 0 }} />
            <span>
              {messages.approvalRequired} · {dispatch.targetSessionTitle}
            </span>
          </span>
          <span className="pill accent mono">cross-session</span>
        </div>
        <pre className="remote-command-preview">{promptText}</pre>
        <ApprovalPartialBanner
          approval={approval}
          hasMore={hasMore}
          isIncomplete={Boolean(approvalDetail?.isIncomplete)}
          isLoadingMore={isLoadingMore}
          loadError={loadError}
          isTimedOut={isTimedOut}
          messages={messages}
          onLoadMoreDetail={onLoadMoreDetail}
        />
        <div className="remote-approval-actions">
          <button
            type="button"
            className="btn-primary"
            disabled={disabled}
            onClick={() =>
              onDecide(approval, { kind: "cross_session_decision", decision: "allow_once" })
            }
          >
            Allow Once
          </button>
          <button
            type="button"
            className="btn-secondary"
            disabled={disabled}
            onClick={() =>
              onDecide(approval, {
                kind: "cross_session_decision",
                decision: "allow_same_project",
              })
            }
          >
            Allow Same Project
          </button>
          <button
            type="button"
            className="btn-secondary"
            disabled={disabled}
            onClick={() =>
              onDecide(approval, { kind: "cross_session_decision", decision: "deny" })
            }
          >
            Deny
          </button>
        </div>
      </div>
    );
  }

  const perm = approval.permission;
  const options = perm?.options ?? [];
  const hasRejectOption = options.some((o) => isPermissionOptionReject(o.kind));
  const title = perm?.title || perm?.toolName || messages.approvalRequired;
  const renderedParts = approvalDetail?.parts ?? initialPermissionParts;
  const hasMore = approvalDetail ? approvalDetail.hasMore : Boolean(perm?.hasMoreDetail);
  const isLoadingMore = Boolean(approvalDetail?.isLoading);
  const loadError = approvalDetail?.error ?? null;
  const isTimedOut = Boolean(approvalDetail?.isTimedOut);

  return (
    <div className="remote-approval-card" data-approval-id={approval.approvalId}>
      {branchBadge}
      <div className="remote-approval-header">
        <span className="remote-approval-title">
          <ShieldAlert size={15} style={{ color: "var(--accent-primary)", flexShrink: 0 }} />
          <span>{title}</span>
        </span>
        <span className="remote-tool-badges">
          {perm?.toolName && <span className="pill mono">{perm.toolName}</span>}
          <span className="pill accent mono">{messages.approvalRequired}</span>
        </span>
      </div>

      {perm?.commandPreview && (
        <pre className="remote-command-preview">{perm.commandPreview}</pre>
      )}

      {perm?.changedFiles && perm.changedFiles.length > 0 && (
        <div className="tool-detail-locs">
          {perm.changedFiles.map((file, idx) => (
            <button
              key={`${file.path}-${idx}`}
              type="button"
              className="file-link-inline"
              disabled={!onOpenFile}
              onClick={() => onOpenFile?.(file.path)}
              title={file.path}
            >
              <FileCode2 size={11} />
              <span>{pathBasename(file.path)}</span>
              {file.addedLines > 0 && <span className="delta-add">+{file.addedLines}</span>}
              {file.removedLines > 0 && <span className="delta-del">-{file.removedLines}</span>}
            </button>
          ))}
        </div>
      )}

      {renderedParts.length > 0 && (
        <div className="remote-approval-detail-parts">
          {renderedParts.map((part) => (
            <ReassembledDetailPartView
              key={`${part.partIndex}-${part.partGeneration}`}
              part={part}
              workspacePath={workspacePath}
              messages={messages}
              onOpenFile={onOpenFile}
              imageResolver={imageResolver}
              loadEntryAssetImage={detailController?.loadEntryAssetImage}
              onOpenLightbox={onOpenLightbox}
            />
          ))}
        </div>
      )}

      <ApprovalPartialBanner
        approval={approval}
        hasMore={hasMore}
        isIncomplete={Boolean(approvalDetail?.isIncomplete)}
        isLoadingMore={isLoadingMore}
        loadError={loadError}
        isTimedOut={isTimedOut}
        messages={messages}
        onLoadMoreDetail={onLoadMoreDetail}
      />

      <div className="remote-approval-actions">
        {options.map((opt) => {
          const isAllow = isPermissionOptionAllow(opt.kind);
          return (
            <button
              key={opt.optionId}
              type="button"
              className={isAllow ? "btn-primary" : "btn-secondary"}
              disabled={disabled}
              onClick={() =>
                onDecide(approval, {
                  kind: "permission_selected",
                  optionId: opt.optionId,
                })
              }
            >
              {opt.name}
            </button>
          );
        })}

        {!hasRejectOption && (
          <button
            type="button"
            className="btn-secondary"
            disabled={disabled}
            onClick={() => onDecide(approval, { kind: "permission_cancelled" })}
          >
            {messages.approveCancel}
          </button>
        )}
      </div>
    </div>
  );
}

export function RemoteTranscriptView({
  session,
  node,
  nodes,
  wsStatus,
  demoMode,
  decidingApprovalIds,
  messages,
  detailController,
  approvalDetailsById,
  onLoadMoreApprovalDetail,
  showThoughts = true,
  quickOpenSignal = 0,
  onDecideApproval,
  onOpenChildSession,
  onOpenFile,
  imageResolver,
  onOpenLightbox,
  onQuote,
  jumpToEntryRequest,
  scrollElementRef,
  onRetrySubscribe,
  onLoadEarlier,
  streamingBranchIds,
  landingBranchIds,
  onForkBranch,
  onLandBranch,
  onLandBranches,
  onPruneBranch,
  onTogglePinBranch,
  onCancelBranch,
  onInspectBranch,
  onReopenBranch,
  onOpenTurnGraph,
  onUndoMainlineReset,
}: RemoteTranscriptViewProps) {
  const [quickOpenVisible, setQuickOpenVisible] = useState(false);
  const [quickPath, setQuickPath] = useState("");

  useEffect(() => {
    if (quickOpenSignal > 0) {
      setQuickOpenVisible(true);
    }
  }, [quickOpenSignal]);

  const { header } = session;
  const nodeName = node?.name || session.nodeId;
  const knownNodes = useMemo(() => {
    if (!nodes || nodes.length === 0) return node ? [node] : undefined;
    if (!node || nodes.some((n) => n.nodeId === node.nodeId)) return nodes;
    return [node, ...nodes];
  }, [node, nodes]);
  const nodeNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const n of knownNodes ?? []) {
      if (n.nodeId && n.name) {
        map.set(n.nodeId, n.name);
      }
    }
    return map;
  }, [knownNodes]);
  const unpersistedChildCompletions = useMemo(
    () =>
      getUnpersistedChildCompletions(
        session.entries,
        session.transientChildCompletions,
      ),
    [session.entries, session.transientChildCompletions],
  );
  const workspaceLabel = header.worktreeBranch || pathBasename(header.workspacePath);
  const normalizedStatus = normalizeSessionStatus(header.status) ?? "idle";
  const statusDotClass = isActiveTurnSessionStatus(normalizedStatus)
    ? "accent pulse"
    : isNeedsPermissionSessionStatus(normalizedStatus)
      ? "warn pulse"
      : normalizedStatus === "error"
        ? "danger"
        : "ok";

  function handleQuickOpenSubmit(e: React.FormEvent) {
    e.preventDefault();
    const raw = quickPath.trim();
    if (!raw || !onOpenFile) return;
    // Support optional `path:line` syntax (ignoring Windows drive letter `C:\...`)
    const lineMatch = raw.match(/^(.*):(\d+)$/);
    if (lineMatch && lineMatch[1].length > 1) {
      onOpenFile(lineMatch[1], Number(lineMatch[2]));
    } else {
      onOpenFile(raw);
    }
    setQuickPath("");
    setQuickOpenVisible(false);
  }

  return (
    <>
      <div className="remote-status-strip remote-uplink-strip">
        <div className="remote-status-left">
          <Satellite size={11.5} style={{ color: "var(--remote-accent)", flexShrink: 0 }} />
          <span className={`status-dot ${statusDotClass}`} />
          <span className="remote-status-node">{nodeName}</span>
          {workspaceLabel && (
            <>
              <span className="remote-status-sep">·</span>
              <span className="remote-status-ws" title={header.workspacePath}>
                <GitBranch size={10.5} />
                <span>{workspaceLabel}</span>
              </span>
            </>
          )}
          <span className="remote-status-sep">·</span>
          <span className={`ws-link-label ${demoMode || wsStatus === "connected" ? "ok" : ""}`}>
            {demoMode
              ? messages.demoModeBadge
              : wsStatus === "connected"
                ? messages.wsLive
                : wsStatus === "reconnecting"
                  ? messages.wsReconnecting
                  : messages.wsOffline}
          </span>
          <span className="remote-status-sep">·</span>
          <span className="remote-status-seq">#{session.seq}</span>
        </div>

        {onOpenFile && (
          <button
            type="button"
            className={`telemetry-action-btn ${quickOpenVisible ? "active" : ""}`}
            title={messages.previewFile}
            aria-label={messages.previewFile}
            onClick={() => setQuickOpenVisible((v) => !v)}
          >
            <FileSearch size={12} />
            <span>{messages.previewFile}</span>
          </button>
        )}
      </div>

      {quickOpenVisible && onOpenFile && (
        <form className="quick-file-bar" onSubmit={handleQuickOpenSubmit}>
          <FileSearch size={13} style={{ color: "var(--text-muted)", flexShrink: 0 }} />
          <input
            type="text"
            className="quick-file-input"
            value={quickPath}
            onChange={(e) => setQuickPath(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                setQuickOpenVisible(false);
              }
            }}
            placeholder={messages.previewFilePlaceholder}
            aria-label={messages.previewFilePlaceholder}
            autoFocus
          />
          <button
            type="submit"
            className="btn-primary"
            style={{ height: 26, fontSize: 11.5, padding: "0 10px" }}
            disabled={!quickPath.trim()}
          >
            {messages.openFileAction}
          </button>
        </form>
      )}

      {!demoMode && !node && (
        <div className="error-callout">
          <span>{messages.nodeOfflineNotice}</span>
        </div>
      )}

      {session.loading && session.entries.length === 0 ? (
        <div className="tonal-card" style={{ alignItems: "center", padding: "22px 16px" }}>
          <span className="turn-meta">
            <span className="status-dot accent pulse" />
            <span>
              {session.subscribeTimedOut
                ? "Snapshot sync is taking longer than expected."
                : messages.syncingRemoteSession}
            </span>
          </span>
          {session.subscribeTimedOut && onRetrySubscribe && (
            <button
              type="button"
              className="btn-secondary"
              style={{ marginTop: 6 }}
              onClick={onRetrySubscribe}
            >
              <RefreshCw size={12.5} />
              <span>Retry sync</span>
            </button>
          )}
        </div>
      ) : !session.entries.some((e) => !e.branchId && !e.detached) &&
        session.pendingApprovals.length === 0 &&
        unpersistedChildCompletions.length === 0 ? (
        <div className="tonal-card" style={{ padding: "18px 16px" }}>
          <div className="tonal-card-title">C2C Desktop Session</div>
          <span style={{ fontSize: 13, color: "var(--text-secondary)" }}>
            {messages.remoteEmptyHint(nodeName)}
          </span>
          {session.entries.some((e) => Boolean(e.detached)) && onUndoMainlineReset && (
            <div style={{ marginTop: 10 }}>
              <button
                type="button"
                className="tg-action-btn"
                onClick={onUndoMainlineReset}
              >
                {messages.turnGraphUndoReset}
              </button>
            </div>
          )}
        </div>
      ) : (
        <TranscriptEntryList
          sessionId={session.sessionId}
          sessionKey={`${session.nodeId}:${session.sessionId}`}
          workspacePath={header.workspacePath}
          sessionSettled={isSettledSessionStatus(normalizedStatus)}
          showThoughts={showThoughts}
          entries={session.entries}
          fallbackAgentId={header.agentId}
          fallbackModel={header.currentModelLabel ?? header.currentModelId ?? undefined}
          trackLabel="c2c"
          messages={messages}
          detailController={detailController}
          onOpenFile={onOpenFile}
          imageResolver={imageResolver}
          onOpenLightbox={onOpenLightbox}
          onQuote={onQuote}
          jumpToEntryRequest={jumpToEntryRequest}
          scrollElementRef={scrollElementRef}
          hasMoreBefore={session.hasMoreBefore}
          totalEntryCount={session.totalEntryCount}
          loadingMoreBefore={session.loadingMoreBefore}
          loadMoreError={session.loadMoreError}
          onLoadEarlier={onLoadEarlier}
          sideBranches={session.sideBranches}
          agents={node?.agents}
          nodes={knownNodes}
          streamingBranchIds={streamingBranchIds}
          landingBranchIds={landingBranchIds}
          onOpenChildSession={onOpenChildSession}
          onForkBranch={onForkBranch}
          onLandBranch={onLandBranch}
          onLandBranches={onLandBranches}
          onPruneBranch={onPruneBranch}
          onTogglePinBranch={onTogglePinBranch}
          onCancelBranch={onCancelBranch}
          onInspectBranch={onInspectBranch}
          onReopenBranch={onReopenBranch}
          onOpenTurnGraph={onOpenTurnGraph}
        />
      )}

      {unpersistedChildCompletions.length > 0 && (
        <div
          className="transient-child-completions"
          data-testid="transient-child-completions"
        >
          {unpersistedChildCompletions.map((ev) => {
            const synthetic = toTransientChildCompletionEntry(ev);
            return (
              <ChildCompletionCapsule
                key={synthetic.id}
                entry={synthetic}
                nodeNameById={nodeNameById}
                messages={messages}
                source="transient"
                onOpenChildSession={onOpenChildSession}
                onOpenFile={onOpenFile}
                imageResolver={imageResolver}
                onOpenLightbox={onOpenLightbox}
              />
            );
          })}
        </div>
      )}

      <AeroPresence initial={false}>
        {session.pendingApprovals.map((approval) => {
          const branchRecord: SideBranchRecord | undefined = approval.branchId
            ? (session.sideBranches ?? []).find((b) => b.branchId === approval.branchId)
            : undefined;
          const branchLabel = branchRecord
            ? resolveBranchDisplayLabel(
                branchRecord,
                buildAgentNameMap(node?.agents),
                messages,
              )
            : approval.branchId ?? null;
          return (
            <motion.div
              key={approval.approvalId}
              initial={{ opacity: 0, y: 10, scale: 0.985 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -6, scale: 0.98 }}
              transition={AERO_SNAPPY}
            >
              <ApprovalCard
                approval={approval}
                disabled={decidingApprovalIds.has(approval.approvalId)}
                branchLabel={branchLabel}
                workspacePath={header.workspacePath}
                messages={messages}
                approvalDetail={approvalDetailsById?.get(approval.approvalId) ?? null}
                detailController={detailController}
                imageResolver={imageResolver}
                onOpenFile={onOpenFile}
                onOpenLightbox={onOpenLightbox}
                onLoadMoreDetail={onLoadMoreApprovalDetail}
                onDecide={onDecideApproval}
                onInspectBranch={onInspectBranch}
              />
            </motion.div>
          );
        })}
      </AeroPresence>

      {session.error?.message && (
        <div className="error-callout">
          <div>
            <div>{session.error.message}</div>
            {session.error.fixHint && (
              <div style={{ fontSize: 11.5, opacity: 0.85, marginTop: 3 }}>
                {session.error.fixHint}
              </div>
            )}
          </div>
        </div>
      )}
    </>
  );
}
