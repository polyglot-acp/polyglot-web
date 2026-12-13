import { useEffect, useMemo, useState } from "react";
import { Cpu, FolderGit2, Monitor, X } from "lucide-react";

import type { HubNodeInfo } from "../api/types";
import type { Messages } from "../i18n/messages";
import { AerospaceSelect } from "./AerospaceSelect";
import { ProviderGlyph } from "./ProviderGlyph";
import type { CreateRemoteSessionFormInput } from "./Sidebar";

export interface CreateRemoteSessionModalProps {
  node: HubNodeInfo | null;
  initialProjectId?: string;
  initialWorkspacePath?: string;
  creating: boolean;
  messages: Messages;
  onClose: () => void;
  onCreate: (nodeId: string, input: CreateRemoteSessionFormInput) => Promise<void>;
}

interface WorkspaceOption {
  key: string;
  label: string;
  description?: string;
  projectId?: string;
  workspacePath?: string;
}

function buildWorkspaces(node: HubNodeInfo): WorkspaceOption[] {
  const choices: WorkspaceOption[] = [];
  for (const proj of node.projects ?? []) {
    const projLabel = proj.displayName || proj.name || proj.rootPath || proj.path || "Project";
    if (proj.workspaces && proj.workspaces.length > 0) {
      for (const ws of proj.workspaces) {
        const wsLabel = ws.branch || ws.displayLabel || ws.path;
        choices.push({
          key: `${proj.id ?? ""}::${ws.path}`,
          label: `${projLabel} · ${wsLabel}`,
          description: ws.path,
          projectId: proj.id,
          workspacePath: ws.path,
        });
      }
    } else {
      const wsPath = proj.rootPath || proj.path;
      choices.push({
        key: `${proj.id ?? ""}::${wsPath ?? ""}`,
        label: projLabel,
        description: wsPath,
        projectId: proj.id,
        workspacePath: wsPath,
      });
    }
  }
  return choices;
}

export function CreateRemoteSessionModal({
  node,
  initialProjectId,
  initialWorkspacePath,
  creating,
  messages,
  onClose,
  onCreate,
}: CreateRemoteSessionModalProps) {
  const workspaces = useMemo(() => (node ? buildWorkspaces(node) : []), [node]);
  const agents = useMemo(() => node?.agents ?? [], [node]);

  const [selectedWsKey, setSelectedWsKey] = useState("");
  const [selectedAgentId, setSelectedAgentId] = useState("");
  const [title, setTitle] = useState("");

  useEffect(() => {
    if (!node) return;
    const matchedWs =
      workspaces.find(
        (w) =>
          (initialWorkspacePath && w.workspacePath === initialWorkspacePath) ||
          (initialProjectId && w.projectId === initialProjectId),
      ) ?? workspaces[0];
    setSelectedWsKey(matchedWs?.key ?? "");
    const defaultAgent =
      agents.find((a) => a.installed !== false)?.id ?? agents[0]?.id ?? "";
    setSelectedAgentId(defaultAgent);
    setTitle("");
  }, [node, initialProjectId, initialWorkspacePath, workspaces, agents]);

  useEffect(() => {
    if (!node) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape" && !creating) {
        onClose();
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [node, creating, onClose]);

  if (!node) return null;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!node || creating) return;
    const chosenWs = workspaces.find((w) => w.key === selectedWsKey);
    await onCreate(node.nodeId, {
      projectId: chosenWs?.projectId,
      workspacePath: chosenWs?.workspacePath,
      agentId: selectedAgentId || undefined,
      title: title.trim() || undefined,
    });
    onClose();
  }

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={messages.newRemoteSession}
      onClick={(e) => {
        if (e.target === e.currentTarget && !creating) onClose();
      }}
    >
      <form className="aero-modal" onSubmit={(e) => void handleSubmit(e)}>
        <div className="aero-modal-header">
          <div className="aero-modal-title-wrap">
            <span className="aero-modal-eyebrow">
              <Monitor size={11} />
              <span>{node.name || node.nodeId}</span>
              {node.platform && (
                <>
                  <span>·</span>
                  <span>{node.platform}</span>
                </>
              )}
            </span>
            <h3>{messages.newRemoteSession}</h3>
          </div>
          <button
            type="button"
            className="icon-btn"
            aria-label={messages.cancel}
            disabled={creating}
            onClick={onClose}
          >
            <X size={15} />
          </button>
        </div>

        <div className="aero-modal-body">
          {workspaces.length > 0 && (
            <div className="field">
              <label htmlFor="modal-remote-ws">
                <FolderGit2 size={11.5} style={{ marginRight: 5, verticalAlign: -1.5 }} />
                {messages.workspaceLabel}
              </label>
              <AerospaceSelect
                id="modal-remote-ws"
                ariaLabel={messages.workspaceLabel}
                value={selectedWsKey}
                variant="field"
                size="md"
                fullWidth
                disabled={creating}
                options={workspaces.map((w) => ({
                  value: w.key,
                  label: w.label,
                  description: w.description,
                }))}
                onChange={setSelectedWsKey}
              />
            </div>
          )}

          {agents.length > 0 && (
            <div className="field">
              <label>
                <Cpu size={11.5} style={{ marginRight: 5, verticalAlign: -1.5 }} />
                {messages.agentLabel}
              </label>
              <div className="agent-card-grid" role="radiogroup" aria-label={messages.agentLabel}>
                {agents.map((agent) => {
                  const selected = agent.id === selectedAgentId;
                  const unavailable = agent.installed === false;
                  return (
                    <button
                      key={agent.id}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      disabled={creating || unavailable}
                      className={`agent-choice-card ${selected ? "selected" : ""} ${
                        unavailable ? "unavailable" : ""
                      }`}
                      onClick={() => setSelectedAgentId(agent.id)}
                    >
                      <ProviderGlyph agentId={agent.id} size={15} branded={!unavailable} />
                      <span className="agent-choice-meta">
                        <span className="agent-choice-name">{agent.name}</span>
                        <span className="agent-choice-sub">
                          {unavailable ? messages.notInstalled : agent.version || "ready"}
                        </span>
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          <div className="field">
            <label htmlFor="modal-remote-title">{messages.sessionTitleOptional}</label>
            <input
              id="modal-remote-title"
              type="text"
              className="text-input"
              placeholder={messages.sessionTitleOptional}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              disabled={creating}
              autoFocus
            />
          </div>
        </div>

        <div className="aero-modal-footer">
          <button
            type="button"
            className="btn-secondary"
            disabled={creating}
            onClick={onClose}
          >
            {messages.cancel}
          </button>
          <button type="submit" className="btn-primary" disabled={creating}>
            {creating ? messages.creatingSession : messages.createSession}
          </button>
        </div>
      </form>
    </div>
  );
}
