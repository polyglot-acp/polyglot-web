import { useEffect, useMemo, useState } from "react";
import Anser from "anser";
import {
  AlertTriangle,
  ArrowUpRight,
  Ban,
  Check,
  CheckCircle2,
  ChevronRight,
  Copy,
  FileCode2,
  GitBranch,
  Image as ImageIcon,
  Loader2,
  Quote,
  RefreshCw,
  Sparkles,
  Terminal,
  XCircle,
} from "lucide-react";

import type {
  ChildCompletionEntry,
  ComposerAttachment,
  EntryAssetSource,
  EntryDetailController,
  EntryDetailViewSnapshot,
  LocalShellEntry,
  ReassembledDetailPart,
  ThoughtEntry,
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
  summarizeToolRun,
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
  if (typeof entry.durationMs === "number" && entry.durationMs >= 0) {
    return formatDurationMs(entry.durationMs);
  }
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

function formatDetailText(text: string, encoding?: "json" | "text"): string {
  if (encoding === "json") {
    try {
      return JSON.stringify(JSON.parse(text), null, 2);
    } catch {
      return text;
    }
  }
  return text;
}

function extractAssetRefIds(rawJson: string): string[] {
  if (!rawJson.includes("$polyglotAssetRef")) return [];
  const ids: string[] = [];
  const re = /"\$polyglotAssetRef"\s*:\s*"([^"]+)"/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(rawJson)) !== null) {
    if (match[1] && !ids.includes(match[1])) {
      ids.push(match[1]);
    }
  }
  return ids;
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

function EntryAssetImageView({
  source,
  mimeType,
  byteSize,
  width,
  height,
  loadEntryAssetImage,
  messages,
  onOpenLightbox,
}: {
  source: EntryAssetSource;
  mimeType: string;
  byteSize: number;
  width?: number | null;
  height?: number | null;
  loadEntryAssetImage?: EntryDetailController["loadEntryAssetImage"];
  messages: Messages;
  onOpenLightbox?: (src: string, alt: string, resolvedPath?: string) => void;
}) {
  const [state, setState] = useState<{
    loading: boolean;
    src?: string;
    error?: string;
  }>({ loading: Boolean(loadEntryAssetImage) });

  useEffect(() => {
    if (!loadEntryAssetImage) {
      setState({ loading: false, error: messages.imageNotFound });
      return;
    }
    let cancelled = false;
    setState({ loading: true });
    void loadEntryAssetImage(source)
      .then((res) => {
        if (cancelled) return;
        if (res.ok && res.src) {
          setState({ loading: false, src: res.src });
        } else {
          setState({ loading: false, error: res.error || messages.imageNotFound });
        }
      })
      .catch((err) => {
        if (cancelled) return;
        setState({
          loading: false,
          error: err instanceof Error ? err.message : messages.imageNotFound,
        });
      });
    return () => {
      cancelled = true;
    };
  }, [
    loadEntryAssetImage,
    messages.imageNotFound,
    source.assetId,
    source.entryId,
    source.sessionId,
    source.traceEntryId,
  ]);

  const sizeKb = Math.max(1, Math.round(byteSize / 1024));
  const dims = width && height ? ` · ${width}×${height}` : "";
  const alt = `${source.assetId} (${mimeType}, ${sizeKb} KB${dims})`;

  if (state.loading) {
    return (
      <div className="trace-subblock trace-image-placeholder">
        <Loader2 size={13} className="spin" />
        <span>{messages.loadingImage}</span>
      </div>
    );
  }
  if (state.error || !state.src) {
    return (
      <div className="trace-subblock trace-image-placeholder is-error">
        <ImageIcon size={13} />
        <span>{state.error || messages.imageNotFound}</span>
      </div>
    );
  }
  return (
    <div className="trace-subblock trace-image-block">
      <button
        type="button"
        className="trace-image-btn"
        title={messages.inspectImage}
        onClick={() => onOpenLightbox?.(state.src!, alt)}
      >
        <img
          src={state.src}
          alt={alt}
          className="trace-detail-img"
          loading="lazy"
        />
      </button>
    </div>
  );
}

export function DetailStatusBanner({
  detailState,
  messages,
  onRetry,
}: {
  detailState: EntryDetailViewSnapshot | null;
  messages: Messages;
  onRetry: () => void;
}) {
  if (!detailState) return null;

  if (detailState.isLoading && detailState.parts.length === 0) {
    return (
      <div className="trace-detail-status" data-testid="detail-loading">
        <Loader2 size={12} className="spin" />
        <span>{messages.detailLoadingLabel}</span>
      </div>
    );
  }

  if (detailState.error) {
    return (
      <div
        className="trace-detail-status is-error"
        data-testid="detail-error-banner"
      >
        <AlertTriangle size={12} />
        <span>
          {detailState.isTimedOut
            ? messages.detailTimeoutNotice
            : detailState.error}
        </span>
        <button
          type="button"
          className="trace-detail-retry-btn"
          data-testid="detail-retry-btn"
          onClick={onRetry}
        >
          <RefreshCw size={11} />
          <span>{messages.detailRetryAction}</span>
        </button>
      </div>
    );
  }

  if (detailState.isStale || detailState.isIncomplete) {
    return (
      <div
        className="trace-detail-status is-warn"
        data-testid="detail-incomplete-banner"
      >
        <AlertTriangle size={12} />
        <span>
          {detailState.isStale
            ? messages.detailStaleNotice
            : messages.detailIncompleteNotice}
        </span>
        <button
          type="button"
          className="trace-detail-retry-btn"
          data-testid="detail-retry-btn"
          onClick={onRetry}
        >
          <RefreshCw size={11} />
          <span>{messages.detailRetryAction}</span>
        </button>
      </div>
    );
  }

  return null;
}

export function ReassembledDetailPartView({
  part,
  workspacePath,
  messages,
  onOpenFile,
  imageResolver,
  loadEntryAssetImage,
  onOpenLightbox,
}: {
  part: ReassembledDetailPart;
  workspacePath?: string;
  messages: Messages;
  onOpenFile?: (path: string, line?: number) => void;
  imageResolver?: RemoteImageResolver;
  loadEntryAssetImage?: EntryDetailController["loadEntryAssetImage"];
  onOpenLightbox?: (src: string, alt: string, resolvedPath?: string) => void;
}) {
  if (part.kind === "image" && part.image) {
    return (
      <EntryAssetImageView
        source={part.image.source}
        mimeType={part.image.mimeType}
        byteSize={part.image.byteSize}
        width={part.image.width}
        height={part.image.height}
        loadEntryAssetImage={loadEntryAssetImage}
        messages={messages}
        onOpenLightbox={onOpenLightbox}
      />
    );
  }

  if (part.kind === "thought") {
    return (
      <div className="trace-thought-body">
        <MarkdownView
          content={part.text.trim() || " "}
          copyLabel={messages.copyCode}
          copiedLabel={messages.copied}
          onOpenFile={onOpenFile}
          imageResolver={imageResolver}
          onOpenLightbox={onOpenLightbox}
        />
      </div>
    );
  }

  if (part.kind === "terminal") {
    return (
      <div className="trace-subblock">
        {(part.terminalCommand || part.terminalExitCode !== undefined) && (
          <div className="trace-subhead">
            <span className="trace-subhead-cmd">
              {part.terminalCommand ? `$ ${part.terminalCommand}` : "terminal"}
            </span>
            <span className="trace-subhead-right">
              {part.terminalExitCode !== null &&
                part.terminalExitCode !== undefined && (
                  <span
                    className={`trace-micro-pill ${part.terminalExitCode === 0 ? "ok" : "danger"}`}
                  >
                    exit {part.terminalExitCode}
                  </span>
                )}
              {part.text && (
                <CopyOutputButton
                  text={part.text}
                  copyLabel={messages.copyCode}
                  copiedLabel={messages.copied}
                />
              )}
            </span>
          </div>
        )}
        {part.text && <AnsiOutput text={part.text} className="trace-code-out" />}
      </div>
    );
  }

  if (part.kind === "diff") {
    const filePath = part.diffPath ?? "";
    const hunk = buildDiffHunkPreview(part.diffOldText ?? null, part.diffNewText ?? "");
    const displayPath = toDisplayRelativePath(filePath, workspacePath);
    return (
      <div className="trace-subblock">
        <div className="trace-subhead">
          {onOpenFile && filePath ? (
            <button
              type="button"
              className="file-link-inline"
              onClick={() => onOpenFile(filePath)}
              title={filePath}
            >
              <FileCode2 size={11.5} />
              <span>{displayPath}</span>
            </button>
          ) : (
            <span className="trace-subhead-file" title={filePath}>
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

  if (part.kind === "shell_stdout" || part.kind === "shell_stderr") {
    if (!part.text) return null;
    return (
      <AnsiOutput
        text={part.text}
        className={
          part.kind === "shell_stderr" ? "remote-shell-err" : "remote-shell-out"
        }
      />
    );
  }

  const formatted = formatDetailText(part.text, part.encoding);
  const assetRefs =
    part.kind === "tool_output" ? extractAssetRefIds(part.text) : [];
  return (
    <div className="trace-subblock">
      <div className="trace-subblock-float-copy">
        <CopyOutputButton
          text={formatted}
          copyLabel={messages.copyCode}
          copiedLabel={messages.copied}
        />
      </div>
      {assetRefs.length > 0 && (
        <div className="trace-asset-ref-pills">
          {assetRefs.map((assetId) => (
            <span key={assetId} className="trace-micro-pill">
              <ImageIcon size={10} />
              <span>{messages.detailAssetRefNotice(assetId)}</span>
            </span>
          ))}
        </div>
      )}
      <AnsiOutput text={formatted} className="trace-code-out" />
    </div>
  );
}

export function TraceThoughtRow({
  entry,
  parentEntryId,
  turnIndex,
  agentId,
  highlighted = false,
  messages,
  detailController,
  onOpenFile,
  imageResolver,
  onOpenLightbox,
}: {
  entry: ThoughtEntry;
  parentEntryId?: string;
  turnIndex: number;
  agentId?: string;
  highlighted?: boolean;
  messages: Messages;
  detailController?: EntryDetailController;
  onOpenFile?: (path: string, line?: number) => void;
  imageResolver?: RemoteImageResolver;
  onOpenLightbox?: (src: string, alt: string, resolvedPath?: string) => void;
}) {
  const isLive = !entry.completedAt;
  const duration = computeThoughtDuration(entry);
  const hasDetails = (entry.details?.length ?? 0) > 0;
  const targetEntryId = parentEntryId ?? entry.id;
  const traceEntryId = parentEntryId ? entry.id : null;

  // Collapsed by default: zero detail requests until user explicitly expands.
  // Re-hydrates expanded state from detailController on virtualized remount.
  const [expanded, setExpanded] = useState(() =>
    Boolean(
      detailController?.getEntryDetailState(targetEntryId, traceEntryId)
        ?.isExpanded,
    ),
  );
  const modelDisplay = entry.modelLabel || entry.modelId;

  useEffect(() => {
    if (highlighted && hasDetails && !expanded) {
      setExpanded(true);
      detailController?.expandEntryDetail(
        targetEntryId,
        entry.detailTag,
        traceEntryId,
      );
    }
  }, [detailController, entry.detailTag, expanded, hasDetails, highlighted, targetEntryId, traceEntryId]);

  const detailState = expanded
    ? detailController?.getEntryDetailState(targetEntryId, traceEntryId) ?? null
    : null;
  const thoughtText = useMemo(
    () =>
      (detailState?.parts ?? [])
        .filter((p) => p.kind === "thought")
        .map((p) => p.text)
        .join(""),
    [detailState?.parts],
  );

  function handleToggle() {
    if (!hasDetails) return;
    const next = !expanded;
    setExpanded(next);
    if (next) {
      detailController?.expandEntryDetail(
        targetEntryId,
        entry.detailTag,
        traceEntryId,
      );
    } else {
      detailController?.collapseEntryDetail(targetEntryId, traceEntryId);
    }
  }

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
        disabled={!hasDetails}
        aria-expanded={hasDetails ? expanded : undefined}
        onClick={handleToggle}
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
        {hasDetails && <ChevronRight size={11.5} className="trace-row-chevron" />}
        {modelDisplay && <span className="trace-thought-model">{modelDisplay}</span>}
      </button>

      {expanded && (
        <div className="trace-thought-rail">
          {thoughtText.trim().length > 0 && (
            <div className="trace-thought-body">
              <MarkdownView
                content={thoughtText.trim()}
                streaming={isLive && Boolean(detailState?.isLoading)}
                copyLabel={messages.copyCode}
                copiedLabel={messages.copied}
                onOpenFile={onOpenFile}
                imageResolver={imageResolver}
                onOpenLightbox={onOpenLightbox}
              />
            </div>
          )}
          <DetailStatusBanner
            detailState={detailState}
            messages={messages}
            onRetry={() =>
              detailController?.retryEntryDetail(
                targetEntryId,
                entry.detailTag,
                traceEntryId,
              )
            }
          />
        </div>
      )}
    </div>
  );
}

export function CompactToolCallRow({
  entry,
  parentEntryId,
  turnIndex,
  agentId,
  highlighted = false,
  workspacePath,
  sessionSettled = false,
  messages,
  detailController,
  onOpenFile,
  onOpenChildSession,
  imageResolver,
  onOpenLightbox,
  onInspectBranch,
  onOpenTurnGraph,
}: {
  entry: ToolCallEntry;
  parentEntryId?: string;
  turnIndex: number;
  agentId?: string;
  highlighted?: boolean;
  workspacePath?: string;
  sessionSettled?: boolean;
  messages: Messages;
  detailController?: EntryDetailController;
  onOpenFile?: (path: string, line?: number) => void;
  onOpenChildSession?: (nodeId: string, sessionId: string) => void;
  imageResolver?: RemoteImageResolver;
  onOpenLightbox?: (src: string, alt: string, resolvedPath?: string) => void;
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

  const primaryChangedFile = entry.changedFiles?.[0] ?? null;
  const quickFileDisplay = primaryChangedFile
    ? pathBasename(toDisplayRelativePath(primaryChangedFile.path, workspacePath))
    : "";

  const expandable = hasExpandableToolDetails(entry);
  const targetEntryId = parentEntryId ?? entry.id;
  const traceEntryId = parentEntryId ? entry.id : null;

  // Collapsed by default: zero detail or image requests until explicitly expanded.
  // Re-hydrates expanded state from detailController on virtualized remount.
  const [expanded, setExpanded] = useState(() =>
    Boolean(
      detailController?.getEntryDetailState(targetEntryId, traceEntryId)
        ?.isExpanded,
    ),
  );

  useEffect(() => {
    if (highlighted && expandable && !expanded) {
      setExpanded(true);
      detailController?.expandEntryDetail(
        targetEntryId,
        entry.detailTag,
        traceEntryId,
      );
    }
  }, [detailController, entry.detailTag, expandable, expanded, highlighted, targetEntryId, traceEntryId]);

  const detailState = expanded
    ? detailController?.getEntryDetailState(targetEntryId, traceEntryId) ?? null
    : null;

  function handleToggle() {
    if (!expandable) return;
    const next = !expanded;
    setExpanded(next);
    if (next) {
      detailController?.expandEntryDetail(
        targetEntryId,
        entry.detailTag,
        traceEntryId,
      );
    } else {
      detailController?.collapseEntryDetail(targetEntryId, traceEntryId);
    }
  }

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

  const sessionPortal =
    entry.portal &&
    !branchMcp &&
    entry.portal.targetSessionId &&
    onOpenChildSession
      ? entry.portal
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
          onClick={handleToggle}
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

        {sessionPortal && sessionPortal.targetSessionId && (
          <button
            type="button"
            className="branch-mcp-jump-btn"
            data-testid={`session-portal-jump-${entry.id}`}
            onClick={(e) => {
              e.stopPropagation();
              onOpenChildSession?.(
                sessionPortal.targetNodeId || "",
                sessionPortal.targetSessionId!,
              );
            }}
          >
            <ArrowUpRight size={10.5} />
            <span>
              {sessionPortal.targetTitle || messages.childCompletionOpenSession}
            </span>
          </button>
        )}

        {primaryChangedFile && onOpenFile && (
          <button
            type="button"
            className="tool-quick-file-btn has-label"
            title={`${messages.previewFile}: ${primaryChangedFile.path}`}
            aria-label={primaryChangedFile.path}
            onClick={() => onOpenFile(primaryChangedFile.path)}
          >
            <FileCode2 size={11.5} />
            <span>{quickFileDisplay}</span>
          </button>
        )}
      </div>

      {expanded && (
        <div className="tool-row-rail">
          {entry.changedFiles && entry.changedFiles.length > 0 && (
            <div className="trace-loc-list">
              {entry.changedFiles.map((file) => {
                const rel = toDisplayRelativePath(file.path, workspacePath);
                return onOpenFile ? (
                  <button
                    key={file.path}
                    type="button"
                    className="trace-loc-chip"
                    title={file.path}
                    onClick={() => onOpenFile(file.path)}
                  >
                    <FileCode2 size={11} />
                    <span>{rel}</span>
                  </button>
                ) : (
                  <span
                    key={file.path}
                    className="trace-loc-chip is-static"
                    title={file.path}
                  >
                    <FileCode2 size={11} />
                    <span>{rel}</span>
                  </span>
                );
              })}
            </div>
          )}

          {detailState?.parts.map((part) => (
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

          <DetailStatusBanner
            detailState={detailState}
            messages={messages}
            onRetry={() =>
              detailController?.retryEntryDetail(
                targetEntryId,
                entry.detailTag,
                traceEntryId,
              )
            }
          />
        </div>
      )}
    </div>
  );
}

export function ToolRunGroup({
  entries,
  parentEntryId,
  turnByEntryId,
  fallbackAgentId,
  highlightedEntryId,
  workspacePath,
  sessionSettled = false,
  messages,
  detailController,
  onOpenFile,
  onOpenChildSession,
  imageResolver,
  onOpenLightbox,
  onInspectBranch,
  onOpenTurnGraph,
}: {
  entries: ToolCallEntry[];
  parentEntryId?: string;
  turnByEntryId: ReadonlyMap<string, number>;
  fallbackAgentId?: string;
  highlightedEntryId?: string | null;
  workspacePath?: string;
  sessionSettled?: boolean;
  messages: Messages;
  detailController?: EntryDetailController;
  onOpenFile?: (path: string, line?: number) => void;
  onOpenChildSession?: (nodeId: string, sessionId: string) => void;
  imageResolver?: RemoteImageResolver;
  onOpenLightbox?: (src: string, alt: string, resolvedPath?: string) => void;
  onInspectBranch?: (branchId: string) => void;
  onOpenTurnGraph?: (sessionId?: string, branchId?: string) => void;
}) {
  const normalizedEntries = useMemo(
    () =>
      sessionSettled
        ? entries.map((e) =>
            e.status === "in_progress" || e.status === "pending"
              ? { ...e, status: "completed" as const }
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
            parentEntryId={parentEntryId}
            turnIndex={turnByEntryId.get(entry.id) ?? 1}
            agentId={fallbackAgentId}
            highlighted={highlightedEntryId === entry.id}
            workspacePath={workspacePath}
            sessionSettled={sessionSettled}
            messages={messages}
            detailController={detailController}
            onOpenFile={onOpenFile}
            onOpenChildSession={onOpenChildSession}
            imageResolver={imageResolver}
            onOpenLightbox={onOpenLightbox}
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
              parentEntryId={parentEntryId}
              turnIndex={turnByEntryId.get(entry.id) ?? 1}
              agentId={fallbackAgentId}
              highlighted={highlightedEntryId === entry.id}
              workspacePath={workspacePath}
              sessionSettled={sessionSettled}
              messages={messages}
              detailController={detailController}
              onOpenFile={onOpenFile}
              onOpenChildSession={onOpenChildSession}
              imageResolver={imageResolver}
              onOpenLightbox={onOpenLightbox}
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
  parentEntryId,
  turnByEntryId,
  fallbackAgentId,
  highlightedEntryId,
  workspacePath,
  sessionSettled = false,
  compact = false,
  messages,
  detailController,
  onOpenFile,
  onOpenChildSession,
  imageResolver,
  onOpenLightbox,
  onInspectBranch,
  onOpenTurnGraph,
}: {
  items: TraceItem[];
  parentEntryId?: string;
  turnByEntryId: ReadonlyMap<string, number>;
  fallbackAgentId?: string;
  highlightedEntryId?: string | null;
  workspacePath?: string;
  sessionSettled?: boolean;
  compact?: boolean;
  messages: Messages;
  detailController?: EntryDetailController;
  onOpenFile?: (path: string, line?: number) => void;
  onOpenChildSession?: (nodeId: string, sessionId: string) => void;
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
            parentEntryId={parentEntryId}
            turnIndex={turnByEntryId.get(item.entry.id) ?? 1}
            agentId={fallbackAgentId}
            highlighted={highlightedEntryId === item.entry.id}
            messages={messages}
            detailController={detailController}
            onOpenFile={onOpenFile}
            imageResolver={imageResolver}
            onOpenLightbox={onOpenLightbox}
          />
        ) : (
          <ToolRunGroup
            key={item.key}
            entries={item.entries}
            parentEntryId={parentEntryId}
            turnByEntryId={turnByEntryId}
            fallbackAgentId={fallbackAgentId}
            highlightedEntryId={highlightedEntryId}
            workspacePath={workspacePath}
            sessionSettled={sessionSettled}
            messages={messages}
            detailController={detailController}
            onOpenFile={onOpenFile}
            onOpenChildSession={onOpenChildSession}
            imageResolver={imageResolver}
            onOpenLightbox={onOpenLightbox}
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
  detailController,
}: {
  entry: LocalShellEntry;
  messages: Messages;
  detailController?: EntryDetailController;
}) {
  const dur = formatDurationMs(entry.durationMs);
  const exitOk = entry.exitCode === 0;
  const hasOutputDetails =
    (entry.details?.length ?? 0) > 0 || Boolean(entry.isRunning);
  // Collapsed by default: zero detail fetches until user explicitly expands.
  // Re-hydrates expanded state from detailController on virtualized remount.
  const [expanded, setExpanded] = useState(() =>
    Boolean(detailController?.getEntryDetailState(entry.id, null)?.isExpanded),
  );

  const detailState = expanded
    ? detailController?.getEntryDetailState(entry.id, null) ?? null
    : null;

  const stdoutParts = (detailState?.parts ?? []).filter(
    (p) => p.kind === "shell_stdout" && p.text.length > 0,
  );
  const stderrParts = (detailState?.parts ?? []).filter(
    (p) => p.kind === "shell_stderr" && p.text.length > 0,
  );
  const combinedOut = [...stdoutParts, ...stderrParts]
    .map((p) => p.text)
    .join("\n");

  function handleToggle() {
    if (!hasOutputDetails) return;
    const next = !expanded;
    setExpanded(next);
    if (next) {
      detailController?.expandEntryDetail(entry.id, entry.detailTag, null);
    } else {
      detailController?.collapseEntryDetail(entry.id, null);
    }
  }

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
          {hasOutputDetails && (
            <button
              type="button"
              className="trace-detail-retry-btn"
              aria-expanded={expanded}
              onClick={handleToggle}
            >
              <ChevronRight
                size={11}
                className={expanded ? "trace-row-chevron is-open" : "trace-row-chevron"}
              />
              <span>
                {expanded
                  ? messages.shellCollapseOutputAction
                  : messages.shellExpandOutputAction}
              </span>
            </button>
          )}
          {combinedOut && (
            <CopyOutputButton
              text={combinedOut}
              copyLabel={messages.copyCode}
              copiedLabel={messages.copied}
            />
          )}
        </span>
      </div>
      {expanded && (
        <div className="remote-shell-body">
          {stdoutParts.map((part) => (
            <AnsiOutput
              key={`out-${part.partIndex}-${part.partGeneration}`}
              text={part.text}
              className="remote-shell-out"
            />
          ))}
          {stderrParts.map((part) => (
            <AnsiOutput
              key={`err-${part.partIndex}-${part.partGeneration}`}
              text={part.text}
              className="remote-shell-err"
            />
          ))}
          <DetailStatusBanner
            detailState={detailState}
            messages={messages}
            onRetry={() =>
              detailController?.retryEntryDetail(entry.id, entry.detailTag, null)
            }
          />
        </div>
      )}
    </div>
  );
}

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
  detailController,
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
  detailController?: EntryDetailController;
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
              detailController={detailController}
              onOpenFile={onOpenFile}
              onOpenChildSession={onOpenChildSession}
              imageResolver={imageResolver}
              onOpenLightbox={onOpenLightbox}
              onInspectBranch={onInspectBranch}
              onOpenTurnGraph={onOpenTurnGraph}
            />
          );
        }

        if (block.kind === "merge_group" || block.kind === "host_turn_pill") {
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
          return (
            <LocalShellCard
              key={block.key}
              entry={entry}
              messages={messages}
              detailController={detailController}
            />
          );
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
