import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Check,
  ChevronDown,
  ChevronRight,
  Columns2,
  Eye,
  FolderGit2,
  GitBranch,
  GitMerge,
  LayoutList,
  Loader2,
  Maximize2,
  MoreHorizontal,
  Pin,
  RefreshCw,
  Square,
  Trash2,
  Wrench,
} from "lucide-react";

import type { SideBranchRecord, TranscriptEntry } from "../api/types";
import type { Messages } from "../i18n/messages";
import {
  resolveAgentDisplayName,
  resolveBranchDisplayLabel,
} from "./branchHelpers";
import { MarkdownView, type RemoteImageResolver } from "./MarkdownView";
import { ProviderGlyph } from "./ProviderGlyph";

export interface AnchorSideBranchesStripProps {
  anchorEntryId: string;
  branches: SideBranchRecord[];
  entries: TranscriptEntry[];
  agentNameById?: ReadonlyMap<string, string>;
  streamingBranchIds?: ReadonlySet<string>;
  landingBranchIds?: ReadonlySet<string>;
  messages: Messages;
  onInspectBranch: (branchId: string) => void;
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
  onOpenLightbox?: (src: string, alt: string) => void;
}

function InlineBranchCard({
  branch,
  entries,
  hasLandedSibling,
  selected,
  isStreaming,
  isLanding,
  agentNameById,
  messages,
  onToggleSelect,
  onInspect,
  onLand,
  onPrune,
  onTogglePin,
  onCancel,
  onPeek,
  onSelectEntry,
  onOpenFile,
  imageResolver,
  onOpenLightbox,
}: {
  branch: SideBranchRecord;
  entries: TranscriptEntry[];
  hasLandedSibling: boolean;
  selected: boolean;
  isStreaming: boolean;
  isLanding: boolean;
  agentNameById?: ReadonlyMap<string, string>;
  messages: Messages;
  onToggleSelect: () => void;
  onInspect: () => void;
  onLand?: (options?: { switchAdopted?: boolean }) => void;
  onPrune?: () => void;
  onTogglePin?: () => void;
  onCancel?: () => void;
  onPeek?: () => void;
  onSelectEntry?: (entryId: string) => void;
  onOpenFile?: (path: string, line?: number) => void;
  imageResolver?: RemoteImageResolver;
  onOpenLightbox?: (src: string, alt: string) => void;
}) {
  const [thoughtOpen, setThoughtOpen] = useState(false);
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

  const branchEntries = useMemo(
    () =>
      entries.filter((e) => e.branchId === branch.branchId && !e.detached),
    [branch.branchId, entries],
  );

  const latestThought = useMemo(() => {
    for (let i = branchEntries.length - 1; i >= 0; i -= 1) {
      const e = branchEntries[i];
      if (e.type === "thought" && e.text.trim()) return e;
    }
    return null;
  }, [branchEntries]);

  const latestAssistant = useMemo(() => {
    for (let i = branchEntries.length - 1; i >= 0; i -= 1) {
      const e = branchEntries[i];
      if (e.type === "assistant_message") return e;
    }
    return null;
  }, [branchEntries]);

  const toolCallCount = useMemo(
    () => branchEntries.filter((e) => e.type === "tool_call").length,
    [branchEntries],
  );

  const label = resolveBranchDisplayLabel(branch, agentNameById, messages);
  const agentName = resolveAgentDisplayName(branch.agentProfileId, agentNameById);
  const policyBadge =
    branch.returnPolicy === "agent_decided"
      ? messages.branchCardPolicyAgentDecided
      : branch.returnPolicy === "direct"
        ? messages.branchCardPolicyDirect
        : null;

  return (
    <article
      className={`branch-card ${branch.status === "landed" ? "landed" : ""} ${selected ? "selected" : ""}`}
      data-testid={`branch-card-${branch.branchId}`}
    >
      <div className="branch-card-header">
        <div className="branch-card-ident">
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
              style={{ cursor: branch.summaryEntryId && onSelectEntry ? "pointer" : "default" }}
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
        {latestThought && (
          <div className="branch-card-thought">
            <button
              type="button"
              className="branch-card-thought-toggle"
              aria-expanded={thoughtOpen}
              onClick={() => setThoughtOpen((v) => !v)}
            >
              {thoughtOpen ? <ChevronDown size={11} /> : <ChevronRight size={11} />}
              <span>
                {!latestThought.completedAt
                  ? messages.thinkingLabel
                  : messages.thoughtLabel}
              </span>
            </button>
            {thoughtOpen && (
              <div className="branch-card-thought-body">{latestThought.text}</div>
            )}
          </div>
        )}

        {toolCallCount > 0 && (
          <div className="branch-card-tools-note">
            <Wrench size={11} />
            <span>{messages.toolStepsSummary(toolCallCount)}</span>
          </div>
        )}

        {latestAssistant && latestAssistant.text.trim().length > 0 ? (
          <MarkdownView
            content={latestAssistant.text}
            streaming={Boolean(latestAssistant.isStreaming)}
            copyLabel={messages.copyCode}
            copiedLabel={messages.copied}
            onOpenFile={onOpenFile}
            imageResolver={imageResolver}
            onOpenLightbox={onOpenLightbox}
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
              disabled={isLanding}
              onClick={() => onLand({ switchAdopted: false })}
            >
              {isLanding ? (
                <Loader2 size={11} className="spin-icon" />
              ) : (
                <GitMerge size={11} />
              )}
              <span>
                {hasLandedSibling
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
              <RefreshCw size={11} />
              <span>{messages.turnGraphRelandAction}</span>
            </button>
          )}

          {(onPrune || onTogglePin || onPeek || (onLand && hasLandedSibling && branch.status === "active")) && (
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
  agentNameById,
  streamingBranchIds,
  landingBranchIds,
  messages,
  onInspectBranch,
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
}: AnchorSideBranchesStripProps) {
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [compactMode, setCompactMode] = useState(false);

  const visibleBranches = useMemo(
    () => branches.filter((b) => b.status !== "detached"),
    [branches],
  );

  // Prune stale selections if branches change
  useEffect(() => {
    const valid = new Set(visibleBranches.map((b) => b.branchId));
    setSelectedIds((prev) => {
      let changed = false;
      const next = new Set<string>();
      for (const id of prev) {
        if (valid.has(id)) next.add(id);
        else changed = true;
      }
      return changed ? next : prev;
    });
  }, [visibleBranches]);

  const adoptedCount = useMemo(
    () => visibleBranches.filter((b) => b.status === "landed").length,
    [visibleBranches],
  );

  const activeBranches = useMemo(
    () => visibleBranches.filter((b) => b.status === "active"),
    [visibleBranches],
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
    const ordered = visibleBranches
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
  }, [onLandBranch, onLandBranches, selectedIds, visibleBranches]);

  const handleLandAllActive = useCallback(() => {
    const ordered = activeBranches.map((b) => b.branchId);
    if (ordered.length === 0) return;
    if (onLandBranches) {
      onLandBranches(ordered, { switchAdopted: false });
    } else if (onLandBranch) {
      for (const id of ordered) {
        onLandBranch(id, { switchAdopted: false });
      }
    }
    setSelectedIds(new Set());
  }, [activeBranches, onLandBranch, onLandBranches]);

  if (visibleBranches.length === 0) return null;

  const hasLandedSibling = adoptedCount > 0;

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
            activeBranches.length >= 2 &&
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
              className="tg-icon-btn"
              title={
                compactMode
                  ? messages.branchStripCompareView
                  : messages.branchStripCompactView
              }
              aria-label={
                compactMode
                  ? messages.branchStripCompareView
                  : messages.branchStripCompactView
              }
              onClick={() => setCompactMode((v) => !v)}
            >
              {compactMode ? <Columns2 size={13} /> : <LayoutList size={13} />}
            </button>
          )}
        </div>
      </div>

      <div className={`branch-grid ${compactMode ? "compact" : ""}`}>
        {visibleBranches.map((branch) => (
          <InlineBranchCard
            key={branch.branchId}
            branch={branch}
            entries={entries}
            hasLandedSibling={hasLandedSibling && branch.status !== "landed"}
            selected={selectedIds.has(branch.branchId)}
            isStreaming={Boolean(streamingBranchIds?.has(branch.branchId))}
            isLanding={Boolean(landingBranchIds?.has(branch.branchId))}
            agentNameById={agentNameById}
            messages={messages}
            onToggleSelect={() => toggleSelect(branch.branchId)}
            onInspect={() => onInspectBranch(branch.branchId)}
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
          />
        ))}
      </div>
    </section>
  );
}
