import { useMemo, useState } from "react";
import {
  ChevronRight,
  Clock,
  Folder,
  FolderOpen,
  Inbox,
  Pin,
  RefreshCw,
  SlidersHorizontal,
  Tag,
  WifiOff,
  X,
} from "lucide-react";

import type { HubSocketStatus } from "../../core/api/hubSocket";
import type { HubNodeInfo, RemoteSessionRef } from "../../core/api/types";
import type { Locale } from "../../core/i18n/messages";
import { getKnowledgeMessages } from "./i18n";
import {
  buildKnowledgeSessionItems,
  filterKnowledgeSessions,
  getTagDisplayLabel,
  groupSessionsByTimeWindow,
  groupSessionsByTopicFolder,
  INBOX_FOLDER_ID,
  selectActiveFolders,
  selectActiveTags,
  type KnowledgeSessionItem,
  type KnowledgeState,
} from "./knowledgeStore";
import { SessionFilingPopover } from "./SessionFilingPopover";
import { sourceAnchorSessionKey, type SourceAnchor } from "./types";
import type { FileSessionMutationInput } from "./useKnowledge";
import "./knowledge.css";

export type KnowledgeSubViewMode = "topics" | "time";

export interface KnowledgeSidebarSectionProps {
  state: KnowledgeState;
  authorityNode: HubNodeInfo | null;
  wsStatus: HubSocketStatus;
  nodes: HubNodeInfo[];
  activeRemoteRef: RemoteSessionRef | null;
  searchQuery?: string;
  locale: Locale;
  mutatingSessionKey?: string | null;
  nowMs?: number;
  onSelectRemoteSession: (nodeId: string, sessionId: string) => void;
  onFileSession: (input: FileSessionMutationInput) => Promise<boolean> | boolean;
  onToggleSessionPin: (anchor: SourceAnchor, nextPinned: boolean) => Promise<boolean> | boolean;
  onRefresh: (forceSnapshot?: boolean) => Promise<void> | void;
  onSwitchToProjects?: () => void;
}

const FOLDER_COLOR_SWATCH: Record<string, string> = {
  amber: "#d9a45b",
  cyan: "#38bdf8",
  emerald: "#10b981",
  violet: "#a78bfa",
  rose: "#f472b6",
  orange: "#f06428",
  blue: "#4b8bf5",
};

function folderColorHex(colorToken?: string | null): string | undefined {
  if (!colorToken) return undefined;
  return FOLDER_COLOR_SWATCH[colorToken.trim().toLowerCase()];
}

function formatCompactAge(timestampMs: number, nowMs: number, nowLabel: string): string {
  if (!timestampMs || timestampMs <= 0) return "";
  const diffSec = Math.max(0, Math.floor((nowMs - timestampMs) / 1000));
  if (diffSec < 60) return nowLabel;
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h`;
  return `${Math.floor(diffSec / 86400)}d`;
}

/**
 * Thin ADR 0016 Knowledge & Taxonomy projection for the workbench sidebar.
 *
 * Enforces Dual Glanceable Legibility:
 * - Low-cardinality Topic Folders + Dynamic Time View (Today / Week / Month / Earlier)
 * - Canonical Tag filter chips with transparent alias folding
 * - 1-line digest summaries and `userPinned` badges (zero cryptic raw IDs)
 * - Graceful offline / no-authority empty state that never blocks normal usage
 */
// eslint-disable-next-line complexity -- legacy sidebar section (32/30); split in follow-up refactor.
export function KnowledgeSidebarSection({
  state,
  authorityNode,
  wsStatus,
  nodes,
  activeRemoteRef,
  searchQuery = "",
  locale,
  mutatingSessionKey = null,
  nowMs,
  onSelectRemoteSession,
  onFileSession,
  onToggleSessionPin,
  onRefresh,
  onSwitchToProjects,
}: KnowledgeSidebarSectionProps) {
  const km = useMemo(() => getKnowledgeMessages(locale), [locale]);
  const [subView, setSubView] = useState<KnowledgeSubViewMode>("topics");
  const [selectedFolderFilter, setSelectedFolderFilter] = useState<string | null>(null);
  const [selectedTagFilter, setSelectedTagFilter] = useState<string | null>(null);
  const [collapsedFolders, setCollapsedFolders] = useState<Record<string, boolean>>({});

  const effectiveNowMs = nowMs ?? Date.now();
  const isAuthorityOnline = Boolean(authorityNode && wsStatus === "connected");
  const showOfflineEmptyState = !state.hydrated && !isAuthorityOnline;

  const allItems = useMemo(
    () => buildKnowledgeSessionItems(state, nodes),
    [state, nodes],
  );

  const activeFolders = useMemo(() => selectActiveFolders(state), [state]);
  const activeTags = useMemo(() => selectActiveTags(state), [state]);

  const filteredItems = useMemo(
    () =>
      filterKnowledgeSessions(allItems, state, {
        folderId: selectedFolderFilter,
        tagOrAlias: selectedTagFilter,
        query: searchQuery,
      }),
    [allItems, state, selectedFolderFilter, selectedTagFilter, searchQuery],
  );

  const folderGroups = useMemo(
    () =>
      groupSessionsByTopicFolder(filteredItems, state, {
        includeEmptyFolders: !searchQuery.trim() && !selectedTagFilter && !selectedFolderFilter,
        inboxLabel: km.inboxLabel,
      }),
    [filteredItems, state, searchQuery, selectedTagFilter, selectedFolderFilter, km.inboxLabel],
  );

  const timeGroups = useMemo(
    () => groupSessionsByTimeWindow(filteredItems, effectiveNowMs),
    [filteredItems, effectiveNowMs],
  );

  const activeSessionItem = useMemo(() => {
    if (!activeRemoteRef) return null;
    const key = sourceAnchorSessionKey(activeRemoteRef);
    return allItems.find((i) => i.sessionKey === key) ?? null;
  }, [activeRemoteRef, allItems]);

  const hasActiveFilters = Boolean(selectedFolderFilter || selectedTagFilter);

  function toggleFolderCollapse(folderId: string) {
    setCollapsedFolders((prev) => ({
      ...prev,
      [folderId]: !prev[folderId],
    }));
  }

  function renderSessionRow(item: KnowledgeSessionItem) {
    const isActive =
      activeRemoteRef?.nodeId === item.nodeId &&
      activeRemoteRef?.sessionId === item.sessionId;
    const isMutating = mutatingSessionKey === item.sessionKey;
    const visibleTags = item.topicTags.slice(0, 3);
    const extraTags = Math.max(0, item.topicTags.length - visibleTags.length);
    const ageLabel = item.hasPendingApproval
      ? km.statusApproval
      : item.isLive
        ? km.statusLive
        : formatCompactAge(item.updatedAtMs, effectiveNowMs, km.ageNow);

    return (
      <div
        key={item.sessionKey}
        className={`kb-session-row ${isActive ? "active" : ""} ${item.userPinned ? "pinned" : ""}`}
        data-testid={`kb-session-row-${item.sessionId}`}
      >
        <button
          type="button"
          className="kb-session-main"
          title={item.title}
          onClick={() => onSelectRemoteSession(item.nodeId, item.sessionId)}
        >
          <div className="kb-session-row1">
            {item.userPinned && (
              <Pin
                size={10.5}
                className="kb-row-pin-badge"
                aria-label={km.pinnedBadge}
                data-testid={`kb-pinned-badge-${item.sessionId}`}
              />
            )}
            <span className="kb-session-title">{item.title}</span>
            {ageLabel && (
              <span
                className={`kb-session-age ${
                  item.hasPendingApproval ? "warn" : item.isLive ? "accent" : ""
                }`}
              >
                {ageLabel}
              </span>
            )}
          </div>

          {item.digestSummary && (
            <div className="kb-session-digest" title={item.digestSummary}>
              {item.digestSummary}
            </div>
          )}

          <div className="kb-session-meta">
            <span className={`kb-node-label ${item.isOnlineNode ? "" : "offline"}`}>
              {item.nodeLabel}
            </span>
            {subView === "time" && item.folderName && (
              <span className="kb-folder-pill">{item.folderName}</span>
            )}
            {visibleTags.map((tagId) => (
              <span key={tagId} className="kb-inline-tag">
                #{getTagDisplayLabel(tagId, state.tagsById)}
              </span>
            ))}
            {extraTags > 0 && <span className="kb-inline-tag muted">+{extraTags}</span>}
          </div>
        </button>

        <div className="kb-session-actions">
          <button
            type="button"
            className={`kb-icon-btn compact ${item.userPinned ? "pinned" : ""}`}
            disabled={!isAuthorityOnline || isMutating}
            title={km.pinLabel}
            aria-label={`${km.pinLabel}: ${item.title}`}
            onClick={(e) => {
              e.stopPropagation();
              void onToggleSessionPin(
                { nodeId: item.nodeId, sessionId: item.sessionId, entryId: null },
                !item.userPinned,
              );
            }}
          >
            <Pin size={11} />
          </button>

          <SessionFilingPopover
            item={item}
            state={state}
            activeFolders={activeFolders}
            activeTags={activeTags}
            messages={km}
            disabled={!isAuthorityOnline}
            saving={isMutating}
            onSave={onFileSession}
            trigger={
              <button
                type="button"
                className="kb-icon-btn compact"
                disabled={!isAuthorityOnline}
                title={km.filePopoverTitle}
                aria-label={`${km.fileAction}: ${item.title}`}
                onClick={(e) => e.stopPropagation()}
              >
                <SlidersHorizontal size={11} />
              </button>
            }
          />
        </div>
      </div>
    );
  }

  if (showOfflineEmptyState) {
    return (
      <div className="kb-empty-state" data-testid="kb-offline-empty-state">
        <div className="kb-empty-icon">
          <WifiOff size={18} />
        </div>
        <div className="kb-empty-title">{km.offlineTitle}</div>
        <p className="kb-empty-body">{km.offlineBody}</p>
        {onSwitchToProjects && (
          <button
            type="button"
            className="kb-btn-secondary"
            onClick={onSwitchToProjects}
          >
            {km.backToProjects}
          </button>
        )}
      </div>
    );
  }

  return (
    <div className="kb-section" data-testid="knowledge-sidebar-section">
      {/* Sub-view switcher (Topics vs Time) + sync status */}
      <div className="kb-toolbar">
        <div
          className="sidebar-mode-switch kb-subview-tabs"
          role="tablist"
          aria-label="Knowledge view mode"
        >
          <button
            type="button"
            role="tab"
            aria-selected={subView === "topics"}
            className={`sidebar-mode-btn kb-subview-tab ${subView === "topics" ? "active" : ""}`}
            onClick={() => setSubView("topics")}
          >
            <Folder size={11.5} />
            <span>{km.viewTopics}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={subView === "time"}
            className={`sidebar-mode-btn kb-subview-tab ${subView === "time" ? "active" : ""}`}
            onClick={() => setSubView("time")}
          >
            <Clock size={11.5} />
            <span>{km.viewTime}</span>
          </button>
        </div>

        <button
          type="button"
          className={`kb-icon-btn ${state.syncStatus === "syncing" ? "spinning" : ""}`}
          disabled={!isAuthorityOnline || state.syncStatus === "syncing"}
          title={
            authorityNode && state.hydrated
              ? km.syncedRevTooltip(state.rev, authorityNode.name || "Authority")
              : km.refreshTooltip
          }
          aria-label={km.refreshTooltip}
          onClick={() => void onRefresh(false)}
        >
          <RefreshCw size={12} />
        </button>
      </div>

      {/* Non-blocking sync error banner */}
      {state.syncStatus === "error" && state.lastError && (
        <div className="kb-error-strip">
          <span className="kb-error-text">{state.lastError}</span>
          {isAuthorityOnline && (
            <button
              type="button"
              className="kb-link-btn"
              onClick={() => void onRefresh(true)}
            >
              {km.retrySync}
            </button>
          )}
        </div>
      )}

      {/* Compact Active Session Quick-File Pill */}
      {activeSessionItem && isAuthorityOnline && (
        <div className="kb-active-pill" data-testid="kb-active-session-pill">
          <div className="kb-active-pill-info">
            <span className="kb-active-pill-folder">
              {activeSessionItem.userPinned && <Pin size={10} className="kb-row-pin-badge" />}
              <span>{activeSessionItem.folderName ?? km.inboxLabel}</span>
            </span>
            {activeSessionItem.topicTags.length > 0 && (
              <span className="kb-active-pill-tags">
                {activeSessionItem.topicTags
                  .slice(0, 2)
                  .map((t) => `#${getTagDisplayLabel(t, state.tagsById)}`)
                  .join(" ")}
              </span>
            )}
          </div>
          <SessionFilingPopover
            item={activeSessionItem}
            state={state}
            activeFolders={activeFolders}
            activeTags={activeTags}
            messages={km}
            saving={mutatingSessionKey === activeSessionItem.sessionKey}
            onSave={onFileSession}
            trigger={
              <button type="button" className="kb-active-pill-btn">
                <SlidersHorizontal size={10.5} />
                <span>{km.fileAction}</span>
              </button>
            }
          />
        </div>
      )}

      {/* Canonical Tag filter chips (low-cardinality, sorted by usage) */}
      {activeTags.length > 0 && (
        <div className="kb-tag-bar" role="group" aria-label={km.tagsLabel}>
          <Tag size={10.5} className="kb-tag-bar-icon" aria-hidden="true" />
          <div className="kb-chip-list">
            {activeTags.slice(0, 12).map((tag) => {
              const selected = selectedTagFilter === tag.id;
              return (
                <button
                  key={tag.id}
                  type="button"
                  aria-pressed={selected}
                  className={`kb-chip sm ${selected ? "active" : ""}`}
                  onClick={() => setSelectedTagFilter(selected ? null : tag.id)}
                >
                  <span>#{tag.canonicalName}</span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Quick folder filter strip in Time view */}
      {subView === "time" && activeFolders.length > 0 && (
        <div className="kb-chip-list">
          {activeFolders.slice(0, 8).map((folder) => {
            const selected = selectedFolderFilter === folder.id;
            const swatch = folderColorHex(folder.colorToken);
            return (
              <button
                key={folder.id}
                type="button"
                aria-pressed={selected}
                className={`kb-chip sm ${selected ? "active" : ""}`}
                onClick={() => setSelectedFolderFilter(selected ? null : folder.id)}
              >
                {swatch && (
                  <span
                    className="kb-color-dot"
                    style={{ backgroundColor: swatch }}
                    aria-hidden="true"
                  />
                )}
                <span>{folder.name}</span>
              </button>
            );
          })}
          <button
            type="button"
            aria-pressed={selectedFolderFilter === INBOX_FOLDER_ID}
            className={`kb-chip sm ${selectedFolderFilter === INBOX_FOLDER_ID ? "active" : ""}`}
            onClick={() =>
              setSelectedFolderFilter(
                selectedFolderFilter === INBOX_FOLDER_ID ? null : INBOX_FOLDER_ID,
              )
            }
          >
            <span>{km.inboxLabel}</span>
          </button>
        </div>
      )}

      {hasActiveFilters && (
        <div className="kb-active-filter-row">
          <button
            type="button"
            className="kb-clear-filters-btn"
            onClick={() => {
              setSelectedFolderFilter(null);
              setSelectedTagFilter(null);
            }}
          >
            <X size={10.5} />
            <span>{km.clearFilters}</span>
          </button>
        </div>
      )}

      {/* Main Projection: Topic Folders OR Dynamic Time Windows */}
      {subView === "topics" ? (
        <div className="kb-groups" data-testid="kb-topics-view">
          {folderGroups.length === 0 ? (
            <div className="sidebar-empty">{km.noMatchingSessions}</div>
          ) : (
            folderGroups.map((group) => {
              const isExpanded = !collapsedFolders[group.folderId];
              const swatch = folderColorHex(group.folder?.colorToken);
              return (
                <div key={group.folderId} className="kb-group">
                  <button
                    type="button"
                    className="kb-group-header"
                    aria-expanded={isExpanded}
                    onClick={() => toggleFolderCollapse(group.folderId)}
                  >
                    <ChevronRight
                      size={11.5}
                      className={`tree-chevron ${isExpanded ? "expanded" : ""}`}
                    />
                    {group.isInbox ? (
                      <Inbox size={12} className="kb-group-icon" />
                    ) : isExpanded ? (
                      <FolderOpen
                        size={12}
                        className="kb-group-icon"
                        style={swatch ? { color: swatch } : undefined}
                      />
                    ) : (
                      <Folder
                        size={12}
                        className="kb-group-icon"
                        style={swatch ? { color: swatch } : undefined}
                      />
                    )}
                    <span className="kb-group-name">{group.name}</span>
                    {group.folder?.userPinned && (
                      <Pin
                        size={9.5}
                        className="kb-folder-pin-icon"
                        aria-label={km.pinnedBadge}
                      />
                    )}
                    <span className="kb-group-count">{group.items.length}</span>
                  </button>

                  {isExpanded && (
                    <div className="kb-group-items">
                      {group.items.length === 0 ? (
                        <div className="kb-group-empty">{km.emptyFolderHint}</div>
                      ) : (
                        group.items.map((item) => renderSessionRow(item))
                      )}
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      ) : (
        <div className="kb-groups" data-testid="kb-time-view">
          {timeGroups.length === 0 ? (
            <div className="sidebar-empty">{km.noMatchingSessions}</div>
          ) : (
            timeGroups.map((group) => (
              <div
                key={group.bucket}
                className="kb-group"
                data-testid={`kb-time-bucket-${group.bucket}`}
              >
                <div className="kb-time-header">
                  <span>{km.timeBuckets[group.bucket]}</span>
                  <span className="kb-group-count">{group.items.length}</span>
                </div>
                <div className="kb-group-items">
                  {group.items.map((item) => renderSessionRow(item))}
                </div>
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
}
