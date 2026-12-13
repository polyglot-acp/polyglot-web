import { useState } from "react";
import { FileSearch, GitBranch, Monitor, ShieldAlert, Sparkles } from "lucide-react";

import type { HubSocketStatus } from "../api/hubSocket";
import type {
  ApprovalOutcome,
  HubNodeInfo,
  RemoteApprovalRequest,
  RemoteSessionState,
} from "../api/types";
import type { Messages } from "../i18n/messages";
import { TranscriptEntryList, pathBasename } from "../ui/TranscriptEntryList";

export interface RemoteTranscriptViewProps {
  session: RemoteSessionState;
  node: HubNodeInfo | null;
  wsStatus: HubSocketStatus;
  demoMode: boolean;
  decidingApprovalIds: ReadonlySet<string>;
  messages: Messages;
  onDecideApproval: (approval: RemoteApprovalRequest, outcome: ApprovalOutcome) => void;
  onOpenFile?: (path: string, line?: number) => void;
}

function ApprovalCard({
  approval,
  disabled,
  messages,
  onDecide,
}: {
  approval: RemoteApprovalRequest;
  disabled: boolean;
  messages: Messages;
  onDecide: (approval: RemoteApprovalRequest, outcome: ApprovalOutcome) => void;
}) {
  const [answerText, setAnswerText] = useState("");

  if (approval.kind === "question" || (!approval.permission && approval.question)) {
    const q = approval.question;
    const primaryItem = q?.questions?.[0];
    const title = q?.title || primaryItem?.header || messages.approvalRequired;
    const promptText = q?.prompt || q?.message || primaryItem?.question || "";
    const options = q?.options ?? primaryItem?.options ?? [];

    return (
      <div className="remote-approval-card" data-approval-id={approval.approvalId}>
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
    return (
      <div className="remote-approval-card" data-approval-id={approval.approvalId}>
        <div className="remote-approval-header">
          <span className="remote-approval-title">
            <ShieldAlert size={15} style={{ color: "var(--accent-primary)", flexShrink: 0 }} />
            <span>
              {messages.approvalRequired} · {dispatch.targetSessionTitle}
            </span>
          </span>
          <span className="pill accent mono">cross-session</span>
        </div>
        <pre className="remote-command-preview">{dispatch.prompt}</pre>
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
  const hasRejectOption = options.some(
    (o) => o.kind.startsWith("reject") || o.kind === "cancel" || o.kind === "deny",
  );
  const title = perm?.title || perm?.toolName || messages.approvalRequired;

  return (
    <div className="remote-approval-card" data-approval-id={approval.approvalId}>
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

      <div className="remote-approval-actions">
        {options.map((opt) => {
          const isAllow = opt.kind.startsWith("allow");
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
  wsStatus,
  demoMode,
  decidingApprovalIds,
  messages,
  onDecideApproval,
  onOpenFile,
}: RemoteTranscriptViewProps) {
  const [quickOpenVisible, setQuickOpenVisible] = useState(false);
  const [quickPath, setQuickPath] = useState("");

  const { header } = session;
  const nodeName = node?.name || session.nodeId;
  const workspaceLabel = header.worktreeBranch || pathBasename(header.workspacePath);
  const status = header.status || "idle";
  const statusPillClass =
    status === "running" || status === "connecting"
      ? "accent"
      : status === "needs_permission" || status === "needsPermission" || status === "error"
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
      <div className="remote-telemetry-bar">
        <span className="pill mono">
          <Monitor size={11} />
          {nodeName}
        </span>
        {workspaceLabel && (
          <span className="pill mono" title={header.workspacePath}>
            <GitBranch size={11} />
            {workspaceLabel}
          </span>
        )}
        {header.agentId && <span className="pill mono">{header.agentId}</span>}
        {(header.currentModelLabel || header.currentModelId) && (
          <span className="pill mono">{header.currentModelLabel ?? header.currentModelId}</span>
        )}
        {header.currentThoughtLevelLabel && (
          <span className="pill mono" title={messages.reasoningEffortLabel}>
            <Sparkles size={10} />
            {header.currentThoughtLevelLabel}
          </span>
        )}
        <span className={`pill mono ${statusPillClass}`}>{status}</span>
        <span className="remote-telemetry-right">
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
          <span>seq #{session.seq}</span>
          <span>·</span>
          <span className={`ws-link-label ${demoMode || wsStatus === "connected" ? "ok" : ""}`}>
            {demoMode
              ? messages.demoModeBadge
              : wsStatus === "connected"
                ? messages.wsLive
                : wsStatus === "reconnecting"
                  ? messages.wsReconnecting
                  : messages.wsOffline}
          </span>
        </span>
      </div>

      {quickOpenVisible && onOpenFile && (
        <form className="quick-file-bar" onSubmit={handleQuickOpenSubmit}>
          <FileSearch size={13} style={{ color: "var(--text-muted)", flexShrink: 0 }} />
          <input
            type="text"
            className="quick-file-input"
            value={quickPath}
            onChange={(e) => setQuickPath(e.target.value)}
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
            <span>{messages.syncingRemoteSession}</span>
          </span>
        </div>
      ) : session.entries.length === 0 && session.pendingApprovals.length === 0 ? (
        <div className="tonal-card" style={{ padding: "18px 16px" }}>
          <div className="tonal-card-title">C2C Desktop Session</div>
          <span style={{ fontSize: 13, color: "var(--text-secondary)" }}>
            {messages.remoteEmptyHint(nodeName)}
          </span>
        </div>
      ) : (
        <TranscriptEntryList
          entries={session.entries}
          fallbackAgentId={header.agentId}
          fallbackModel={header.currentModelLabel ?? header.currentModelId ?? undefined}
          trackLabel="c2c"
          messages={messages}
          onOpenFile={onOpenFile}
        />
      )}

      {session.pendingApprovals.map((approval) => (
        <ApprovalCard
          key={approval.approvalId}
          approval={approval}
          disabled={decidingApprovalIds.has(approval.approvalId)}
          messages={messages}
          onDecide={onDecideApproval}
        />
      ))}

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
