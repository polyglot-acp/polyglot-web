import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Check,
  Columns2,
  Eye,
  FolderGit2,
  GitBranch,
  GitMerge,
  Loader2,
  Lock,
  Maximize2,
  MoreHorizontal,
  Pin,
  RefreshCw,
  RotateCcw,
  Square,
  SquareSplitHorizontal,
  Trash2,
} from "lucide-react";

import type {
  ComposerAttachment,
  EntryDetailController,
  SideBranchRecord,
  TranscriptEntry,
} from "../api/types";
import type { Messages } from "../i18n/messages";
import {
  branchHasAssistantReply,
  isBranchMultiTurnOrLong,
  resolveAgentDisplayName,
  resolveBranchDisplayLabel,
} from "./branchHelpers";
import type { RemoteImageResolver } from "./MarkdownView";
import { ProviderGlyph } from "./ProviderGlyph";
import { groupTranscriptBlocks } from "./transcriptBlocks";
import { BranchThreadBlocksView } from "./TranscriptTracePrimitives";

export interface AnchorSideBranchesStripProps {
  anchorEntryId: string;
  branches: SideBranchRecord[];
  entries: TranscriptEntry[];
  sessionId?: string;
  workspacePath?: string;
  showThoughts?: boolean;
  agentNameById?: ReadonlyMap<string, string>;
  nodeNameById?: ReadonlyMap<string, string>;
  streamingBranchIds?: ReadonlySet<string>;
  landingBranchIds?: ReadonlySet<string>;
  messages: Messages;
  detailController?: EntryDetailController;
  onOpenChildSession?: (nodeId: string, sessionId: string) => void;
  onInspectBranch: (branchId: string) => void;
  onReopenBranch?: (branchId: string) => void;
  onLandBranch?: (branchId: string, options?: { switchAdopted?: boolean }) => void;
  onLandBranches?: (
    branchIds: string[],
    options?: { switchAdopted?: boolean },
  ) => void;
  onPruneBranch?: (branchId: string) => void;
  onTogglePinBranch?: (branchId: string, nextPinned: boolean) => void;
  onCancelBranch?: (branchId: string) => void;
  onPeekBranch?: (branchId: string) => void;
  onSelectEntry?: (entryId: string) => void;
  onOpenFile?: (path: string, line?: number) => void;
  imageResolver?: RemoteImageResolver;
  onOpenLightbox?: (src: string, alt: string, resolvedPath?: string) => void;
  onQuote?: (attachment: ComposerAttachment) => void;
  onOpenTurnGraph?: (sessionId?: string, branchId?: string) => void;
}

function InlineBranchCard({
  branch,
  entries,
  sessionId,
  workspacePath,
  showThoughts,
  hasLandedSibling,
  selected,
  isStreaming,
  isLanding,
  agentNameById,
  nodeNameById,
  messages,
  detailController,
  onOpenChildSession,
  onToggleSelect,
  onInspect,
  onReopen,
  onLand,
  onPrune,
  onTogglePin,
  onCancel,
  onPeek,
  onSelectEntry,
  onOpenFile,
  imageResolver,
  onOpenLightbox,
  onQuote,
  onOpenTurnGraph,
}: {
  branch: SideBranchRecord;
  entries: TranscriptEntry[];
  sessionId?: string;
  workspacePath?: string;
  showThoughts: boolean;
  hasLandedSibling: boolean;
  selected: boolean;
  isStreaming: boolean;
  isLanding: boolean;
  agentNameById?: ReadonlyMap<string, string>;
  nodeNameById?: ReadonlyMap<string, string>;
  messages: Messages;
  detailController?: EntryDetailController;
  onOpenChildSession?: (nodeId: string, sessionId: string) => void;
  onToggleSelect: () => void;
  onInspect: () => void;
  onReopen?: () => void;
  onLand?: (options?: { switchAdopted?: boolean }) => void;
  onPrune?: () => void;
  onTogglePin?: () => void;
  onCancel?: () => void;
  onPeek?: () => void;
  onSelectEntry?: (entryId: string) => void;
  onOpenFile?: (path: string, line?: number) => void;
  imageResolver?: RemoteImageResolver;
  onOpenLightbox?: (src: string, alt: string, resolvedPath?: string) => void;
  onQuote?: (attachment: ComposerAttachment) => void;
  onOpenTurnGraph?: (sessionId?: string, branchId?: string) => void;
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [confirmReplace, setConfirmReplace] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!menuOpen) return;
    const onDocDown = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
        setConfirmReplace(false);
      }
    };
    document.addEventListener("mousedown", onDocDown);
    return () => document.removeEventListener("mousedown", onDocDown);
  }, [menuOpen]);

  const branchBlocks = useMemo(
    () =>
      groupTranscriptBlocks(entries, {
        branchId: branch.branchId,
        showThoughts,
      }),
    [branch.branchId, entries, showThoughts],
  );

  const willSummarize = useMemo(
    () => isBranchMultiTurnOrLong(entries, branch.branchId),
    [branch.branchId, entries],
  );
  const hasReply = useMemo(
    () => branchHasAssistantReply(entries, branch.branchId),
    [branch.branchId, entries],
  );

  const label = resolveBranchDisplayLabel(branch, agentNameById, messages);
  const agentName = resolveAgentDisplayName(branch.agentProfileId, agentNameById);
  const policyBadge =
    branch.returnPolicy === "direct" ? messages.branchCardPolicyDirect : null;

  const isReadOnlyLanded =
    branch.status === "landed" && !branch.hasUnlandedUpdates;

  const hasOverflowItems = Boolean(
    onPrune ||
      onTogglePin ||
      onPeek ||
      (onReopen && isReadOnlyLanded) ||
      (onLand && hasLandedSibling && branch.status === "active"),
  );

  return (
    <article
      className={`branch-card ${branch.status === "landed" ? "landed" : ""} ${selected ? "selected" : ""}`}
      data-testid={`branch-card-${branch.branchId}`}
    >
      <div className="branch-card-header">
        <div className="branch-card-ident">
          {hasReply && (branch.status === "active" || branch.hasUnlandedUpdates) && (
            <button
              type="button"
              className={`tg-check ${selected ? "checked" : ""}`}
              role="checkbox"
              aria-checked={selected}
              aria-label={messages.turnGraphSelectBranchAria(label)}
              onClick={onToggleSelect}
            >
              {selected && <Check size={10} strokeWidth={3} />}
            </button>
          )}
          <ProviderGlyph agentId={branch.agentProfileId} size={14} branded />
          <span className="branch-card-title" title={`${label} (${agentName})`}>
            {label}
          </span>
        </div>

        <div className="branch-card-badges">
          {isStreaming ? (
            <span className="tg-status-chip streaming">
              <span className="topbar-branch-dot streaming" />
              {messages.turnGraphStatusStreaming}
            </span>
          ) : branch.status === "landed" ? (
            <button
              type="button"
              className="tg-status-chip landed"
              style={{
                cursor: branch.summaryEntryId && onSelectEntry ? "pointer" : "default",
              }}
              onClick={() => {
                if (branch.summaryEntryId && onSelectEntry) {
                  onSelectEntry(branch.summaryEntryId);
                }
              }}
            >
              <Check size={9.5} />
              {messages.branchCardAdoptedBadge}
            </button>
          ) : null}

          {isReadOnlyLanded && (
            <span className="tg-status-chip" title={messages.branchReadOnlyArchiveBadge}>
              <Lock size={9} />
            </span>
          )}
          {branch.landedBy === "agent" && (
            <span className="tg-status-chip agent-returned">
              {messages.branchCardReturnedByAgent}
            </span>
          )}
          {branch.landedBy === "auto" && (
            <span className="tg-status-chip">{messages.branchCardAutoLanded}</span>
          )}
          {branch.status === "landed" && branch.hasUnlandedUpdates && (
            <span className="tg-status-chip warn">
              {messages.branchCardUpdatedNeedsReland}
            </span>
          )}
          {policyBadge && branch.status === "active" && (
            <span className="tg-status-chip">{policyBadge}</span>
          )}
          {branch.worktreePath && (
            <span className="tg-status-chip" title={branch.worktreePath}>
              <FolderGit2 size={9.5} />
            </span>
          )}
        </div>
      </div>

      <div className="branch-card-body">
        {branchBlocks.length > 0 ? (
          <BranchThreadBlocksView
            blocks={branchBlocks}
            fallbackAgentId={branch.agentProfileId}
            agentNameById={agentNameById}
            nodeNameById={nodeNameById}
            sessionId={sessionId}
            workspacePath={workspacePath}
            sessionSettled={!isStreaming}
            compact
            messages={messages}
            detailController={detailController}
            onOpenChildSession={onOpenChildSession}
            onOpenFile={onOpenFile}
            imageResolver={imageResolver}
            onOpenLightbox={onOpenLightbox}
            onQuote={onQuote}
            onInspectBranch={onInspect ? () => onInspect() : undefined}
            onOpenTurnGraph={onOpenTurnGraph}
          />
        ) : (
          <div className="branch-card-empty">
            {isStreaming
              ? messages.turnGraphStatusStreaming
              : messages.turnGraphStatusReady}
          </div>
        )}
      </div>

      <div className="branch-card-footer" ref={menuRef}>
        <div className="branch-card-footer-left">
          <button type="button" className="tg-action-btn" onClick={onInspect}>
            <Maximize2 size={11} />
            <span>{messages.branchCardOpenThread}</span>
          </button>
          {isStreaming && onCancel && (
            <button
              type="button"
              className="tg-icon-btn danger"
              aria-label={messages.turnGraphCancelTurnTooltip}
              title={messages.turnGraphCancelTurnTooltip}
              onClick={onCancel}
            >
              <Square size={10} fill="currentColor" />
            </button>
          )}
        </div>

        <div className="branch-card-footer-right">
          {onLand && branch.status === "active" && (
            <button
              type="button"
              className="tg-action-btn primary"
              disabled={isLanding || !hasReply}
              onClick={() => onLand({ switchAdopted: false })}
            >
              {isLanding ? (
                <Loader2 size={11} className="spin-icon" />
              ) : (
                <GitMerge size={11} />
              )}
              <span>
                {isLanding
                  ? willSummarize
                    ? messages.branchSummarizingLand
                    : messages.branchLandingProgress
                  : hasLandedSibling
                    ? messages.turnGraphAlsoLandAction
                    : messages.turnGraphAdoptAction}
              </span>
            </button>
          )}
          {onLand && branch.status === "landed" && branch.hasUnlandedUpdates && (
            <button
              type="button"
              className="tg-action-btn primary"
              disabled={isLanding}
              onClick={() => onLand({ switchAdopted: false })}
            >
              {isLanding ? (
                <Loader2 size={11} className="spin-icon" />
              ) : (
                <RefreshCw size={11} />
              )}
              <span>
                {isLanding
                  ? willSummarize
                    ? messages.branchSummarizingLand
                    : messages.branchLandingProgress
                  : messages.turnGraphRelandAction}
              </span>
            </button>
          )}

          {hasOverflowItems && (
            <button
              type="button"
              className="tg-icon-btn"
              aria-label={messages.branchCardMoreActions}
              title={messages.branchCardMoreActions}
              onClick={() => {
                setMenuOpen((v) => !v);
                setConfirmReplace(false);
              }}
            >
              <MoreHorizontal size={13} />
            </button>
          )}
        </div>

        {menuOpen && (
          <div className="branch-overflow-menu" role="menu">
            {onReopen && isReadOnlyLanded && (
              <button
                type="button"
                className="branch-overflow-item"
                role="menuitem"
                data-testid={`branch-card-reopen-${branch.branchId}`}
                onClick={() => {
                  onReopen();
                  setMenuOpen(false);
                }}
              >
                <RotateCcw size={12} />
                <span>{messages.branchReopenAction}</span>
              </button>
            )}
            {onLand && branch.status === "active" && hasLandedSibling && (
              confirmReplace ? (
                <div style={{ padding: 6, display: "flex", flexDirection: "column", gap: 6 }}>
                  <span style={{ fontSize: 11, color: "var(--text-secondary)" }}>
                    {messages.turnGraphReplaceAdoptedConfirm}
                  </span>
                  <div className="tg-confirm-actions">
                    <button
                      type="button"
                      className="tg-action-btn"
                      onClick={() => setConfirmReplace(false)}
                    >
                      {messages.cancel}
                    </button>
                    <button
                      type="button"
                      className="tg-action-btn danger"
                      onClick={() => {
                        onLand({ switchAdopted: true });
                        setMenuOpen(false);
                        setConfirmReplace(false);
                      }}
                    >
                      {messages.turnGraphReplaceAdoptedAction}
                    </button>
                  </div>
                </div>
              ) : (
                <button
                  type="button"
                  className="branch-overflow-item"
                  role="menuitem"
                  onClick={() => setConfirmReplace(true)}
                >
                  <GitMerge size={12} />
                  <span>{messages.turnGraphReplaceAdoptedAction}</span>
                </button>
              )
            )}
            {onPeek && (
              <button
                type="button"
                className="branch-overflow-item"
                role="menuitem"
                onClick={() => {
                  onPeek();
                  setMenuOpen(false);
                }}
              >
                <Eye size={12} />
                <span>{messages.turnGraphPeekPeers}</span>
              </button>
            )}
            {onTogglePin && (
              <button
                type="button"
                className="branch-overflow-item"
                role="menuitem"
                onClick={() => {
                  onTogglePin();
                  setMenuOpen(false);
                }}
              >
                <Pin size={12} />
                <span>
                  {branch.pinned
                    ? messages.turnGraphUnpinTooltip
                    : messages.turnGraphPinTooltip}
                </span>
              </button>
            )}
            {onPrune && branch.status === "active" && (
              <button
                type="button"
                className="branch-overflow-item danger"
                role="menuitem"
                onClick={() => {
                  onPrune();
                  setMenuOpen(false);
                }}
              >
                <Trash2 size={12} />
                <span>{messages.turnGraphPruneTooltip}</span>
              </button>
            )}
          </div>
        )}
      </div>
    </article>
  );
}

export function AnchorSideBranchesStrip({
  anchorEntryId,
  branches,
  entries,
  sessionId,
  workspacePath,
  showThoughts = true,
  agentNameById,
  nodeNameById,
  streamingBranchIds,
  landingBranchIds,
  messages,
  detailController,
  onOpenChildSession,
  onInspectBranch,
  onReopenBranch,
  onLandBranch,
  onLandBranches,
  onPruneBranch,
  onTogglePinBranch,
  onCancelBranch,
  onPeekBranch,
  onSelectEntry,
  onOpenFile,
  imageResolver,
  onOpenLightbox,
  onQuote,
  onOpenTurnGraph,
}: AnchorSideBranchesStripProps) {
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [compareTwo, setCompareTwo] = useState(true);
  const [primaryBranchId, setPrimaryBranchId] = useState<string | null>(null);
  const [secondaryBranchId, setSecondaryBranchId] = useState<string | null>(null);

  const visibleBranches = useMemo(
    () => branches.filter((b) => b.status !== "detached"),
    [branches],
  );

  const activeBranches = useMemo(
    () => visibleBranches.filter((b) => b.status === "active"),
    [visibleBranches],
  );

  const landableBranches = useMemo(
    () =>
      visibleBranches.filter(
        (b) =>
          (b.status === "active" ||
            (b.status === "landed" && b.hasUnlandedUpdates)) &&
          branchHasAssistantReply(entries, b.branchId),
      ),
    [entries, visibleBranches],
  );

  const landableIdSet = useMemo(
    () => new Set(landableBranches.map((b) => b.branchId)),
    [landableBranches],
  );

  // Prune stale or non-landable selections if branches/entries change
  useEffect(() => {
    setSelectedIds((prev) => {
      let changed = false;
      const next = new Set<string>();
      for (const id of prev) {
        if (landableIdSet.has(id)) next.add(id);
        else changed = true;
      }
      return changed ? next : prev;
    });
  }, [landableIdSet]);

  const adoptedCount = useMemo(
    () => visibleBranches.filter((b) => b.status === "landed").length,
    [visibleBranches],
  );

  // Resolve primary + optional secondary branches cleanly for 1..10 models (#3)
  const resolvedPair = useMemo(() => {
    if (visibleBranches.length === 0) return { primary: null, secondary: null };
    const byId = new Map(visibleBranches.map((b) => [b.branchId, b]));
    const defaultPrimary = activeBranches[0] ?? visibleBranches[0];
    const primary =
      (primaryBranchId ? byId.get(primaryBranchId) : null) ?? defaultPrimary;
    if (!compareTwo || visibleBranches.length < 2) {
      return { primary, secondary: null };
    }
    const secondaryCandidate =
      secondaryBranchId && secondaryBranchId !== primary.branchId
        ? byId.get(secondaryBranchId) ?? null
        : null;
    const secondary =
      secondaryCandidate ??
      activeBranches.find((b) => b.branchId !== primary.branchId) ??
      visibleBranches.find((b) => b.branchId !== primary.branchId) ??
      null;
    return { primary, secondary };
  }, [activeBranches, compareTwo, primaryBranchId, secondaryBranchId, visibleBranches]);

  const displayedBranches = useMemo(() => {
    const out: SideBranchRecord[] = [];
    if (resolvedPair.primary) out.push(resolvedPair.primary);
    if (resolvedPair.secondary) out.push(resolvedPair.secondary);
    return out;
  }, [resolvedPair]);

  const displayedIdSet = useMemo(
    () => new Set(displayedBranches.map((b) => b.branchId)),
    [displayedBranches],
  );

  const handleSelectTab = useCallback(
    (branchId: string) => {
      if (!compareTwo || visibleBranches.length < 2) {
        setPrimaryBranchId(branchId);
        return;
      }
      const curPrimary = resolvedPair.primary?.branchId ?? null;
      const curSecondary = resolvedPair.secondary?.branchId ?? null;
      if (branchId === curPrimary || branchId === curSecondary) {
        return;
      }
      setPrimaryBranchId(branchId);
      setSecondaryBranchId(curPrimary);
    },
    [compareTwo, resolvedPair.primary?.branchId, resolvedPair.secondary?.branchId, visibleBranches.length],
  );

  const toggleSelect = useCallback((branchId: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(branchId)) next.delete(branchId);
      else next.add(branchId);
      return next;
    });
  }, []);

  const handleLandSelected = useCallback(() => {
    const ordered = landableBranches
      .filter((b) => selectedIds.has(b.branchId))
      .map((b) => b.branchId);
    if (ordered.length === 0) return;
    if (onLandBranches) {
      onLandBranches(ordered, { switchAdopted: false });
    } else if (onLandBranch) {
      for (const id of ordered) {
        onLandBranch(id, { switchAdopted: false });
      }
    }
    setSelectedIds(new Set());
  }, [landableBranches, onLandBranch, onLandBranches, selectedIds]);

  const handleLandAllActive = useCallback(() => {
    const ordered = landableBranches.map((b) => b.branchId);
    if (ordered.length === 0) return;
    if (onLandBranches) {
      onLandBranches(ordered, { switchAdopted: false });
    } else if (onLandBranch) {
      for (const id of ordered) {
        onLandBranch(id, { switchAdopted: false });
      }
    }
    setSelectedIds(new Set());
  }, [landableBranches, onLandBranch, onLandBranches]);

  // #4: Auto-hide strip completely when ALL visible branches at this anchor are landed (0 active)
  if (visibleBranches.length === 0 || activeBranches.length === 0) {
    return null;
  }

  const hasLandedSibling = adoptedCount > 0;
  const isComparingTwo = displayedBranches.length >= 2;

  return (
    <section
      className="branch-strip"
      data-testid={`anchor-branches-strip-${anchorEntryId}`}
      aria-label={messages.branchStripTitle(visibleBranches.length, adoptedCount)}
    >
      <div className="branch-strip-header">
        <span className="branch-strip-title">
          <GitBranch size={12} />
          <span>
            {messages.branchStripTitle(visibleBranches.length, adoptedCount)}
          </span>
        </span>

        <div className="branch-strip-controls">
          {selectedIds.size > 0 && (onLandBranches || onLandBranch) && (
            <>
              <button
                type="button"
                data-testid="strip-land-selected"
                className="tg-action-btn primary"
                onClick={handleLandSelected}
              >
                <GitMerge size={11.5} />
                <span>{messages.turnGraphLandSelected(selectedIds.size)}</span>
              </button>
              <button
                type="button"
                className="tg-action-btn"
                onClick={() => setSelectedIds(new Set())}
              >
                {messages.turnGraphClearSelection}
              </button>
            </>
          )}
          {selectedIds.size === 0 &&
            landableBranches.length >= 2 &&
            (onLandBranches || onLandBranch) && (
              <button
                type="button"
                data-testid="strip-land-all"
                className="tg-action-btn"
                onClick={handleLandAllActive}
              >
                <GitMerge size={11.5} />
                <span>{messages.turnGraphLandAllActive}</span>
              </button>
            )}
          {visibleBranches.length >= 2 && (
            <button
              type="button"
              data-testid="strip-compare-toggle"
              className={`tg-action-btn ${compareTwo ? "active" : ""}`}
              title={
                compareTwo
                  ? messages.branchStripSingleView
                  : messages.branchStripCompareTwoView
              }
              aria-pressed={compareTwo}
              onClick={() => setCompareTwo((v) => !v)}
            >
              {compareTwo ? (
                <Columns2 size={11.5} />
              ) : (
                <SquareSplitHorizontal size={11.5} />
              )}
              <span>
                {compareTwo
                  ? messages.branchStripCompareTwoView
                  : messages.branchStripSingleView}
              </span>
            </button>
          )}
        </div>
      </div>

      {/* #3: Scalable single horizontally scrollable Model Tab bar (supports up to 10 models cleanly) */}
      <div
        className="branch-tab-bar"
        role="tablist"
        aria-label={messages.branchStripTitle(visibleBranches.length, adoptedCount)}
      >
        {visibleBranches.map((branch) => {
          const tabLabel = resolveBranchDisplayLabel(branch, agentNameById, messages);
          const isStreaming = Boolean(streamingBranchIds?.has(branch.branchId));
          const isDisplayed = displayedIdSet.has(branch.branchId);
          const isSelected = selectedIds.has(branch.branchId);
          const dotState = isStreaming
            ? "streaming"
            : branch.status === "landed"
              ? "landed"
              : "active";

          return (
            <div
              key={branch.branchId}
              className={`branch-tab-pill ${isDisplayed ? "is-active" : ""} ${
                branch.status === "landed" ? "is-landed" : ""
              }`}
              data-testid={`branch-tab-${branch.branchId}`}
            >
              {landableIdSet.has(branch.branchId) && (
                <button
                  type="button"
                  className={`tg-check ${isSelected ? "checked" : ""}`}
                  role="checkbox"
                  aria-checked={isSelected}
                  aria-label={messages.turnGraphSelectBranchAria(tabLabel)}
                  onClick={(e) => {
                    e.stopPropagation();
                    toggleSelect(branch.branchId);
                  }}
                >
                  {isSelected && <Check size={9.5} strokeWidth={3} />}
                </button>
              )}
              <button
                type="button"
                role="tab"
                aria-selected={isDisplayed}
                className="branch-tab-trigger"
                onClick={() => handleSelectTab(branch.branchId)}
              >
                <ProviderGlyph agentId={branch.agentProfileId} size={12.5} branded />
                <span className="branch-tab-label">{tabLabel}</span>
                <span className={`branch-tab-dot is-${dotState}`} />
              </button>
            </div>
          );
        })}
      </div>

      <div
        className={`branch-compare-grid ${isComparingTwo ? "" : "is-single"}`}
        data-testid="branch-compare-grid"
      >
        {displayedBranches.map((branch) => (
          <InlineBranchCard
            key={branch.branchId}
            branch={branch}
            entries={entries}
            sessionId={sessionId}
            workspacePath={workspacePath}
            showThoughts={showThoughts}
            hasLandedSibling={hasLandedSibling && branch.status !== "landed"}
            selected={selectedIds.has(branch.branchId)}
            isStreaming={Boolean(streamingBranchIds?.has(branch.branchId))}
            isLanding={Boolean(landingBranchIds?.has(branch.branchId))}
            agentNameById={agentNameById}
            nodeNameById={nodeNameById}
            messages={messages}
            detailController={detailController}
            onOpenChildSession={onOpenChildSession}
            onToggleSelect={() => toggleSelect(branch.branchId)}
            onInspect={() => onInspectBranch(branch.branchId)}
            onReopen={
              onReopenBranch ? () => onReopenBranch(branch.branchId) : undefined
            }
            onLand={
              onLandBranch
                ? (opts) => onLandBranch(branch.branchId, opts)
                : undefined
            }
            onPrune={
              onPruneBranch ? () => onPruneBranch(branch.branchId) : undefined
            }
            onTogglePin={
              onTogglePinBranch
                ? () => onTogglePinBranch(branch.branchId, !branch.pinned)
                : undefined
            }
            onCancel={
              onCancelBranch ? () => onCancelBranch(branch.branchId) : undefined
            }
            onPeek={
              onPeekBranch ? () => onPeekBranch(branch.branchId) : undefined
            }
            onSelectEntry={onSelectEntry}
            onOpenFile={onOpenFile}
            imageResolver={imageResolver}
            onOpenLightbox={onOpenLightbox}
            onQuote={onQuote}
            onOpenTurnGraph={onOpenTurnGraph}
          />
        ))}
      </div>
    </section>
  );
}
