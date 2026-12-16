import { useState } from "react";
import { ArrowUpRight, Cpu, GitBranch, Globe, Layers, Monitor, Zap } from "lucide-react";

import type {
  CloudSessionRecord,
  ExecutionTrack,
  HubNodeInfo,
  RemoteSessionState,
  SessionTelemetry,
} from "../api/types";
import type { Messages } from "../i18n/messages";
import { TurnGraphD3, type BranchMetadataUpdate } from "./TurnGraphD3";

export interface ContextPanelProps {
  open: boolean;
  width?: number;
  resizing?: boolean;
  session: CloudSessionRecord | null;
  remoteSession?: RemoteSessionState | null;
  remoteNode?: HubNodeInfo | null;
  telemetry: SessionTelemetry | null;
  nodes: HubNodeInfo[];
  workerEnabled: boolean;
  switching: boolean;
  messages: Messages;
  onStartResize?: (e: React.PointerEvent<HTMLDivElement>) => void;
  onResetWidth?: () => void;
  onSwitchTrack: (target: ExecutionTrack, nodeId?: string) => void;
  onForkBranch?: (anchorEntryId: string) => void;
  onLandBranch?: (branchId: string, options?: { switchAdopted?: boolean }) => void;
  onPruneBranch?: (branchId: string) => void;
  onRestoreBranch?: (branchId: string) => void;
  onUpdateBranch?: (branchId: string, update: BranchMetadataUpdate) => void;
  onSendBranchPrompt?: (branchId: string, prompt: string) => void;
  onResetMainline?: (anchorEntryId: string) => void;
  onUndoMainlineReset?: () => void;
}

export function ContextPanel({
  open,
  width = 304,
  resizing = false,
  session,
  remoteSession = null,
  remoteNode = null,
  telemetry,
  nodes,
  workerEnabled,
  switching,
  messages,
  onStartResize,
  onResetWidth,
  onSwitchTrack,
  onForkBranch,
  onLandBranch,
  onPruneBranch,
  onRestoreBranch,
  onUpdateBranch,
  onSendBranchPrompt,
  onResetMainline,
  onUndoMainlineReset,
}: ContextPanelProps) {
  const [tab, setTab] = useState<"session" | "graph" | "nodes" | "telemetry">("session");

  return (
    <aside
      className={`context-panel ${open ? "" : "closed"} ${resizing ? "resizing" : ""}`}
      style={{ width: open ? `${width}px` : undefined }}
      aria-label="Context Panel"
    >
      {open && onStartResize && (
        <div
          className="panel-resizer left"
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize context panel"
          title="Drag to resize · Double-click to reset"
          onPointerDown={onStartResize}
          onDoubleClick={onResetWidth}
        />
      )}
      <div className="context-inner" style={{ width: `${width}px` }}>
        <div className="tab-strip">
          <button
            type="button"
            className={`tab-btn ${tab === "session" ? "active" : ""}`}
            onClick={() => setTab("session")}
          >
            {messages.contextTabSession}
          </button>
          {remoteSession && (
            <button
              type="button"
              className={`tab-btn ${tab === "graph" ? "active" : ""}`}
              onClick={() => setTab("graph")}
              title="Turn Graph"
            >
              <GitBranch size={11} style={{ marginRight: 3, verticalAlign: -1 }} />
              Graph
            </button>
          )}
          <button
            type="button"
            className={`tab-btn ${tab === "nodes" ? "active" : ""}`}
            onClick={() => setTab("nodes")}
          >
            {messages.contextTabNodes} ({nodes.length})
          </button>
          <button
            type="button"
            className={`tab-btn ${tab === "telemetry" ? "active" : ""}`}
            onClick={() => setTab("telemetry")}
          >
            {messages.contextTabTelemetry}
          </button>
        </div>

        <div className="context-body">
          {tab === "graph" && remoteSession && (
            <TurnGraphD3
              entries={remoteSession.entries}
              sideBranches={remoteSession.sideBranches ?? []}
              mainlineEpoch={
                remoteSession.mainlineEpoch ?? remoteSession.header.mainlineEpoch ?? 0
              }
              onFork={onForkBranch}
              onLand={onLandBranch}
              onPrune={onPruneBranch}
              onRestoreBranch={onRestoreBranch}
              onUpdateBranch={onUpdateBranch}
              onSendBranchPrompt={onSendBranchPrompt}
              onResetMainline={onResetMainline}
              onUndoReset={onUndoMainlineReset}
            />
          )}
          {tab === "session" &&
            (remoteSession ? (
              <>
                <div className="tonal-card">
                  <div className="tonal-card-title">Remote C2C Session</div>
                  <div className="kv-row">
                    <span className="kv-key">Node</span>
                    <span className="kv-val">{remoteNode?.name || remoteSession.nodeId}</span>
                  </div>
                  <div className="kv-row">
                    <span className="kv-key">Status</span>
                    <span className="pill accent mono">
                      {remoteSession.header.status ?? "idle"}
                    </span>
                  </div>
                  <div className="kv-row">
                    <span className="kv-key">Sync Seq</span>
                    <span className="kv-val">#{remoteSession.seq}</span>
                  </div>
                  {remoteSession.header.agentId && (
                    <div className="kv-row">
                      <span className="kv-key">Agent</span>
                      <span className="kv-val">{remoteSession.header.agentId}</span>
                    </div>
                  )}
                  {(remoteSession.header.currentModelLabel ||
                    remoteSession.header.currentModelId) && (
                    <div className="kv-row">
                      <span className="kv-key">Model</span>
                      <span className="kv-val">
                        {remoteSession.header.currentModelLabel ??
                          remoteSession.header.currentModelId}
                      </span>
                    </div>
                  )}
                  {remoteSession.header.workspacePath && (
                    <div className="kv-row">
                      <span className="kv-key">Workspace</span>
                      <span
                        className="kv-val"
                        style={{
                          maxWidth: 165,
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                          whiteSpace: "nowrap",
                        }}
                        title={remoteSession.header.workspacePath}
                      >
                        {remoteSession.header.workspacePath}
                      </span>
                    </div>
                  )}
                  <div className="kv-row">
                    <span className="kv-key">Approvals</span>
                    <span className="kv-val">{remoteSession.pendingApprovals.length}</span>
                  </div>
                </div>

                {remoteSession.plan.length > 0 && (
                  <div className="tonal-card">
                    <div className="tonal-card-title">Active Plan</div>
                    {remoteSession.plan.map((item, idx) => (
                      <div key={idx} className="kv-row" style={{ alignItems: "flex-start" }}>
                        <span style={{ fontSize: 12, color: "var(--text-primary)" }}>
                          {item.content}
                        </span>
                        <span className="pill mono">{item.status}</span>
                      </div>
                    ))}
                  </div>
                )}
              </>
            ) : session ? (
              <>
                <div className="tonal-card">
                  <div className="tonal-card-title">Execution Telemetry</div>
                  <div className="kv-row">
                    <span className="kv-key">Track</span>
                    <span
                      className={`pill mono ${
                        session.track === "direct"
                          ? "ok"
                          : session.track === "worker"
                            ? "accent"
                            : ""
                      }`}
                    >
                      {session.track}
                    </span>
                  </div>
                  <div className="kv-row">
                    <span className="kv-key">Provider</span>
                    <span className="kv-val">{session.providerId}</span>
                  </div>
                  <div className="kv-row">
                    <span className="kv-key">Model</span>
                    <span className="kv-val">{session.model ?? "default"}</span>
                  </div>
                  {session.routingReason && (
                    <div className="kv-row">
                      <span className="kv-key">Route</span>
                      <span className="kv-val">{session.routingReason}</span>
                    </div>
                  )}
                  {session.workerId && (
                    <div className="kv-row">
                      <span className="kv-key">Worker</span>
                      <span className="kv-val">{session.workerId}</span>
                    </div>
                  )}
                  {session.nodeId && (
                    <div className="kv-row">
                      <span className="kv-key">Node</span>
                      <span className="kv-val">{session.nodeId}</span>
                    </div>
                  )}
                </div>

                <div className="tonal-card">
                  <div className="tonal-card-title">{messages.switchTrack}</div>
                  {session.track !== "worker" && (
                    <button
                      type="button"
                      className="btn-secondary"
                      disabled={switching || !workerEnabled}
                      onClick={() => onSwitchTrack("worker")}
                      title={
                        workerEnabled
                          ? messages.upgradeToWorker
                          : "Configure WORKER_BRIDGE_URL on Hub to enable isolated workers"
                      }
                    >
                      <Layers size={13} />
                      <span>{messages.upgradeToWorker}</span>
                    </button>
                  )}

                  {session.track !== "c2c" && nodes.length > 0 && (
                    <button
                      type="button"
                      className="btn-secondary"
                      disabled={switching}
                      onClick={() => onSwitchTrack("c2c", nodes[0].nodeId)}
                    >
                      <Monitor size={13} />
                      <span>
                        {messages.handoffToDesktop} ({nodes[0].name})
                      </span>
                    </button>
                  )}

                  {session.track !== "direct" && (
                    <button
                      type="button"
                      className="btn-secondary"
                      disabled={switching}
                      onClick={() => onSwitchTrack("direct")}
                    >
                      <Zap size={13} />
                      <span>{messages.downgradeToDirect}</span>
                    </button>
                  )}
                </div>
              </>
            ) : (
              <div className="tonal-card">
                <div className="tonal-card-title">Ready</div>
                <span style={{ fontSize: 12.5, color: "var(--text-secondary)" }}>
                  {messages.heroSubtitle}
                </span>
              </div>
            ))}

          {tab === "nodes" && (
            <div className="tonal-card">
              <div className="tonal-card-title">{messages.c2cNodes}</div>
              {nodes.length === 0 ? (
                <span style={{ fontSize: 12.5, color: "var(--text-muted)" }}>
                  {messages.noNodesOnline}
                </span>
              ) : (
                nodes.map((node) => (
                  <div
                    key={node.nodeId}
                    style={{
                      display: "flex",
                      flexDirection: "column",
                      gap: 4,
                      paddingBottom: 8,
                      borderBottom: "1px solid var(--border-subtle)",
                    }}
                  >
                    <div className="kv-row">
                      <span
                        style={{
                          display: "inline-flex",
                          alignItems: "center",
                          gap: 6,
                          fontWeight: 500,
                        }}
                      >
                        <Cpu size={13} />
                        {node.name || node.nodeId}
                      </span>
                      <span className="pill ok mono">online</span>
                    </div>
                    <div className="kv-row">
                      <span className="kv-key">{node.platform ?? "host"}</span>
                      <span className="kv-val">
                        {node.sessions?.length ?? 0} sess · {node.appVersion ?? "v1"}
                      </span>
                    </div>
                  </div>
                ))
              )}
            </div>
          )}

          {tab === "telemetry" &&
            (remoteSession ? (
              <div className="tonal-card">
                <div className="tonal-card-title">Remote Telemetry</div>
                <div className="kv-row">
                  <span className="kv-key">Entries</span>
                  <span className="kv-val">{remoteSession.entries.length}</span>
                </div>
                <div className="kv-row">
                  <span className="kv-key">Sync Seq</span>
                  <span className="kv-val">#{remoteSession.seq}</span>
                </div>
                {remoteSession.usage?.contextSize ? (
                  <div className="kv-row">
                    <span className="kv-key">Context</span>
                    <span className="kv-val">
                      {remoteSession.usage.contextUsed ?? 0} / {remoteSession.usage.contextSize}
                    </span>
                  </div>
                ) : null}
                {remoteSession.usage?.lastTurnUsage?.totalTokens ? (
                  <div className="kv-row">
                    <span className="kv-key">Last Turn</span>
                    <span className="kv-val">
                      {remoteSession.usage.lastTurnUsage.totalTokens} tok
                    </span>
                  </div>
                ) : null}
              </div>
            ) : (
              <>
                <div className="tonal-card">
                  <div className="tonal-card-title">Token Usage</div>
                  <div className="kv-row">
                    <span className="kv-key">Input tokens</span>
                    <span className="kv-val">{telemetry?.totalInputTokens ?? 0}</span>
                  </div>
                  <div className="kv-row">
                    <span className="kv-key">Output tokens</span>
                    <span className="kv-val">{telemetry?.totalOutputTokens ?? 0}</span>
                  </div>
                  <div className="kv-row">
                    <span className="kv-key">Transcript window</span>
                    <span className="kv-val">{session?.transcript?.length ?? 0} / 40 msgs</span>
                  </div>
                </div>

                {telemetry && telemetry.groundingSources.length > 0 && (
                  <div className="tonal-card">
                    <div className="tonal-card-title">
                      <Globe size={11} style={{ marginRight: 4, verticalAlign: -1 }} />
                      {messages.groundingSources}
                    </div>
                    {telemetry.groundingSources.map((src) => (
                      <a
                        key={src}
                        href={src}
                        target="_blank"
                        rel="noreferrer"
                        className="grounding-link"
                        style={{ maxWidth: "100%" }}
                      >
                        <ArrowUpRight size={11} />
                        <span>{src.replace(/^https?:\/\//, "")}</span>
                      </a>
                    ))}
                  </div>
                )}
              </>
            ))}
        </div>
      </div>
    </aside>
  );
}
