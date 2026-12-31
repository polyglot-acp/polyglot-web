import { useEffect, useState } from "react";
import { ArrowUpRight, Cpu, GitBranch, Globe, Layers, Monitor, Zap } from "lucide-react";

import {
  getEntrySubagentId,
  type BranchPeekResult,
  type CloudSessionRecord,
  type ExecutionTrack,
  type HubNodeInfo,
  type RemoteSessionState,
  type SessionTelemetry,
  type SubagentRecord,
} from "../api/types";
import type { Messages } from "../i18n/messages";
import { MarkdownView, type RemoteImageResolver } from "./MarkdownView";
import {
  TurnGraphD3,
  type BranchMetadataUpdate,
  type MainlineResetTriggerOptions,
} from "./TurnGraphD3";

export type ContextPanelTab = "session" | "graph" | "subagents" | "nodes" | "telemetry";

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
  tabOverride?: { tab: ContextPanelTab; seq: number } | null;
  onActiveTabChange?: (tab: ContextPanelTab) => void;
  focusedBranchId?: string | null;
  onClearFocusedBranch?: () => void;
  activeMainlineEntryId?: string | null;
  transcriptAtBottom?: boolean;
  streamingBranchIds?: ReadonlySet<string>;
  landingBranchIds?: ReadonlySet<string>;
  onStartResize?: (e: React.PointerEvent<HTMLDivElement>) => void;
  onResetWidth?: () => void;
  onSwitchTrack: (target: ExecutionTrack, nodeId?: string) => void;
  linkedCloudSession?: CloudSessionRecord | null;
  onStopCloudWorker?: (sessionId: string) => void;
  onForkBranch?: (anchorEntryId: string) => void;
  onLandBranch?: (branchId: string, options?: { switchAdopted?: boolean }) => void;
  onLandBranches?: (
    branchIds: string[],
    options?: { switchAdopted?: boolean },
  ) => void;
  onPruneBranch?: (branchId: string) => void;
  onRestoreBranch?: (branchId: string) => void;
  onUpdateBranch?: (branchId: string, update: BranchMetadataUpdate) => void;
  onSendBranchPrompt?: (branchId: string, prompt: string) => void;
  onCancelBranch?: (branchId: string) => void;
  onPeekBranch?: (branchId: string) => Promise<BranchPeekResult | null>;
  onResetMainline?: (
    anchorEntryId: string,
    options?: MainlineResetTriggerOptions,
  ) => void;
  onUndoMainlineReset?: () => void;
  onSelectEntry?: (entryId: string) => void;
  onInspectBranch?: (branchId: string) => void;
  onOpenTurnGraph?: (sessionId?: string, branchId?: string) => void;
  onLoadEarlier?: () => void;
  onOpenFile?: (path: string, line?: number) => void;
  imageResolver?: RemoteImageResolver;
  onOpenLightbox?: (src: string, alt: string) => void;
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
  tabOverride = null,
  onActiveTabChange,
  focusedBranchId = null,
  onClearFocusedBranch,
  activeMainlineEntryId = null,
  transcriptAtBottom = true,
  streamingBranchIds,
  landingBranchIds,
  onStartResize,
  onResetWidth,
  onSwitchTrack,
  linkedCloudSession = null,
  onStopCloudWorker,
  onForkBranch,
  onLandBranch,
  onLandBranches,
  onPruneBranch,
  onRestoreBranch,
  onUpdateBranch,
  onSendBranchPrompt,
  onCancelBranch,
  onPeekBranch,
  onResetMainline,
  onUndoMainlineReset,
  onSelectEntry,
  onInspectBranch,
  onOpenTurnGraph,
  onLoadEarlier,
  onOpenFile,
  imageResolver,
  onOpenLightbox,
}: ContextPanelProps) {
  const [tab, setTab] = useState<ContextPanelTab>("session");
  const [selectedSubagentId, setSelectedSubagentId] = useState<string | null>(null);
  const subagents: SubagentRecord[] = remoteSession?.subagents ?? [];

  useEffect(() => {
    if (tabOverride) {
      setTab(tabOverride.tab);
    }
  }, [tabOverride]);

  const activeSessionId = remoteSession?.sessionId ?? null;
  useEffect(() => {
    if (subagents.length === 0) {
      setSelectedSubagentId(null);
      return;
    }
    setSelectedSubagentId((prev) => {
      if (prev && subagents.some((s) => s.id === prev)) {
        return prev;
      }
      const running = [...subagents].reverse().find((s) => s.status === "running");
      return (running ?? subagents[subagents.length - 1]).id;
    });
  }, [activeSessionId, subagents]);

  const effectiveTab: ContextPanelTab =
    (tab === "graph" || tab === "subagents") && !remoteSession ? "session" : tab;

  useEffect(() => {
    onActiveTabChange?.(effectiveTab);
  }, [effectiveTab, onActiveTabChange]);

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
            className={`tab-btn ${effectiveTab === "session" ? "active" : ""}`}
            onClick={() => setTab("session")}
          >
            {messages.contextTabSession}
          </button>
          {remoteSession && (
            <button
              type="button"
              className={`tab-btn ${effectiveTab === "graph" ? "active" : ""}`}
              onClick={() => setTab("graph")}
              title={messages.turnGraphTitle}
            >
              <GitBranch size={11} />
              <span>{messages.contextTabGraph}</span>
            </button>
          )}
          {remoteSession && (subagents.length > 0 || effectiveTab === "subagents") && (
            <button
              type="button"
              className={`tab-btn ${effectiveTab === "subagents" ? "active" : ""}`}
              onClick={() => setTab("subagents")}
              data-testid="context-tab-subagents"
            >
              <Layers size={11} />
              <span>
                {messages.contextTabSubagents}
                {subagents.length > 0 ? ` (${subagents.length})` : ""}
              </span>
            </button>
          )}
          <button
            type="button"
            className={`tab-btn ${effectiveTab === "nodes" ? "active" : ""}`}
            onClick={() => setTab("nodes")}
          >
            {messages.contextTabNodes} ({nodes.length})
          </button>
          <button
            type="button"
            className={`tab-btn ${effectiveTab === "telemetry" ? "active" : ""}`}
            onClick={() => setTab("telemetry")}
          >
            {messages.contextTabTelemetry}
          </button>
        </div>

        <div className="context-body">
          {effectiveTab === "graph" && remoteSession && (
            <TurnGraphD3
              key={`${remoteSession.nodeId}:${remoteSession.sessionId}`}
              entries={remoteSession.entries}
              sideBranches={remoteSession.sideBranches ?? []}
              mainlineEpoch={
                remoteSession.mainlineEpoch ?? remoteSession.header.mainlineEpoch ?? 0
              }
              agents={remoteNode?.agents}
              streamingBranchIds={streamingBranchIds}
              landingBranchIds={landingBranchIds}
              focusedBranchId={focusedBranchId}
              onClearFocusedBranch={onClearFocusedBranch}
              hasMoreBefore={Boolean(remoteSession.hasMoreBefore)}
              activeMainlineEntryId={activeMainlineEntryId}
              transcriptAtBottom={transcriptAtBottom}
              messages={messages}
              onFork={onForkBranch}
              onLand={onLandBranch}
              onLandBranches={onLandBranches}
              onPrune={onPruneBranch}
              onRestoreBranch={onRestoreBranch}
              onUpdateBranch={onUpdateBranch}
              onSendBranchPrompt={onSendBranchPrompt}
              onCancelBranch={onCancelBranch}
              onPeekBranch={onPeekBranch}
              onResetMainline={onResetMainline}
              onUndoReset={onUndoMainlineReset}
              onSelectEntry={onSelectEntry}
              onInspectBranch={onInspectBranch}
              onOpenTurnGraph={onOpenTurnGraph}
              onLoadEarlier={onLoadEarlier}
              onOpenFile={onOpenFile}
              imageResolver={imageResolver}
              onOpenLightbox={onOpenLightbox}
            />
          )}
          {effectiveTab === "subagents" && remoteSession && (() => {
            const activeSubagent =
              subagents.find((s) => s.id === selectedSubagentId) ??
              subagents[subagents.length - 1] ??
              null;
            const subagentEntries = activeSubagent
              ? remoteSession.entries.filter(
                  (entry) => !entry.detached && getEntrySubagentId(entry) === activeSubagent.id,
                )
              : [];
            return (
              <div className="tonal-card" data-testid="context-subagents-pane">
                {subagents.length === 0 ? (
                  <p className="muted-note">{messages.subagentsEmptyNotice}</p>
                ) : (
                  <>
                    <div
                      style={{
                        display: "flex",
                        flexWrap: "wrap",
                        gap: "6px",
                        marginBottom: "10px",
                      }}
                    >
                      {subagents.map((sub) => {
                        const label =
                          sub.title?.trim() ||
                          sub.description?.trim() ||
                          sub.id.slice(0, 8);
                        const isSelected = activeSubagent?.id === sub.id;
                        return (
                          <button
                            key={sub.id}
                            type="button"
                            className={`pill ${isSelected ? "accent" : ""}`}
                            onClick={() => setSelectedSubagentId(sub.id)}
                          >
                            {label} · {sub.status} ({Math.max(sub.entryCount, 0)})
                          </button>
                        );
                      })}
                    </div>
                    {activeSubagent && (
                      <>
                        <div className="muted-note" style={{ marginBottom: "8px" }}>
                          {messages.subagentsReadOnlyNotice}
                        </div>
                        <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
                          {subagentEntries.map((entry) => (
                            <div
                              key={entry.id}
                              className="kv-row"
                              style={{ alignItems: "flex-start", gap: "8px" }}
                            >
                              <span className="kv-key mono">{entry.type}</span>
                              <div className="kv-val" style={{ flex: 1, minWidth: 0 }}>
                                {entry.type === "tool_call" ? (
                                  <span>{`${entry.title} (${entry.status})`}</span>
                                ) : entry.type === "assistant_message" ? (
                                  <MarkdownView
                                    content={entry.text}
                                    onOpenFile={onOpenFile}
                                    imageResolver={imageResolver}
                                    onOpenLightbox={onOpenLightbox}
                                  />
                                ) : entry.type === "thought" ? (
                                  <span>
                                    {entry.completedAt ? "Thought (completed)" : "Thinking…"}
                                  </span>
                                ) : (
                                  <span>{entry.id}</span>
                                )}
                              </div>
                            </div>
                          ))}
                        </div>
                      </>
                    )}
                  </>
                )}
              </div>
            );
          })()}
          {effectiveTab === "session" &&
            (remoteSession ? (
              <>
                <div className="tonal-card">
                  <div className="tonal-card-title">
                    {linkedCloudSession?.track === "worker"
                      ? "Cloud Sandbox Worker"
                      : "Remote C2C Session"}
                  </div>
                  <div className="kv-row">
                    <span className="kv-key">Node</span>
                    <span className="kv-val">{remoteNode?.name || remoteSession.nodeId}</span>
                  </div>
                  {linkedCloudSession?.workerId && (
                    <div className="kv-row">
                      <span className="kv-key">Worker</span>
                      <span className="kv-val mono">{linkedCloudSession.workerId}</span>
                    </div>
                  )}
                  <div className="kv-row">
                    <span className="kv-key">Status</span>
                    <span className="pill accent mono">
                      {remoteSession.header.status ?? "idle"}
                    </span>
                  </div>
                  {linkedCloudSession?.track === "worker" && onStopCloudWorker && (
                    <button
                      type="button"
                      className="btn-secondary"
                      disabled={switching}
                      onClick={() => onStopCloudWorker(linkedCloudSession.id)}
                    >
                      <Zap size={13} />
                      <span>{messages.downgradeToDirect}</span>
                    </button>
                  )}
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

          {effectiveTab === "nodes" && (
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

          {effectiveTab === "telemetry" &&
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
