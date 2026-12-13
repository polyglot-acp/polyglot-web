import { useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  ChevronRight,
  Clock,
  FileCode2,
  GitBranch,
  Monitor,
  ShieldAlert,
  Sparkles,
  Terminal,
  Wrench,
} from "lucide-react";

import type { HubSocketStatus } from "../api/hubSocket";
import type {
  ApprovalOutcome,
  HubNodeInfo,
  LocalShellEntry,
  RemoteApprovalRequest,
  RemoteSessionState,
  ThoughtEntry,
  ToolCallContent,
  ToolCallEntry,
  TranscriptEntry,
} from "../api/types";
import type { Messages } from "../i18n/messages";
import { MarkdownView } from "./MarkdownView";

export interface RemoteTranscriptViewProps {
  session: RemoteSessionState;
  node: HubNodeInfo | null;
  wsStatus: HubSocketStatus;
  demoMode: boolean;
  decidingApprovalIds: ReadonlySet<string>;
  messages: Messages;
  onDecideApproval: (approval: RemoteApprovalRequest, outcome: ApprovalOutcome) => void;
}

function formatDurationMs(ms?: number | null): string | null {
  if (typeof ms !== "number" || ms < 0) return null;
  if (ms < 1000) return `${ms}ms`;
  return `${(ms / 1000).toFixed(1)}s`;
}

function computeThoughtDuration(entry: ThoughtEntry): string | null {
  if (!entry.startedAt || !entry.completedAt) return null;
  const start = Date.parse(entry.startedAt);
  const end = Date.parse(entry.completedAt);
  if (Number.isNaN(start) || Number.isNaN(end) || end < start) return null;
  return formatDurationMs(end - start);
}

function pathBasename(path?: string | null): string {
  if (!path) return "";
  const parts = path.replaceAll("\\", "/").split("/").filter(Boolean);
  return parts[parts.length - 1] ?? path;
}

function formatContentValue(content: Record<string, unknown>): string {
  if (typeof content.text === "string") return content.text;
  try {
    return JSON.stringify(content, null, 2);
  } catch {
    return String(content);
  }
}

function ToolCallContentView({ item }: { item: ToolCallContent }) {
  if (item.type === "terminal") {
    return (
      <div className="remote-tool-subblock">
        {item.command && (
          <div className="remote-tool-subhead">
            <span>$ {item.command}</span>
            {item.exitCode !== null && item.exitCode !== undefined && (
              <span className={`pill mono ${item.exitCode === 0 ? "ok" : "danger"}`}>
                exit {item.exitCode}
              </span>
            )}
          </div>
        )}
        {item.output && <pre className="remote-shell-out">{item.output}</pre>}
      </div>
    );
  }

  if (item.type === "diff") {
    const oldLines = item.oldText ? item.oldText.split("\n").slice(0, 20) : [];
    const newLines = item.newText ? item.newText.split("\n").slice(0, 20) : [];
    return (
      <div className="remote-tool-subblock">
        <div className="remote-tool-subhead">
          <span style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
            <FileCode2 size={12} />
            {item.path}
          </span>
        </div>
        <pre className="remote-diff-preview">
          {oldLines.map((line, i) => (
            <span key={`old-${i}`} className="diff-line-del">
              - {line}
              {"\n"}
            </span>
          ))}
          {newLines.map((line, i) => (
            <span key={`new-${i}`} className="diff-line-add">
              + {line}
              {"\n"}
            </span>
          ))}
        </pre>
      </div>
    );
  }

  return (
    <div className="remote-tool-subblock">
      <pre className="remote-shell-out">{formatContentValue(item.content)}</pre>
    </div>
  );
}

function ToolCallCard({ entry }: { entry: ToolCallEntry }) {
  const status = entry.status || "pending";
  const hasDetails =
    (entry.content && entry.content.length > 0) ||
    Boolean(entry.output) ||
    (entry.diffFiles && entry.diffFiles.length > 0) ||
    entry.rawInput !== undefined ||
    entry.rawOutput !== undefined;

  const statusPillClass =
    status === "completed"
      ? "ok"
      : status === "failed"
        ? "danger"
        : status === "in_progress"
          ? "accent"
          : "";

  return (
    <div className="remote-tool-card">
      <div className="remote-tool-header">
        <span className="remote-tool-title-wrap">
          {status === "completed" ? (
            <CheckCircle2 size={14} className="icon-status-ok" />
          ) : status === "failed" ? (
            <AlertCircle size={14} className="icon-status-danger" />
          ) : status === "in_progress" ? (
            <span className="status-dot accent pulse" />
          ) : (
            <Clock size={13} style={{ color: "var(--text-muted)" }} />
          )}
          <Wrench size={12} style={{ color: "var(--text-muted)", flexShrink: 0 }} />
          <span className="remote-tool-title">{entry.title || entry.toolCallId}</span>
        </span>
        <span className="remote-tool-badges">
          {entry.kind && <span className="pill mono">{entry.kind}</span>}
          <span className={`pill mono ${statusPillClass}`}>{status}</span>
        </span>
      </div>

      {entry.locations && entry.locations.length > 0 && (
        <div className="remote-tool-locations">
          {entry.locations.map((loc, idx) => (
            <span key={`${loc.path}-${idx}`} className="kbd-chip">
              {loc.path}
              {loc.line ? `:${loc.line}` : ""}
            </span>
          ))}
        </div>
      )}

      {hasDetails && (
        <details className="remote-tool-details" open={status === "in_progress" || status === "failed"}>
          <summary className="remote-tool-summary">
            <ChevronRight size={12} className="disclosure-chevron" />
            <span>Details</span>
          </summary>
          <div className="remote-tool-body">
            {entry.content?.map((item, idx) => (
              <ToolCallContentView key={idx} item={item} />
            ))}
            {entry.output && <pre className="remote-shell-out">{entry.output}</pre>}
            {entry.diffFiles && entry.diffFiles.length > 0 && (
              <div className="remote-tool-locations">
                {entry.diffFiles.map((file) => (
                  <span key={file} className="kbd-chip">
                    {file}
                  </span>
                ))}
              </div>
            )}
            {!entry.content?.length && !entry.output && entry.rawOutput !== undefined && (
              <pre className="remote-shell-out">
                {typeof entry.rawOutput === "string"
                  ? entry.rawOutput
                  : JSON.stringify(entry.rawOutput, null, 2)}
              </pre>
            )}
          </div>
        </details>
      )}
    </div>
  );
}

function LocalShellCard({ entry }: { entry: LocalShellEntry }) {
  const dur = formatDurationMs(entry.durationMs);
  const exitOk = entry.exitCode === 0;
  return (
    <div className="remote-shell-card">
      <div className="remote-shell-header">
        <span className="remote-shell-cmd">
          <Terminal size={13} style={{ flexShrink: 0, color: "var(--accent-primary)" }} />
          <span>$ {entry.command}</span>
        </span>
        <span className="remote-tool-badges">
          {entry.workingDirectory && (
            <span className="kbd-chip" title={entry.workingDirectory}>
              {pathBasename(entry.workingDirectory)}
            </span>
          )}
          {entry.isRunning ? (
            <span className="pill accent mono">running</span>
          ) : entry.exitCode !== null && entry.exitCode !== undefined ? (
            <span className={`pill mono ${exitOk ? "ok" : "danger"}`}>
              exit {entry.exitCode}
            </span>
          ) : null}
          {dur && <span className="pill mono">{dur}</span>}
        </span>
      </div>
      {entry.stdout && <pre className="remote-shell-out">{entry.stdout}</pre>}
      {entry.stderr && <pre className="remote-shell-err">{entry.stderr}</pre>}
    </div>
  );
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
              const label = opt.label || opt.name || opt.value || opt.optionId || `Option ${idx + 1}`;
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

function renderEntry(
  entry: TranscriptEntry,
  fallbackAgentId: string | undefined,
  messages: Messages,
) {
  switch (entry.type) {
    case "user_prompt":
      return (
        <div key={entry.id} className="turn-user">
          {(entry.invokedSkillLabel || entry.isSteered || entry.attachments?.length) && (
            <div className="turn-meta" style={{ marginBottom: 6 }}>
              {entry.invokedSkillLabel && (
                <span className="pill accent mono">/{entry.invokedSkillLabel}</span>
              )}
              {entry.isSteered && <span className="pill mono">steered</span>}
              {entry.attachments?.map((att, idx) => (
                <span key={`${att.displayName}-${idx}`} className="kbd-chip">
                  {att.displayName}
                </span>
              ))}
            </div>
          )}
          <div>{entry.text}</div>
        </div>
      );

    case "thought": {
      const duration = computeThoughtDuration(entry);
      const isLive = !entry.completedAt;
      return (
        <details key={entry.id} className="remote-thought-block" open={isLive}>
          <summary className="remote-thought-summary">
            <ChevronRight size={12} className="disclosure-chevron" />
            <Sparkles size={12} style={{ color: "var(--accent-secondary)" }} />
            <span>{isLive ? messages.thinkingLabel : messages.thoughtLabel}</span>
            {duration && <span className="kbd-chip">{duration}</span>}
            {entry.modelLabel && (
              <span className="turn-meta" style={{ marginLeft: "auto" }}>
                {entry.modelLabel}
              </span>
            )}
          </summary>
          <div className="remote-thought-body">{entry.text}</div>
        </details>
      );
    }

    case "tool_call":
      return <ToolCallCard key={entry.id} entry={entry} />;

    case "local_shell":
      return <LocalShellCard key={entry.id} entry={entry} />;

    case "provider_handoff":
      return (
        <div key={entry.id} className="track-divider">
          <span>
            {entry.fromAgentId} → {entry.toAgentName}
            {entry.toModelLabel ? ` · ${entry.toModelLabel}` : ""}
            {entry.summaryNote ? ` · ${entry.summaryNote}` : ""}
          </span>
        </div>
      );

    case "assistant_message": {
      const dur = formatDurationMs(entry.turnDurationMs);
      const tokens = entry.turnUsage?.totalTokens;
      return (
        <div key={entry.id} className="turn-assistant">
          <div className="turn-meta">
            <span>{entry.agentId || fallbackAgentId || "agent"}</span>
            {entry.modelLabel && (
              <>
                <span>·</span>
                <span>{entry.modelLabel}</span>
              </>
            )}
            <span>·</span>
            <span>{entry.isStreaming ? "streaming" : "c2c"}</span>
            {dur && (
              <>
                <span>·</span>
                <span>{dur}</span>
              </>
            )}
            {typeof tokens === "number" && tokens > 0 && (
              <>
                <span>·</span>
                <span>{tokens} tok</span>
              </>
            )}
          </div>
          <MarkdownView
            content={entry.text || " "}
            streaming={Boolean(entry.isStreaming)}
            copyLabel={messages.copyCode}
            copiedLabel={messages.copied}
          />
        </div>
      );
    }
  }
}

export function RemoteTranscriptView({
  session,
  node,
  wsStatus,
  demoMode,
  decidingApprovalIds,
  messages,
  onDecideApproval,
}: RemoteTranscriptViewProps) {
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
        <span className={`pill mono ${statusPillClass}`}>{status}</span>
        <span className="remote-telemetry-right">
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
        session.entries.map((entry) => renderEntry(entry, header.agentId, messages))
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
