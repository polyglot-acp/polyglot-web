import { useMemo, useState } from "react";
import {
  Cpu,
  MessageSquare,
  Plus,
  Search,
  Settings,
  Shield,
} from "lucide-react";

import type { CloudSessionRecord, HubNodeInfo } from "../api/types";
import type { Messages } from "../i18n/messages";
import { PROVIDER_CATALOG } from "../theme/presets";

export type ActivePage = "workbench" | "admin" | "settings";

export interface SidebarProps {
  open: boolean;
  activePage: ActivePage;
  sessions: CloudSessionRecord[];
  activeSessionId: string | null;
  nodes: HubNodeInfo[];
  messages: Messages;
  onSelectPage: (page: ActivePage) => void;
  onNewSession: () => void;
  onSelectSession: (id: string) => void;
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

export function Sidebar({
  open,
  activePage,
  sessions,
  activeSessionId,
  nodes,
  messages,
  onSelectPage,
  onNewSession,
  onSelectSession,
}: SidebarProps) {
  const [query, setQuery] = useState("");

  const filteredSessions = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return sessions;
    return sessions.filter(
      (s) =>
        s.title.toLowerCase().includes(q) ||
        s.providerId.toLowerCase().includes(q) ||
        (s.model ?? "").toLowerCase().includes(q),
    );
  }, [sessions, query]);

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
                  activePage === "workbench" && activeSessionId === sess.id;
                return (
                  <button
                    key={sess.id}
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
              nodes.map((node) => (
                <div key={node.nodeId} className="session-item" style={{ cursor: "default" }}>
                  <div className="session-item-row1">
                    <span className="status-dot ok pulse" />
                    <span className="session-item-title">{node.name || node.nodeId}</span>
                  </div>
                  <div className="session-item-row2">
                    <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                      <Cpu size={11} />
                      <span>{node.platform ?? "node"}</span>
                    </span>
                    <span style={{ fontFamily: "var(--font-mono)", fontSize: 10 }}>
                      {node.sessions?.length ?? 0} sess
                    </span>
                  </div>
                </div>
              ))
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
