import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { RefObject } from "react";
import Anser from "anser";
import { useVirtualizer } from "@tanstack/react-virtual";
import {
  Check,
  ChevronRight,
  Copy,
  FileCode2,
  GitBranch,
  GitMerge,
  History,
  Image as ImageIcon,
  Loader2,
  MessageSquarePlus,
  Quote,
  Sparkles,
  Terminal,
} from "lucide-react";

import type {
  ComposerAttachment,
  HubNodeAgent,
  LocalShellEntry,
  PromptAttachmentSummary,
  SideBranchRecord,
  ThoughtEntry,
  ToolCallContent,
  ToolCallEntry,
  TranscriptEntry,
} from "../api/types";
import type { Messages } from "../i18n/messages";
import { AnchorSideBranchesStrip } from "./AnchorSideBranchesStrip";
import {
  buildAgentNameMap,
  describeBranchMcpTool,
  resolveBranchDisplayLabel,
} from "./branchHelpers";
import {
  MarkdownView,
  type InlineImageResult,
  type RemoteImageResolver,
} from "./MarkdownView";
import { ProviderGlyph } from "./ProviderGlyph";
import {
  AUTO_COLLAPSE_TOOL_RUN_THRESHOLD,
  VIRTUALIZE_BLOCK_THRESHOLD,
  buildDiffHunkPreview,
  computeToolDiffStats,
  estimateBlockHeight,
  formatToolKindLabel,
  formatToolTitle,
  groupTranscriptBlocks,
  hasExpandableToolDetails,
  hasLiveToolOutput,
  measureVirtualElement,
  normalizePathSlashes,
  summarizeToolRun,
  titleContainsLocation,
  toDisplayRelativePath,
  toolKindTone,
  type TraceItem,
  type TranscriptBlock,
} from "./transcriptBlocks";

export interface TranscriptEntryListProps {
  entries: TranscriptEntry[];
  sessionId?: string;
  sessionKey?: string;
  workspacePath?: string;
  /**
   * True once the owning session is settled (`idle` or `error`), so stale
   * `in_progress` tool calls left behind by older hosts do not flash as
   * actively running or block auto-folding.
   */
  sessionSettled?: boolean;
  fallbackAgentId?: string;
  fallbackModel?: string;
  trackLabel?: string;
  messages: Messages;
  onOpenFile?: (path: string, line?: number) => void;
  imageResolver?: RemoteImageResolver;
  onOpenLightbox?: (src: string, alt: string, resolvedPath?: string) => void;
  onQuote?: (attachment: ComposerAttachment) => void;
  jumpToEntryRequest?: { entryId: string; nonce: number } | null;
  scrollElementRef?: RefObject<HTMLDivElement | null>;
  hasMoreBefore?: boolean;
  totalEntryCount?: number;
  loadingMoreBefore?: boolean;
  loadMoreError?: string | null;
  onLoadEarlier?: () => void;
  /** Optional ADR 0007 side-branch metadata & inline handlers */
  sideBranches?: SideBranchRecord[];
  agents?: HubNodeAgent[];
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
  /** Test-only escape hatch to exercise virtualization inside jsdom. */
  forceVirtualize?: boolean;
}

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

function formatUnknownPayload(value: unknown): string {
  if (typeof value === "string") return value;
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

function AnsiOutput({ text, className }: { text: string; className: string }) {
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

function CopyOutputButton({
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

function TraceThoughtRow({
  entry,
  turnIndex,
  agentId,
  highlighted = false,
  messages,
}: {
  entry: ThoughtEntry;
  turnIndex: number;
  agentId?: string;
  highlighted?: boolean;
  messages: Messages;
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
          <div className="trace-thought-body">{entry.text.trim()}</div>
        </div>
      )}
    </div>
  );
}

function CompactToolCallRow({
  entry,
  turnIndex,
  agentId,
  highlighted = false,
  workspacePath,
  sessionSettled = false,
  messages,
  onOpenFile,
  onInspectBranch,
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

  // Deduplicate file locations already rendered as inline diff headers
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

          {branchMcp?.branchId && onInspectBranch && (
            <span
              className="branch-provenance-link"
              style={{ fontSize: 11 }}
              onClick={(e) => {
                e.stopPropagation();
                onInspectBranch(branchMcp.branchId!);
              }}
            >
              {messages.branchProvenanceInspect}
            </span>
          )}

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

function ToolRunGroup({
  entries,
  turnByEntryId,
  fallbackAgentId,
  highlightedEntryId,
  workspacePath,
  sessionSettled = false,
  messages,
  onOpenFile,
  onInspectBranch,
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
            />
          ))}
        </div>
      )}
    </div>
  );
}

function TraceCluster({
  items,
  turnByEntryId,
  fallbackAgentId,
  highlightedEntryId,
  workspacePath,
  sessionSettled = false,
  messages,
  onOpenFile,
  onInspectBranch,
}: {
  items: TraceItem[];
  turnByEntryId: ReadonlyMap<string, number>;
  fallbackAgentId?: string;
  highlightedEntryId?: string | null;
  workspacePath?: string;
  sessionSettled?: boolean;
  messages: Messages;
  onOpenFile?: (path: string, line?: number) => void;
  onInspectBranch?: (branchId: string) => void;
}) {
  return (
    <div className="trace-cluster">
      {items.map((item) =>
        item.kind === "thought" ? (
          <TraceThoughtRow
            key={item.key}
            entry={item.entry}
            turnIndex={turnByEntryId.get(item.entry.id) ?? 1}
            agentId={fallbackAgentId}
            highlighted={highlightedEntryId === item.entry.id}
            messages={messages}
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
          />
        ),
      )}
    </div>
  );
}

function LocalShellCard({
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

interface RenderBlockOptions {
  sessionId?: string;
  workspacePath?: string;
  sessionSettled?: boolean;
  fallbackAgentId?: string;
  fallbackModel?: string;
  trackLabel: string;
  messages: Messages;
  turnByEntryId: ReadonlyMap<string, number>;
  highlightedEntryId: string | null;
  allEntries: TranscriptEntry[];
  branchesByAnchor: ReadonlyMap<string, SideBranchRecord[]>;
  branchById: ReadonlyMap<string, SideBranchRecord>;
  branchTurnCountById: ReadonlyMap<string, number>;
  agentNameById: ReadonlyMap<string, string>;
  streamingBranchIds?: ReadonlySet<string>;
  landingBranchIds?: ReadonlySet<string>;
  onJumpToEntry: (entryId: string) => void;
  onOpenFile?: (path: string, line?: number) => void;
  imageResolver?: RemoteImageResolver;
  onOpenLightbox?: (src: string, alt: string, resolvedPath?: string) => void;
  onQuote?: (attachment: ComposerAttachment) => void;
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
}

function UserPromptQuoteCards({
  quotes,
  messages,
  onJumpToEntry,
}: {
  quotes: PromptAttachmentSummary[];
  messages: Messages;
  onJumpToEntry: (entryId: string) => void;
}) {
  if (quotes.length === 0) return null;
  return (
    <div className="prompt-quote-card-list">
      {quotes.map((att, idx) => {
        const excerpt = att.quotedText?.trim() || att.displayName;
        const turnBadge =
          att.turnIndex && att.turnIndex > 0
            ? messages.quoteTurnLabel(att.turnIndex, att.endTurnIndex ?? undefined)
            : null;
        const canJump = Boolean(att.sourceEntryId);
        const body = (
          <>
            <div className="prompt-quote-card-rail" aria-hidden="true" />
            <div className="prompt-quote-card-content">
              <div className="prompt-quote-card-head">
                <Quote size={11.5} className="prompt-quote-card-icon" />
                {turnBadge && <span className="prompt-quote-card-turn">{turnBadge}</span>}
                <span className="prompt-quote-card-excerpt">{excerpt}</span>
              </div>
              {att.comment?.trim() && (
                <div className="prompt-quote-card-comment">{att.comment.trim()}</div>
              )}
            </div>
          </>
        );
        const title = [
          excerpt,
          att.comment?.trim() ? `${messages.quoteComment}: ${att.comment.trim()}` : "",
          canJump ? `(${messages.quoteJumpToSource})` : "",
        ]
          .filter(Boolean)
          .join("\n");
        return canJump ? (
          <button
            key={`${att.sourceEntryId ?? "quote"}-${idx}`}
            type="button"
            className="prompt-quote-card is-clickable"
            title={title}
            onClick={() => onJumpToEntry(att.sourceEntryId!)}
          >
            {body}
          </button>
        ) : (
          <div
            key={`${att.displayName}-${idx}`}
            className="prompt-quote-card"
            title={title}
          >
            {body}
          </div>
        );
      })}
    </div>
  );
}

function UserPromptAttachmentChip({
  att,
  imageResolver,
  onOpenFile,
  onOpenLightbox,
  inspectLabel,
}: {
  att: PromptAttachmentSummary;
  imageResolver?: RemoteImageResolver;
  onOpenFile?: (path: string, line?: number) => void;
  onOpenLightbox?: (src: string, alt: string, resolvedPath?: string) => void;
  inspectLabel: string;
}) {
  const path = att.path?.trim() || "";
  const isPreviewableImage =
    att.kind === "image" &&
    path.length > 0 &&
    Boolean(imageResolver && (onOpenLightbox || onOpenFile));

  const [loaded, setLoaded] = useState<InlineImageResult | null>(() =>
    isPreviewableImage ? (imageResolver?.getCached?.(path) ?? null) : null,
  );
  const [loading, setLoading] = useState(false);

  // Sync synchronously if the cache was seeded (e.g. just-sent Web screenshot)
  // without issuing any network `node.file.read` request on mount.
  const cachedNow = isPreviewableImage ? imageResolver?.getCached?.(path) : undefined;
  const effective = loaded ?? cachedNow ?? null;

  if (!isPreviewableImage) {
    if (att.kind === "quote") {
      const tooltip = [
        att.quotedText || att.displayName,
        att.comment ? `Comment: ${att.comment}` : "",
      ]
        .filter(Boolean)
        .join("\n");
      return (
        <span className="kbd-chip prompt-quote-chip" title={tooltip}>
          <Quote size={11} />
          <span>{att.displayName}</span>
          {att.comment?.trim() && (
            <span className="prompt-quote-chip-comment">{att.comment.trim()}</span>
          )}
        </span>
      );
    }
    return (
      <span className="kbd-chip" title={path || att.displayName}>
        {att.displayName}
      </span>
    );
  }

  const handleClick = async (e: React.MouseEvent<HTMLButtonElement>) => {
    e.preventDefault();
    e.stopPropagation();
    if (effective?.exists && effective.src) {
      if (onOpenLightbox) {
        onOpenLightbox(effective.src, att.displayName, effective.resolvedPath || path);
      } else {
        onOpenFile?.(path);
      }
      return;
    }
    if (loading || !imageResolver) return;
    setLoading(true);
    try {
      const res = await imageResolver.load(path);
      setLoaded(res);
      if (res?.exists && res.src) {
        if (onOpenLightbox) {
          onOpenLightbox(res.src, att.displayName, res.resolvedPath || path);
        } else {
          onOpenFile?.(path);
        }
      } else if (onOpenFile) {
        onOpenFile(path);
      }
    } catch {
      setLoaded({ exists: false, src: null });
    } finally {
      setLoading(false);
    }
  };

  const missing = effective !== null && (!effective.exists || !effective.src);
  return (
    <button
      type="button"
      className={`kbd-chip prompt-image-chip${missing ? " is-missing" : ""}`}
      title={`${inspectLabel}: ${att.displayName}`}
      onClick={(e) => void handleClick(e)}
      disabled={loading}
    >
      {loading ? (
        <Loader2 size={12} className="spin" />
      ) : effective?.exists && effective.src ? (
        <img
          src={effective.src}
          alt={att.displayName}
          className="prompt-image-chip-thumb"
        />
      ) : (
        <ImageIcon size={12} className="prompt-image-chip-icon" />
      )}
      <span className="prompt-image-chip-label">{att.displayName}</span>
      {att.sizeLabel && <span className="prompt-image-chip-size">{att.sizeLabel}</span>}
    </button>
  );
}

function renderTranscriptBlock(block: TranscriptBlock, opts: RenderBlockOptions) {
  const {
    sessionId,
    workspacePath,
    sessionSettled,
    fallbackAgentId,
    fallbackModel,
    trackLabel,
    messages,
    turnByEntryId,
    highlightedEntryId,
    allEntries,
    branchesByAnchor,
    branchById,
    branchTurnCountById,
    agentNameById,
    streamingBranchIds,
    landingBranchIds,
    onJumpToEntry,
    onOpenFile,
    imageResolver,
    onOpenLightbox,
    onQuote,
    onForkBranch,
    onLandBranch,
    onLandBranches,
    onPruneBranch,
    onTogglePinBranch,
    onCancelBranch,
    onInspectBranch,
  } = opts;

  if (block.kind === "trace") {
    return (
      <TraceCluster
        items={block.items}
        turnByEntryId={turnByEntryId}
        fallbackAgentId={fallbackAgentId}
        highlightedEntryId={highlightedEntryId}
        workspacePath={workspacePath}
        sessionSettled={sessionSettled}
        messages={messages}
        onOpenFile={onOpenFile}
        onInspectBranch={onInspectBranch}
      />
    );
  }

  const { entry } = block;
  const turnIndex = turnByEntryId.get(entry.id) ?? 1;
  const isHighlighted = highlightedEntryId === entry.id;
  const attachedBranches = branchesByAnchor.get(entry.id);
  const inlineStrip =
    attachedBranches && attachedBranches.length > 0 && onInspectBranch ? (
      <AnchorSideBranchesStrip
        anchorEntryId={entry.id}
        branches={attachedBranches}
        entries={allEntries}
        agentNameById={agentNameById}
        streamingBranchIds={streamingBranchIds}
        landingBranchIds={landingBranchIds}
        messages={messages}
        onInspectBranch={onInspectBranch}
        onLandBranch={onLandBranch}
        onLandBranches={onLandBranches}
        onPruneBranch={onPruneBranch}
        onTogglePinBranch={onTogglePinBranch}
        onCancelBranch={onCancelBranch}
        onPeekBranch={onInspectBranch}
        onSelectEntry={onJumpToEntry}
        onOpenFile={onOpenFile}
        imageResolver={imageResolver}
        onOpenLightbox={onOpenLightbox}
      />
    ) : null;

  switch (entry.type) {
    case "user_prompt": {
      const quoteAttachments = (entry.attachments ?? []).filter((a) => a.kind === "quote");
      const otherAttachments = (entry.attachments ?? []).filter((a) => a.kind !== "quote");
      return (
        <>
          <div
            className={`turn-user${isHighlighted ? " is-quote-highlighted" : ""}`}
            data-quote-entry-id={entry.id}
            data-quote-turn={turnIndex}
            data-quote-agent="user"
          >
            {(entry.invokedSkillLabel ||
              entry.isSteered ||
              otherAttachments.length > 0 ||
              onForkBranch ||
              (onQuote && entry.text.trim())) && (
              <div className="turn-meta" style={{ marginBottom: 6 }}>
                {entry.invokedSkillLabel && (
                  <span className="pill accent mono">/{entry.invokedSkillLabel}</span>
                )}
                {entry.isSteered && <span className="pill mono">steered</span>}
                {otherAttachments.map((att, idx) => (
                  <UserPromptAttachmentChip
                    key={`${att.displayName}-${att.path ?? idx}-${idx}`}
                    att={att}
                    imageResolver={imageResolver}
                    onOpenFile={onOpenFile}
                    onOpenLightbox={onOpenLightbox}
                    inspectLabel={messages.inspectImage}
                  />
                ))}
                {onQuote && entry.text.trim() && (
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
                          turnIndex,
                          agentId: "user",
                          quotedText: entry.text,
                          messages,
                        }),
                      )
                    }
                  >
                    <Quote size={11.5} />
                  </button>
                )}
                {onForkBranch && (
                  <button
                    type="button"
                    className="turn-quote-btn"
                    title={messages.turnGraphForkTooltip}
                    aria-label={messages.turnGraphForkTooltip}
                    onClick={() => onForkBranch(entry.id)}
                  >
                    <GitBranch size={11.5} />
                  </button>
                )}
              </div>
            )}
            <UserPromptQuoteCards
              quotes={quoteAttachments}
              messages={messages}
              onJumpToEntry={onJumpToEntry}
            />
            {entry.text.trim().length > 0 && <div>{entry.text}</div>}
          </div>
          {inlineStrip}
        </>
      );
    }

    case "local_shell":
      return <LocalShellCard entry={entry} messages={messages} />;

    case "provider_handoff":
      return (
        <div className="track-divider">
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
      const sourceBranch = entry.summaryOfBranchId
        ? branchById.get(entry.summaryOfBranchId)
        : undefined;
      const landedBy = entry.landedBy ?? sourceBranch?.landedBy;
      const provenanceLabel = sourceBranch
        ? resolveBranchDisplayLabel(sourceBranch, agentNameById, messages)
        : entry.summaryOfBranchId
          ? agentNameById.get(agentDisplay) || agentDisplay
          : null;
      const provenanceTurns = entry.summaryOfBranchId
        ? branchTurnCountById.get(entry.summaryOfBranchId) ?? 0
        : 0;

      return (
        <>
          <div
            className={`turn-assistant${isHighlighted ? " is-quote-highlighted" : ""}`}
            data-quote-entry-id={entry.id}
            data-quote-turn={turnIndex}
            data-quote-agent={agentDisplay}
          >
            <div className="turn-meta">
              <ProviderGlyph agentId={agentDisplay} size={11.5} branded />
              <span>{agentNameById.get(agentDisplay) || agentDisplay}</span>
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
                <span className="turn-action-group">
                  {onForkBranch && (
                    <button
                      type="button"
                      className="turn-quote-btn"
                      title={messages.turnGraphForkTooltip}
                      aria-label={messages.turnGraphForkTooltip}
                      onClick={() => onForkBranch(entry.id)}
                    >
                      <GitBranch size={11.5} />
                    </button>
                  )}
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
                            turnIndex,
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
                </span>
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
              onOpenLightbox={onOpenLightbox}
            />
            {entry.summaryOfBranchId && provenanceLabel && (
              <button
                type="button"
                className="branch-provenance-chip"
                data-testid={`branch-provenance-${entry.summaryOfBranchId}`}
                onClick={() => onInspectBranch?.(entry.summaryOfBranchId!)}
              >
                <GitMerge size={11} />
                <ProviderGlyph
                  agentId={sourceBranch?.agentProfileId || agentDisplay}
                  size={11.5}
                  branded
                />
                <span>{messages.branchProvenanceLandedFrom(provenanceLabel)}</span>
                {provenanceTurns > 0 && (
                  <span className="mono" style={{ opacity: 0.78 }}>
                    · {messages.branchProvenanceTurns(provenanceTurns)}
                  </span>
                )}
                {landedBy === "agent" && (
                  <span className="branch-provenance-origin">
                    {messages.branchCardReturnedByAgent}
                  </span>
                )}
                {landedBy === "auto" && (
                  <span className="branch-provenance-origin">
                    {messages.branchCardAutoLanded}
                  </span>
                )}
                {onInspectBranch && (
                  <span className="branch-provenance-link">
                    {messages.branchProvenanceInspect}
                  </span>
                )}
              </button>
            )}
          </div>
          {inlineStrip}
        </>
      );
    }
  }
}

function areTraceItemsEqual(a: TraceItem[], b: TraceItem[]): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    const ai = a[i];
    const bi = b[i];
    if (ai.kind !== bi.kind || ai.key !== bi.key) return false;
    if (ai.kind === "thought" && bi.kind === "thought") {
      if (ai.entry !== bi.entry) return false;
    } else if (ai.kind === "tool_run" && bi.kind === "tool_run") {
      if (ai.entries.length !== bi.entries.length) return false;
      for (let j = 0; j < ai.entries.length; j += 1) {
        if (ai.entries[j] !== bi.entries[j]) return false;
      }
    }
  }
  return true;
}

function areTranscriptBlocksEqual(a: TranscriptBlock, b: TranscriptBlock): boolean {
  if (a === b) return true;
  if (a.kind !== b.kind || a.key !== b.key) return false;
  if (a.kind === "entry" && b.kind === "entry") {
    return a.entry === b.entry;
  }
  if (a.kind === "trace" && b.kind === "trace") {
    return areTraceItemsEqual(a.items, b.items);
  }
  return false;
}

function blockContainsEntryId(block: TranscriptBlock, entryId?: string | null): boolean {
  if (!entryId) return false;
  if (block.kind === "entry") {
    return block.entry.id === entryId;
  }
  for (const item of block.items) {
    if (item.kind === "thought") {
      if (item.entry.id === entryId) return true;
    } else {
      for (const e of item.entries) {
        if (e.id === entryId) return true;
      }
    }
  }
  return false;
}

const MemoTranscriptBlock = memo(
  function MemoTranscriptBlock({
    block,
    opts,
  }: {
    block: TranscriptBlock;
    opts: RenderBlockOptions;
  }) {
    return <>{renderTranscriptBlock(block, opts)}</>;
  },
  (prev, next) =>
    areTranscriptBlocksEqual(prev.block, next.block) &&
    prev.opts.sessionId === next.opts.sessionId &&
    prev.opts.workspacePath === next.opts.workspacePath &&
    prev.opts.sessionSettled === next.opts.sessionSettled &&
    prev.opts.fallbackAgentId === next.opts.fallbackAgentId &&
    prev.opts.fallbackModel === next.opts.fallbackModel &&
    prev.opts.trackLabel === next.opts.trackLabel &&
    prev.opts.messages === next.opts.messages &&
    prev.opts.turnByEntryId === next.opts.turnByEntryId &&
    (prev.opts.highlightedEntryId === next.opts.highlightedEntryId ||
      (!blockContainsEntryId(prev.block, prev.opts.highlightedEntryId) &&
        !blockContainsEntryId(next.block, next.opts.highlightedEntryId))) &&
    prev.opts.onJumpToEntry === next.opts.onJumpToEntry &&
    prev.opts.onOpenFile === next.opts.onOpenFile &&
    prev.opts.imageResolver === next.opts.imageResolver &&
    prev.opts.onOpenLightbox === next.opts.onOpenLightbox &&
    prev.opts.onQuote === next.opts.onQuote &&
    prev.opts.onForkBranch === next.opts.onForkBranch &&
    prev.opts.onInspectBranch === next.opts.onInspectBranch &&
    prev.opts.branchesByAnchor === next.opts.branchesByAnchor &&
    prev.opts.branchById === next.opts.branchById &&
    prev.opts.streamingBranchIds === next.opts.streamingBranchIds &&
    prev.opts.landingBranchIds === next.opts.landingBranchIds &&
    (prev.block.kind !== "entry" ||
      !prev.opts.branchesByAnchor.has(prev.block.entry.id) ||
      prev.opts.allEntries === next.opts.allEntries),
);

const VIRTUAL_BLOCK_GAP_PX = 18;
const AUTO_LOAD_TOP_THRESHOLD_PX = 320;
const AUTO_LOAD_COOLDOWN_MS = 180;

function VirtualizedTranscriptBlocks({
  blocks,
  scrollElementRef,
  hasHeaderOffset,
  renderOpts,
  jumpToBlockIndex,
}: {
  blocks: TranscriptBlock[];
  scrollElementRef: RefObject<HTMLDivElement | null>;
  hasHeaderOffset: boolean;
  renderOpts: RenderBlockOptions;
  jumpToBlockIndex?: { index: number; nonce: number } | null;
}) {
  const listRef = useRef<HTMLDivElement | null>(null);
  const [scrollMargin, setScrollMargin] = useState(0);

  // Measure the virtual list's vertical offset relative to the scroll viewport
  // (accounting for remote telemetry strip, quick-open bar, and load-earlier pill).
  useLayoutEffect(() => {
    const listEl = listRef.current;
    const scrollEl = scrollElementRef.current;
    if (!listEl || !scrollEl) return;

    const updateMargin = () => {
      const next = Math.max(
        0,
        Math.round(
          listEl.getBoundingClientRect().top -
            scrollEl.getBoundingClientRect().top +
            scrollEl.scrollTop,
        ),
      );
      setScrollMargin((prev) => (prev === next ? prev : next));
    };

    updateMargin();
    window.addEventListener("resize", updateMargin);
    return () => window.removeEventListener("resize", updateMargin);
  }, [scrollElementRef, hasHeaderOffset, blocks.length]);

  // Stable block-key extractor whose identity tracks `blocks` so sliding-window
  // snapshots of identical count still invalidate TanStack's measurement layout
  // while preserving measured heights keyed by block ID in `itemSizeCache`.
  const getItemKey = useCallback(
    (index: number) => blocks[index]?.key ?? index,
    [blocks],
  );

  const estimateSize = useCallback(
    (index: number) => estimateBlockHeight(blocks[index]),
    [blocks],
  );

  const virtualizer = useVirtualizer({
    count: blocks.length,
    getScrollElement: () => scrollElementRef.current,
    getItemKey,
    estimateSize,
    measureElement: measureVirtualElement,
    gap: VIRTUAL_BLOCK_GAP_PX,
    scrollMargin,
    overscan: 6,
  });

  // Re-measure cached heights whenever viewport/sidebar resize changes line wrapping.
  useEffect(() => {
    const listEl = listRef.current;
    if (!listEl || typeof ResizeObserver === "undefined") return;
    let lastWidth = Math.round(listEl.getBoundingClientRect().width);
    const ro = new ResizeObserver((entries) => {
      const width = Math.round(
        entries[0]?.borderBoxSize?.[0]?.inlineSize ??
          listEl.getBoundingClientRect().width,
      );
      if (width > 0 && width !== lastWidth) {
        lastWidth = width;
        virtualizer.measure();
      }
    });
    ro.observe(listEl);
    return () => ro.disconnect();
  }, [virtualizer]);

  useEffect(() => {
    if (!jumpToBlockIndex) return;
    if (jumpToBlockIndex.index < 0 || jumpToBlockIndex.index >= blocks.length) return;
    virtualizer.scrollToIndex(jumpToBlockIndex.index, { align: "center" });
  }, [blocks.length, jumpToBlockIndex, virtualizer]);

  const offsetOrigin = virtualizer.options.scrollMargin;

  return (
    <div
      ref={listRef}
      className="transcript-virtual-container"
      style={{
        height: `${virtualizer.getTotalSize()}px`,
        width: "100%",
        position: "relative",
      }}
    >
      {virtualizer.getVirtualItems().map((vItem) => {
        const block = blocks[vItem.index];
        if (!block) return null;
        return (
          <div
            key={vItem.key}
            data-index={vItem.index}
            ref={virtualizer.measureElement}
            style={{
              position: "absolute",
              top: 0,
              left: 0,
              width: "100%",
              transform: `translateY(${vItem.start - offsetOrigin}px)`,
            }}
          >
            <MemoTranscriptBlock block={block} opts={renderOpts} />
          </div>
        );
      })}
    </div>
  );
}

/**
 * Unified canonical renderer for all 6 hub-protocol-v1.schema.json TranscriptEntry
 * variants, shared identically by Core C2C Desktop sessions and ext/chat Cloud sessions.
 *
 * Groups consecutive working-trace entries (`thought` + `tool_call`) into calm,
 * border-diet editorial rails and engages `@tanstack/react-virtual` (with stable
 * block keys, live DOM measurement, and session-scoped isolation) once grouped
 * blocks exceed `VIRTUALIZE_BLOCK_THRESHOLD`.
 */
interface ActiveTextSelectionQuote {
  text: string;
  sourceEntryId: string;
  sourceEntryIds: string[];
  turnIndex: number;
  endTurnIndex?: number;
  agentId?: string;
  top: number;
  left: number;
}

function findQuoteContainer(node: Node | null, root: HTMLElement | null): HTMLElement | null {
  let cur: Node | null = node;
  while (cur && cur !== root) {
    if (cur instanceof HTMLElement && cur.dataset.quoteEntryId) {
      return cur;
    }
    cur = cur.parentNode;
  }
  return null;
}

export function TranscriptEntryList({
  entries,
  sessionId,
  sessionKey,
  workspacePath,
  sessionSettled = false,
  fallbackAgentId,
  fallbackModel,
  trackLabel = "c2c",
  messages,
  onOpenFile,
  imageResolver,
  onOpenLightbox,
  onQuote,
  jumpToEntryRequest,
  scrollElementRef,
  hasMoreBefore = false,
  totalEntryCount,
  loadingMoreBefore = false,
  loadMoreError = null,
  onLoadEarlier,
  sideBranches,
  agents,
  streamingBranchIds,
  landingBranchIds,
  onForkBranch,
  onLandBranch,
  onLandBranches,
  onPruneBranch,
  onTogglePinBranch,
  onCancelBranch,
  onInspectBranch,
  forceVirtualize = false,
}: TranscriptEntryListProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const commentInputRef = useRef<HTMLInputElement | null>(null);
  const [selectionQuote, setSelectionQuote] = useState<ActiveTextSelectionQuote | null>(null);
  const [commentOpen, setCommentOpen] = useState(false);
  const [commentDraft, setCommentDraft] = useState("");
  const [highlightedEntryId, setHighlightedEntryId] = useState<string | null>(null);
  const [jumpToBlockIndex, setJumpToBlockIndex] = useState<{
    index: number;
    nonce: number;
  } | null>(null);
  const highlightTimerRef = useRef<number | null>(null);
  const jumpNonceRef = useRef(0);

  const blocks = useMemo(() => groupTranscriptBlocks(entries), [entries]);
  const blockIndexByEntryId = useMemo(() => {
    const map = new Map<string, number>();
    blocks.forEach((block, idx) => {
      if (block.kind === "entry") {
        map.set(block.entry.id, idx);
      } else {
        for (const item of block.items) {
          if (item.kind === "thought") {
            map.set(item.entry.id, idx);
          } else {
            for (const toolEntry of item.entries) {
              map.set(toolEntry.id, idx);
            }
          }
        }
      }
    });
    return map;
  }, [blocks]);

  const handleJumpToEntry = useCallback(
    (entryId: string) => {
      if (!entryId) return;
      if (highlightTimerRef.current !== null) {
        window.clearTimeout(highlightTimerRef.current);
      }
      setHighlightedEntryId(entryId);
      highlightTimerRef.current = window.setTimeout(() => {
        setHighlightedEntryId((cur) => (cur === entryId ? null : cur));
        highlightTimerRef.current = null;
      }, 2200);

      const blockIdx = blockIndexByEntryId.get(entryId);
      if (typeof blockIdx === "number") {
        jumpNonceRef.current += 1;
        setJumpToBlockIndex({ index: blockIdx, nonce: jumpNonceRef.current });
      }

      window.requestAnimationFrame(() => {
        const root = containerRef.current;
        if (!root) return;
        const escaped =
          typeof CSS !== "undefined" && typeof CSS.escape === "function"
            ? CSS.escape(entryId)
            : entryId.replaceAll('"', '\\"');
        const target = root.querySelector<HTMLElement>(`[data-quote-entry-id="${escaped}"]`);
        if (target && typeof target.scrollIntoView === "function") {
          target.scrollIntoView({ behavior: "smooth", block: "center" });
        }
      });
    },
    [blockIndexByEntryId],
  );

  useEffect(() => {
    return () => {
      if (highlightTimerRef.current !== null) {
        window.clearTimeout(highlightTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!jumpToEntryRequest?.entryId) return;
    handleJumpToEntry(jumpToEntryRequest.entryId);
  }, [handleJumpToEntry, jumpToEntryRequest]);

  const turnByEntryId = useMemo(() => {
    const map = new Map<string, number>();
    let turn = 0;
    for (const entry of entries) {
      if (entry.branchId || entry.detached) continue;
      if (entry.type === "user_prompt") {
        turn += 1;
      }
      map.set(entry.id, Math.max(1, turn));
    }
    return map;
  }, [entries]);

  const agentNameById = useMemo(() => buildAgentNameMap(agents), [agents]);

  const branchesByAnchor = useMemo(() => {
    const map = new Map<string, SideBranchRecord[]>();
    if (!sideBranches?.length) return map;
    for (const branch of sideBranches) {
      if (branch.status === "detached") continue;
      const list = map.get(branch.anchorEntryId) ?? [];
      list.push(branch);
      map.set(branch.anchorEntryId, list);
    }
    return map;
  }, [sideBranches]);

  const branchById = useMemo(() => {
    const map = new Map<string, SideBranchRecord>();
    if (!sideBranches?.length) return map;
    for (const branch of sideBranches) {
      map.set(branch.branchId, branch);
    }
    return map;
  }, [sideBranches]);

  const branchTurnCountById = useMemo(() => {
    const map = new Map<string, number>();
    for (const entry of entries) {
      if (!entry.branchId || entry.detached) continue;
      if (entry.type === "assistant_message") {
        map.set(entry.branchId, (map.get(entry.branchId) ?? 0) + 1);
      }
    }
    return map;
  }, [entries]);

  const dismissSelectionPopover = useCallback(() => {
    setSelectionQuote(null);
    setCommentOpen(false);
    setCommentDraft("");
  }, []);

  const captureCurrentSelection = useCallback(() => {
    if (!onQuote || !containerRef.current) return;
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || sel.rangeCount === 0) {
      if (!commentOpen) dismissSelectionPopover();
      return;
    }
    const text = sel.toString().trim();
    if (!text) {
      if (!commentOpen) dismissSelectionPopover();
      return;
    }
    const range = sel.getRangeAt(0);
    const root = containerRef.current;
    if (!root.contains(range.commonAncestorContainer)) {
      if (!commentOpen) dismissSelectionPopover();
      return;
    }

    const startEl = findQuoteContainer(range.startContainer, root);
    const endEl = findQuoteContainer(range.endContainer, root);
    const matchedNodes: HTMLElement[] = [];
    if (startEl && endEl && startEl === endEl) {
      matchedNodes.push(startEl);
    } else {
      const candidates = root.querySelectorAll<HTMLElement>("[data-quote-entry-id]");
      for (const el of candidates) {
        if (typeof range.intersectsNode === "function" && range.intersectsNode(el)) {
          matchedNodes.push(el);
        }
      }
      if (matchedNodes.length === 0) {
        if (startEl) matchedNodes.push(startEl);
        if (endEl && endEl !== startEl) matchedNodes.push(endEl);
      }
    }
    if (matchedNodes.length === 0) return;

    const entryIds = matchedNodes
      .map((el) => el.dataset.quoteEntryId || "")
      .filter(Boolean);
    if (entryIds.length === 0) return;
    const turns = matchedNodes
      .map((el) => Number.parseInt(el.dataset.quoteTurn || "1", 10))
      .filter((n) => Number.isFinite(n) && n > 0);
    const startTurn = turns.length > 0 ? Math.min(...turns) : 1;
    const maxTurn = turns.length > 0 ? Math.max(...turns) : startTurn;
    const firstAgent = matchedNodes[0].dataset.quoteAgent || undefined;

    const rect = range.getBoundingClientRect();
    const viewportW = typeof window !== "undefined" ? window.innerWidth : 1200;
    const top = Math.max(12, rect.top - 42);
    const left = Math.max(16, Math.min(viewportW - 260, rect.left + rect.width / 2));

    setSelectionQuote({
      text,
      sourceEntryId: entryIds[0],
      sourceEntryIds: entryIds,
      turnIndex: startTurn,
      endTurnIndex: maxTurn > startTurn ? maxTurn : undefined,
      agentId: entryIds.length === 1 ? firstAgent : undefined,
      top,
      left,
    });
    setCommentOpen(false);
    setCommentDraft("");
  }, [commentOpen, dismissSelectionPopover, onQuote]);

  useEffect(() => {
    if (!selectionQuote) return;
    function onDocPointerDown(e: MouseEvent) {
      if (popoverRef.current?.contains(e.target as Node)) return;
      dismissSelectionPopover();
    }
    function onDocKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        dismissSelectionPopover();
      }
    }
    document.addEventListener("mousedown", onDocPointerDown);
    document.addEventListener("keydown", onDocKeyDown);
    return () => {
      document.removeEventListener("mousedown", onDocPointerDown);
      document.removeEventListener("keydown", onDocKeyDown);
    };
  }, [dismissSelectionPopover, selectionQuote]);

  useEffect(() => {
    if (commentOpen) {
      commentInputRef.current?.focus();
    }
  }, [commentOpen]);

  const commitSelectionQuote = useCallback(
    (comment?: string) => {
      if (!selectionQuote || !onQuote) return;
      onQuote(
        buildQuoteAttachment({
          sessionId,
          sourceEntryId: selectionQuote.sourceEntryId,
          sourceEntryIds: selectionQuote.sourceEntryIds,
          turnIndex: selectionQuote.turnIndex,
          endTurnIndex: selectionQuote.endTurnIndex,
          agentId: selectionQuote.agentId,
          quotedText: selectionQuote.text,
          comment,
          messages,
        }),
      );
      window.getSelection()?.removeAllRanges();
      dismissSelectionPopover();
    },
    [dismissSelectionPopover, messages, onQuote, selectionQuote, sessionId],
  );

  const topSentinelRef = useRef<HTMLDivElement | null>(null);
  const prependAnchorRef = useRef<{
    firstEntryId: string | undefined;
    scrollHeight: number;
    scrollTop: number;
  } | null>(null);
  const lastAutoTriggerMsRef = useRef(0);
  const autoLoadArmedRef = useRef(false);

  // Reset auto-load arming when switching sessions so initial scroll-to-bottom
  // settles before the top sentinel begins auto-fetching earlier pages.
  useEffect(() => {
    autoLoadArmedRef.current = false;
    prependAnchorRef.current = null;
    const rafId = window.requestAnimationFrame(() => {
      autoLoadArmedRef.current = true;
    });
    return () => window.cancelAnimationFrame(rafId);
  }, [sessionKey]);

  const triggerLoadEarlier = useCallback(() => {
    if (!hasMoreBefore || loadingMoreBefore || !onLoadEarlier) return;
    const scrollEl = scrollElementRef?.current;
    if (scrollEl) {
      prependAnchorRef.current = {
        firstEntryId: entries[0]?.id,
        scrollHeight: scrollEl.scrollHeight,
        scrollTop: scrollEl.scrollTop,
      };
    }
    lastAutoTriggerMsRef.current = Date.now();
    onLoadEarlier();
  }, [entries, hasMoreBefore, loadingMoreBefore, onLoadEarlier, scrollElementRef]);

  // Preserve reading position across prepended older pages (works for both
  // flat lists and `@tanstack/react-virtual` spacers).
  useLayoutEffect(() => {
    const anchor = prependAnchorRef.current;
    const scrollEl = scrollElementRef?.current;
    if (!anchor || !scrollEl) return;
    const currentFirstId = entries[0]?.id;
    if (currentFirstId && currentFirstId !== anchor.firstEntryId) {
      const delta = scrollEl.scrollHeight - anchor.scrollHeight;
      if (delta > 0) {
        scrollEl.scrollTop = anchor.scrollTop + delta;
      }
      prependAnchorRef.current = null;
    } else if (!loadingMoreBefore) {
      prependAnchorRef.current = null;
    }
  }, [entries, loadingMoreBefore, scrollElementRef]);

  // Seamless scroll-up auto-load via IntersectionObserver + passive scroll fallback.
  useEffect(() => {
    if (!hasMoreBefore || loadingMoreBefore || loadMoreError || !onLoadEarlier) {
      return;
    }
    const scrollEl = scrollElementRef?.current ?? null;
    const sentinel = topSentinelRef.current;

    const maybeAutoTrigger = () => {
      if (!autoLoadArmedRef.current) return;
      if (Date.now() - lastAutoTriggerMsRef.current < AUTO_LOAD_COOLDOWN_MS) return;
      if (scrollEl && scrollEl.scrollHeight > scrollEl.clientHeight) {
        if (scrollEl.scrollTop > AUTO_LOAD_TOP_THRESHOLD_PX) return;
      }
      triggerLoadEarlier();
    };

    const onScroll = () => {
      autoLoadArmedRef.current = true;
      maybeAutoTrigger();
    };
    scrollEl?.addEventListener("scroll", onScroll, { passive: true });

    let observer: IntersectionObserver | null = null;
    if (sentinel && typeof IntersectionObserver !== "undefined") {
      observer = new IntersectionObserver(
        (obsEntries) => {
          if (obsEntries.some((item) => item.isIntersecting)) {
            maybeAutoTrigger();
          }
        },
        {
          root: scrollEl,
          rootMargin: `${AUTO_LOAD_TOP_THRESHOLD_PX}px 0px 0px 0px`,
          threshold: 0,
        },
      );
      observer.observe(sentinel);
    }

    return () => {
      scrollEl?.removeEventListener("scroll", onScroll);
      observer?.disconnect();
    };
  }, [hasMoreBefore, loadMoreError, loadingMoreBefore, onLoadEarlier, scrollElementRef, triggerLoadEarlier]);

  const renderOpts: RenderBlockOptions = useMemo(
    () => ({
      sessionId,
      workspacePath,
      sessionSettled,
      fallbackAgentId,
      fallbackModel,
      trackLabel,
      messages,
      turnByEntryId,
      highlightedEntryId,
      allEntries: entries,
      branchesByAnchor,
      branchById,
      branchTurnCountById,
      agentNameById,
      streamingBranchIds,
      landingBranchIds,
      onJumpToEntry: handleJumpToEntry,
      onOpenFile,
      imageResolver,
      onOpenLightbox,
      onQuote,
      onForkBranch,
      onLandBranch,
      onLandBranches,
      onPruneBranch,
      onTogglePinBranch,
      onCancelBranch,
      onInspectBranch,
    }),
    [
      sessionId,
      workspacePath,
      sessionSettled,
      fallbackAgentId,
      fallbackModel,
      trackLabel,
      messages,
      turnByEntryId,
      highlightedEntryId,
      entries,
      branchesByAnchor,
      branchById,
      branchTurnCountById,
      agentNameById,
      streamingBranchIds,
      landingBranchIds,
      handleJumpToEntry,
      onOpenFile,
      imageResolver,
      onOpenLightbox,
      onQuote,
      onForkBranch,
      onLandBranch,
      onLandBranches,
      onPruneBranch,
      onTogglePinBranch,
      onCancelBranch,
      onInspectBranch,
    ],
  );

  const activeMainlineCount = useMemo(
    () => entries.filter((e) => !e.branchId && !e.detached).length,
    [entries],
  );
  const remainingOlder =
    typeof totalEntryCount === "number" && totalEntryCount > activeMainlineCount
      ? totalEntryCount - activeMainlineCount
      : null;

  const isJsdom =
    typeof navigator !== "undefined" && /jsdom/i.test(navigator.userAgent);
  const shouldVirtualize =
    Boolean(scrollElementRef) &&
    (forceVirtualize || (!isJsdom && blocks.length > VIRTUALIZE_BLOCK_THRESHOLD));

  return (
    <div
      ref={containerRef}
      className="transcript-entry-list-root"
      onMouseUp={onQuote ? captureCurrentSelection : undefined}
      onKeyUp={onQuote ? captureCurrentSelection : undefined}
    >
      {hasMoreBefore && onLoadEarlier && (
        <div ref={topSentinelRef} className="flex justify-center pb-1">
          <button
            type="button"
            className="load-earlier-pill"
            disabled={loadingMoreBefore}
            onClick={() => triggerLoadEarlier()}
          >
            {loadingMoreBefore ? (
              <Loader2 size={12} className="spin-icon" />
            ) : (
              <History size={12} />
            )}
            <span>
              {loadingMoreBefore
                ? "Loading earlier messages…"
                : loadMoreError
                  ? "Failed to load earlier messages · Retry"
                  : remainingOlder !== null
                    ? `Load earlier messages (${remainingOlder} more)`
                    : "Load earlier messages"}
            </span>
          </button>
        </div>
      )}

      {shouldVirtualize && scrollElementRef ? (
        <VirtualizedTranscriptBlocks
          key={sessionKey ?? "default"}
          blocks={blocks}
          scrollElementRef={scrollElementRef}
          hasHeaderOffset={Boolean(hasMoreBefore && onLoadEarlier)}
          renderOpts={renderOpts}
          jumpToBlockIndex={jumpToBlockIndex}
        />
      ) : (
        blocks.map((block) => (
          <div key={block.key}>
            <MemoTranscriptBlock block={block} opts={renderOpts} />
          </div>
        ))
      )}

      {selectionQuote && onQuote && (
        <div
          ref={popoverRef}
          className="transcript-quote-popover"
          role="toolbar"
          aria-label={messages.quoteMessage}
          style={{ top: selectionQuote.top, left: selectionQuote.left }}
          onMouseDown={(e) => {
            if (!(e.target instanceof HTMLInputElement)) {
              e.preventDefault();
            }
          }}
        >
          {!commentOpen ? (
            <>
              <button
                type="button"
                className="transcript-quote-popover-btn"
                onClick={() => commitSelectionQuote()}
              >
                <Quote size={12} />
                <span>{messages.quoteMessage}</span>
              </button>
              <button
                type="button"
                className="transcript-quote-popover-btn"
                onClick={() => setCommentOpen(true)}
              >
                <MessageSquarePlus size={12} />
                <span>{messages.quoteComment}</span>
              </button>
            </>
          ) : (
            <form
              className="transcript-quote-comment-form"
              onSubmit={(e) => {
                e.preventDefault();
                commitSelectionQuote(commentDraft);
              }}
            >
              <input
                ref={commentInputRef}
                type="text"
                className="transcript-quote-comment-input"
                value={commentDraft}
                placeholder={messages.quoteCommentPlaceholder}
                onChange={(e) => setCommentDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Escape") {
                    e.stopPropagation();
                    dismissSelectionPopover();
                  }
                }}
              />
              <button type="submit" className="transcript-quote-popover-btn is-primary">
                {messages.quoteAddAction}
              </button>
            </form>
          )}
        </div>
      )}
    </div>
  );
}
