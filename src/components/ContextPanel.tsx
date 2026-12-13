import { useState } from "react";
import { ArrowUpRight, Cpu, Globe, Layers, Monitor, Zap } from "lucide-react";

import type {
  CloudSessionRecord,
  ExecutionTrack,
  HubNodeInfo,
  SessionTelemetry,
} from "../api/types";
import type { Messages } from "../i18n/messages";

export interface ContextPanelProps {
  open: boolean;
  session: CloudSessionRecord | null;
  telemetry: SessionTelemetry | null;
  nodes: HubNodeInfo[];
  workerEnabled: boolean;
  switching: boolean;
  messages: Messages;
  onSwitchTrack: (target: ExecutionTrack, nodeId?: string) => void;
}

export function ContextPanel({
  open,
  session,
  telemetry,
  nodes,
  workerEnabled,
  switching,
  messages,
  onSwitchTrack,
}: ContextPanelProps) {
  const [tab, setTab] = useState<"session" | "nodes" | "telemetry">("session");

  return (
    <aside className={`context-panel ${open ? "" : "closed"}`} aria-label="Context Panel">
      <div className="context-inner">
        <div className="tab-strip">
          <button
            type="button"
            className={`tab-btn ${tab === "session" ? "active" : ""}`}
            onClick={() => setTab("session")}
          >
            {messages.contextTabSession}
          </button>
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
          {tab === "session" &&
            (session ? (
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
                      <span style={{ display: "inline-flex", alignItems: "center", gap: 6, fontWeight: 500 }}>
                        <Cpu size={13} />
                        {node.name || node.nodeId}
                      </span>
                      <span className="pill ok mono">online</span>
                    </div>
                    <div className="kv-row">
                      <span className="kv-key">{node.platform ?? "host"}</span>
                      <span className="kv-val">{node.appVersion ?? "v1"}</span>
                    </div>
                  </div>
                ))
              )}
            </div>
          )}

          {tab === "telemetry" && (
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
          )}
        </div>
      </div>
    </aside>
  );
}
