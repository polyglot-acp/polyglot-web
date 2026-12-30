import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { motion } from "motion/react";
import {
  ChevronDown,
  Cloud,
  FolderGit2,
  Loader2,
  Satellite,
} from "lucide-react";

import type {
  BroadcastTargetSlot,
  ConnectionConfig,
  HealthResponse,
  HubNodeInfo,
  ModePreference,
  NodeFileTransferResultFile,
  NodeSkillsListResult,
  RemoteCommandSummary,
  ShellCompletionItem,
  ShellCompletionResult,
  ShellHighlightResult,
  UiBranchReturnPolicy,
} from "../api/types";
import type { HubSocketStatus } from "../api/hubSocket";
import {
  BYPASS_PERMISSIONS_MODE_ID,
  classifyConfigOptionSlot,
  projectAgentConfigOptions,
  resolveRemoteConfigSlots,
} from "../c2c/remoteSessionState";
import type { Locale, Messages } from "../i18n/messages";
import { DEFAULT_REMOTE_PROVIDERS } from "../theme/presets";
import { AerospaceAtmosphere } from "./AerospaceAtmosphere";
import { AerospaceSelect, type AerospaceSelectOption } from "./AerospaceSelect";
import { Composer, type ComposerSubmitPayload } from "./Composer";
import type { UniversalCommandActionId } from "./composerCatalog";
import type { SessionReferenceOption } from "./ComposerOverlays";
import { AERO_ACCORDION, AERO_SPRING, AeroPresence } from "./motionPresets";
import { ProviderGlyph } from "./ProviderGlyph";

const MAX_INLINE_REMOTE_NODES = 3;
const HERO_AMBIENT_IDLE_MS = 90_000;
const HERO_HOVER_PEEK_DELAY_MS = 180;

export interface HeroRemoteDraftTarget {
  nodeId: string;
  projectId?: string;
  workspacePath?: string;
  agentId: string;
  modelId?: string;
  thoughtLevel?: string;
  modeId?: string;
}

export interface HeroDraftWorkspacePreset {
  nodeId: string;
  projectId?: string;
  workspacePath?: string;
  seq: number;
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
  atmospherePluginId?: string;
  atmosphereOptions?: Readonly<Record<string, string>>;
  /** When true, HeroStage delegates backdrop rendering to a persistent parent host so enter/exit choreography never unmounts. */
  hoistedAtmosphere?: boolean;
  onAmbientIdleChange?: (idle: boolean) => void;
  selectedHeroNodeId: string | null;
  onSelectHeroNodeId: (nodeId: string | null) => void;
  draftWorkspacePreset?: HeroDraftWorkspacePreset | null;
  runningRemoteShell?: boolean;
  remoteShellInfo?: { platform?: string; shellName?: string } | null;
  defaultSingleRoundDispatch?: boolean;
  defaultBranchReturnPolicy?: UiBranchReturnPolicy;
  agentAutonomousBranchingEnabled?: boolean;
  savedBroadcastTargets?: BroadcastTargetSlot[];
  onChangeSavedBroadcastTargets?: (slots: BroadcastTargetSlot[]) => void;
  broadcastToggleSeq?: number;
  onSubmitCloudPrompt: (payload: ComposerSubmitPayload) => void;
  onSubmitHeroRemotePrompt: (
    target: HeroRemoteDraftTarget,
    payload: ComposerSubmitPayload,
  ) => void;
  onSubmitHeroRemoteShell?: (
    target: HeroRemoteDraftTarget,
    command: string,
    sharedWithAgent: boolean,
  ) => Promise<boolean> | void;
  onHighlightNodeShell?: (
    nodeId: string,
    command: string,
    workspacePath?: string,
  ) => Promise<ShellHighlightResult>;
  onCompleteNodeShell?: (
    nodeId: string,
    command: string,
    cursorOffset: number,
    workspacePath?: string,
  ) => Promise<ShellCompletionResult>;
  onSearchNodeWorkspaceFiles?: (
    nodeId: string,
    query: string,
    workspacePath?: string,
  ) => Promise<ShellCompletionItem[]>;
  onFetchNodeSkills?: (
    nodeId: string,
    workspacePath?: string,
    agentId?: string,
  ) => Promise<NodeSkillsListResult>;
  onUploadNodeFile?: (
    nodeId: string,
    file: File,
    opts?: {
      workspacePath?: string;
      transferId?: string;
      onProgress?: (percent: number) => void;
      signal?: AbortSignal;
    },
  ) => Promise<NodeFileTransferResultFile>;
  onAbortNodeFileTransfer?: (nodeId: string, transferId: string, reason?: string) => void;
  onStop: () => void;
}

// eslint-disable-next-line complexity -- legacy hero view (83/30); split in follow-up refactor.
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
  atmospherePluginId,
  atmosphereOptions,
  hoistedAtmosphere = false,
  onAmbientIdleChange,
  selectedHeroNodeId,
  onSelectHeroNodeId,
  draftWorkspacePreset = null,
  runningRemoteShell = false,
  remoteShellInfo = null,
  defaultSingleRoundDispatch = true,
  defaultBranchReturnPolicy = "direct",
  agentAutonomousBranchingEnabled = true,
  savedBroadcastTargets,
  onChangeSavedBroadcastTargets,
  broadcastToggleSeq = 0,
  onSubmitCloudPrompt,
  onSubmitHeroRemotePrompt,
  onSubmitHeroRemoteShell,
  onHighlightNodeShell,
  onCompleteNodeShell,
  onSearchNodeWorkspaceFiles,
  onFetchNodeSkills,
  onUploadNodeFile,
  onAbortNodeFileTransfer,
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

  // Per-node workspace/project + agent + capability draft state for direct Hero creation.
  const [selectedProjectKey, setSelectedProjectKey] = useState<string>("");
  const [selectedRemoteAgentId, setSelectedRemoteAgentId] = useState<string>("");
  const [draftModelId, setDraftModelId] = useState<string | null>(null);
  const [draftThoughtLevel, setDraftThoughtLevel] = useState<string | null>(null);
  const [draftModeId, setDraftModeId] = useState<string | null>(null);
  const [draftExtras, setDraftExtras] = useState<Record<string, string>>({});
  const [heroSkillsCatalog, setHeroSkillsCatalog] = useState<NodeSkillsListResult>({
    skills: [],
    commands: [],
  });
  const [showAllNodesMenu, setShowAllNodesMenu] = useState(false);

  // Ambient Observatory Mode: after 90s idle on an empty Hero screen, gently
  // fade foreground UI to subtle translucency so the full star chart & orbits
  // shine unobstructed. Pure mouse hover over the Hero temporarily brightens
  // it (peek) and dims back when the pointer leaves, without resetting sleep;
  // only explicit clicks/taps, keystrokes, wheel scroll, or typing wake it.
  const [ambientIdle, setAmbientIdle] = useState(false);
  const [heroHovered, setHeroHovered] = useState(false);
  const [peekReturning, setPeekReturning] = useState(false);
  const hoverPeekTimerRef = useRef<number | null>(null);
  const canEnterAmbientIdle = !busy && !creatingRemote && composerText.trim().length === 0;

  useEffect(() => {
    return () => {
      if (hoverPeekTimerRef.current !== null) {
        window.clearTimeout(hoverPeekTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!canEnterAmbientIdle) {
      setAmbientIdle(false);
      setPeekReturning(false);
      return;
    }
    let timer = window.setTimeout(() => {
      setPeekReturning(false);
      setAmbientIdle(true);
    }, HERO_AMBIENT_IDLE_MS);
    const wake = () => {
      setAmbientIdle(false);
      setPeekReturning(false);
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        setPeekReturning(false);
        setAmbientIdle(true);
      }, HERO_AMBIENT_IDLE_MS);
    };
    window.addEventListener("keydown", wake, { passive: true });
    window.addEventListener("pointerdown", wake, { passive: true });
    window.addEventListener("wheel", wake, { passive: true });
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("keydown", wake);
      window.removeEventListener("pointerdown", wake);
      window.removeEventListener("wheel", wake);
    };
  }, [canEnterAmbientIdle]);

  const effectiveDimmed = ambientIdle && !heroHovered;

  useEffect(() => {
    onAmbientIdleChange?.(effectiveDimmed);
    return () => onAmbientIdleChange?.(false);
  }, [effectiveDimmed, onAmbientIdleChange]);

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
      return DEFAULT_REMOTE_PROVIDERS.map((p) => ({
        value: p.defaultAgentId,
        label: p.label,
        icon: (
          <ProviderGlyph
            agentId={p.defaultAgentId}
            providerKind={p.kind}
            size={13}
            branded
          />
        ),
      }));
    }
    return agents.map((a) => ({
      value: a.id,
      label: a.name || a.id,
      badge: a.installed === false ? "not installed" : a.version ?? undefined,
      disabled: a.installed === false,
      icon: (
        <ProviderGlyph
          agentId={a.id}
          providerKind={a.providerKind}
          size={13}
          branded
        />
      ),
    }));
  }, [activeRemoteNode]);

  // Apply Sidebar '+' node/project preset when user jumps directly to Hero draft.
  useEffect(() => {
    if (!draftWorkspacePreset || !activeRemoteNode) return;
    if (draftWorkspacePreset.nodeId !== activeRemoteNode.nodeId) return;
    if (projectOptions.length === 0) return;

    const targetWs = draftWorkspacePreset.workspacePath?.replaceAll("\\", "/").toLowerCase();
    const matched =
      (targetWs
        ? projectOptions.find(
            (p) => p.workspacePath.replaceAll("\\", "/").toLowerCase() === targetWs,
          )
        : undefined) ??
      (draftWorkspacePreset.projectId
        ? projectOptions.find((p) => p.projectId === draftWorkspacePreset.projectId)
        : undefined);
    if (matched) {
      setSelectedProjectKey(matched.key);
    }
  }, [activeRemoteNode, draftWorkspacePreset, projectOptions]);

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

  const activeRemoteWorkspace =
    activeProject?.workspacePath || activeRemoteNode?.activeWorkspacePath || undefined;

  // Reset per-agent capability overrides whenever target node or agent changes.
  useEffect(() => {
    setDraftModelId(null);
    setDraftThoughtLevel(null);
    setDraftModeId(null);
    setDraftExtras({});
  }, [activeRemoteNode?.nodeId, activeRemoteAgent]);

  const activeRemoteAgentObj = useMemo(
    () => activeRemoteNode?.agents?.find((a) => a.id === activeRemoteAgent) ?? null,
    [activeRemoteNode?.agents, activeRemoteAgent],
  );

  const heroRemoteConfigOptions = useMemo(
    () =>
      projectAgentConfigOptions(activeRemoteAgentObj, {
        modelId: draftModelId,
        thoughtLevel: draftThoughtLevel,
        modeId: draftModeId,
        extras: draftExtras,
      }),
    [activeRemoteAgentObj, draftModelId, draftThoughtLevel, draftModeId, draftExtras],
  );

  const heroRemoteSlots = useMemo(
    () => resolveRemoteConfigSlots(heroRemoteConfigOptions),
    [heroRemoteConfigOptions],
  );

  const handleHeroSetConfig = useCallback(
    (configId: string, val: string) => {
      if (val === BYPASS_PERMISSIONS_MODE_ID) {
        setDraftModeId(BYPASS_PERMISSIONS_MODE_ID);
        return;
      }
      const targetOpt = heroRemoteConfigOptions.find((o) => o.id === configId);
      const slot = targetOpt ? classifyConfigOptionSlot(targetOpt) : "other";
      if (slot === "model") {
        setDraftModelId(val);
        // Re-validate current thought level against the newly selected model.
        const nextProjected = projectAgentConfigOptions(activeRemoteAgentObj, {
          modelId: val,
          thoughtLevel: draftThoughtLevel,
          modeId: draftModeId,
          extras: draftExtras,
        });
        const nextThought = resolveRemoteConfigSlots(nextProjected).thought;
        if (
          draftThoughtLevel &&
          (!nextThought || !nextThought.options.some((c) => c.value === draftThoughtLevel))
        ) {
          setDraftThoughtLevel(null);
        }
        return;
      }
      if (slot === "thought") {
        setDraftThoughtLevel(val);
        return;
      }
      if (slot === "mode") {
        setDraftModeId(val);
        return;
      }
      setDraftExtras((prev) => ({ ...prev, [configId]: val }));
    },
    [
      activeRemoteAgentObj,
      draftExtras,
      draftModeId,
      draftThoughtLevel,
      heroRemoteConfigOptions,
    ],
  );

  // Hydrate remote skills & provider slash commands for the active Hero target node.
  useEffect(() => {
    if (!activeRemoteNode || !onFetchNodeSkills) {
      setHeroSkillsCatalog({ skills: [], commands: [] });
      return;
    }
    if (!connection.demoMode && wsStatus !== "connected") return;
    let cancelled = false;
    void onFetchNodeSkills(
      activeRemoteNode.nodeId,
      activeRemoteWorkspace,
      activeRemoteAgent,
    ).then((res) => {
      if (!cancelled) {
        setHeroSkillsCatalog(res);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [
    activeRemoteAgent,
    activeRemoteNode,
    activeRemoteWorkspace,
    connection.demoMode,
    onFetchNodeSkills,
    wsStatus,
  ]);

  const heroRemoteCommands = useMemo<RemoteCommandSummary[]>(() => {
    const merged: RemoteCommandSummary[] = [];
    const seen = new Set<string>();
    for (const cmd of [
      ...heroSkillsCatalog.commands,
      ...(activeRemoteAgentObj?.availableCommands ?? []),
    ]) {
      const key = cmd.name.toLowerCase();
      if (!key || seen.has(key)) continue;
      seen.add(key);
      merged.push(cmd);
    }
    return merged;
  }, [activeRemoteAgentObj?.availableCommands, heroSkillsCatalog.commands]);

  const heroShellTargetLabel = useMemo(() => {
    if (!activeRemoteNode) return null;
    const nodeName = activeRemoteNode.name || activeRemoteNode.nodeId;
    const platform = remoteShellInfo?.platform || activeRemoteNode.platform;
    const shell = remoteShellInfo?.shellName;
    return [platform, shell, nodeName].filter(Boolean).join(" · ");
  }, [activeRemoteNode, remoteShellInfo?.platform, remoteShellInfo?.shellName]);

  const buildCurrentDraftTarget = useCallback((): HeroRemoteDraftTarget | null => {
    if (!activeRemoteNode) return null;
    return {
      nodeId: activeRemoteNode.nodeId,
      projectId: activeProject?.projectId,
      workspacePath: activeRemoteWorkspace,
      agentId: activeRemoteAgent,
      modelId: heroRemoteSlots.model?.currentValue || undefined,
      thoughtLevel: heroRemoteSlots.thought?.currentValue || undefined,
      modeId: heroRemoteSlots.mode?.currentValue || undefined,
    };
  }, [
    activeProject?.projectId,
    activeRemoteAgent,
    activeRemoteNode,
    activeRemoteWorkspace,
    heroRemoteSlots.mode?.currentValue,
    heroRemoteSlots.model?.currentValue,
    heroRemoteSlots.thought?.currentValue,
  ]);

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
    if (isRemoteMode) {
      const target = buildCurrentDraftTarget();
      if (target) {
        onSubmitHeroRemotePrompt(target, payload);
      }
      return;
    }
    onSubmitCloudPrompt(payload);
  }

  return (
    <div
      className={`empty-state ${isRemoteMode ? "remote-uplink-mode" : ""} ${
        effectiveDimmed ? "ambient-observatory" : ""
      }`}
    >
      {!hoistedAtmosphere && (
        <AerospaceAtmosphere
          remoteMode={isRemoteMode}
          pluginId={atmospherePluginId}
          ambientReveal={effectiveDimmed}
          options={atmosphereOptions}
        />
      )}

      <div className="empty-state-center">
        <motion.div
          className="empty-hero"
          onPointerEnter={() => {
            if (hoverPeekTimerRef.current !== null) {
              window.clearTimeout(hoverPeekTimerRef.current);
            }
            if (!ambientIdle) {
              setHeroHovered(true);
              return;
            }
            // Dwell debounce: ignore rapid mouse sweeps passing across the Hero
            hoverPeekTimerRef.current = window.setTimeout(() => {
              hoverPeekTimerRef.current = null;
              setHeroHovered(true);
            }, HERO_HOVER_PEEK_DELAY_MS);
          }}
          onPointerLeave={() => {
            if (hoverPeekTimerRef.current !== null) {
              window.clearTimeout(hoverPeekTimerRef.current);
              hoverPeekTimerRef.current = null;
            }
            if (ambientIdle && heroHovered) setPeekReturning(true);
            setHeroHovered(false);
          }}
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: effectiveDimmed ? 0.14 : 1, y: 0 }}
          transition={
            effectiveDimmed
              ? { duration: peekReturning ? 0.85 : 2.4, ease: [0.22, 1, 0.36, 1] }
              : { duration: 0.24, ease: [0.22, 1, 0.36, 1] }
          }
        >
          <div className="hero-heading">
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
                      {locale === "zh" ? "远程连接 " : "Connected to "}
                      <span className="hero-title-accent remote">
                        {activeRemoteNode.name || activeRemoteNode.nodeId}
                      </span>
                    </>
                  ) : locale === "zh" ? (
                    <>
                      今天想一起
                      <span className="hero-title-accent">探索</span>
                      什么？
                    </>
                  ) : (
                    <>
                      What shall we{" "}
                      <span className="hero-title-accent italic">chart</span> today?
                    </>
                  )}
                </h1>
                <p>
                  {isRemoteMode
                    ? locale === "zh"
                      ? "直接向远端工作区与本地 Agent 发起会话，回车即可开始。"
                      : "Send a prompt directly to your remote workspace and local agents — press Enter to start."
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
                        {locale === "zh" ? "远程会话" : "Remote Session"}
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
                      agentMenuLabel: messages.agentLabel,
                      offline: false,
                      agents: activeRemoteNode.agents,
                      configOptions: heroRemoteConfigOptions,
                      runningShell: runningRemoteShell,
                      shellTargetLabel: heroShellTargetLabel,
                      skills: heroSkillsCatalog.skills,
                      commands: heroRemoteCommands,
                      defaultSingleRoundDispatch,
                      defaultBranchReturnPolicy,
                      agentAutonomousBranchingEnabled,
                      savedBroadcastTargets,
                      onChangeSavedBroadcastTargets,
                      broadcastToggleSeq,
                      onSetConfig: handleHeroSetConfig,
                      onSwitchProvider: setSelectedRemoteAgentId,
                      onRunShellCommand: onSubmitHeroRemoteShell
                        ? (cmd, shared) => {
                            const target = buildCurrentDraftTarget();
                            if (!target) return Promise.resolve(false);
                            return onSubmitHeroRemoteShell(target, cmd, shared);
                          }
                        : undefined,
                      onHighlightShell: onHighlightNodeShell
                        ? (cmd) =>
                            onHighlightNodeShell(
                              activeRemoteNode.nodeId,
                              cmd,
                              activeRemoteWorkspace,
                            )
                        : undefined,
                      onCompleteShell: onCompleteNodeShell
                        ? (cmd, cursor) =>
                            onCompleteNodeShell(
                              activeRemoteNode.nodeId,
                              cmd,
                              cursor,
                              activeRemoteWorkspace,
                            )
                        : undefined,
                      onSearchWorkspaceFiles: onSearchNodeWorkspaceFiles
                        ? (query) =>
                            onSearchNodeWorkspaceFiles(
                              activeRemoteNode.nodeId,
                              query,
                              activeRemoteWorkspace,
                            )
                        : undefined,
                      onUploadFile: onUploadNodeFile
                        ? (file, opts) =>
                            onUploadNodeFile(activeRemoteNode.nodeId, file, {
                              workspacePath: activeRemoteWorkspace,
                              transferId: opts.transferId,
                              onProgress: opts.onProgress,
                              signal: opts.signal,
                            })
                        : undefined,
                      onAbortFileTransfer: onAbortNodeFileTransfer
                        ? (transferId) =>
                            onAbortNodeFileTransfer(
                              activeRemoteNode.nodeId,
                              transferId,
                              "user_removed_attachment",
                            )
                        : undefined,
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
