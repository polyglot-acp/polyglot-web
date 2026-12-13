import { useEffect, useMemo, useState } from "react";
import { motion } from "motion/react";
import {
  ChevronDown,
  Cloud,
  Compass,
  FolderGit2,
  Loader2,
  Satellite,
} from "lucide-react";

import type {
  ConnectionConfig,
  HealthResponse,
  HubNodeInfo,
  ModePreference,
} from "../api/types";
import type { HubSocketStatus } from "../api/hubSocket";
import type { Locale, Messages } from "../i18n/messages";
import { AerospaceAtmosphere } from "./AerospaceAtmosphere";
import { AerospaceSelect, type AerospaceSelectOption } from "./AerospaceSelect";
import { Composer, type ComposerSubmitPayload } from "./Composer";
import type { UniversalCommandActionId } from "./composerCatalog";
import type { SessionReferenceOption } from "./ComposerOverlays";
import { AERO_ACCORDION, AERO_GENTLE, AERO_SPRING, AeroPresence } from "./motionPresets";
import { ProviderGlyph } from "./ProviderGlyph";

const MAX_INLINE_REMOTE_NODES = 3;

export interface HeroRemoteDraftTarget {
  nodeId: string;
  projectId?: string;
  workspacePath?: string;
  agentId: string;
}

export interface HeroStageProps {
  connection: ConnectionConfig;
  health: HealthResponse | null;
  wsStatus: HubSocketStatus;
  nodes: HubNodeInfo[];
  locale: Locale;
  messages: Messages;
  composerText: string;
  onChangeComposerText: (next: string) => void;
  composerRef: React.RefObject<HTMLTextAreaElement | null>;
  busy: boolean;
  creatingRemote: boolean;
  providerId: string;
  model: string;
  modePreference: ModePreference;
  enableGoogleSearch: boolean;
  onSelectProvider: (next: string) => void;
  onSelectModel: (next: string) => void;
  onSelectMode: (next: ModePreference) => void;
  onToggleGoogleSearch: () => void;
  availableMentionSessions: SessionReferenceOption[];
  onUniversalCommand: (actionId: UniversalCommandActionId) => void;
  starterPrompts: string[];
  selectedHeroNodeId: string | null;
  onSelectHeroNodeId: (nodeId: string | null) => void;
  onSubmitCloudPrompt: (payload: ComposerSubmitPayload) => void;
  onSubmitHeroRemotePrompt: (
    target: HeroRemoteDraftTarget,
    payload: ComposerSubmitPayload,
  ) => void;
  onStop: () => void;
}

export function HeroStage({
  connection,
  health,
  wsStatus,
  nodes,
  locale,
  messages,
  composerText,
  onChangeComposerText,
  composerRef,
  busy,
  creatingRemote,
  providerId,
  model,
  modePreference,
  enableGoogleSearch,
  onSelectProvider,
  onSelectModel,
  onSelectMode,
  onToggleGoogleSearch,
  availableMentionSessions,
  onUniversalCommand,
  starterPrompts,
  selectedHeroNodeId,
  onSelectHeroNodeId,
  onSubmitCloudPrompt,
  onSubmitHeroRemotePrompt,
  onStop,
}: HeroStageProps) {
  const onlineNodes = useMemo(
    () => nodes.filter((n) => n.online !== false),
    [nodes],
  );

  // If the selected remote node went offline, fall back gracefully to Cloud Direct.
  const activeRemoteNode = useMemo(
    () =>
      selectedHeroNodeId
        ? onlineNodes.find((n) => n.nodeId === selectedHeroNodeId) ?? null
        : null,
    [onlineNodes, selectedHeroNodeId],
  );
  const isRemoteMode = activeRemoteNode !== null;

  // Per-node workspace/project + agent selection state for direct Hero creation.
  const [selectedProjectKey, setSelectedProjectKey] = useState<string>("");
  const [selectedRemoteAgentId, setSelectedRemoteAgentId] = useState<string>("");
  const [showAllNodesMenu, setShowAllNodesMenu] = useState(false);

  const projectOptions = useMemo<
    Array<{ key: string; projectId?: string; workspacePath: string; label: string }>
  >(() => {
    if (!activeRemoteNode) return [];
    const items: Array<{
      key: string;
      projectId?: string;
      workspacePath: string;
      label: string;
    }> = [];
    for (const proj of activeRemoteNode.projects ?? []) {
      const wsList = proj.workspaces ?? [];
      if (wsList.length > 0) {
        for (const ws of wsList) {
          const branch = ws.branch || ws.displayLabel || "main";
          items.push({
            key: `${proj.id}::${ws.path}`,
            projectId: proj.id,
            workspacePath: ws.path,
            label: `${proj.displayName || proj.name || proj.id} · ${branch}`,
          });
        }
      } else {
        const wsPath = proj.rootPath || proj.path || "";
        items.push({
          key: `${proj.id}::${wsPath}`,
          projectId: proj.id,
          workspacePath: wsPath,
          label: proj.displayName || proj.name || proj.id || wsPath || "Workspace",
        });
      }
    }
    return items;
  }, [activeRemoteNode]);

  const remoteAgentOptions = useMemo<AerospaceSelectOption[]>(() => {
    if (!activeRemoteNode) return [];
    const agents = activeRemoteNode.agents ?? [];
    if (agents.length === 0) {
      return [
        {
          value: "agy",
          label: "Antigravity",
          icon: <ProviderGlyph agentId="agy" size={13} branded />,
        },
        {
          value: "codex",
          label: "Codex",
          icon: <ProviderGlyph agentId="codex" size={13} branded />,
        },
        {
          value: "grok",
          label: "Grok",
          icon: <ProviderGlyph agentId="grok" size={13} branded />,
        },
      ];
    }
    return agents.map((a) => ({
      value: a.id,
      label: a.name || a.id,
      badge: a.installed === false ? "not installed" : a.version ?? undefined,
      disabled: a.installed === false,
      icon: <ProviderGlyph agentId={a.id} size={13} branded />,
    }));
  }, [activeRemoteNode]);

  // Keep project & agent defaults aligned whenever user switches remote target node.
  useEffect(() => {
    if (!activeRemoteNode) return;
    if (
      projectOptions.length > 0 &&
      !projectOptions.some((p) => p.key === selectedProjectKey)
    ) {
      const activeWs = activeRemoteNode.activeWorkspacePath?.toLowerCase();
      const matched = activeWs
        ? projectOptions.find((p) => p.workspacePath.toLowerCase() === activeWs)
        : undefined;
      setSelectedProjectKey((matched ?? projectOptions[0]).key);
    }
    const validAgents = remoteAgentOptions.filter((a) => !a.disabled);
    if (
      validAgents.length > 0 &&
      !validAgents.some((a) => a.value === selectedRemoteAgentId)
    ) {
      setSelectedRemoteAgentId(validAgents[0].value);
    }
  }, [
    activeRemoteNode,
    projectOptions,
    remoteAgentOptions,
    selectedProjectKey,
    selectedRemoteAgentId,
  ]);

  const activeProject =
    projectOptions.find((p) => p.key === selectedProjectKey) ?? projectOptions[0];
  const activeRemoteAgent =
    selectedRemoteAgentId ||
    remoteAgentOptions.find((a) => !a.disabled)?.value ||
    "agy";

  // Sort online nodes keeping selected node always visible in the top inline strip.
  const sortedNodes = useMemo(() => {
    if (!selectedHeroNodeId) return onlineNodes;
    const picked = onlineNodes.find((n) => n.nodeId === selectedHeroNodeId);
    if (!picked) return onlineNodes;
    return [picked, ...onlineNodes.filter((n) => n.nodeId !== selectedHeroNodeId)];
  }, [onlineNodes, selectedHeroNodeId]);

  const visibleNodes = sortedNodes.slice(0, MAX_INLINE_REMOTE_NODES);
  const hiddenNodes = sortedNodes.slice(MAX_INLINE_REMOTE_NODES);

  function handleHeroSubmit(rawPayload?: ComposerSubmitPayload) {
    const payload: ComposerSubmitPayload = rawPayload ?? {
      text: composerText,
      attachments: [],
    };
    if (isRemoteMode && activeRemoteNode) {
      onSubmitHeroRemotePrompt(
        {
          nodeId: activeRemoteNode.nodeId,
          projectId: activeProject?.projectId,
          workspacePath:
            activeProject?.workspacePath ||
            activeRemoteNode.activeWorkspacePath ||
            undefined,
          agentId: activeRemoteAgent,
        },
        payload,
      );
      return;
    }
    onSubmitCloudPrompt(payload);
  }

  return (
    <div className={`empty-state ${isRemoteMode ? "remote-uplink-mode" : ""}`}>
      <AerospaceAtmosphere remoteMode={isRemoteMode} />

      <div className="empty-state-center">
        <motion.div
          className="empty-hero"
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={AERO_GENTLE}
        >
          <div className="hero-heading">
            <div className="hero-compass-slot" aria-hidden="true">
              <AeroPresence mode="popLayout" initial={false}>
                <motion.div
                  key={isRemoteMode ? "remote" : "cloud"}
                  className={`hero-compass-mark ${isRemoteMode ? "remote" : ""}`}
                  initial={{ opacity: 0, scale: 0.72, rotate: isRemoteMode ? -28 : 28 }}
                  animate={{ opacity: 1, scale: 1, rotate: 0 }}
                  exit={{ opacity: 0, scale: 0.72, rotate: isRemoteMode ? 24 : -24 }}
                  transition={AERO_SPRING}
                >
                  {isRemoteMode ? <Satellite size={22} /> : <Compass size={22} />}
                </motion.div>
              </AeroPresence>
            </div>
            <AeroPresence mode="wait" initial={false}>
              <motion.div
                key={isRemoteMode ? `remote-${activeRemoteNode.nodeId}` : "cloud"}
                className="hero-heading-copy"
                initial={{ opacity: 0, y: 5 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -5 }}
                transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
              >
                <h1>
                  {isRemoteMode ? (
                    <>
                      {locale === "zh" ? "远程操控 " : "Control "}
                      <span className="hero-title-accent remote">
                        {activeRemoteNode.name || activeRemoteNode.nodeId}
                      </span>
                    </>
                  ) : (
                    messages.heroTitle
                  )}
                </h1>
                <p>
                  {isRemoteMode
                    ? locale === "zh"
                      ? "Deep Space 远控直达桌面工作区与本地 Agent，回车即建会话并开始执行。"
                      : "Deep Space uplink straight to your desktop workspace and local ACP agents — press Enter to launch."
                    : messages.heroSubtitle}
                </p>
              </motion.div>
            </AeroPresence>
          </div>

          {onlineNodes.length > 0 && (
            <div
              className={`hero-target-strip ${isRemoteMode ? "remote-active" : ""}`}
              role="tablist"
              aria-label={locale === "zh" ? "执行目标设备" : "Execution target device"}
            >
              <button
                type="button"
                role="tab"
                aria-selected={!isRemoteMode}
                className={`hero-target-pill ${!isRemoteMode ? "active cloud" : ""}`}
                onClick={() => onSelectHeroNodeId(null)}
              >
                {!isRemoteMode && (
                  <motion.span
                    layoutId="hero-target-pill-bg"
                    className="hero-target-pill-bg cloud"
                    transition={AERO_SPRING}
                    aria-hidden="true"
                  />
                )}
                <span className="hero-target-pill-content">
                  <Cloud size={12.5} />
                  <span>{locale === "zh" ? "云端直连" : "Cloud Direct"}</span>
                </span>
              </button>

              {visibleNodes.map((node) => {
                const selected = selectedHeroNodeId === node.nodeId;
                return (
                  <button
                    key={node.nodeId}
                    type="button"
                    role="tab"
                    aria-selected={selected}
                    className={`hero-target-pill ${selected ? "active remote" : ""}`}
                    onClick={() => onSelectHeroNodeId(node.nodeId)}
                  >
                    {selected && (
                      <motion.span
                        layoutId="hero-target-pill-bg"
                        className="hero-target-pill-bg remote"
                        transition={AERO_SPRING}
                        aria-hidden="true"
                      />
                    )}
                    <span className="hero-target-pill-content">
                      <Satellite size={12.5} />
                      <span>{node.name || node.nodeId}</span>
                      <span className="status-dot ok" style={{ width: 6, height: 6 }} />
                    </span>
                  </button>
                );
              })}

              {hiddenNodes.length > 0 && (
                <div className="relative">
                  <button
                    type="button"
                    className="hero-target-pill"
                    onClick={() => setShowAllNodesMenu((v) => !v)}
                  >
                    <span>+{hiddenNodes.length}</span>
                    <ChevronDown size={11.5} />
                  </button>
                  {showAllNodesMenu && (
                    <div className="hero-more-nodes-menu">
                      {hiddenNodes.map((n) => (
                        <button
                          key={n.nodeId}
                          type="button"
                          className="aero-select-option"
                          onClick={() => {
                            onSelectHeroNodeId(n.nodeId);
                            setShowAllNodesMenu(false);
                          }}
                        >
                          <span className="aero-select-option-main">
                            <Satellite size={12.5} />
                            <span className="aero-select-option-label">
                              {n.name || n.nodeId}
                            </span>
                          </span>
                          <span className="status-dot ok" />
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          <div className="w-full">
            <AeroPresence initial={false}>
              {isRemoteMode && activeRemoteNode && (
                <motion.div
                  key="hero-remote-bar"
                  className="hero-remote-bar-collapse"
                  initial={{ opacity: 0, height: 0, y: -6 }}
                  animate={{ opacity: 1, height: "auto", y: 0 }}
                  exit={{ opacity: 0, height: 0, y: -6 }}
                  transition={AERO_ACCORDION}
                >
                  <div className="hero-remote-target-bar">
                    <span className="hero-remote-uplink-badge">
                      {creatingRemote ? (
                        <Loader2 size={11.5} className="spin-icon" />
                      ) : (
                        <Satellite size={11.5} />
                      )}
                      <span>
                        {locale === "zh" ? "Deep Space 远控" : "Deep Space Uplink"}
                      </span>
                    </span>

                    {projectOptions.length > 0 && (
                      <AerospaceSelect
                        ariaLabel={locale === "zh" ? "项目 / 工作区" : "Project / Workspace"}
                        value={activeProject?.key ?? ""}
                        options={projectOptions.map((p) => ({
                          value: p.key,
                          label: p.label,
                          description: p.workspacePath,
                          icon: <FolderGit2 size={12} />,
                        }))}
                        variant="ghost"
                        placement="bottom"
                        menuHeader={locale === "zh" ? "项目 / 工作区" : "Project / Workspace"}
                        onChange={setSelectedProjectKey}
                      />
                    )}

                    {activeProject?.workspacePath && (
                      <span
                        className="hero-remote-workspace-hint mono"
                        title={activeProject.workspacePath}
                      >
                        {activeProject.workspacePath}
                      </span>
                    )}
                  </div>
                </motion.div>
              )}
            </AeroPresence>

            <Composer
              heroMode
              remoteTheme={isRemoteMode}
              value={composerText}
              onChange={onChangeComposerText}
              onSubmit={handleHeroSubmit}
              onStop={onStop}
              busy={busy || creatingRemote}
              providerId={providerId}
              model={model}
              modePreference={modePreference}
              enableGoogleSearch={enableGoogleSearch}
              onSelectProvider={onSelectProvider}
              onSelectModel={onSelectModel}
              onSelectMode={onSelectMode}
              onToggleGoogleSearch={onToggleGoogleSearch}
              availableSessions={availableMentionSessions}
              onUniversalCommand={onUniversalCommand}
              locale={locale}
              remoteContext={
                isRemoteMode && activeRemoteNode
                  ? {
                      nodeName: activeRemoteNode.name || activeRemoteNode.nodeId,
                      agentId: activeRemoteAgent,
                      offline: false,
                      agents: activeRemoteNode.agents,
                      configOptions: [],
                      onSwitchProvider: setSelectedRemoteAgentId,
                    }
                  : undefined
              }
              textareaRef={composerRef}
              messages={messages}
            />
          </div>

          <div className="starter-chips">
            {starterPrompts.map((prompt, idx) => (
              <motion.button
                key={prompt}
                type="button"
                className="starter-chip"
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{
                  duration: 0.22,
                  delay: 0.05 + idx * 0.045,
                  ease: [0.22, 1, 0.36, 1],
                }}
                whileHover={{ y: -1.5 }}
                whileTap={{ scale: 0.98 }}
                onClick={() => {
                  onChangeComposerText(prompt);
                  composerRef.current?.focus();
                }}
              >
                {prompt}
              </motion.button>
            ))}
          </div>
        </motion.div>
      </div>

      <div className="status-strip">
        <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
          <span className="status-dot ok" />
          {connection.demoMode ? messages.demoModeBadge : messages.hubConnected}
        </span>
        {!connection.demoMode && (
          <>
            <span>·</span>
            <span className={`ws-link-label ${wsStatus === "connected" ? "ok" : ""}`}>
              {wsStatus === "connected"
                ? messages.wsLive
                : wsStatus === "reconnecting"
                  ? messages.wsReconnecting
                  : messages.wsOffline}
            </span>
          </>
        )}
        <span>·</span>
        <span>
          {health?.directLLM?.persistent
            ? messages.sqlitePersistent
            : health?.storageDriver ?? "sqlite"}
        </span>
        <span>·</span>
        <span>
          {health?.vaultConfigured ? messages.vaultActive : messages.vaultUnconfigured}
        </span>
        <span>·</span>
        <span>{messages.onlineNodesCount(nodes.length)}</span>
      </div>
    </div>
  );
}
