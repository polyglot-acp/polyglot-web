import { useEffect, useMemo, useState } from "react";
import Anser from "anser";
import {
  ArrowUpRight,
  Ban,
  Check,
  CheckCircle2,
  ChevronRight,
  Copy,
  FileCode2,
  GitBranch,
  Quote,
  Sparkles,
  Terminal,
  XCircle,
} from "lucide-react";

import type {
  ChildCompletionEntry,
  ComposerAttachment,
  LocalShellEntry,
  ThoughtEntry,
  ToolCallContent,
  ToolCallEntry,
} from "../api/types";
import type { Messages } from "../i18n/messages";
import {
  describeBranchMcpTool,
  resolveAgentDisplayName,
} from "./branchHelpers";
import { MarkdownView, type RemoteImageResolver } from "./MarkdownView";
import { ProviderGlyph } from "./ProviderGlyph";
import {
  AUTO_COLLAPSE_TOOL_RUN_THRESHOLD,
  buildDiffHunkPreview,
  computeToolDiffStats,
  formatToolKindLabel,
  formatToolTitle,
  hasExpandableToolDetails,
  hasLiveToolOutput,
  normalizePathSlashes,
  summarizeToolRun,
  titleContainsLocation,
  toDisplayRelativePath,
  toolKindTone,
  type TraceItem,
  type TranscriptBlock,
} from "./transcriptBlocks";

const MAX_QUOTE_EXCERPT_CHARS = 48;

export function buildQuoteAttachment(params: {
  sessionId?: string;
  sourceEntryId: string;
  sourceEntryIds?: string[];
  turnIndex?: number;
  endTurnIndex?: number;
  agentId?: string;
  quotedText: string;
  comment?: string;
  messages: Messages;
}): ComposerAttachment {
  const normalizedText = params.quotedText.trim();
  const compact = normalizedText.replace(/\s+/g, " ");
  const excerpt =
    compact.length > MAX_QUOTE_EXCERPT_CHARS
      ? `${compact.slice(0, MAX_QUOTE_EXCERPT_CHARS - 1)}…`
      : compact;
  const turnLabel =
    params.turnIndex && params.turnIndex > 0
      ? params.messages.quoteTurnLabel(params.turnIndex, params.endTurnIndex)
      : params.messages.quoteMessage;
  const displayName = excerpt ? `${turnLabel}: ${excerpt}` : turnLabel;
  const trimmedComment = params.comment?.trim();
  return {
    id: `quote-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    kind: "quote",
    displayName,
    ...(params.sessionId ? { sourceSessionId: params.sessionId } : {}),
    sourceEntryId: params.sourceEntryId,
    ...(params.sourceEntryIds && params.sourceEntryIds.length > 1
      ? { sourceEntryIds: params.sourceEntryIds }
      : {}),
    ...(params.turnIndex && params.turnIndex > 0 ? { turnIndex: params.turnIndex } : {}),
    ...(params.endTurnIndex && params.turnIndex && params.endTurnIndex > params.turnIndex
      ? { endTurnIndex: params.endTurnIndex }
      : {}),
    ...(params.agentId ? { agentId: params.agentId } : {}),
    quotedText: normalizedText,
    ...(trimmedComment ? { comment: trimmedComment } : {}),
  };
}

export function formatDurationMs(ms?: number | null): string | null {
  if (typeof ms !== "number" || ms < 0) return null;
  if (ms < 1000) return `${ms}ms`;
  return `${(ms / 1000).toFixed(1)}s`;
}

export function computeThoughtDuration(entry: ThoughtEntry): string | null {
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

function formatUnknownPayload(value: unknown): string {
  if (typeof value === "string") return value;
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

export function AnsiOutput({ text, className }: { text: string; className: string }) {
  const hasAnsi = text.includes("\u001b[") || text.includes("\x1b[");
  const spans = useMemo(() => {
    if (!hasAnsi) return null;
    return Anser.ansiToJson(text, { use_classes: false });
  }, [hasAnsi, text]);

  if (!spans) {
    return <pre className={className}>{text}</pre>;
  }

  return (
    <pre className={className}>
      {spans.map((chunk, idx) => {
        const style: React.CSSProperties = {};
        if (chunk.fg) style.color = `rgb(${chunk.fg})`;
        if (chunk.bg) style.backgroundColor = `rgb(${chunk.bg})`;
        if (chunk.decorations?.includes("bold")) style.fontWeight = 600;
        if (chunk.decorations?.includes("italic")) style.fontStyle = "italic";
        if (chunk.decorations?.includes("underline")) style.textDecoration = "underline";
        if (chunk.decorations?.includes("dim")) style.opacity = 0.72;
        return (
          <span key={idx} style={style}>
            {chunk.content}
          </span>
        );
      })}
    </pre>
  );
}

export function CopyOutputButton({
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
      className={`trace-copy-btn ${copied ? "copied" : ""}`}
      title={copied ? copiedLabel : copyLabel}
      aria-label={copied ? copiedLabel : copyLabel}
      onClick={() => void handleCopy()}
    >
      {copied ? <Check size={11} className="icon-status-ok" /> : <Copy size={11} />}
    </button>
  );
}

export function CopyMessageButton({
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
      // ignore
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

function ToolCallContentView({
  item,
  workspacePath,
  messages,
  onOpenFile,
}: {
  item: ToolCallContent;
  workspacePath?: string;
  messages: Messages;
  onOpenFile?: (path: string, line?: number) => void;
}) {
  if (item.type === "terminal") {
    return (
      <div className="trace-subblock">
        {item.command && (
          <div className="trace-subhead">
            <span className="trace-subhead-cmd">$ {item.command}</span>
            <span className="trace-subhead-right">
              {item.exitCode !== null && item.exitCode !== undefined && (
                <span className={`trace-micro-pill ${item.exitCode === 0 ? "ok" : "danger"}`}>
                  exit {item.exitCode}
                </span>
              )}
              {item.output && (
                <CopyOutputButton
                  text={item.output}
                  copyLabel={messages.copyCode}
                  copiedLabel={messages.copied}
                />
              )}
            </span>
          </div>
        )}
        {item.output && <AnsiOutput text={item.output} className="trace-code-out" />}
      </div>
    );
  }

  if (item.type === "diff") {
    const hunk = buildDiffHunkPreview(item.oldText, item.newText);
    const displayPath = toDisplayRelativePath(item.path, workspacePath);
    return (
      <div className="trace-subblock">
        <div className="trace-subhead">
          {onOpenFile ? (
            <button
              type="button"
              className="file-link-inline"
              onClick={() => onOpenFile(item.path)}
              title={item.path}
            >
              <FileCode2 size={11.5} />
              <span>{displayPath}</span>
            </button>
          ) : (
            <span className="trace-subhead-file" title={item.path}>
              <FileCode2 size={11.5} />
              <span>{displayPath}</span>
            </span>
          )}
          <span className="trace-subhead-right">
            {hunk.added > 0 && <span className="delta-add">+{hunk.added}</span>}
            {hunk.removed > 0 && <span className="delta-del">-{hunk.removed}</span>}
          </span>
        </div>
        {hunk.lines.length > 0 && (
          <pre className="trace-diff-preview">
            {hunk.lines.map((line, i) => (
              <span
                key={i}
                className={
                  line.kind === "add"
                    ? "diff-line-add"
                    : line.kind === "del"
                      ? "diff-line-del"
                      : "diff-line-ctx"
                }
              >
                {line.kind === "add" ? "+ " : line.kind === "del" ? "- " : "  "}
                {line.text}
                {"\n"}
              </span>
            ))}
            {hunk.truncated && (
              <span className="diff-line-note">… {messages.toolDiffTruncated}</span>
            )}
          </pre>
        )}
      </div>
    );
  }

  const formatted = formatContentValue(item.content);
  return (
    <div className="trace-subblock">
      <div className="trace-subblock-float-copy">
        <CopyOutputButton
          text={formatted}
          copyLabel={messages.copyCode}
          copiedLabel={messages.copied}
        />
      </div>
      <AnsiOutput text={formatted} className="trace-code-out" />
    </div>
  );
}

export function TraceThoughtRow({
  entry,
  turnIndex,
  agentId,
  highlighted = false,
  messages,
  onOpenFile,
  imageResolver,
  onOpenLightbox,
}: {
  entry: ThoughtEntry;
  turnIndex: number;
  agentId?: string;
  highlighted?: boolean;
  messages: Messages;
  onOpenFile?: (path: string, line?: number) => void;
  imageResolver?: RemoteImageResolver;
  onOpenLightbox?: (src: string, alt: string, resolvedPath?: string) => void;
}) {
  const isLive = !entry.completedAt;
  const duration = computeThoughtDuration(entry);
  const hasBody = Boolean(entry.text?.trim());
  const [userExpanded, setUserExpanded] = useState<boolean | null>(null);
  const autoExpanded = isLive && hasBody;
  const expanded = hasBody && (userExpanded ?? (autoExpanded || highlighted));
  const modelDisplay = entry.modelLabel || entry.modelId;

  useEffect(() => {
    if (highlighted && hasBody) {
      setUserExpanded(true);
    }
  }, [highlighted, hasBody]);

  return (
    <div
      className={`trace-thought ${isLive ? "is-live" : ""} ${expanded ? "is-expanded" : ""} ${
        highlighted ? "is-quote-highlighted" : ""
      }`}
      data-quote-entry-id={entry.id}
      data-quote-turn={turnIndex}
      data-quote-agent={agentId || "agent"}
    >
      <button
        type="button"
        className="trace-thought-trigger"
        disabled={!hasBody}
        aria-expanded={hasBody ? expanded : undefined}
        onClick={hasBody ? () => setUserExpanded((prev) => !(prev ?? autoExpanded)) : undefined}
      >
        <span className="trace-rail-dot-slot">
          <Sparkles
            size={11.5}
            className={`trace-thought-spark ${isLive ? "pulse" : ""}`}
          />
        </span>
        <span className="trace-thought-label">
          {isLive ? messages.thinkingLabel : messages.thoughtLabel}
        </span>
        {duration && <span className="trace-thought-duration">{duration}</span>}
        {hasBody && <ChevronRight size={11.5} className="trace-row-chevron" />}
        {modelDisplay && <span className="trace-thought-model">{modelDisplay}</span>}
      </button>

      {expanded && (
        <div className="trace-thought-rail">
          <div className="trace-thought-body">
            <MarkdownView
              content={entry.text.trim()}
              streaming={isLive}
              copyLabel={messages.copyCode}
              copiedLabel={messages.copied}
              onOpenFile={onOpenFile}
              imageResolver={imageResolver}
              onOpenLightbox={onOpenLightbox}
            />
          </div>
        </div>
      )}
    </div>
  );
}

// eslint-disable-next-line complexity -- legacy tool-call row (87/30); split in follow-up refactor.
export function CompactToolCallRow({
  entry,
  turnIndex,
  agentId,
  highlighted = false,
  workspacePath,
  sessionSettled = false,
  messages,
  onOpenFile,
  onInspectBranch,
  onOpenTurnGraph,
}: {
  entry: ToolCallEntry;
  turnIndex: number;
  agentId?: string;
  highlighted?: boolean;
  workspacePath?: string;
  sessionSettled?: boolean;
  messages: Messages;
  onOpenFile?: (path: string, line?: number) => void;
  onInspectBranch?: (branchId: string) => void;
  onOpenTurnGraph?: (sessionId?: string, branchId?: string) => void;
}) {
  const rawStatus = entry.status || "pending";
  const status =
    sessionSettled && (rawStatus === "in_progress" || rawStatus === "pending")
      ? "completed"
      : rawStatus;
  const statusClass =
    status === "completed"
      ? "completed"
      : status === "failed"
        ? "failed"
        : status === "in_progress"
          ? "in-progress"
          : "pending";

  const kindLabel = formatToolKindLabel(entry.kind);
  const kindTone = toolKindTone(entry.kind);
  const branchMcp = useMemo(
    () => describeBranchMcpTool(entry, messages),
    [entry, messages],
  );
  const displayTitle = branchMcp
    ? branchMcp.summary
    : formatToolTitle(entry, workspacePath);
  const diffStats = useMemo(() => computeToolDiffStats(entry), [entry]);

  const primaryLocation = entry.locations?.[0] ?? null;
  const hasQuickLocation = Boolean(primaryLocation && onOpenFile);
  const showQuickLocationLabel =
    primaryLocation !== null &&
    !titleContainsLocation(displayTitle, primaryLocation, workspacePath);
  const quickLocationDisplay = primaryLocation
    ? `${pathBasename(toDisplayRelativePath(primaryLocation.path, workspacePath))}${
        primaryLocation.line ? `:${primaryLocation.line}` : ""
      }`
    : "";
  const quickLocationAria = primaryLocation
    ? `${primaryLocation.path}${primaryLocation.line ? `:${primaryLocation.line}` : ""}`
    : "";

  const expandable =
    hasExpandableToolDetails(entry) ||
    Boolean(entry.locations && entry.locations.length > 0 && !hasQuickLocation);

  const [userExpanded, setUserExpanded] = useState<boolean | null>(null);
  const autoExpanded =
    expandable &&
    (status === "failed" || (status === "in_progress" && hasLiveToolOutput(entry)));
  const expanded = expandable && (userExpanded ?? (autoExpanded || highlighted));

  useEffect(() => {
    if (highlighted && expandable) {
      setUserExpanded(true);
    }
  }, [highlighted, expandable]);

  const dedupedLocations = useMemo(() => {
    if (!entry.locations?.length) return [];
    const diffPaths = new Set(
      (entry.content ?? [])
        .filter((c): c is Extract<ToolCallContent, { type: "diff" }> => c.type === "diff")
        .map((c) => normalizePathSlashes(c.path).toLowerCase()),
    );
    return entry.locations.filter(
      (loc) => !diffPaths.has(normalizePathSlashes(loc.path).toLowerCase()),
    );
  }, [entry.content, entry.locations]);

  const hasContentOrOutput =
    Boolean(entry.content && entry.content.length > 0) ||
    Boolean(entry.output && entry.output.trim().length > 0) ||
    Boolean(entry.diffFiles && entry.diffFiles.length > 0) ||
    entry.rawOutput !== undefined;

  const showLocationsInRail =
    dedupedLocations.length > 1 ||
    (dedupedLocations.length === 1 && (!hasQuickLocation || !hasContentOrOutput));

  const fallbackRawText =
    !entry.content?.length && !entry.output?.trim()
      ? entry.rawOutput !== undefined
        ? formatUnknownPayload(entry.rawOutput)
        : entry.rawInput !== undefined
          ? formatUnknownPayload(entry.rawInput)
          : null
      : null;

  // #11: Accurate target branch/session routing for polyglot_branch_peek & return
  const peekTargetBranchId = branchMcp
    ? branchMcp.readBranchId ?? branchMcp.branchId
    : undefined;
  const peekTargetSessionId = branchMcp?.targetSessionId;
  const canOpenInGraph = Boolean(
    branchMcp &&
      ((branchMcp.kind === "peek" &&
        (peekTargetBranchId || peekTargetSessionId) &&
        (onOpenTurnGraph || (peekTargetBranchId && onInspectBranch))) ||
        (branchMcp.kind === "return" &&
          peekTargetBranchId &&
          (onInspectBranch || onOpenTurnGraph))),
  );

  return (
    <div
      className={`tool-row is-${statusClass} ${expanded ? "is-expanded" : ""} ${
        highlighted ? "is-quote-highlighted" : ""
      }`}
      data-quote-entry-id={entry.id}
      data-quote-turn={turnIndex}
      data-quote-agent={agentId || "agent"}
    >
      <div className="tool-row-line">
        <button
          type="button"
          className="tool-row-trigger"
          disabled={!expandable}
          aria-expanded={expandable ? expanded : undefined}
          title={entry.title || entry.toolCallId}
          onClick={
            expandable
              ? () => setUserExpanded((prev) => !(prev ?? autoExpanded))
              : undefined
          }
        >
          <span className="trace-rail-dot-slot">
            <span className={`tool-row-dot is-${statusClass}`} />
          </span>

          {branchMcp ? (
            <span className="branch-mcp-badge">
              <GitBranch size={10} />
              <span>{branchMcp.kind}</span>
            </span>
          ) : (
            kindLabel && (
              <span className={`tool-kind-tag tone-${kindTone}`}>{kindLabel}</span>
            )
          )}

          <span className="tool-row-title">{displayTitle}</span>

          {(diffStats.added > 0 || diffStats.removed > 0) && (
            <span className="tool-diff-delta">
              {diffStats.added > 0 && <span className="delta-add">+{diffStats.added}</span>}
              {diffStats.removed > 0 && <span className="delta-del">-{diffStats.removed}</span>}
            </span>
          )}

          {status === "failed" && (
            <span className="tool-status-note is-danger">{messages.toolFailedLabel}</span>
          )}
          {status === "in_progress" && (
            <span className="tool-status-note is-accent">{messages.toolRunningLabel}</span>
          )}

          {expandable && <ChevronRight size={11.5} className="trace-row-chevron" />}
        </button>

        {canOpenInGraph && branchMcp && (
          <button
            type="button"
            className="branch-mcp-jump-btn"
            data-testid={`branch-mcp-jump-${entry.id}`}
            onClick={(e) => {
              e.stopPropagation();
              if (branchMcp.kind === "peek" && onOpenTurnGraph) {
                onOpenTurnGraph(peekTargetSessionId, peekTargetBranchId);
              } else if (peekTargetBranchId && onInspectBranch) {
                onInspectBranch(peekTargetBranchId);
              } else if (onOpenTurnGraph) {
                onOpenTurnGraph(peekTargetSessionId, peekTargetBranchId);
              }
            }}
          >
            {branchMcp.kind === "peek"
              ? messages.branchToolViewInGraph
              : messages.branchProvenanceInspectArrow}
          </button>
        )}

        {primaryLocation && onOpenFile && (
          <button
            type="button"
            className={`tool-quick-file-btn ${showQuickLocationLabel ? "has-label" : ""}`}
            title={`${messages.previewFile}: ${quickLocationAria}`}
            aria-label={quickLocationAria}
            onClick={() =>
              onOpenFile(primaryLocation.path, primaryLocation.line ?? undefined)
            }
          >
            <FileCode2 size={11.5} />
            {showQuickLocationLabel && <span>{quickLocationDisplay}</span>}
          </button>
        )}
      </div>

      {expanded && (
        <div className="tool-row-rail">
          {showLocationsInRail && (
            <div className="trace-loc-list">
              {dedupedLocations.map((loc, idx) => {
                const rel = toDisplayRelativePath(loc.path, workspacePath);
                const full = `${loc.path}${loc.line ? `:${loc.line}` : ""}`;
                const relLabel = `${rel}${loc.line ? `:${loc.line}` : ""}`;
                return onOpenFile ? (
                  <button
                    key={`${loc.path}-${idx}`}
                    type="button"
                    className="trace-loc-chip"
                    title={full}
                    onClick={() => onOpenFile(loc.path, loc.line ?? undefined)}
                  >
                    <FileCode2 size={11} />
                    <span>{relLabel}</span>
                  </button>
                ) : (
                  <span key={`${loc.path}-${idx}`} className="trace-loc-chip is-static" title={full}>
                    <FileCode2 size={11} />
                    <span>{relLabel}</span>
                  </span>
                );
              })}
            </div>
          )}

          {entry.content?.map((item, idx) => (
            <ToolCallContentView
              key={idx}
              item={item}
              workspacePath={workspacePath}
              messages={messages}
              onOpenFile={onOpenFile}
            />
          ))}

          {entry.output && entry.output.trim().length > 0 && (
            <div className="trace-subblock">
              <div className="trace-subblock-float-copy">
                <CopyOutputButton
                  text={entry.output}
                  copyLabel={messages.copyCode}
                  copiedLabel={messages.copied}
                />
              </div>
              <AnsiOutput text={entry.output} className="trace-code-out" />
            </div>
          )}

          {entry.diffFiles && entry.diffFiles.length > 0 && (
            <div className="trace-loc-list">
              {entry.diffFiles.map((file) => {
                const rel = toDisplayRelativePath(file, workspacePath);
                return onOpenFile ? (
                  <button
                    key={file}
                    type="button"
                    className="trace-loc-chip"
                    title={file}
                    onClick={() => onOpenFile(file)}
                  >
                    <FileCode2 size={11} />
                    <span>{rel}</span>
                  </button>
                ) : (
                  <span key={file} className="trace-loc-chip is-static" title={file}>
                    <FileCode2 size={11} />
                    <span>{rel}</span>
                  </span>
                );
              })}
            </div>
          )}

          {fallbackRawText && fallbackRawText.trim().length > 0 && (
            <div className="trace-subblock">
              <div className="trace-subblock-float-copy">
                <CopyOutputButton
                  text={fallbackRawText}
                  copyLabel={messages.copyCode}
                  copiedLabel={messages.copied}
                />
              </div>
              <AnsiOutput text={fallbackRawText} className="trace-code-out" />
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export function ToolRunGroup({
  entries,
  turnByEntryId,
  fallbackAgentId,
  highlightedEntryId,
  workspacePath,
  sessionSettled = false,
  messages,
  onOpenFile,
  onInspectBranch,
  onOpenTurnGraph,
}: {
  entries: ToolCallEntry[];
  turnByEntryId: ReadonlyMap<string, number>;
  fallbackAgentId?: string;
  highlightedEntryId?: string | null;
  workspacePath?: string;
  sessionSettled?: boolean;
  messages: Messages;
  onOpenFile?: (path: string, line?: number) => void;
  onInspectBranch?: (branchId: string) => void;
  onOpenTurnGraph?: (sessionId?: string, branchId?: string) => void;
}) {
  const normalizedEntries = useMemo(
    () =>
      sessionSettled
        ? entries.map((e) =>
            e.status === "in_progress" || e.status === "pending"
              ? { ...e, status: "completed" }
              : e,
          )
        : entries,
    [entries, sessionSettled],
  );
  const summary = useMemo(() => summarizeToolRun(normalizedEntries), [normalizedEntries]);
  const containsHighlighted = Boolean(
    highlightedEntryId && entries.some((e) => e.id === highlightedEntryId),
  );
  const shouldShowSummaryBar = entries.length >= AUTO_COLLAPSE_TOOL_RUN_THRESHOLD;
  const autoExpanded = !shouldShowSummaryBar || summary.hasActiveOrFailed || containsHighlighted;
  const [userExpanded, setUserExpanded] = useState<boolean | null>(null);
  const expanded = shouldShowSummaryBar ? (userExpanded ?? autoExpanded) : true;

  useEffect(() => {
    if (containsHighlighted && shouldShowSummaryBar) {
      setUserExpanded(true);
    }
  }, [containsHighlighted, shouldShowSummaryBar]);

  if (!shouldShowSummaryBar) {
    return (
      <div className={`tool-run-stack ${entries.length > 1 ? "is-multi" : ""}`}>
        {entries.map((entry) => (
          <CompactToolCallRow
            key={entry.id}
            entry={entry}
            turnIndex={turnByEntryId.get(entry.id) ?? 1}
            agentId={fallbackAgentId}
            highlighted={highlightedEntryId === entry.id}
            workspacePath={workspacePath}
            sessionSettled={sessionSettled}
            messages={messages}
            onOpenFile={onOpenFile}
            onInspectBranch={onInspectBranch}
            onOpenTurnGraph={onOpenTurnGraph}
          />
        ))}
      </div>
    );
  }

  const dotClass =
    summary.failed > 0
      ? "failed"
      : summary.running > 0
        ? "in-progress"
        : "completed";

  const breakdown = summary.kindCounts
    .slice(0, 3)
    .map((k) => `${k.count} ${k.kind}`)
    .join(" · ");

  return (
    <div className={`tool-run-group ${expanded ? "is-expanded" : ""}`}>
      <button
        type="button"
        className="tool-run-summary-trigger"
        aria-expanded={expanded}
        onClick={() => setUserExpanded((prev) => !(prev ?? autoExpanded))}
      >
        <span className="trace-rail-dot-slot">
          <span className={`tool-row-dot is-${dotClass}`} />
        </span>
        <span className="tool-run-summary-label">
          {messages.toolStepsSummary(summary.total)}
        </span>
        {breakdown && <span className="tool-run-summary-meta">{breakdown}</span>}
        {(summary.totalAdded > 0 || summary.totalRemoved > 0) && (
          <span className="tool-diff-delta">
            {summary.totalAdded > 0 && (
              <span className="delta-add">+{summary.totalAdded}</span>
            )}
            {summary.totalRemoved > 0 && (
              <span className="delta-del">-{summary.totalRemoved}</span>
            )}
          </span>
        )}
        {summary.failed > 0 && (
          <span className="tool-status-note is-danger">
            {messages.toolFailedCount(summary.failed)}
          </span>
        )}
        {summary.failed === 0 && summary.running > 0 && (
          <span className="tool-status-note is-accent">{messages.toolRunningLabel}</span>
        )}
        <ChevronRight size={11.5} className="trace-row-chevron" />
      </button>

      {expanded && (
        <div className="tool-run-group-rail">
          {entries.map((entry) => (
            <CompactToolCallRow
              key={entry.id}
              entry={entry}
              turnIndex={turnByEntryId.get(entry.id) ?? 1}
              agentId={fallbackAgentId}
              highlighted={highlightedEntryId === entry.id}
              workspacePath={workspacePath}
              sessionSettled={sessionSettled}
              messages={messages}
              onOpenFile={onOpenFile}
              onInspectBranch={onInspectBranch}
              onOpenTurnGraph={onOpenTurnGraph}
            />
          ))}
        </div>
      )}
    </div>
  );
}

export function TraceCluster({
  items,
  turnByEntryId,
  fallbackAgentId,
  highlightedEntryId,
  workspacePath,
  sessionSettled = false,
  compact = false,
  messages,
  onOpenFile,
  imageResolver,
  onOpenLightbox,
  onInspectBranch,
  onOpenTurnGraph,
}: {
  items: TraceItem[];
  turnByEntryId: ReadonlyMap<string, number>;
  fallbackAgentId?: string;
  highlightedEntryId?: string | null;
  workspacePath?: string;
  sessionSettled?: boolean;
  compact?: boolean;
  messages: Messages;
  onOpenFile?: (path: string, line?: number) => void;
  imageResolver?: RemoteImageResolver;
  onOpenLightbox?: (src: string, alt: string, resolvedPath?: string) => void;
  onInspectBranch?: (branchId: string) => void;
  onOpenTurnGraph?: (sessionId?: string, branchId?: string) => void;
}) {
  return (
    <div className={`trace-cluster ${compact ? "is-compact" : ""}`}>
      {items.map((item) =>
        item.kind === "thought" ? (
          <TraceThoughtRow
            key={item.key}
            entry={item.entry}
            turnIndex={turnByEntryId.get(item.entry.id) ?? 1}
            agentId={fallbackAgentId}
            highlighted={highlightedEntryId === item.entry.id}
            messages={messages}
            onOpenFile={onOpenFile}
            imageResolver={imageResolver}
            onOpenLightbox={onOpenLightbox}
          />
        ) : (
          <ToolRunGroup
            key={item.key}
            entries={item.entries}
            turnByEntryId={turnByEntryId}
            fallbackAgentId={fallbackAgentId}
            highlightedEntryId={highlightedEntryId}
            workspacePath={workspacePath}
            sessionSettled={sessionSettled}
            messages={messages}
            onOpenFile={onOpenFile}
            onInspectBranch={onInspectBranch}
            onOpenTurnGraph={onOpenTurnGraph}
          />
        ),
      )}
    </div>
  );
}

export function LocalShellCard({
  entry,
  messages,
}: {
  entry: LocalShellEntry;
  messages: Messages;
}) {
  const dur = formatDurationMs(entry.durationMs);
  const exitOk = entry.exitCode === 0;
  const combinedOut = [entry.stdout, entry.stderr].filter(Boolean).join("\n");

  return (
    <div className="remote-shell-card">
      <div className="remote-shell-header">
        <span className="remote-shell-cmd">
          <Terminal size={12.5} style={{ flexShrink: 0, color: "var(--remote-accent)" }} />
          <span>$ {entry.command}</span>
        </span>
        <span className="remote-tool-badges">
          {entry.workingDirectory && (
            <span className="trace-micro-pill" title={entry.workingDirectory}>
              {pathBasename(entry.workingDirectory)}
            </span>
          )}
          {entry.isRunning ? (
            <span className="trace-micro-pill accent">{messages.toolRunningLabel}</span>
          ) : entry.exitCode !== null && entry.exitCode !== undefined ? (
            <span className={`trace-micro-pill ${exitOk ? "ok" : "danger"}`}>
              exit {entry.exitCode}
            </span>
          ) : null}
          {dur && <span className="trace-micro-pill">{dur}</span>}
          {combinedOut && (
            <CopyOutputButton
              text={combinedOut}
              copyLabel={messages.copyCode}
              copiedLabel={messages.copied}
            />
          )}
        </span>
      </div>
      {entry.stdout && <AnsiOutput text={entry.stdout} className="remote-shell-out" />}
      {entry.stderr && <AnsiOutput text={entry.stderr} className="remote-shell-err" />}
    </div>
  );
}

// eslint-disable-next-line complexity -- legacy child completion capsule (31/30); split in follow-up refactor.
export function ChildCompletionCapsule({
  entry,
  nodeNameById,
  messages,
  source = "persisted",
  onOpenChildSession,
  onOpenFile,
  imageResolver,
  onOpenLightbox,
}: {
  entry: ChildCompletionEntry;
  nodeNameById?: ReadonlyMap<string, string>;
  messages: Messages;
  source?: "persisted" | "transient";
  onOpenChildSession?: (nodeId: string, sessionId: string) => void;
  onOpenFile?: (path: string, line?: number) => void;
  imageResolver?: RemoteImageResolver;
  onOpenLightbox?: (src: string, alt: string, resolvedPath?: string) => void;
}) {
  const [expanded, setExpanded] = useState(false);

  const summaryText = entry.summary?.trim() || "";
  const errorText = entry.error?.trim() || "";
  const hasDetails = summaryText.length > 0 || errorText.length > 0;
  const displayTitle = entry.childTitle?.trim() || entry.childSessionId;
  const resolvedNodeName =
    nodeNameById?.get(entry.sourceNodeId)?.trim() || entry.sourceNodeId;

  const statusLabel =
    entry.status === "failed"
      ? messages.childCompletionFailed
      : entry.status === "cancelled"
        ? messages.childCompletionCancelled
        : messages.childCompletionCompleted;

  const StatusIcon =
    entry.status === "failed"
      ? XCircle
      : entry.status === "cancelled"
        ? Ban
        : CheckCircle2;

  const titleTooltip =
    entry.childTitle?.trim() && entry.childTitle.trim() !== entry.childSessionId
      ? `${entry.childTitle.trim()} (${entry.childSessionId})`
      : entry.childSessionId;

  return (
    <div
      className={`child-completion-capsule is-${entry.status}${expanded ? " is-expanded" : ""}`}
      data-testid={`child-completion-${entry.id}`}
      data-child-session-id={entry.childSessionId}
      data-child-completion-status={entry.status}
      data-child-completion-source={source}
    >
      <div className="child-completion-head">
        {hasDetails ? (
          <button
            type="button"
            className="child-completion-trigger"
            aria-expanded={expanded}
            aria-label={
              expanded
                ? messages.childCompletionCollapseDetails
                : messages.childCompletionExpandDetails
            }
            onClick={() => setExpanded((v) => !v)}
          >
            <ChevronRight size={12} className="trace-row-chevron" />
            <StatusIcon
              size={13}
              className={`child-completion-status-icon is-${entry.status}`}
            />
            <span className="child-completion-title" title={titleTooltip}>
              {displayTitle}
            </span>
            <span className={`child-completion-status-pill is-${entry.status}`}>
              {statusLabel}
            </span>
            {resolvedNodeName && (
              <span
                className="child-completion-node-pill mono"
                title={entry.sourceNodeId}
              >
                {resolvedNodeName}
              </span>
            )}
          </button>
        ) : (
          <div className="child-completion-trigger is-static">
            <StatusIcon
              size={13}
              className={`child-completion-status-icon is-${entry.status}`}
            />
            <span className="child-completion-title" title={titleTooltip}>
              {displayTitle}
            </span>
            <span className={`child-completion-status-pill is-${entry.status}`}>
              {statusLabel}
            </span>
            {resolvedNodeName && (
              <span
                className="child-completion-node-pill mono"
                title={entry.sourceNodeId}
              >
                {resolvedNodeName}
              </span>
            )}
          </div>
        )}

        {onOpenChildSession && entry.childSessionId && (
          <button
            type="button"
            className="child-completion-open-btn"
            title={`${messages.childCompletionOpenSession}: ${displayTitle}`}
            aria-label={`${messages.childCompletionOpenSession}: ${displayTitle}`}
            onClick={() =>
              onOpenChildSession(entry.sourceNodeId, entry.childSessionId)
            }
          >
            <span>{messages.childCompletionOpenSession}</span>
            <ArrowUpRight size={11.5} />
          </button>
        )}
      </div>

      {expanded && hasDetails && (
        <div className={`child-completion-details is-${entry.status}`}>
          {errorText && (
            <div className="child-completion-error" role="status">
              <span className="child-completion-detail-label">
                {messages.childCompletionErrorLabel}
              </span>
              <div className="child-completion-error-text">{errorText}</div>
            </div>
          )}
          {summaryText && (
            <div className="child-completion-summary">
              {errorText && (
                <span className="child-completion-detail-label">
                  {messages.childCompletionSummaryLabel}
                </span>
              )}
              <MarkdownView
                content={summaryText}
                copyLabel={messages.copyCode}
                copiedLabel={messages.copied}
                onOpenFile={onOpenFile}
                imageResolver={imageResolver}
                onOpenLightbox={onOpenLightbox}
              />
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * Mainline-parity side-branch transcript renderer (#13):
 * Shared single source of truth used by BOTH `AnchorSideBranchesStrip` (`compact`)
 * and `BranchInspectorDrawer`. Preserves full `TraceCluster` (Kapton star, duration,
 * Markdown thought body, `CompactToolCallRow`, semantic `polyglot_branch_*` chips),
 * `LocalShellCard`, `MarkdownView`, assistant telemetry (model/duration/tokens),
 * and copy/quote controls.
 */
export function BranchThreadBlocksView({
  blocks,
  fallbackAgentId,
  agentNameById,
  nodeNameById,
  sessionId,
  workspacePath,
  sessionSettled = false,
  compact = false,
  messages,
  onOpenChildSession,
  onOpenFile,
  imageResolver,
  onOpenLightbox,
  onQuote,
  onInspectBranch,
  onOpenTurnGraph,
}: {
  blocks: TranscriptBlock[];
  fallbackAgentId: string;
  agentNameById?: ReadonlyMap<string, string>;
  nodeNameById?: ReadonlyMap<string, string>;
  sessionId?: string;
  workspacePath?: string;
  sessionSettled?: boolean;
  compact?: boolean;
  messages: Messages;
  onOpenChildSession?: (nodeId: string, sessionId: string) => void;
  onOpenFile?: (path: string, line?: number) => void;
  imageResolver?: RemoteImageResolver;
  onOpenLightbox?: (src: string, alt: string, resolvedPath?: string) => void;
  onQuote?: (attachment: ComposerAttachment) => void;
  onInspectBranch?: (branchId: string) => void;
  onOpenTurnGraph?: (sessionId?: string, branchId?: string) => void;
}) {
  const emptyTurnMap = useMemo(() => new Map<string, number>(), []);

  return (
    <div className={`branch-thread-blocks ${compact ? "is-compact" : ""}`}>
      {blocks.map((block) => {
        if (block.kind === "trace") {
          return (
            <TraceCluster
              key={block.key}
              items={block.items}
              turnByEntryId={emptyTurnMap}
              fallbackAgentId={fallbackAgentId}
              workspacePath={workspacePath}
              sessionSettled={sessionSettled}
              compact={compact}
              messages={messages}
              onOpenFile={onOpenFile}
              imageResolver={imageResolver}
              onOpenLightbox={onOpenLightbox}
              onInspectBranch={onInspectBranch}
              onOpenTurnGraph={onOpenTurnGraph}
            />
          );
        }

        if (block.kind === "merge_group") {
          return null;
        }

        const entry = block.entry;
        if (entry.type === "user_prompt") {
          return (
            <div key={block.key} className="branch-drawer-user-msg">
              {entry.text}
            </div>
          );
        }
        if (entry.type === "local_shell") {
          return <LocalShellCard key={block.key} entry={entry} messages={messages} />;
        }
        if (entry.type === "child_completion") {
          return (
            <ChildCompletionCapsule
              key={block.key}
              entry={entry}
              nodeNameById={nodeNameById}
              messages={messages}
              onOpenChildSession={onOpenChildSession}
              onOpenFile={onOpenFile}
              imageResolver={imageResolver}
              onOpenLightbox={onOpenLightbox}
            />
          );
        }
        if (entry.type === "assistant_message") {
          const agentDisplay = entry.agentId || fallbackAgentId;
          const agentLabel = resolveAgentDisplayName(agentDisplay, agentNameById);
          const modelDisplay = entry.modelLabel || entry.modelId;
          const dur = formatDurationMs(entry.turnDurationMs);
          const tokens = entry.turnUsage?.totalTokens;
          return (
            <div key={block.key} className="branch-drawer-assistant-msg">
              {!compact && (
                <div className="branch-drawer-assistant-head">
                  <ProviderGlyph agentId={agentDisplay} size={13} branded />
                  <span>{agentLabel}</span>
                  {modelDisplay && <span className="tg-tag">{modelDisplay}</span>}
                </div>
              )}
              <MarkdownView
                content={entry.text || " "}
                streaming={Boolean(entry.isStreaming)}
                copyLabel={messages.copyCode}
                copiedLabel={messages.copied}
                onOpenFile={onOpenFile}
                imageResolver={imageResolver}
                onOpenLightbox={onOpenLightbox}
              />
              {!entry.isStreaming && (
                <div className="branch-assistant-telemetry">
                  <div className="branch-assistant-telemetry-meta">
                    {modelDisplay && (
                      <span className="mono">{modelDisplay}</span>
                    )}
                    {dur && (
                      <>
                        {modelDisplay && <span>·</span>}
                        <span className="mono">{dur}</span>
                      </>
                    )}
                    {typeof tokens === "number" && tokens > 0 && (
                      <>
                        {(modelDisplay || dur) && <span>·</span>}
                        <span className="mono">{tokens} tok</span>
                      </>
                    )}
                  </div>
                  {entry.text.trim().length > 0 && (
                    <div className="branch-assistant-telemetry-actions">
                      {onQuote && (
                        <button
                          type="button"
                          className="turn-quote-btn"
                          title={messages.quoteMessage}
                          aria-label={messages.quoteMessage}
                          onClick={() =>
                            onQuote(
                              buildQuoteAttachment({
                                sessionId,
                                sourceEntryId: entry.id,
                                agentId: agentDisplay,
                                quotedText: entry.text,
                                messages,
                              }),
                            )
                          }
                        >
                          <Quote size={11.5} />
                        </button>
                      )}
                      <CopyMessageButton
                        text={entry.text}
                        copyLabel={messages.copyMessage}
                        copiedLabel={messages.copied}
                      />
                    </div>
                  )}
                </div>
              )}
            </div>
          );
        }
        return null;
      })}
    </div>
  );
}
