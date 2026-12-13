import { useState } from "react";
import {
  AlertCircle,
  Check,
  CheckCircle2,
  ChevronRight,
  Clock,
  Copy,
  FileCode2,
  Sparkles,
  Terminal,
  Wrench,
} from "lucide-react";

import type {
  LocalShellEntry,
  ThoughtEntry,
  ToolCallContent,
  ToolCallEntry,
  TranscriptEntry,
} from "../api/types";
import type { Messages } from "../i18n/messages";
import { MarkdownView, type RemoteImageResolver } from "./MarkdownView";
import { ProviderGlyph } from "./ProviderGlyph";

export interface TranscriptEntryListProps {
  entries: TranscriptEntry[];
  fallbackAgentId?: string;
  fallbackModel?: string;
  trackLabel?: string;
  messages: Messages;
  onOpenFile?: (path: string, line?: number) => void;
  imageResolver?: RemoteImageResolver;
}

export function formatDurationMs(ms?: number | null): string | null {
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

export function pathBasename(path?: string | null): string {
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

function ToolCallContentView({
  item,
  onOpenFile,
}: {
  item: ToolCallContent;
  onOpenFile?: (path: string, line?: number) => void;
}) {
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
          {onOpenFile ? (
            <button
              type="button"
              className="file-link-inline"
              onClick={() => onOpenFile(item.path)}
              title={item.path}
            >
              <FileCode2 size={12} />
              <span>{item.path}</span>
            </button>
          ) : (
            <span style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
              <FileCode2 size={12} />
              {item.path}
            </span>
          )}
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

function ToolCallCard({
  entry,
  onOpenFile,
}: {
  entry: ToolCallEntry;
  onOpenFile?: (path: string, line?: number) => void;
}) {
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
          {entry.locations.map((loc, idx) =>
            onOpenFile ? (
              <button
                key={`${loc.path}-${idx}`}
                type="button"
                className="file-loc-chip"
                title={loc.path}
                onClick={() => onOpenFile(loc.path, loc.line ?? undefined)}
              >
                <FileCode2 size={11} />
                <span>
                  {loc.path}
                  {loc.line ? `:${loc.line}` : ""}
                </span>
              </button>
            ) : (
              <span key={`${loc.path}-${idx}`} className="kbd-chip">
                {loc.path}
                {loc.line ? `:${loc.line}` : ""}
              </span>
            ),
          )}
        </div>
      )}

      {hasDetails && (
        <details
          className="remote-tool-details"
          open={status === "in_progress" || status === "failed"}
        >
          <summary className="remote-tool-summary">
            <ChevronRight size={12} className="disclosure-chevron" />
            <span>Details</span>
          </summary>
          <div className="remote-tool-body">
            {entry.content?.map((item, idx) => (
              <ToolCallContentView key={idx} item={item} onOpenFile={onOpenFile} />
            ))}
            {entry.output && <pre className="remote-shell-out">{entry.output}</pre>}
            {entry.diffFiles && entry.diffFiles.length > 0 && (
              <div className="remote-tool-locations">
                {entry.diffFiles.map((file) =>
                  onOpenFile ? (
                    <button
                      key={file}
                      type="button"
                      className="file-loc-chip"
                      title={file}
                      onClick={() => onOpenFile(file)}
                    >
                      <FileCode2 size={11} />
                      <span>{file}</span>
                    </button>
                  ) : (
                    <span key={file} className="kbd-chip">
                      {file}
                    </span>
                  ),
                )}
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

function CopyMessageButton({
  text,
  copyLabel,
  copiedLabel,
}: {
  text: string;
  copyLabel: string;
  copiedLabel: string;
}) {
  const [copied, setCopied] = useState(false);

  async function handleCopy() {
    if (!text.trim()) return;
    try {
      await navigator.clipboard?.writeText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1400);
    } catch {
      // ignore clipboard errors in restricted contexts
    }
  }

  return (
    <button
      type="button"
      className={`turn-copy-btn ${copied ? "copied" : ""}`}
      title={copied ? copiedLabel : copyLabel}
      aria-label={copied ? copiedLabel : copyLabel}
      onClick={() => void handleCopy()}
    >
      {copied ? <Check size={11.5} className="icon-status-ok" /> : <Copy size={11.5} />}
    </button>
  );
}

/**
 * Unified canonical renderer for all 6 hub-protocol-v1.schema.json TranscriptEntry
 * variants, shared identically by Core C2C Desktop sessions and ext/chat Cloud sessions.
 */
export function TranscriptEntryList({
  entries,
  fallbackAgentId,
  fallbackModel,
  trackLabel = "c2c",
  messages,
  onOpenFile,
  imageResolver,
}: TranscriptEntryListProps) {
  return (
    <>
      {entries.map((entry) => {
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
                  {(entry.modelLabel || entry.modelId) && (
                    <span className="turn-meta" style={{ marginLeft: "auto" }}>
                      {entry.modelLabel || entry.modelId}
                    </span>
                  )}
                </summary>
                <div className="remote-thought-body">{entry.text}</div>
              </details>
            );
          }

          case "tool_call":
            return <ToolCallCard key={entry.id} entry={entry} onOpenFile={onOpenFile} />;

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
            const agentDisplay = entry.agentId || fallbackAgentId || "agent";
            const modelDisplay = entry.modelLabel || entry.modelId || fallbackModel;
            return (
              <div key={entry.id} className="turn-assistant">
                <div className="turn-meta">
                  <ProviderGlyph agentId={agentDisplay} size={11.5} branded />
                  <span>{agentDisplay}</span>
                  {modelDisplay && (
                    <>
                      <span>·</span>
                      <span>{modelDisplay}</span>
                    </>
                  )}
                  <span>·</span>
                  <span>{entry.isStreaming ? "streaming" : trackLabel}</span>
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
                  {!entry.isStreaming && entry.text?.trim() && (
                    <CopyMessageButton
                      text={entry.text}
                      copyLabel={messages.copyMessage}
                      copiedLabel={messages.copied}
                    />
                  )}
                </div>
                <MarkdownView
                  content={entry.text || " "}
                  streaming={Boolean(entry.isStreaming)}
                  copyLabel={messages.copyCode}
                  copiedLabel={messages.copied}
                  imageLabels={{
                    inspect: messages.inspectImage,
                    notFound: messages.imageNotFound,
                    loading: messages.loadingImage,
                  }}
                  onOpenFile={onOpenFile}
                  imageResolver={imageResolver}
                />
              </div>
            );
          }
        }
      })}
    </>
  );
}
