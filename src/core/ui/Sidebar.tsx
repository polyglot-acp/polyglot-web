import { useMemo, useState } from "react";
import {
  Check,
  ChevronDown,
  ChevronRight,
  Cpu,
  MessageSquare,
  Pencil,
  Plus,
  Search,
  Settings,
  Shield,
  Terminal,
  Trash2,
  X,
} from "lucide-react";

import type {
  CloudSessionRecord,
  HubNodeInfo,
  RemoteSessionHeader,
  RemoteSessionRef,
} from "../api/types";
import type { Messages } from "../i18n/messages";
import { PROVIDER_CATALOG } from "../theme/presets";
import { AerospaceSelect } from "./AerospaceSelect";

export type ActivePage = "workbench" | "admin" | "settings";

export interface CreateRemoteSessionFormInput {
  projectId?: string;
  workspacePath?: string;
  agentId?: string;
  title?: string;
}

export interface SidebarProps {
  open: boolean;
  activePage: ActivePage;
  sessions: CloudSessionRecord[];
  activeSessionId: string | null;
  activeRemoteRef: RemoteSessionRef | null;
  nodes: HubNodeInfo[];
  creatingRemoteNodeId: string | null;
  messages: Messages;
  onSelectPage: (page: ActivePage) => void;
  onNewSession: () => void;
  onSelectSession: (id: string) => void;
  onRenameSession?: (id: string, title: string) => Promise<void> | void;
  onDeleteSession?: (id: string) => Promise<void> | void;
  onSelectRemoteSession: (nodeId: string, sessionId: string) => void;
  onCreateRemoteSession: (
    nodeId: string,
    input: CreateRemoteSessionFormInput,
  ) => Promise<void>;
}

interface WorkspaceChoice {
  key: string;
  label: string;
  projectId?: string;
  workspacePath?: string;
}

function buildWorkspaceChoices(node: HubNodeInfo): WorkspaceChoice[] {
  const choices: WorkspaceChoice[] = [];
  for (const proj of node.projects ?? []) {
    const projLabel = proj.displayName || proj.name || proj.rootPath || proj.path || "Project";
    if (proj.workspaces && proj.workspaces.length > 0) {
      for (const ws of proj.workspaces) {
        const wsLabel = ws.branch || ws.displayLabel || ws.path;
        choices.push({
          key: `${proj.id ?? ""}::${ws.path}`,
          label: `${projLabel} · ${wsLabel}`,
          projectId: proj.id,
          workspacePath: ws.path,
        });
      }
    } else {
      const wsPath = proj.rootPath || proj.path;
      choices.push({
        key: `${proj.id ?? ""}::${wsPath ?? ""}`,
        label: projLabel,
        projectId: proj.id,
        workspacePath: wsPath,
      });
    }
  }
  return choices;
}

function formatRelative(iso: string): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - Date.parse(iso)) / 1000));
  if (diffSec < 60) return "now";
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h`;
  return `${Math.floor(diffSec / 86400)}d`;
}

function providerColor(providerId: string): string {
  return (
    PROVIDER_CATALOG.find((p) => p.id === providerId.toLowerCase())?.brandColor ??
    "#86837A"
  );
}

function remoteStatusDotClass(sess: RemoteSessionHeader): string {
  if (
    sess.hasPendingPermission ||
    sess.hasPendingQuestion ||
    sess.status === "needs_permission" ||
    sess.status === "needsPermission" ||
    sess.status === "error"
  ) {
    return "danger pulse";
  }
  if (sess.status === "running" || sess.status === "connecting") {
    return "accent pulse";
  }
  if (sess.isActive) {
    return "ok";
  }
  return "";
}

export function Sidebar({
  open,
  activePage,
  sessions,
  activeSessionId,
  activeRemoteRef,
  nodes,
  creatingRemoteNodeId,
  messages,
  onSelectPage,
  onNewSession,
  onSelectSession,
  onRenameSession,
  onDeleteSession,
  onSelectRemoteSession,
  onCreateRemoteSession,
}: SidebarProps) {
  const [query, setQuery] = useState("");
  const [editingSessionId, setEditingSessionId] = useState<string | null>(null);
  const [editingTitle, setEditingTitle] = useState("");
  const [expandedNodeIds, setExpandedNodeIds] = useState<Record<string, boolean>>({});
  const [createNodeId, setCreateNodeId] = useState<string | null>(null);
  const [selectedWorkspaceKey, setSelectedWorkspaceKey] = useState("");
  const [selectedAgentId, setSelectedAgentId] = useState("");
  const [newRemoteTitle, setNewRemoteTitle] = useState("");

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

  function openCreateForm(node: HubNodeInfo) {
    if (createNodeId === node.nodeId) {
      setCreateNodeId(null);
      return;
    }
    const workspaces = buildWorkspaceChoices(node);
    const defaultAgent =
      node.agents?.find((a) => a.installed !== false)?.id ?? node.agents?.[0]?.id ?? "";
    setExpandedNodeIds((prev) => ({ ...prev, [node.nodeId]: true }));
    setCreateNodeId(node.nodeId);
    setSelectedWorkspaceKey(workspaces[0]?.key ?? "");
    setSelectedAgentId(defaultAgent);
    setNewRemoteTitle("");
  }

  async function submitCreateForm(e: React.FormEvent, node: HubNodeInfo) {
    e.preventDefault();
    const workspaces = buildWorkspaceChoices(node);
    const chosenWs = workspaces.find((w) => w.key === selectedWorkspaceKey);
    await onCreateRemoteSession(node.nodeId, {
      projectId: chosenWs?.projectId,
      workspacePath: chosenWs?.workspacePath,
      agentId: selectedAgentId || undefined,
      title: newRemoteTitle.trim() || undefined,
    });
    setCreateNodeId(null);
    setNewRemoteTitle("");
  }

  return (
    <aside className={`sidebar ${open ? "" : "closed"}`} aria-label="Sidebar">
      <div className="sidebar-inner">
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
        </div>

        <div className="sidebar-scroll">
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
                      className={`session-item ${isActive ? "active" : ""}`}
                      onClick={() => onSelectSession(sess.id)}
                    >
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
                        <span style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
                          <span
                            className="provider-dot"
                            style={{ background: providerColor(sess.providerId) }}
                          />
                          <span style={{ fontFamily: "var(--font-mono)", fontSize: 10.5 }}>
                            {sess.track}
                          </span>
                        </span>
                        <span style={{ fontFamily: "var(--font-mono)", fontSize: 10 }}>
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
                        (node.name || node.nodeId).toLowerCase().includes(q),
                    )
                  : nodeSessions;

                const isExpanded =
                  Boolean(expandedNodeIds[node.nodeId]) ||
                  activeRemoteRef?.nodeId === node.nodeId ||
                  createNodeId === node.nodeId ||
                  (q.length > 0 && visibleSessions.length > 0);
                const isCreating = creatingRemoteNodeId === node.nodeId;
                const workspaces = buildWorkspaceChoices(node);
                const agents = node.agents ?? [];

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
                          {isExpanded ? (
                            <ChevronDown size={12} style={{ color: "var(--text-muted)", flexShrink: 0 }} />
                          ) : (
                            <ChevronRight size={12} style={{ color: "var(--text-muted)", flexShrink: 0 }} />
                          )}
                          <span className="status-dot ok pulse" />
                          <span className="session-item-title">
                            {node.name || node.nodeId}
                          </span>
                        </div>
                        <div className="session-item-row2" style={{ paddingLeft: 24 }}>
                          <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                            <Cpu size={11} />
                            <span>{node.platform ?? "node"}</span>
                          </span>
                          <span style={{ display: "inline-flex", alignItems: "center", gap: 5, fontFamily: "var(--font-mono)", fontSize: 10 }}>
                            {typeof node.pendingApprovalCount === "number" &&
                              node.pendingApprovalCount > 0 && (
                                <span className="pill danger mono" style={{ padding: "0 5px", fontSize: 9.5 }}>
                                  {node.pendingApprovalCount}
                                </span>
                              )}
                            <span>{nodeSessions.length} sess</span>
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
                          openCreateForm(node);
                        }}
                      >
                        <Plus size={13} />
                      </button>
                    </div>

                    {createNodeId === node.nodeId && (
                      <form
                        className="remote-create-form"
                        onSubmit={(e) => void submitCreateForm(e, node)}
                      >
                        {workspaces.length > 0 && (
                          <div className="field">
                            <label htmlFor={`ws-${node.nodeId}`}>{messages.workspaceLabel}</label>
                            <AerospaceSelect
                              id={`ws-${node.nodeId}`}
                              ariaLabel={messages.workspaceLabel}
                              value={selectedWorkspaceKey}
                              options={workspaces.map((ws) => ({
                                value: ws.key,
                                label: ws.label,
                              }))}
                              placement="bottom"
                              fullWidth
                              disabled={isCreating}
                              onChange={setSelectedWorkspaceKey}
                            />
                          </div>
                        )}

                        {agents.length > 0 && (
                          <div className="field">
                            <label htmlFor={`agent-${node.nodeId}`}>{messages.agentLabel}</label>
                            <AerospaceSelect
                              id={`agent-${node.nodeId}`}
                              ariaLabel={messages.agentLabel}
                              value={selectedAgentId}
                              options={agents.map((agent) => ({
                                value: agent.id,
                                label: agent.name,
                                dotColor:
                                  agent.installed === false
                                    ? "var(--text-muted)"
                                    : "var(--status-ok)",
                                badge:
                                  agent.installed === false ? messages.notInstalled : null,
                              }))}
                              placement="bottom"
                              fullWidth
                              disabled={isCreating}
                              onChange={setSelectedAgentId}
                            />
                          </div>
                        )}

                        <input
                          type="text"
                          className="text-input"
                          style={{ height: 28, fontSize: 12 }}
                          placeholder={messages.sessionTitleOptional}
                          aria-label={messages.sessionTitleOptional}
                          value={newRemoteTitle}
                          onChange={(e) => setNewRemoteTitle(e.target.value)}
                          disabled={isCreating}
                        />

                        <div style={{ display: "flex", gap: 6, justifyContent: "flex-end" }}>
                          <button
                            type="button"
                            className="btn-secondary"
                            style={{ height: 26, fontSize: 11.5, padding: "0 8px" }}
                            disabled={isCreating}
                            onClick={() => setCreateNodeId(null)}
                          >
                            {messages.cancel}
                          </button>
                          <button
                            type="submit"
                            className="btn-primary"
                            style={{ height: 26, fontSize: 11.5, padding: "0 10px" }}
                            disabled={isCreating}
                          >
                            {isCreating ? messages.creatingSession : messages.createSession}
                          </button>
                        </div>
                      </form>
                    )}

                    {isExpanded && (
                      <div className="node-sessions-list">
                        {visibleSessions.length === 0 ? (
                          <div className="sidebar-empty" style={{ paddingLeft: 18 }}>
                            {messages.noRemoteSessions}
                          </div>
                        ) : (
                          visibleSessions.map((sess) => {
                            const isActive =
                              activePage === "workbench" &&
                              activeRemoteRef?.nodeId === node.nodeId &&
                              activeRemoteRef?.sessionId === sess.id;
                            const label = sess.customTitle || sess.title || sess.id;
                            return (
                              <button
                                key={sess.id}
                                type="button"
                                className={`session-item remote-session-item ${isActive ? "active" : ""}`}
                                onClick={() => onSelectRemoteSession(node.nodeId, sess.id)}
                              >
                                <div className="session-item-row1">
                                  <span
                                    className={`status-dot ${remoteStatusDotClass(sess)}`}
                                  />
                                  <span className="session-item-title">{label}</span>
                                </div>
                                <div className="session-item-row2">
                                  <span style={{ display: "inline-flex", alignItems: "center", gap: 4, fontFamily: "var(--font-mono)", fontSize: 10 }}>
                                    <Terminal size={10} />
                                    <span>{sess.agentId ?? "acp"}</span>
                                  </span>
                                  <span style={{ fontFamily: "var(--font-mono)", fontSize: 10 }}>
                                    {sess.hasPendingPermission ||
                                    sess.status === "needs_permission" ||
                                    sess.status === "needsPermission"
                                      ? "approval"
                                      : sess.status ?? "idle"}
                                  </span>
                                </div>
                              </button>
                            );
                          })
                        )}
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </div>

        <nav className="sidebar-footer" aria-label="Primary navigation">
          <button
            type="button"
            className={`nav-item ${activePage === "workbench" ? "active" : ""}`}
            onClick={() => onSelectPage("workbench")}
          >
            <MessageSquare size={14} />
            <span>{messages.workbench}</span>
          </button>
          <button
            type="button"
            className={`nav-item ${activePage === "admin" ? "active" : ""}`}
            onClick={() => onSelectPage("admin")}
          >
            <Shield size={14} />
            <span>{messages.adminConsole}</span>
          </button>
          <button
            type="button"
            className={`nav-item ${activePage === "settings" ? "active" : ""}`}
            onClick={() => onSelectPage("settings")}
          >
            <Settings size={14} />
            <span>{messages.settings}</span>
          </button>
        </nav>
      </div>
    </aside>
  );
}
