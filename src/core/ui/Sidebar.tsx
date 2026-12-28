import { useEffect, useMemo, useState } from "react";
import { motion } from "motion/react";
import {
  Check,
  ChevronRight,
  Folder,
  FolderOpen,
  GitBranch,
  Loader2,
  MessageSquare,
  Monitor,
  Pencil,
  Plus,
  Search,
  Settings,
  Shield,
  Trash2,
  X,
} from "lucide-react";

import type {
  CloudSessionRecord,
  HubNodeInfo,
  HubNodeProject,
  RemoteSessionHeader,
  RemoteSessionRef,
} from "../api/types";
import {
  isActiveTurnSessionStatus,
  isNeedsPermissionSessionStatus,
  normalizeSessionStatus,
} from "../c2c/remoteSessionState";
import type { Messages } from "../i18n/messages";
import { AERO_ACCORDION, AERO_SPRING, AeroPresence } from "./motionPresets";
import { ProviderGlyph } from "./ProviderGlyph";

export type ActivePage = "workbench" | "admin" | "settings";
export type SidebarViewMode = "projects" | "knowledge";

export interface CreateRemoteSessionFormInput {
  projectId?: string;
  workspacePath?: string;
  agentId?: string;
  title?: string;
}

export interface SidebarProps {
  open: boolean;
  width: number;
  resizing?: boolean;
  activePage: ActivePage;
  sessions: CloudSessionRecord[];
  hasMoreCloudSessions?: boolean;
  loadingMoreCloudSessions?: boolean;
  onLoadMoreCloudSessions?: () => void;
  activeSessionId: string | null;
  activeRemoteRef: RemoteSessionRef | null;
  nodes: HubNodeInfo[];
  loadingMoreNodeIds?: ReadonlySet<string>;
  onLoadMoreNodeSessions?: (nodeId: string) => void;
  messages: Messages;
  onStartResize?: (e: React.PointerEvent<HTMLDivElement>) => void;
  onResetWidth?: () => void;
  onSelectPage: (page: ActivePage) => void;
  onNewSession: () => void;
  onSelectSession: (id: string) => void;
  onRenameSession?: (id: string, title: string) => Promise<void> | void;
  onDeleteSession?: (id: string) => Promise<void> | void;
  onSelectRemoteSession: (nodeId: string, sessionId: string) => void;
  onOpenCreateRemote: (
    nodeId: string,
    opts?: { projectId?: string; workspacePath?: string },
  ) => void;
  sidebarMode?: SidebarViewMode;
  onSidebarModeChange?: (mode: SidebarViewMode) => void;
  renderKnowledgeView?: (searchQuery: string) => React.ReactNode;
}

function formatRelative(iso?: string | null): string {
  if (!iso) return "";
  const ts = Date.parse(iso);
  if (Number.isNaN(ts)) return "";
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return "now";
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h`;
  return `${Math.floor(diffSec / 86400)}d`;
}

function remoteStatusDotClass(sess: RemoteSessionHeader): string {
  if (
    sess.hasPendingPermission ||
    sess.hasPendingQuestion ||
    isNeedsPermissionSessionStatus(sess.status)
  ) {
    return "warn pulse";
  }
  if (normalizeSessionStatus(sess.status) === "error") {
    return "danger";
  }
  if (isActiveTurnSessionStatus(sess.status)) {
    return "accent pulse";
  }
  if (sess.isActive) {
    return "ok";
  }
  return "";
}

function normalizePath(p?: string | null): string {
  return (p ?? "").replaceAll("\\", "/").replace(/\/+$/, "").toLowerCase();
}

interface NodeProjectBucket {
  project: HubNodeProject;
  key: string;
  label: string;
  sessions: RemoteSessionHeader[];
}

function groupNodeSessions(
  node: HubNodeInfo,
  visibleSessions: RemoteSessionHeader[],
): { buckets: NodeProjectBucket[]; unassigned: RemoteSessionHeader[] } {
  const projects = node.projects ?? [];
  if (projects.length === 0) {
    return { buckets: [], unassigned: visibleSessions };
  }

  const byProject = new Map<string, NodeProjectBucket>();
  const ordered: NodeProjectBucket[] = [];
  for (const proj of projects) {
    const key = proj.id || proj.rootPath || proj.path || proj.displayName || "proj";
    const label =
      proj.displayName ||
      proj.name ||
      (proj.rootPath || proj.path || "").replaceAll("\\", "/").split("/").filter(Boolean).pop() ||
      "Project";
    const bucket: NodeProjectBucket = { project: proj, key, label, sessions: [] };
    byProject.set(key, bucket);
    ordered.push(bucket);
  }

  const unassigned: RemoteSessionHeader[] = [];
  for (const sess of visibleSessions) {
    let matched: NodeProjectBucket | undefined;
    if (sess.projectId && byProject.has(sess.projectId)) {
      matched = byProject.get(sess.projectId);
    } else if (sess.workspacePath) {
      const wsNorm = normalizePath(sess.workspacePath);
      matched = ordered.find((b) => {
        const rootNorm = normalizePath(b.project.rootPath || b.project.path);
        if (rootNorm && (wsNorm === rootNorm || wsNorm.startsWith(`${rootNorm}/`))) {
          return true;
        }
        return (b.project.workspaces ?? []).some((w) => normalizePath(w.path) === wsNorm);
      });
    }
    if (matched) {
      matched.sessions.push(sess);
    } else {
      unassigned.push(sess);
    }
  }

  // Sort projects with active/more sessions near top while keeping empty projects reachable
  ordered.sort((a, b) => {
    if ((a.sessions.length > 0) !== (b.sessions.length > 0)) {
      return a.sessions.length > 0 ? -1 : 1;
    }
    return b.sessions.length - a.sessions.length;
  });

  return { buckets: ordered, unassigned };
}

export function Sidebar({
  open,
  width,
  resizing = false,
  activePage,
  sessions,
  hasMoreCloudSessions = false,
  loadingMoreCloudSessions = false,
  onLoadMoreCloudSessions,
  activeSessionId,
  activeRemoteRef,
  nodes,
  loadingMoreNodeIds,
  onLoadMoreNodeSessions,
  messages,
  onStartResize,
  onResetWidth,
  onSelectPage,
  onNewSession,
  onSelectSession,
  onRenameSession,
  onDeleteSession,
  onSelectRemoteSession,
  onOpenCreateRemote,
  sidebarMode = "projects",
  onSidebarModeChange,
  renderKnowledgeView,
}: SidebarProps) {
  const [query, setQuery] = useState("");
  const [editingSessionId, setEditingSessionId] = useState<string | null>(null);
  const [editingTitle, setEditingTitle] = useState("");
  // Nodes start collapsed by default; user clicks always win!
  const [expandedNodeIds, setExpandedNodeIds] = useState<Record<string, boolean>>({});
  const [collapsedProjectKeys, setCollapsedProjectKeys] = useState<Record<string, boolean>>({});
  const [expandedBucketLimits, setExpandedBucketLimits] = useState<Record<string, number>>({});

  // Auto-expand ONLY once when activeRemoteRef changes, never fighting manual collapse clicks.
  useEffect(() => {
    if (!activeRemoteRef) return;
    setExpandedNodeIds((prev) =>
      prev[activeRemoteRef.nodeId] ? prev : { ...prev, [activeRemoteRef.nodeId]: true },
    );
    const node = nodes.find((n) => n.nodeId === activeRemoteRef.nodeId);
    if (!node) return;
    const { buckets } = groupNodeSessions(node, node.sessions ?? []);
    const owner = buckets.find((b) =>
      b.sessions.some((s) => s.id === activeRemoteRef.sessionId),
    );
    if (owner) {
      const pKey = `${node.nodeId}::${owner.key}`;
      setCollapsedProjectKeys((prev) =>
        prev[pKey] ? { ...prev, [pKey]: false } : prev,
      );
    }
    // Intentionally depend only on activeRemoteRef identity so user collapse clicks are preserved.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeRemoteRef?.nodeId, activeRemoteRef?.sessionId]);

  const q = query.trim().toLowerCase();

  const filteredSessions = useMemo(() => {
    if (!q) return sessions;
    return sessions.filter(
      (s) =>
        s.title.toLowerCase().includes(q) ||
        s.providerId.toLowerCase().includes(q) ||
        (s.model ?? "").toLowerCase().includes(q),
    );
  }, [sessions, q]);

  function toggleNodeExpanded(nodeId: string) {
    setExpandedNodeIds((prev) => ({
      ...prev,
      [nodeId]: !prev[nodeId],
    }));
  }

  function toggleProjectExpanded(compositeKey: string) {
    setCollapsedProjectKeys((prev) => ({
      ...prev,
      [compositeKey]: !prev[compositeKey],
    }));
  }

  function renderRemoteSessionRow(node: HubNodeInfo, sess: RemoteSessionHeader) {
    const isActive =
      activePage === "workbench" &&
      activeRemoteRef?.nodeId === node.nodeId &&
      activeRemoteRef?.sessionId === sess.id;
    const label = sess.customTitle || sess.title || sess.id;
    const needsApproval =
      sess.hasPendingPermission ||
      sess.hasPendingQuestion ||
      isNeedsPermissionSessionStatus(sess.status);
    const isRunning = isActiveTurnSessionStatus(sess.status);
    const rightMeta = needsApproval
      ? "approval"
      : isRunning
        ? "live"
        : formatRelative(sess.updatedAt || sess.createdAt);

    return (
      <button
        key={sess.id}
        type="button"
        title={label}
        className={`session-item remote-session-item ${isActive ? "active" : ""}`}
        onClick={() => onSelectRemoteSession(node.nodeId, sess.id)}
      >
        {isActive && (
          <motion.span
            layoutId="sidebar-active-rail"
            className="sidebar-active-rail remote"
            transition={AERO_SPRING}
            aria-hidden="true"
          />
        )}
        <div className="session-item-row1">
          <span className={`status-dot ${remoteStatusDotClass(sess)}`} />
          <span className="session-item-title">{label}</span>
        </div>
        <div className="session-item-row2">
          <span className="session-item-agent">
            <ProviderGlyph agentId={sess.agentId} size={11} branded />
            <span>{sess.agentId ?? "acp"}</span>
            {sess.worktreeBranch && sess.worktreeBranch !== "main" && (
              <span className="session-branch-chip">{sess.worktreeBranch}</span>
            )}
            {(sess.activeBranchCount ?? 0) > 0 && (
              <span
                className="sidebar-branch-badge"
                title={messages.topbarActiveBranches(sess.activeBranchCount ?? 0)}
              >
                <GitBranch size={9.5} />
                <span>{messages.sidebarActiveBranches(sess.activeBranchCount ?? 0)}</span>
              </span>
            )}
          </span>
          {rightMeta && (
            <span
              className={`session-item-time ${
                needsApproval ? "warn" : isRunning ? "accent" : ""
              }`}
            >
              {rightMeta}
            </span>
          )}
        </div>
      </button>
    );
  }

  return (
    <aside
      className={`sidebar ${open ? "" : "closed"} ${resizing ? "resizing" : ""}`}
      style={{ width: open ? `${width}px` : undefined }}
      aria-label="Sidebar"
    >
      <div className="sidebar-inner" style={{ width: `${width}px` }}>
        <div className="sidebar-actions">
          <button type="button" className="btn-new-session" onClick={onNewSession}>
            <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
              <Plus size={14} />
              {messages.newSession}
            </span>
            <span className="kbd-chip">⌘N</span>
          </button>
        </div>

        <div className="sidebar-search">
          <Search size={13} />
          <input
            type="text"
            placeholder={messages.searchSessions}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            aria-label={messages.searchSessions}
          />
          {query && (
            <button
              type="button"
              className="sidebar-search-clear"
              aria-label="Clear filter"
              onClick={() => setQuery("")}
            >
              <X size={11} />
            </button>
          )}
        </div>

        {renderKnowledgeView && onSidebarModeChange && (
          <div className="sidebar-mode-switch" role="tablist" aria-label="Sidebar view">
            <button
              type="button"
              role="tab"
              aria-selected={sidebarMode === "projects"}
              data-testid="sidebar-mode-projects"
              className={`sidebar-mode-btn ${sidebarMode === "projects" ? "active" : ""}`}
              onClick={() => onSidebarModeChange("projects")}
            >
              {messages.sidebarViewProjects}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={sidebarMode === "knowledge"}
              data-testid="sidebar-mode-knowledge"
              className={`sidebar-mode-btn ${sidebarMode === "knowledge" ? "active" : ""}`}
              onClick={() => onSidebarModeChange("knowledge")}
            >
              {messages.sidebarViewTopics}
            </button>
          </div>
        )}

        <div className="sidebar-scroll">
          {sidebarMode === "knowledge" && renderKnowledgeView ? (
            renderKnowledgeView(query)
          ) : (
            <>
          <div>
            <div className="sidebar-section-label">
              <span>{messages.cloudSessions}</span>
              <span>{filteredSessions.length}</span>
            </div>
            {filteredSessions.length === 0 ? (
              <div className="sidebar-empty">{messages.noSessionsYet}</div>
            ) : (
              filteredSessions.map((sess) => {
                const isActive =
                  activePage === "workbench" &&
                  activeRemoteRef === null &&
                  activeSessionId === sess.id;
                const isEditing = editingSessionId === sess.id;

                if (isEditing) {
                  return (
                    <form
                      key={sess.id}
                      className={`session-item session-item-editing ${isActive ? "active" : ""}`}
                      onSubmit={(e) => {
                        e.preventDefault();
                        const next = editingTitle.trim();
                        if (next && onRenameSession) {
                          void onRenameSession(sess.id, next);
                        }
                        setEditingSessionId(null);
                      }}
                    >
                      <input
                        type="text"
                        className="session-rename-input"
                        value={editingTitle}
                        autoFocus
                        maxLength={200}
                        aria-label={messages.renameSession}
                        onChange={(e) => setEditingTitle(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Escape") {
                            e.preventDefault();
                            setEditingSessionId(null);
                          }
                        }}
                      />
                      <div className="session-rename-actions">
                        <button
                          type="submit"
                          className="session-action-btn"
                          title={messages.save}
                          aria-label={messages.save}
                        >
                          <Check size={12} />
                        </button>
                        <button
                          type="button"
                          className="session-action-btn"
                          title={messages.cancel}
                          aria-label={messages.cancel}
                          onClick={() => setEditingSessionId(null)}
                        >
                          <X size={12} />
                        </button>
                      </div>
                    </form>
                  );
                }

                return (
                  <div
                    key={sess.id}
                    className={`session-item-wrap ${isActive ? "active" : ""}`}
                  >
                    <button
                      type="button"
                      title={sess.title}
                      className={`session-item ${isActive ? "active" : ""}`}
                      onClick={() => onSelectSession(sess.id)}
                    >
                      {isActive && (
                        <motion.span
                          layoutId="sidebar-active-rail"
                          className="sidebar-active-rail cloud"
                          transition={AERO_SPRING}
                          aria-hidden="true"
                        />
                      )}
                      <div className="session-item-row1">
                        <span
                          className={`status-dot ${
                            sess.track === "direct"
                              ? "ok"
                              : sess.track === "worker"
                                ? "accent"
                                : ""
                          }`}
                        />
                        <span className="session-item-title">{sess.title}</span>
                      </div>
                      <div className="session-item-row2">
                        <span className="session-item-agent">
                          <ProviderGlyph agentId={sess.providerId} size={11} branded />
                          <span>{sess.track}</span>
                        </span>
                        <span className="session-item-time">
                          {formatRelative(sess.updatedAt)}
                        </span>
                      </div>
                    </button>

                    {(onRenameSession || onDeleteSession) && (
                      <div className="session-item-actions">
                        {onRenameSession && (
                          <button
                            type="button"
                            className="session-action-btn"
                            title={messages.renameSession}
                            aria-label={`${messages.renameSession}: ${sess.title}`}
                            onClick={() => {
                              setEditingSessionId(sess.id);
                              setEditingTitle(sess.title);
                            }}
                          >
                            <Pencil size={11} />
                          </button>
                        )}
                        {onDeleteSession && (
                          <button
                            type="button"
                            className="session-action-btn danger"
                            title={messages.deleteSession}
                            aria-label={`${messages.deleteSession}: ${sess.title}`}
                            onClick={() => void onDeleteSession(sess.id)}
                          >
                            <Trash2 size={11} />
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                );
              })
            )}
            {hasMoreCloudSessions && onLoadMoreCloudSessions && !q && (
              <button
                type="button"
                className="sidebar-load-more-btn"
                disabled={loadingMoreCloudSessions}
                onClick={() => onLoadMoreCloudSessions()}
              >
                {loadingMoreCloudSessions ? (
                  <Loader2 size={12} className="spin-icon" />
                ) : null}
                <span>Load more sessions</span>
              </button>
            )}
          </div>

          <div>
            <div className="sidebar-section-label">
              <span>{messages.c2cNodes}</span>
              <span>{nodes.length}</span>
            </div>
            {nodes.length === 0 ? (
              <div className="sidebar-empty">{messages.noNodesOnline}</div>
            ) : (
              nodes.map((node) => {
                const nodeSessions = node.sessions ?? [];
                const visibleSessions = q
                  ? nodeSessions.filter(
                      (s) =>
                        (s.customTitle || s.title || s.id).toLowerCase().includes(q) ||
                        (s.agentId ?? "").toLowerCase().includes(q) ||
                        (s.workspacePath ?? "").toLowerCase().includes(q) ||
                        (node.name || node.nodeId).toLowerCase().includes(q),
                    )
                  : nodeSessions;

                const isExpanded =
                  (q.length > 0 && visibleSessions.length > 0) ||
                  Boolean(expandedNodeIds[node.nodeId]);
                const { buckets, unassigned } = groupNodeSessions(node, visibleSessions);
                const totalNodeSessions = Math.max(
                  node.totalSessionCount ?? 0,
                  nodeSessions.length,
                );
                const isLoadingMoreNode = Boolean(loadingMoreNodeIds?.has(node.nodeId));

                return (
                  <div key={node.nodeId} className="node-group">
                    <div className="node-row">
                      <button
                        type="button"
                        className="node-toggle-btn"
                        aria-expanded={isExpanded}
                        onClick={() => toggleNodeExpanded(node.nodeId)}
                      >
                        <div className="session-item-row1">
                          <ChevronRight
                            size={12}
                            className={`tree-chevron ${isExpanded ? "expanded" : ""}`}
                          />
                          <span className="status-dot ok" />
                          <span className="session-item-title">
                            {node.name || node.nodeId}
                          </span>
                        </div>
                        <div className="session-item-row2 node-meta-row">
                          <span className="session-item-agent">
                            <Monitor size={10.5} />
                            <span>{node.platform ?? "node"}</span>
                          </span>
                          <span className="session-item-time">
                            {typeof node.pendingApprovalCount === "number" &&
                              node.pendingApprovalCount > 0 && (
                                <span className="sidebar-alert-count">
                                  {node.pendingApprovalCount}
                                </span>
                              )}
                            {totalNodeSessions}
                          </span>
                        </div>
                      </button>

                      <button
                        type="button"
                        className="icon-btn node-add-btn"
                        title={messages.newRemoteSession}
                        aria-label={`${messages.newRemoteSession} (${node.name || node.nodeId})`}
                        onClick={(e) => {
                          e.stopPropagation();
                          onOpenCreateRemote(node.nodeId);
                        }}
                      >
                        <Plus size={13} />
                      </button>
                    </div>

                    <AeroPresence initial={false}>
                      {isExpanded && (
                        <motion.div
                          key={`node-tree-${node.nodeId}`}
                          className="node-sessions-tree"
                          initial={{ opacity: 0, height: 0 }}
                          animate={{ opacity: 1, height: "auto" }}
                          exit={{ opacity: 0, height: 0 }}
                          transition={AERO_ACCORDION}
                          style={{ overflow: "hidden" }}
                        >
                        {visibleSessions.length === 0 && buckets.length === 0 ? (
                          <div className="sidebar-empty" style={{ paddingLeft: 14 }}>
                            {messages.noRemoteSessions}
                          </div>
                        ) : buckets.length > 0 ? (
                          <>
                            {buckets.map((bucket) => {
                              if (q && bucket.sessions.length === 0) return null;
                              const pKey = `${node.nodeId}::${bucket.key}`;
                              const projExpanded =
                                q.length > 0 || !collapsedProjectKeys[pKey];
                              const bucketLimit =
                                q.length > 0 ? bucket.sessions.length : expandedBucketLimits[pKey] ?? 15;
                              const visibleBucketSessions = bucket.sessions.slice(0, bucketLimit);
                              const hiddenInBucket = bucket.sessions.length - visibleBucketSessions.length;
                              return (
                                <div key={pKey} className="project-branch">
                                  <div className="project-row">
                                    <button
                                      type="button"
                                      className="project-toggle-btn"
                                      aria-expanded={projExpanded}
                                      title={bucket.project.rootPath || bucket.label}
                                      onClick={() => toggleProjectExpanded(pKey)}
                                    >
                                      {projExpanded ? (
                                        <FolderOpen size={12} className="project-folder-icon open" />
                                      ) : (
                                        <Folder size={12} className="project-folder-icon" />
                                      )}
                                      <span className="project-row-name">{bucket.label}</span>
                                      <span className="project-row-count">
                                        {bucket.sessions.length}
                                      </span>
                                    </button>
                                    <button
                                      type="button"
                                      className="project-add-btn"
                                      title={`${messages.newRemoteSession} · ${bucket.label}`}
                                      aria-label={`${messages.newRemoteSession} · ${bucket.label}`}
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        onOpenCreateRemote(node.nodeId, {
                                          projectId: bucket.project.id,
                                          workspacePath:
                                            bucket.project.rootPath || bucket.project.path,
                                        });
                                      }}
                                    >
                                      <Plus size={11.5} />
                                    </button>
                                  </div>
                                  <AeroPresence initial={false}>
                                    {projExpanded && bucket.sessions.length > 0 && (
                                      <motion.div
                                        key={`proj-list-${pKey}`}
                                        className="project-sessions-list"
                                        initial={{ opacity: 0, height: 0 }}
                                        animate={{ opacity: 1, height: "auto" }}
                                        exit={{ opacity: 0, height: 0 }}
                                        transition={AERO_ACCORDION}
                                        style={{ overflow: "hidden" }}
                                      >
                                        {visibleBucketSessions.map((sess) =>
                                          renderRemoteSessionRow(node, sess),
                                        )}
                                        {hiddenInBucket > 0 && (
                                          <button
                                            type="button"
                                            className="sidebar-load-more-btn"
                                            onClick={() =>
                                              setExpandedBucketLimits((prev) => ({
                                                ...prev,
                                                [pKey]: (prev[pKey] ?? 15) + 20,
                                              }))
                                            }
                                          >
                                            +{hiddenInBucket} more
                                          </button>
                                        )}
                                      </motion.div>
                                    )}
                                  </AeroPresence>
                                </div>
                              );
                            })}
                            {unassigned.length > 0 && (() => {
                              const uKey = `${node.nodeId}::__unassigned__`;
                              const uLimit =
                                q.length > 0 ? unassigned.length : expandedBucketLimits[uKey] ?? 12;
                              const visibleUnassigned = unassigned.slice(0, uLimit);
                              const hiddenUnassigned = unassigned.length - visibleUnassigned.length;
                              return (
                                <div className="project-sessions-list unassigned">
                                  {visibleUnassigned.map((sess) =>
                                    renderRemoteSessionRow(node, sess),
                                  )}
                                  {hiddenUnassigned > 0 && (
                                    <button
                                      type="button"
                                      className="sidebar-load-more-btn"
                                      onClick={() =>
                                        setExpandedBucketLimits((prev) => ({
                                          ...prev,
                                          [uKey]: (prev[uKey] ?? 12) + 20,
                                        }))
                                      }
                                    >
                                      +{hiddenUnassigned} more
                                    </button>
                                  )}
                                </div>
                              );
                            })()}
                            {node.hasMoreSessions && onLoadMoreNodeSessions && !q && (
                              <button
                                type="button"
                                className="sidebar-load-more-btn"
                                disabled={isLoadingMoreNode}
                                onClick={() => onLoadMoreNodeSessions(node.nodeId)}
                              >
                                {isLoadingMoreNode ? (
                                  <Loader2 size={12} className="spin-icon" />
                                ) : null}
                                <span>
                                  Load more ({Math.max(0, totalNodeSessions - nodeSessions.length)} left)
                                </span>
                              </button>
                            )}
                          </>
                        ) : (
                          <div className="project-sessions-list">
                            {visibleSessions.map((sess) => renderRemoteSessionRow(node, sess))}
                            {node.hasMoreSessions && onLoadMoreNodeSessions && !q && (
                              <button
                                type="button"
                                className="sidebar-load-more-btn"
                                disabled={isLoadingMoreNode}
                                onClick={() => onLoadMoreNodeSessions(node.nodeId)}
                              >
                                {isLoadingMoreNode ? (
                                  <Loader2 size={12} className="spin-icon" />
                                ) : null}
                                <span>
                                  Load more ({Math.max(0, totalNodeSessions - nodeSessions.length)} left)
                                </span>
                              </button>
                            )}
                          </div>
                        )}
                        </motion.div>
                      )}
                    </AeroPresence>
                  </div>
                );
              })
            )}
          </div>
            </>
          )}
        </div>

        <nav className="sidebar-footer" aria-label="Primary navigation">
          {(
            [
              { id: "workbench" as const, icon: MessageSquare, label: messages.workbench },
              { id: "admin" as const, icon: Shield, label: messages.adminConsole },
              { id: "settings" as const, icon: Settings, label: messages.settings },
            ] as const
          ).map(({ id, icon: Icon, label }) => {
            const active = activePage === id;
            return (
              <button
                key={id}
                type="button"
                className={`nav-item ${active ? "active" : ""}`}
                onClick={() => onSelectPage(id)}
              >
                {active && (
                  <motion.span
                    layoutId="sidebar-nav-pill"
                    className="nav-item-pill-bg"
                    transition={AERO_SPRING}
                    aria-hidden="true"
                  />
                )}
                <Icon size={14} className="relative z-10" />
                <span className="relative z-10">{label}</span>
              </button>
            );
          })}
        </nav>
      </div>

      {open && onStartResize && (
        <div
          className="panel-resizer right"
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize sidebar"
          title="Drag to resize · Double-click to reset"
          onPointerDown={onStartResize}
          onDoubleClick={onResetWidth}
        />
      )}
    </aside>
  );
}
