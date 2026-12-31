import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { RefObject } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import {
  ChevronDown,
  ChevronRight,
  Columns2,
  GitBranch,
  GitMerge,
  History,
  Image as ImageIcon,
  Loader2,
  MessageSquarePlus,
  Quote,
  RefreshCw,
  Rows3,
  SlidersHorizontal,
  Sparkles,
  Tag,
  Type,
} from "lucide-react";

import { getEntrySubagentId, type AssistantMessageEntry,
  ComposerAttachment,
  EntryDetailController,
  HostTurnMeta,
  HubNodeAgent,
  HubNodeInfo,
  PromptAttachmentSummary,
  SideBranchRecord,
  TranscriptEntry,
} from "../api/types";
import type { Messages } from "../i18n/messages";
import { AnchorSideBranchesStrip } from "./AnchorSideBranchesStrip";
import {
  buildAgentNameMap,
  resolveBranchDisplayLabel,
} from "./branchHelpers";
import {
  MarkdownView,
  type InlineImageResult,
  type RemoteImageResolver,
} from "./MarkdownView";
import { ProviderGlyph } from "./ProviderGlyph";
import {
  VIRTUALIZE_BLOCK_THRESHOLD,
  estimateBlockHeight,
  groupTranscriptBlocks,
  measureVirtualElement,
  type TraceItem,
  type TranscriptBlock,
} from "./transcriptBlocks";
import {
  ChildCompletionCapsule,
  CopyMessageButton,
  LocalShellCard,
  TraceCluster,
  buildQuoteAttachment,
  formatDurationMs,
  pathBasename,
} from "./TranscriptTracePrimitives";

export { buildQuoteAttachment, formatDurationMs, pathBasename };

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
  /** Whether agent thought cards (`thought` entries) are rendered across mainline, traces, and branches. */
  showThoughts?: boolean;
  fallbackAgentId?: string;
  fallbackModel?: string;
  trackLabel?: string;
  messages: Messages;
  detailController?: EntryDetailController;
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
  /** Known Hub nodes for resolving `sourceNodeId` display names on `child_completion` capsules. */
  nodes?: HubNodeInfo[];
  streamingBranchIds?: ReadonlySet<string>;
  landingBranchIds?: ReadonlySet<string>;
  onOpenChildSession?: (nodeId: string, sessionId: string) => void;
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
  /** Test-only escape hatch to exercise virtualization inside jsdom. */
  forceVirtualize?: boolean;
}

interface RenderBlockOptions {
  sessionId?: string;
  workspacePath?: string;
  sessionSettled?: boolean;
  showThoughts: boolean;
  fallbackAgentId?: string;
  fallbackModel?: string;
  trackLabel: string;
  messages: Messages;
  detailController?: EntryDetailController;
  turnByEntryId: ReadonlyMap<string, number>;
  highlightedEntryId: string | null;
  allEntries: TranscriptEntry[];
  branchesByAnchor: ReadonlyMap<string, SideBranchRecord[]>;
  branchById: ReadonlyMap<string, SideBranchRecord>;
  branchTurnCountById: ReadonlyMap<string, number>;
  agentNameById: ReadonlyMap<string, string>;
  nodeNameById: ReadonlyMap<string, string>;
  streamingBranchIds?: ReadonlySet<string>;
  landingBranchIds?: ReadonlySet<string>;
  onOpenChildSession?: (nodeId: string, sessionId: string) => void;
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
  onReopenBranch?: (branchId: string) => void;
  onOpenTurnGraph?: (sessionId?: string, branchId?: string) => void;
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

function collectLandedTraceItems(
  entry: AssistantMessageEntry,
  showThoughts: boolean,
): TraceItem[] {
  if (!entry.landedTrace || entry.landedTrace.length === 0) return [];
  const items: TraceItem[] = [];
  for (const block of groupTranscriptBlocks(entry.landedTrace, { showThoughts })) {
    if (block.kind === "trace") {
      items.push(...block.items);
    }
  }
  return items;
}

/**
 * #1 & #4: Compact Aerospace container grouping consecutive mainline landed
 * assistant responses sharing `mergeGroupId` (`>= 2`), with `[并排 / 纵向]` view
 * switch and per-model `查看原分支 ↗` provenance link.
 */
function MainlineMergeGroupCard({
  mergeGroupId,
  entries,
  opts,
}: {
  mergeGroupId: string;
  entries: AssistantMessageEntry[];
  opts: RenderBlockOptions;
}) {
  const [viewMode, setViewMode] = useState<"side-by-side" | "stacked">(() =>
    entries.length <= 3 ? "side-by-side" : "stacked",
  );

  const {
    sessionId,
    workspacePath,
    fallbackAgentId,
    fallbackModel,
    messages,
    detailController,
    turnByEntryId,
    highlightedEntryId,
    branchById,
    branchTurnCountById,
    agentNameById,
    onOpenChildSession,
    onOpenFile,
    imageResolver,
    onOpenLightbox,
    onQuote,
    onForkBranch,
    onInspectBranch,
    onOpenTurnGraph,
  } = opts;

  const distinctAgents = useMemo(() => {
    const out: string[] = [];
    for (const entry of entries) {
      const ag = entry.agentId || fallbackAgentId || "agent";
      if (!out.includes(ag)) out.push(ag);
    }
    return out;
  }, [entries, fallbackAgentId]);

  return (
    <section
      className="merge-group-card"
      data-testid={`merge-group-${mergeGroupId}`}
      aria-label={messages.branchMergeGroupTitle(entries.length)}
    >
      <header className="merge-group-header">
        <div className="merge-group-title">
          <GitMerge size={12.5} className="merge-group-icon" />
          <span className="merge-group-glyphs">
            {distinctAgents.slice(0, 4).map((ag) => (
              <ProviderGlyph key={ag} agentId={ag} size={12} branded />
            ))}
          </span>
          <span>{messages.branchMergeGroupTitle(entries.length)}</span>
        </div>

        <div
          className="merge-group-view-toggle"
          role="group"
          data-testid="merge-group-view-toggle"
        >
          <button
            type="button"
            className={`merge-group-view-btn ${viewMode === "side-by-side" ? "active" : ""}`}
            aria-pressed={viewMode === "side-by-side"}
            onClick={() => setViewMode("side-by-side")}
          >
            <Columns2 size={11} />
            <span>{messages.branchMergeGroupSideBySide}</span>
          </button>
          <button
            type="button"
            className={`merge-group-view-btn ${viewMode === "stacked" ? "active" : ""}`}
            aria-pressed={viewMode === "stacked"}
            onClick={() => setViewMode("stacked")}
          >
            <Rows3 size={11} />
            <span>{messages.branchMergeGroupStacked}</span>
          </button>
        </div>
      </header>

      <div
        className={`merge-group-grid ${viewMode === "stacked" ? "is-stacked" : ""}`}
        style={
          viewMode === "side-by-side"
            ? {
                gridTemplateColumns: `repeat(${Math.min(entries.length, 3)}, minmax(0, 1fr))`,
              }
            : undefined
        }
      >
        {entries.map((entry) => {
          const turnIndex = turnByEntryId.get(entry.id) ?? 1;
          const isHighlighted = highlightedEntryId === entry.id;
          const dur = formatDurationMs(entry.turnDurationMs);
          const tokens = entry.turnUsage?.totalTokens;
          const agentDisplay = entry.agentId || fallbackAgentId || "agent";
          const modelDisplay = entry.modelLabel || entry.modelId || fallbackModel;
          const sourceBranch = entry.summaryOfBranchId
            ? branchById.get(entry.summaryOfBranchId)
            : undefined;
          const provenanceTurns = entry.summaryOfBranchId
            ? branchTurnCountById.get(entry.summaryOfBranchId) ?? 0
            : 0;
          const paneTitle = sourceBranch
            ? resolveBranchDisplayLabel(sourceBranch, agentNameById, messages)
            : agentNameById.get(agentDisplay) || agentDisplay;
          const landedTraceItems = collectLandedTraceItems(entry, opts.showThoughts);
          const hasBodyText = entry.text.trim().length > 0;

          return (
            <article
              key={entry.id}
              className={`merge-group-pane${isHighlighted ? " is-quote-highlighted" : ""}`}
              data-quote-entry-id={entry.id}
              data-mainline-entry-id={entry.id}
              data-quote-turn={turnIndex}
              data-quote-agent={agentDisplay}
            >
              <div className="merge-group-pane-head">
                <div className="merge-group-pane-ident">
                  <ProviderGlyph agentId={agentDisplay} size={13} branded />
                  <span className="merge-group-pane-name" title={paneTitle}>
                    {paneTitle}
                  </span>
                  {modelDisplay && modelDisplay !== paneTitle && (
                    <span className="merge-group-pane-meta mono">{modelDisplay}</span>
                  )}
                  {dur && <span className="merge-group-pane-meta mono">· {dur}</span>}
                  {typeof tokens === "number" && tokens > 0 && (
                    <span className="merge-group-pane-meta mono">· {tokens} tok</span>
                  )}
                  {provenanceTurns > 1 && (
                    <span className="merge-group-pane-meta mono">
                      · {messages.branchProvenanceTurns(provenanceTurns)}
                    </span>
                  )}
                </div>

                <div className="merge-group-pane-actions">
                  {entry.summaryOfBranchId && onInspectBranch && (
                    <button
                      type="button"
                      className="merge-group-inspect-link"
                      data-testid={`branch-provenance-${entry.summaryOfBranchId}`}
                      onClick={() => onInspectBranch(entry.summaryOfBranchId!)}
                    >
                      {messages.branchProvenanceInspectArrow}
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
                  {entry.text.trim() && (
                    <CopyMessageButton
                      text={entry.text}
                      copyLabel={messages.copyMessage}
                      copiedLabel={messages.copied}
                    />
                  )}
                </div>
              </div>

              <div className="merge-group-pane-body">
                {landedTraceItems.length > 0 && (
                  <div
                    className="landed-trace-snapshot"
                    data-testid={`landed-trace-${entry.id}`}
                  >
                    <TraceCluster
                      items={landedTraceItems}
                      parentEntryId={entry.id}
                      turnByEntryId={turnByEntryId}
                      fallbackAgentId={agentDisplay}
                      highlightedEntryId={highlightedEntryId}
                      workspacePath={workspacePath}
                      sessionSettled
                      compact
                      messages={messages}
                      detailController={detailController}
                      onOpenFile={onOpenFile}
                      onOpenChildSession={onOpenChildSession}
                      imageResolver={imageResolver}
                      onOpenLightbox={onOpenLightbox}
                      onInspectBranch={onInspectBranch}
                      onOpenTurnGraph={onOpenTurnGraph}
                    />
                  </div>
                )}
                {(hasBodyText || landedTraceItems.length === 0) && (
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
                )}
              </div>
            </article>
          );
        })}
      </div>
    </section>
  );
}

function resolveHostTurnIcon(token?: string | null) {
  switch (token?.trim().toLowerCase()) {
    case "sparkle":
    case "sparkles":
    case "distill":
      return Sparkles;
    case "tag":
    case "folder":
    case "taxonomy":
      return Tag;
    case "sync":
    case "refresh":
      return RefreshCw;
    case "title":
    case "edit":
      return Type;
    default:
      return SlidersHorizontal;
  }
}

function HostTurnPillCard({
  hostTurnId,
  turnMeta,
  entries,
  sessionSettled,
}: {
  hostTurnId: string;
  turnMeta: HostTurnMeta;
  entries: TranscriptEntry[];
  sessionSettled?: boolean;
}) {
  const [expanded, setExpanded] = useState(false);
  const label = turnMeta.pillMeta?.label?.trim() || "Host maintenance";
  const Icon = resolveHostTurnIcon(turnMeta.pillMeta?.icon);
  const isRunning =
    !sessionSettled &&
    entries.some(
      (entry) =>
        (entry.type === "assistant_message" && entry.isStreaming) ||
        (entry.type === "thought" && entry.completedAt == null) ||
        (entry.type === "tool_call" &&
          (entry.status === "pending" || entry.status === "in_progress")),
    );

  return (
    <div
      className={`host-turn-pill${isRunning ? " is-running" : ""}${expanded ? " is-expanded" : ""}`}
      data-host-turn-id={hostTurnId}
    >
      <button
        type="button"
        className="host-turn-pill-trigger"
        aria-expanded={expanded}
        onClick={() => setExpanded((prev) => !prev)}
      >
        <Icon size={13.5} className="host-turn-pill-icon" aria-hidden="true" />
        <span className="host-turn-pill-label">{label}</span>
        <span className="host-turn-pill-meta">
          {isRunning ? "Running…" : `${entries.length} steps`}
        </span>
        {expanded ? (
          <ChevronDown size={13.5} aria-hidden="true" />
        ) : (
          <ChevronRight size={13.5} aria-hidden="true" />
        )}
      </button>
      {expanded && (
        <div className="host-turn-pill-body">
          {entries.map((entry) => {
            const text =
              entry.type === "user_prompt" || entry.type === "assistant_message"
                ? entry.text
                : entry.type === "tool_call"
                  ? `${entry.title} (${entry.status})`
                  : entry.type === "thought"
                    ? "Thought"
                    : "";
            return (
              <div key={entry.id} className="host-turn-pill-step">
                <span className="host-turn-pill-step-kind">{entry.type}</span>
                {text}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

function renderTranscriptBlock(block: TranscriptBlock, opts: RenderBlockOptions) {
  const {
    sessionId,
    workspacePath,
    sessionSettled,
    showThoughts,
    fallbackAgentId,
    fallbackModel,
    trackLabel,
    messages,
    detailController,
    turnByEntryId,
    highlightedEntryId,
    allEntries,
    branchesByAnchor,
    branchById,
    branchTurnCountById,
    agentNameById,
    nodeNameById,
    streamingBranchIds,
    landingBranchIds,
    onOpenChildSession,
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
    onReopenBranch,
    onOpenTurnGraph,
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

  if (block.kind === "host_turn_pill") {
    return (
      <HostTurnPillCard
        hostTurnId={block.hostTurnId}
        turnMeta={block.turnMeta}
        entries={block.entries}
        sessionSettled={sessionSettled}
      />
    );
  }

  if (block.kind === "merge_group") {
    const attachedEntries = block.entries
      .map((entry) => ({
        anchorId: entry.id,
        branches: branchesByAnchor.get(entry.id) ?? [],
      }))
      .filter((item) => item.branches.length > 0);
    return (
      <>
        <MainlineMergeGroupCard
          mergeGroupId={block.mergeGroupId}
          entries={block.entries}
          opts={opts}
        />
        {onInspectBranch &&
          attachedEntries.map(({ anchorId, branches }) => (
            <AnchorSideBranchesStrip
              key={anchorId}
              anchorEntryId={anchorId}
              branches={branches}
              entries={allEntries}
              sessionId={sessionId}
              workspacePath={workspacePath}
              showThoughts={showThoughts}
              agentNameById={agentNameById}
              nodeNameById={nodeNameById}
              streamingBranchIds={streamingBranchIds}
              landingBranchIds={landingBranchIds}
              messages={messages}
              detailController={detailController}
              onOpenChildSession={onOpenChildSession}
              onInspectBranch={onInspectBranch}
              onReopenBranch={onReopenBranch}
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
              onQuote={onQuote}
              onOpenTurnGraph={onOpenTurnGraph}
            />
          ))}
      </>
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
        sessionId={sessionId}
        workspacePath={workspacePath}
        showThoughts={showThoughts}
        agentNameById={agentNameById}
        nodeNameById={nodeNameById}
        streamingBranchIds={streamingBranchIds}
        landingBranchIds={landingBranchIds}
        messages={messages}
        detailController={detailController}
        onOpenChildSession={onOpenChildSession}
        onInspectBranch={onInspectBranch}
        onReopenBranch={onReopenBranch}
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
        onQuote={onQuote}
        onOpenTurnGraph={onOpenTurnGraph}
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
            data-mainline-entry-id={entry.id}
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
      return (
        <LocalShellCard
          entry={entry}
          messages={messages}
          detailController={detailController}
        />
      );

    case "compaction":
      return (
        <div className="track-divider" data-quote-entry-id={entry.id}>
          <span>{entry.summary || "Context compacted"}</span>
        </div>
      );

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

    case "child_completion":
      return (
        <>
          <ChildCompletionCapsule
            entry={entry}
            nodeNameById={nodeNameById}
            messages={messages}
            source="persisted"
            onOpenChildSession={onOpenChildSession}
            onOpenFile={onOpenFile}
            imageResolver={imageResolver}
            onOpenLightbox={onOpenLightbox}
          />
          {inlineStrip}
        </>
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
      const landedTraceItems = collectLandedTraceItems(entry, showThoughts);
      const hasBodyText = Boolean(entry.text?.trim());

      return (
        <>
          <div
            className={`turn-assistant${isHighlighted ? " is-quote-highlighted" : ""}`}
            data-quote-entry-id={entry.id}
            data-mainline-entry-id={entry.id}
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
              {!entry.isStreaming && (hasBodyText || onForkBranch) && (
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
                  {onQuote && hasBodyText && (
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
                  {hasBodyText && (
                    <CopyMessageButton
                      text={entry.text}
                      copyLabel={messages.copyMessage}
                      copiedLabel={messages.copied}
                    />
                  )}
                </span>
              )}
            </div>
            {landedTraceItems.length > 0 && (
              <div
                className="landed-trace-snapshot"
                data-testid={`landed-trace-${entry.id}`}
              >
                <TraceCluster
                  items={landedTraceItems}
                  parentEntryId={entry.id}
                  turnByEntryId={turnByEntryId}
                  fallbackAgentId={agentDisplay}
                  highlightedEntryId={highlightedEntryId}
                  workspacePath={workspacePath}
                  sessionSettled
                  compact
                  messages={messages}
                  detailController={detailController}
                  onOpenFile={onOpenFile}
                  onOpenChildSession={onOpenChildSession}
                  imageResolver={imageResolver}
                  onOpenLightbox={onOpenLightbox}
                  onInspectBranch={onInspectBranch}
                  onOpenTurnGraph={onOpenTurnGraph}
                />
              </div>
            )}
            {(hasBodyText || landedTraceItems.length === 0) && (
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
            )}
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
                    {messages.branchProvenanceInspectArrow}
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
  if (a.kind === "host_turn_pill" && b.kind === "host_turn_pill") {
    if (
      a.hostTurnId !== b.hostTurnId ||
      a.turnMeta !== b.turnMeta ||
      a.entries.length !== b.entries.length
    ) {
      return false;
    }
    for (let i = 0; i < a.entries.length; i += 1) {
      if (a.entries[i] !== b.entries[i]) return false;
    }
    return true;
  }
  if (a.kind === "merge_group" && b.kind === "merge_group") {
    if (a.mergeGroupId !== b.mergeGroupId || a.entries.length !== b.entries.length) {
      return false;
    }
    for (let i = 0; i < a.entries.length; i += 1) {
      if (a.entries[i] !== b.entries[i]) return false;
    }
    return true;
  }
  return false;
}

function blockContainsEntryId(block: TranscriptBlock, entryId?: string | null): boolean {
  if (!entryId) return false;
  if (block.kind === "entry") {
    return block.entry.id === entryId;
  }
  if (block.kind === "host_turn_pill") {
    return block.entries.some((e) => e.id === entryId);
  }
  if (block.kind === "merge_group") {
    return block.entries.some((e) => e.id === entryId);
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

function blockHasAttachedBranches(
  block: TranscriptBlock,
  branchesByAnchor: ReadonlyMap<string, SideBranchRecord[]>,
): boolean {
  if (block.kind === "entry") {
    return branchesByAnchor.has(block.entry.id);
  }
  if (block.kind === "host_turn_pill") {
    return false;
  }
  if (block.kind === "merge_group") {
    return block.entries.some((e) => branchesByAnchor.has(e.id));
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
    prev.opts.showThoughts === next.opts.showThoughts &&
    prev.opts.fallbackAgentId === next.opts.fallbackAgentId &&
    prev.opts.fallbackModel === next.opts.fallbackModel &&
    prev.opts.trackLabel === next.opts.trackLabel &&
    prev.opts.messages === next.opts.messages &&
    prev.opts.detailController === next.opts.detailController &&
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
    prev.opts.onReopenBranch === next.opts.onReopenBranch &&
    prev.opts.onOpenTurnGraph === next.opts.onOpenTurnGraph &&
    prev.opts.onOpenChildSession === next.opts.onOpenChildSession &&
    prev.opts.nodeNameById === next.opts.nodeNameById &&
    prev.opts.branchesByAnchor === next.opts.branchesByAnchor &&
    prev.opts.branchById === next.opts.branchById &&
    prev.opts.streamingBranchIds === next.opts.streamingBranchIds &&
    prev.opts.landingBranchIds === next.opts.landingBranchIds &&
    (!blockHasAttachedBranches(prev.block, prev.opts.branchesByAnchor) ||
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
  showThoughts = true,
  fallbackAgentId,
  fallbackModel,
  trackLabel = "c2c",
  messages,
  detailController,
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
  nodes,
  streamingBranchIds,
  landingBranchIds,
  onOpenChildSession,
  onForkBranch,
  onLandBranch,
  onLandBranches,
  onPruneBranch,
  onTogglePinBranch,
  onCancelBranch,
  onInspectBranch,
  onReopenBranch,
  onOpenTurnGraph,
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

  const blocks = useMemo(
    () => groupTranscriptBlocks(entries, { showThoughts }),
    [entries, showThoughts],
  );
  const blockIndexByEntryId = useMemo(() => {
    const map = new Map<string, number>();
    blocks.forEach((block, idx) => {
      if (block.kind === "entry") {
        map.set(block.entry.id, idx);
      } else if (block.kind === "host_turn_pill") {
        for (const entry of block.entries) {
          map.set(entry.id, idx);
        }
      } else if (block.kind === "merge_group") {
        for (const entry of block.entries) {
          map.set(entry.id, idx);
        }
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
      if (entry.branchId || getEntrySubagentId(entry) || entry.detached) continue;
      if (entry.type === "user_prompt") {
        turn += 1;
      }
      map.set(entry.id, Math.max(1, turn));
    }
    return map;
  }, [entries]);

  const agentNameById = useMemo(() => buildAgentNameMap(agents), [agents]);
  const nodeNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const n of nodes ?? []) {
      if (n.nodeId && n.name) {
        map.set(n.nodeId, n.name);
      }
    }
    return map;
  }, [nodes]);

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
      showThoughts,
      fallbackAgentId,
      fallbackModel,
      trackLabel,
      messages,
      detailController,
      turnByEntryId,
      highlightedEntryId,
      allEntries: entries,
      branchesByAnchor,
      branchById,
      branchTurnCountById,
      agentNameById,
      nodeNameById,
      streamingBranchIds,
      landingBranchIds,
      onOpenChildSession,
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
      onReopenBranch,
      onOpenTurnGraph,
    }),
    [
      sessionId,
      workspacePath,
      sessionSettled,
      showThoughts,
      fallbackAgentId,
      fallbackModel,
      trackLabel,
      messages,
      detailController,
      turnByEntryId,
      highlightedEntryId,
      entries,
      branchesByAnchor,
      branchById,
      branchTurnCountById,
      agentNameById,
      nodeNameById,
      streamingBranchIds,
      landingBranchIds,
      onOpenChildSession,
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
      onReopenBranch,
      onOpenTurnGraph,
    ],
  );

  const activeMainlineCount = useMemo(
    () =>
      entries.filter(
        (e) => !e.branchId && !getEntrySubagentId(e) && !e.detached,
      ).length,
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
