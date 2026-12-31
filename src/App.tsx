import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { MotionConfig, motion } from "motion/react";
import { ArrowDown, Brain, GitBranch, Moon, PanelLeft, PanelRight, Search, Sun } from "lucide-react";
import { Toaster, toast } from "sonner";

import { ApiError, PolyglotClient } from "./core/api/client";
import type {
  BroadcastTargetSlot,
  CloudSessionRecord,
  ConnectionConfig,
  HealthResponse,
  HubNodeInfo,
  MeResponse,
  ModePreference,
  ProfileRecord,
  PromptAttachmentSummary,
  UiBranchReturnPolicy,
} from "./core/api/types";
import { FilePreviewDrawer } from "./core/c2c/FilePreviewDrawer";
import { ImageLightboxDialog } from "./core/c2c/preview/ZoomPanImagePlugin";
import { hydrateNodesWithAgentCache } from "./core/c2c/remoteSessionState";
import { RemoteTranscriptView } from "./core/c2c/RemoteTranscriptView";
import { useC2CRemote } from "./core/c2c/useC2CRemote";
import { buildDemoHealth, buildDemoMe, buildDemoNodes } from "./core/demo/fixtures";
import { MESSAGES, type Locale } from "./core/i18n/messages";
import {
  ACCENT_PRESETS,
  PROVIDER_CATALOG,
  applyThemeToDocument,
  type AccentId,
  type ResolvedTheme,
  type ThemeMode,
} from "./core/theme/presets";
import { CommandPalette, type PaletteCommand } from "./core/ui/CommandPalette";
import {
  Composer,
  type ComposerForkContext,
  type ComposerSubmitPayload,
} from "./core/ui/Composer";
import type { MainlineResetTriggerOptions } from "./core/ui/TurnGraphD3";
import type { UniversalCommandActionId } from "./core/ui/composerCatalog";
import type { SessionReferenceOption } from "./core/ui/ComposerOverlays";
import { ConnectGate } from "./core/ui/ConnectGate";
import { ContextPanel, type ContextPanelTab } from "./core/ui/ContextPanel";
import { BranchInspectorDrawer } from "./core/ui/BranchInspectorDrawer";
import { buildAgentNameMap } from "./core/ui/branchHelpers";
import {
  HeroStage,
  type HeroDraftWorkspacePreset,
  type HeroRemoteDraftTarget,
} from "./core/ui/HeroStage";
import { AERO_GENTLE, AERO_SNAPPY, AeroPresence } from "./core/ui/motionPresets";
import { AerospaceAtmosphere } from "./core/ui/AerospaceAtmosphere";
import { ProviderGlyph } from "./core/ui/ProviderGlyph";
import { SupernovaCompassMark } from "./core/ui/SupernovaCompassMark";
import { DEFAULT_ATMOSPHERE_PLUGIN_ID } from "./core/ui/atmosphere/registry";
import { Sidebar, type ActivePage, type SidebarViewMode } from "./core/ui/Sidebar";
import { CloudTranscriptView } from "./ext/chat/CloudTranscriptView";
import { useCloudChat } from "./ext/chat/useCloudChat";
import { KnowledgeSidebarSection } from "./ext/knowledge/KnowledgeSidebarSection";
import { useKnowledge } from "./ext/knowledge/useKnowledge";

const AdminView = lazy(() =>
  import("./ext/admin/AdminView").then((m) => ({ default: m.AdminView })),
);
const SettingsView = lazy(() =>
  import("./ext/settings/SettingsView").then((m) => ({ default: m.SettingsView })),
);

const STORAGE_CONN = "polyglot_web_connection_v1";
const STORAGE_PREFS = "polyglot_web_prefs_v1";
const STORAGE_SIDEBAR_W = "polyglot_web_sidebar_w_v1";
const STORAGE_CONTEXT_W = "polyglot_web_context_w_v1";

const DEFAULT_SIDEBAR_W = 248;
const MIN_SIDEBAR_W = 196;
const MAX_SIDEBAR_W = 440;

const DEFAULT_CONTEXT_W = 304;
const MIN_CONTEXT_W = 256;
const MAX_CONTEXT_W = 480;

function loadStoredWidth(key: string, fallback: number, min: number, max: number): number {
  try {
    const raw = Number(localStorage.getItem(key));
    if (Number.isFinite(raw) && raw >= min && raw <= max) return raw;
  } catch {
    // ignore
  }
  return fallback;
}

interface SavedPrefs {
  themeMode: ThemeMode;
  accent: AccentId;
  atmosphereId: string;
  atmosphereOptions: Record<string, string>;
  locale: Locale;
  showChainOfThought: boolean;
  defaultSingleRoundDispatch: boolean;
  defaultBranchReturnPolicy: UiBranchReturnPolicy;
  agentAutonomousBranchingEnabled: boolean;
  savedBroadcastTargets: BroadcastTargetSlot[];
}

function isOptionalCloudRouteError(err: unknown): boolean {
  return err instanceof ApiError && (err.status === 404 || err.status === 501 || err.status === 503);
}

function normalizeBranchReturnPolicy(raw: unknown): UiBranchReturnPolicy {
  if (raw === "manual" || raw === "agent_decided") return "manual";
  return "direct";
}

function normalizeSavedBroadcastTargets(raw: unknown): BroadcastTargetSlot[] {
  if (!Array.isArray(raw)) return [];
  const out: BroadcastTargetSlot[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    const agentId = typeof rec.agentId === "string" ? rec.agentId.trim() : "";
    if (!agentId) continue;
    out.push({
      agentId,
      ...(typeof rec.modelId === "string" && rec.modelId.trim()
        ? { modelId: rec.modelId.trim() }
        : {}),
      ...(typeof rec.modelName === "string" && rec.modelName.trim()
        ? { modelName: rec.modelName.trim() }
        : {}),
      ...(typeof rec.thoughtLevel === "string" && rec.thoughtLevel.trim()
        ? { thoughtLevel: rec.thoughtLevel.trim() }
        : {}),
    });
    if (out.length >= 10) break;
  }
  return out;
}

function loadPrefs(): SavedPrefs {
  try {
    const raw = localStorage.getItem(STORAGE_PREFS);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<SavedPrefs>;
      return {
        themeMode: parsed.themeMode ?? "dark",
        accent: parsed.accent ?? "supernova",
        atmosphereId: parsed.atmosphereId ?? DEFAULT_ATMOSPHERE_PLUGIN_ID,
        atmosphereOptions:
          parsed.atmosphereOptions && typeof parsed.atmosphereOptions === "object"
            ? parsed.atmosphereOptions
            : {},
        locale: parsed.locale ?? "zh",
        showChainOfThought:
          typeof parsed.showChainOfThought === "boolean"
            ? parsed.showChainOfThought
            : true,
        defaultSingleRoundDispatch:
          typeof parsed.defaultSingleRoundDispatch === "boolean"
            ? parsed.defaultSingleRoundDispatch
            : true,
        defaultBranchReturnPolicy: normalizeBranchReturnPolicy(
          parsed.defaultBranchReturnPolicy,
        ),
        agentAutonomousBranchingEnabled:
          typeof parsed.agentAutonomousBranchingEnabled === "boolean"
            ? parsed.agentAutonomousBranchingEnabled
            : true,
        savedBroadcastTargets: normalizeSavedBroadcastTargets(
          parsed.savedBroadcastTargets,
        ),
      };
    }
  } catch {
    // ignore storage errors
  }
  return {
    themeMode: "dark",
    accent: "supernova",
    atmosphereId: DEFAULT_ATMOSPHERE_PLUGIN_ID,
    atmosphereOptions: {},
    locale: "zh",
    showChainOfThought: true,
    defaultSingleRoundDispatch: true,
    defaultBranchReturnPolicy: "direct",
    agentAutonomousBranchingEnabled: true,
    savedBroadcastTargets: [],
  };
}

function loadConnection(): ConnectionConfig | null {
  try {
    const raw = localStorage.getItem(STORAGE_CONN);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<ConnectionConfig>;
    if (parsed.demoMode) {
      return { hubUrl: "", token: "", demoMode: true };
    }
    if (parsed.hubUrl && parsed.token) {
      return { hubUrl: parsed.hubUrl, token: parsed.token, demoMode: false };
    }
  } catch {
    // ignore storage errors
  }
  return null;
}

/**
 * Thin composition root mirroring polyglot-server/cmd/polyglot-server/main.go:
 * composes Core (C2C Desktop Workbench, HubSocket, Shell UI) with independent
 * vertical capabilities under src/ext/{chat,admin,settings}.
 */
export function App() {
  const initialPrefs = useMemo(loadPrefs, []);
  const [themeMode, setThemeMode] = useState<ThemeMode>(initialPrefs.themeMode);
  const [accent, setAccent] = useState<AccentId>(initialPrefs.accent);
  const [atmosphereId, setAtmosphereId] = useState<string>(initialPrefs.atmosphereId);
  const [atmosphereOptions, setAtmosphereOptions] = useState<Record<string, string>>(
    initialPrefs.atmosphereOptions,
  );
  const handleChangeAtmosphereOption = useCallback((key: string, value: string) => {
    setAtmosphereOptions((prev) => ({ ...prev, [key]: value }));
  }, []);
  const [locale, setLocale] = useState<Locale>(initialPrefs.locale);
  const [showChainOfThought, setShowChainOfThought] = useState<boolean>(
    initialPrefs.showChainOfThought,
  );
  const defaultSingleRoundDispatch = true;
  const [defaultBranchReturnPolicy, setDefaultBranchReturnPolicy] =
    useState<UiBranchReturnPolicy>(initialPrefs.defaultBranchReturnPolicy);
  const [agentAutonomousBranchingEnabled, setAgentAutonomousBranchingEnabled] =
    useState<boolean>(initialPrefs.agentAutonomousBranchingEnabled);
  const [savedBroadcastTargets, setSavedBroadcastTargets] =
    useState<BroadcastTargetSlot[]>(initialPrefs.savedBroadcastTargets);
  const [inspectedBranchId, setInspectedBranchId] = useState<string | null>(null);
  const [inspectedBranchReopen, setInspectedBranchReopen] = useState(false);
  const [pendingForkContext, setPendingForkContext] =
    useState<ComposerForkContext | null>(null);
  const [focusedGraphBranchId, setFocusedGraphBranchId] = useState<string | null>(null);
  const pendingGraphFocusRef = useRef<{
    sessionId: string;
    branchId: string | null;
  } | null>(null);
  const [contextTabOverride, setContextTabOverride] = useState<{
    tab: ContextPanelTab;
    seq: number;
  } | null>(null);
  const [broadcastToggleSeq, setBroadcastToggleSeq] = useState(0);
  const [resolvedTheme, setResolvedTheme] = useState<ResolvedTheme>(() =>
    applyThemeToDocument(initialPrefs.themeMode, initialPrefs.accent),
  );

  const [connection, setConnection] = useState<ConnectionConfig | null>(loadConnection);
  const [activePage, setActivePage] = useState<ActivePage>("workbench");
  const [sidebarMode, setSidebarMode] = useState<SidebarViewMode>("projects");
  const [sidebarOpen, setSidebarOpen] = useState<boolean>(() =>
    typeof window !== "undefined" ? window.innerWidth >= 900 : true,
  );
  const wasCompactViewportRef = useRef<boolean>(
    typeof window !== "undefined" ? window.innerWidth < 900 : false,
  );

  // Auto-collapse drawers when viewport shrinks below desktop breakpoint (900px)
  useEffect(() => {
    if (typeof window === "undefined") return;
    const onResize = () => {
      const compact = window.innerWidth < 900;
      if (compact && !wasCompactViewportRef.current) {
        setSidebarOpen(false);
        setContextOpen(false);
      } else if (!compact && wasCompactViewportRef.current) {
        setSidebarOpen(true);
      }
      wasCompactViewportRef.current = compact;
    };
    window.addEventListener("resize", onResize, { passive: true });
    return () => window.removeEventListener("resize", onResize);
  }, []);
  const [sidebarWidth, setSidebarWidth] = useState<number>(() =>
    loadStoredWidth(STORAGE_SIDEBAR_W, DEFAULT_SIDEBAR_W, MIN_SIDEBAR_W, MAX_SIDEBAR_W),
  );
  const [sidebarResizing, setSidebarResizing] = useState(false);

  const [contextOpen, setContextOpen] = useState(false); // closed by default per UI_SPEC
  const [contextWidth, setContextWidth] = useState<number>(() =>
    loadStoredWidth(STORAGE_CONTEXT_W, DEFAULT_CONTEXT_W, MIN_CONTEXT_W, MAX_CONTEXT_W),
  );
  const [contextResizing, setContextResizing] = useState(false);

  const [paletteOpen, setPaletteOpen] = useState(false);
  const [quickOpenSignal, setQuickOpenSignal] = useState(0);
  const [heroDraftPreset, setHeroDraftPreset] = useState<HeroDraftWorkspacePreset | null>(null);

  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [me, setMe] = useState<MeResponse | null>(null);
  const [profiles, setProfiles] = useState<ProfileRecord[]>([]);
  const [nodes, setNodes] = useState<HubNodeInfo[]>([]);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [selectedHeroNodeId, setSelectedHeroNodeId] = useState<string | null>(null);
  const [heroAmbientIdle, setHeroAmbientIdle] = useState(false);
  const [lightboxImage, setLightboxImage] = useState<{
    src: string;
    alt: string;
    resolvedPath?: string;
  } | null>(null);

  const reportError = useCallback((msg: string | null) => {
    setErrorBanner(msg);
    if (msg) {
      toast.error(msg);
    }
  }, []);

  // Composer state
  const [composerText, setComposerText] = useState("");
  const [pendingComposerAttachments, setPendingComposerAttachments] = useState<
    import("./core/api/types").ComposerAttachment[]
  >([]);
  const [jumpToEntryRequest, setJumpToEntryRequest] = useState<{
    entryId: string;
    nonce: number;
  } | null>(null);
  const jumpEntryNonceRef = useRef(0);
  const handleQuoteAttachment = useCallback(
    (attachment: import("./core/api/types").ComposerAttachment) => {
      setPendingComposerAttachments((prev) => [...prev, attachment]);
      if (attachment.kind !== "quote" || Boolean(attachment.comment?.trim())) {
        window.setTimeout(() => composerRef.current?.focus(), 0);
      }
    },
    [],
  );
  const handleJumpToEntryId = useCallback((entryId: string) => {
    if (!entryId) return;
    jumpEntryNonceRef.current += 1;
    setJumpToEntryRequest({
      entryId,
      nonce: jumpEntryNonceRef.current,
    });
  }, []);
  const handleJumpToQuote = useCallback(
    (attachment: import("./core/api/types").ComposerAttachment) => {
      if (!attachment.sourceEntryId) return;
      handleJumpToEntryId(attachment.sourceEntryId);
    },
    [handleJumpToEntryId],
  );
  const consumePendingComposerAttachments = useCallback(() => {
    setPendingComposerAttachments([]);
  }, []);
  const [providerId, setProviderId] = useState("gemini");
  const [model, setModel] = useState("gemini-4-hydrogen");
  const [modePreference, setModePreference] = useState<ModePreference>("auto");
  const [enableGoogleSearch, setEnableGoogleSearch] = useState(true);

  const composerRef = useRef<HTMLTextAreaElement | null>(null);
  const transcriptScrollRef = useRef<HTMLDivElement | null>(null);
  const transcriptEndRef = useRef<HTMLDivElement | null>(null);
  const isNearBottomRef = useRef(true);
  const [showJumpToBottom, setShowJumpToBottom] = useState(false);
  const [transcriptAtBottom, setTranscriptAtBottom] = useState(true);
  const [activeMainlineEntryId, setActiveMainlineEntryId] = useState<string | null>(null);
  const [contextActiveTab, setContextActiveTab] = useState<ContextPanelTab>("session");
  const isGraphVisibleRef = useRef(false);
  const scrollSpyRafRef = useRef<number | null>(null);

  const messages = MESSAGES[locale];

  const client = useMemo(() => {
    if (!connection || connection.demoMode) return null;
    return new PolyglotClient(connection.hubUrl, connection.token);
  }, [connection]);

  // ── Extension: ext/chat (Cloud Sessions + Direct SSE + Rename/Delete) ───────
  const onSessionAttachedToNodeRef = useRef<
    ((session: CloudSessionRecord, initialPrompt?: string) => void | Promise<void>) | null
  >(null);

  const handleSessionAttachedToNode = useCallback(
    async (session: CloudSessionRecord, initialPrompt?: string) => {
      await onSessionAttachedToNodeRef.current?.(session, initialPrompt);
    },
    [],
  );

  const cloudChat = useCloudChat({
    client,
    connection,
    profiles,
    nodes,
    locale,
    providerId,
    model,
    modePreference,
    enableGoogleSearch,
    onError: reportError,
    onSessionAttachedToNode: handleSessionAttachedToNode,
  });

  // ── Core: src/core/c2c (Realtime WebSocket + Desktop Remote Control) ────────
  const handleRemoteSelected = useCallback(() => {
    setActivePage("workbench");
    cloudChat.setActiveSessionId(null);
  }, [cloudChat.setActiveSessionId]);

  const c2c = useC2CRemote({
    client,
    connection,
    nodes,
    setNodes,
    deviceName: me?.device?.name,
    locale,
    onError: reportError,
    onRemoteSelected: handleRemoteSelected,
  });

  // ── Extension: ext/knowledge (ADR 0016 Session Taxonomy & Topics Projection) ──
  const knowledge = useKnowledge({
    transport: c2c.hubSocket,
    wsStatus: c2c.wsStatus,
    nodes,
    deviceId: me?.device?.id,
    onError: reportError,
  });

  onSessionAttachedToNodeRef.current = async (
    session: CloudSessionRecord,
    initialPrompt?: string,
  ) => {
    if (!session.nodeId) return;
    c2c.selectRemoteSession(session.nodeId, session.id);
    if (initialPrompt && initialPrompt.trim()) {
      await c2c.sendRemotePrompt(initialPrompt, {
        targetRef: { nodeId: session.nodeId, sessionId: session.id },
      });
    }
  };

  const linkedCloudWorkerSession = useMemo(() => {
    const remote = c2c.activeRemoteSession;
    if (!remote) return null;
    return (
      cloudChat.sessions.find(
        (s) => s.id === remote.sessionId && s.track === "worker",
      ) ?? null
    );
  }, [c2c.activeRemoteSession, cloudChat.sessions]);

  const activeSession = c2c.activeRemoteRef ? null : cloudChat.activeSession;
  const activeTelemetry = activeSession ? cloudChat.activeTelemetry : null;

  // Persist & apply theme/accent/locale/branching prefs
  useEffect(() => {
    const resolved = applyThemeToDocument(themeMode, accent);
    setResolvedTheme(resolved);
    try {
      localStorage.setItem(
        STORAGE_PREFS,
        JSON.stringify({
          themeMode,
          accent,
          atmosphereId,
          atmosphereOptions,
          locale,
          showChainOfThought,
          defaultSingleRoundDispatch,
          defaultBranchReturnPolicy,
          agentAutonomousBranchingEnabled,
          savedBroadcastTargets,
        } satisfies SavedPrefs),
      );
    } catch {
      // ignore
    }
  }, [
    themeMode,
    accent,
    atmosphereId,
    atmosphereOptions,
    locale,
    showChainOfThought,
    defaultSingleRoundDispatch,
    defaultBranchReturnPolicy,
    agentAutonomousBranchingEnabled,
    savedBroadcastTargets,
  ]);

  // Clear inspected branch drawer & fork strip when switching remote sessions
  useEffect(() => {
    setInspectedBranchId(null);
    setInspectedBranchReopen(false);
    setPendingForkContext(null);
    const pendingFocus = pendingGraphFocusRef.current;
    if (
      pendingFocus &&
      c2c.activeRemoteRef?.sessionId === pendingFocus.sessionId
    ) {
      setFocusedGraphBranchId(pendingFocus.branchId);
      pendingGraphFocusRef.current = null;
    } else {
      setFocusedGraphBranchId(null);
    }
  }, [c2c.activeRemoteRef?.nodeId, c2c.activeRemoteRef?.sessionId]);

  useEffect(() => {
    if (themeMode !== "system" || !window.matchMedia) return;
    const mq = window.matchMedia("(prefers-color-scheme: light)");
    const listener = () => setResolvedTheme(applyThemeToDocument("system", accent));
    mq.addEventListener("change", listener);
    return () => mq.removeEventListener("change", listener);
  }, [themeMode, accent]);

  const hydrateCloudSessionsPage = cloudChat.hydrateCloudSessionsPage;
  const refreshHubState = useCallback(async () => {
    if (!connection) return;
    if (connection.demoMode) {
      const demoMe = buildDemoMe();
      setHealth(buildDemoHealth());
      setMe(demoMe);
      setProfiles(demoMe.profiles ?? []);
      setNodes(buildDemoNodes());
      return;
    }
    if (!client) return;
    try {
      const [h, m, p, n, cs] = await Promise.all([
        client.health().catch((err) => {
          if (isOptionalCloudRouteError(err)) return null;
          throw err;
        }),
        client.me().catch((err) => {
          if (isOptionalCloudRouteError(err)) return null;
          throw err;
        }),
        client.listProfiles().catch((err) => {
          if (isOptionalCloudRouteError(err)) return [];
          throw err;
        }),
        client.listNodes(),
        client.listCloudSessions({ limit: 40, offset: 0 }).catch((err) => {
          if (isOptionalCloudRouteError(err)) {
            return {
              sessions: [] as CloudSessionRecord[],
              providers: [] as string[],
              totalCount: 0,
              hasMore: false,
              nextOffset: 0,
            };
          }
          throw err;
        }),
      ]);
      setHealth(h);
      setMe(m);
      setProfiles(p);
      setNodes(hydrateNodesWithAgentCache(n));
      hydrateCloudSessionsPage(cs);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        reportError("Session token expired or revoked. Please reconnect.");
      } else {
        reportError(err instanceof Error ? err.message : "Failed to sync with Hub");
      }
    }
  }, [client, connection, hydrateCloudSessionsPage, reportError]);

  // One-shot initial Hub state hydration (zero 15s HTTP polling)
  useEffect(() => {
    void refreshHubState();
  }, [refreshHubState]);

  const updateActiveMainlineEntry = useCallback((nearBottom: boolean) => {
    const el = transcriptScrollRef.current;
    if (!el) return;
    // Strictly scan canonical mainline turns (`data-mainline-entry-id`), never tool/thought traces.
    const items = el.querySelectorAll<HTMLElement>("[data-mainline-entry-id]");
    if (items.length === 0) {
      setActiveMainlineEntryId((prev) => (prev === null ? prev : null));
      return;
    }
    if (nearBottom) {
      const lastId = items[items.length - 1].getAttribute("data-mainline-entry-id");
      setActiveMainlineEntryId((prev) => (prev === lastId ? prev : lastId));
      return;
    }
    const rect = el.getBoundingClientRect();
    const anchorY = rect.top + rect.height * 0.35;
    let bestId: string | null = null;
    let bestDist = Number.POSITIVE_INFINITY;
    for (const item of items) {
      const r = item.getBoundingClientRect();
      if (r.bottom < rect.top - 4 || r.top > rect.bottom + 4) continue;
      const dist =
        anchorY >= r.top && anchorY <= r.bottom
          ? 0
          : Math.min(Math.abs(r.top - anchorY), Math.abs(r.bottom - anchorY));
      if (dist < bestDist) {
        bestDist = dist;
        bestId = item.getAttribute("data-mainline-entry-id");
        if (dist === 0) break;
      }
    }
    if (bestId) {
      setActiveMainlineEntryId((prev) => (prev === bestId ? prev : bestId));
    }
  }, []);

  useEffect(() => {
    const visible = contextOpen && contextActiveTab === "graph";
    isGraphVisibleRef.current = visible;
    if (visible) {
      updateActiveMainlineEntry(isNearBottomRef.current);
    }
  }, [contextActiveTab, contextOpen, updateActiveMainlineEntry]);

  const handleTranscriptScroll = useCallback(() => {
    const el = transcriptScrollRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    const near = distanceFromBottom <= 96;
    isNearBottomRef.current = near;
    setTranscriptAtBottom((prev) => (prev === near ? prev : near));
    setShowJumpToBottom(distanceFromBottom > 160);
    if (!isGraphVisibleRef.current) return;
    if (scrollSpyRafRef.current === null && typeof window !== "undefined") {
      scrollSpyRafRef.current = window.requestAnimationFrame(() => {
        scrollSpyRafRef.current = null;
        if (isGraphVisibleRef.current) {
          updateActiveMainlineEntry(isNearBottomRef.current);
        }
      });
    }
  }, [updateActiveMainlineEntry]);

  useEffect(() => {
    return () => {
      if (scrollSpyRafRef.current !== null && typeof window !== "undefined") {
        window.cancelAnimationFrame(scrollSpyRafRef.current);
      }
    };
  }, []);

  const scrollTranscriptToBottom = useCallback((smooth = true) => {
    isNearBottomRef.current = true;
    setTranscriptAtBottom(true);
    setShowJumpToBottom(false);
    const el = transcriptScrollRef.current;
    if (el) {
      if (smooth && typeof el.scrollTo === "function") {
        el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
      } else {
        el.scrollTop = el.scrollHeight;
      }
      return;
    }
    if (typeof transcriptEndRef.current?.scrollIntoView === "function") {
      transcriptEndRef.current.scrollIntoView({
        behavior: smooth ? "smooth" : "auto",
        block: "end",
      });
    }
  }, []);

  // Re-arm auto-scroll cleanly when switching sessions
  useEffect(() => {
    isNearBottomRef.current = true;
    setTranscriptAtBottom(true);
    setActiveMainlineEntryId(null);
    setShowJumpToBottom(false);
    const el = transcriptScrollRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [activeSession?.id, c2c.activeRemoteSession?.nodeId, c2c.activeRemoteSession?.sessionId]);

  // Smart auto-scroll as cloud SSE tokens or remote C2C deltas arrive (never hijacks scroll-up)
  useEffect(() => {
    if (!isNearBottomRef.current) return;
    const el = transcriptScrollRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
      return;
    }
    if (typeof transcriptEndRef.current?.scrollIntoView === "function") {
      transcriptEndRef.current.scrollIntoView({ behavior: "auto", block: "end" });
    }
  }, [
    activeSession?.entries?.length,
    cloudChat.streamingDraft,
    c2c.activeRemoteSession?.entries.length,
    c2c.activeRemoteSession?.seq,
    c2c.activeRemoteSession?.pendingApprovals.length,
    c2c.activeRemoteSession?.transientChildCompletions?.length,
  ]);

  function handleConnected(cfg: ConnectionConfig) {
    c2c.resetRemote();
    setErrorBanner(null);
    setConnection(cfg);
    try {
      localStorage.setItem(STORAGE_CONN, JSON.stringify(cfg));
    } catch {
      // ignore
    }
  }

  function handleDisconnect() {
    cloudChat.resetCloudChat();
    c2c.resetRemote();
    setConnection(null);
    setHealth(null);
    setMe(null);
    setProfiles([]);
    setNodes([]);
    setErrorBanner(null);
    try {
      localStorage.removeItem(STORAGE_CONN);
    } catch {
      // ignore
    }
  }

  function handleSelectProvider(nextProvider: string) {
    setProviderId(nextProvider);
    const meta = PROVIDER_CATALOG.find((p) => p.id === nextProvider);
    if (meta) {
      setModel(meta.defaultModel);
    }
  }

  function handleStartSidebarResize(e: React.PointerEvent<HTMLDivElement>) {
    e.preventDefault();
    const startX = e.clientX;
    const startW = sidebarWidth;
    setSidebarResizing(true);
    document.body.classList.add("col-resizing");
    let latestW = startW;

    function onMove(ev: PointerEvent) {
      latestW = Math.min(MAX_SIDEBAR_W, Math.max(MIN_SIDEBAR_W, startW + (ev.clientX - startX)));
      setSidebarWidth(latestW);
    }
    function onUp() {
      setSidebarResizing(false);
      document.body.classList.remove("col-resizing");
      try {
        localStorage.setItem(STORAGE_SIDEBAR_W, String(Math.round(latestW)));
      } catch {
        // ignore
      }
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    }
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  }

  function handleResetSidebarWidth() {
    setSidebarWidth(DEFAULT_SIDEBAR_W);
    try {
      localStorage.setItem(STORAGE_SIDEBAR_W, String(DEFAULT_SIDEBAR_W));
    } catch {
      // ignore
    }
  }

  function handleStartContextResize(e: React.PointerEvent<HTMLDivElement>) {
    e.preventDefault();
    const startX = e.clientX;
    const startW = contextWidth;
    setContextResizing(true);
    document.body.classList.add("col-resizing");
    let latestW = startW;

    function onMove(ev: PointerEvent) {
      latestW = Math.min(MAX_CONTEXT_W, Math.max(MIN_CONTEXT_W, startW + (startX - ev.clientX)));
      setContextWidth(latestW);
    }
    function onUp() {
      setContextResizing(false);
      document.body.classList.remove("col-resizing");
      try {
        localStorage.setItem(STORAGE_CONTEXT_W, String(Math.round(latestW)));
      } catch {
        // ignore
      }
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    }
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  }

  function handleResetContextWidth() {
    setContextWidth(DEFAULT_CONTEXT_W);
    try {
      localStorage.setItem(STORAGE_CONTEXT_W, String(DEFAULT_CONTEXT_W));
    } catch {
      // ignore
    }
  }

  const detachRemote = c2c.detachRemote;
  const setActiveSessionId = cloudChat.setActiveSessionId;

  const handleNewSession = useCallback(() => {
    detachRemote();
    setActivePage("workbench");
    setActiveSessionId(null);
    setErrorBanner(null);
    window.setTimeout(() => composerRef.current?.focus(), 0);
  }, [detachRemote, setActiveSessionId]);

  // Global Aerospace keyboard shortcuts matching UI_SPEC.md
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      const mod = e.metaKey || e.ctrlKey;
      if (!mod) return;
      const key = e.key.toLowerCase();
      if (key === "k") {
        e.preventDefault();
        setPaletteOpen((v) => !v);
      } else if (key === "b") {
        e.preventDefault();
        setSidebarOpen((v) => !v);
      } else if (key === "j") {
        e.preventDefault();
        setContextOpen((v) => !v);
      } else if (key === "n") {
        e.preventDefault();
        handleNewSession();
      } else if (key === "l") {
        e.preventDefault();
        setActivePage("workbench");
        composerRef.current?.focus();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [handleNewSession]);

  function handleStop() {
    if (c2c.activeRemoteRef) {
      c2c.cancelRemoteTurn();
      return;
    }
    cloudChat.stopDirectTurn();
  }

  async function handleSubmitPrompt(payload?: ComposerSubmitPayload) {
    const rawText = (payload?.text ?? composerText).trim();
    const attachments = payload?.attachments ?? [];
    const workflowModeName = payload?.workflowModeName;
    if (!connection) return;
    if (!rawText && attachments.length === 0 && !workflowModeName && !payload?.forceInterrupt) return;

    if (c2c.activeRemoteRef) {
      setComposerText("");
      if (payload?.broadcast && payload.broadcast.targets.length > 0 && rawText) {
        const attachmentSummaries: PromptAttachmentSummary[] = attachments.map((a) => ({
          kind: a.kind,
          displayName: a.displayName,
          path: a.path ?? a.relativePath ?? null,
          sourceEntryId: a.sourceEntryId ?? null,
          turnIndex: a.turnIndex ?? null,
          endTurnIndex: a.endTurnIndex ?? null,
          quotedText: a.quotedText ?? null,
          comment: a.comment ?? null,
        }));
        const res = await c2c.broadcastBranches({
          prompt: rawText,
          targets: payload.broadcast.targets,
          anchorEntryId: payload.broadcast.anchorEntryId,
          autoLand: payload.broadcast.autoLand,
          returnPolicy: payload.broadcast.returnPolicy,
          maxRounds: payload.broadcast.maxRounds,
          attachments: attachmentSummaries.length > 0 ? attachmentSummaries : undefined,
        });
        if (!res) {
          setComposerText(rawText);
        } else if (payload.broadcast.anchorEntryId) {
          setPendingForkContext(null);
        }
        return;
      }
      const sent = await c2c.sendRemotePrompt(rawText, {
        attachments: attachments.length > 0 ? attachments : undefined,
        workflowModeName,
        dispatchMode: payload?.dispatchMode,
        forceInterrupt: payload?.forceInterrupt,
      });
      if (!sent) {
        setComposerText(rawText);
      }
      return;
    }

    if (cloudChat.streamingSessionId) return;
    const prefixParts: string[] = [];
    if (workflowModeName) prefixParts.push(`/${workflowModeName}`);
    for (const att of attachments) {
      if (att.kind === "quote" && att.quotedText?.trim()) {
        const quoteBlock = `<polyglot_quote>\n${att.quotedText.trim()}\n</polyglot_quote>`;
        prefixParts.push(
          att.comment?.trim() ? `${quoteBlock}\nComment: ${att.comment.trim()}` : quoteBlock,
        );
      } else if (att.kind === "session") {
        prefixParts.push(`[Referenced Session: ${att.displayName}]`);
      } else if (att.path || att.relativePath) {
        prefixParts.push(`@${att.path || att.relativePath}`);
      }
    }
    const cloudPrompt = [...prefixParts, rawText].filter(Boolean).join("\n\n").trim();
    if (!cloudPrompt) return;
    setComposerText("");
    await cloudChat.submitDirectTurn(cloudPrompt);
  }

  const availableMentionSessions = useMemo<SessionReferenceOption[]>(() => {
    const list: SessionReferenceOption[] = [];
    const curRemote = c2c.activeRemoteRef;
    for (const node of nodes) {
      const projMap = new Map((node.projects ?? []).map((p) => [p.id, p.displayName]));
      for (const s of node.sessions ?? []) {
        if (curRemote && curRemote.nodeId === node.nodeId && curRemote.sessionId === s.id) {
          continue;
        }
        list.push({
          id: s.id,
          title: s.customTitle || s.title || s.id,
          projectName: s.projectId ? projMap.get(s.projectId) : undefined,
          workspacePath: s.workspacePath,
          worktreeBranch: s.worktreeBranch ?? undefined,
          agentId: s.agentId,
          remoteNodeId: node.nodeId,
          remoteNodeName: node.name || node.nodeId,
        });
      }
    }
    for (const s of cloudChat.sessions) {
      if (!curRemote && activeSession?.id === s.id) continue;
      list.push({
        id: s.id,
        title: s.title || s.id,
        projectName: "Cloud",
        agentId: s.providerId,
      });
    }
    return list;
  }, [activeSession?.id, c2c.activeRemoteRef, cloudChat.sessions, nodes]);

  const handleExportTranscript = useCallback(() => {
    const remote = c2c.activeRemoteSession;
    const cloud = activeSession;
    const title = remote
      ? remote.header.customTitle || remote.header.title || remote.sessionId
      : cloud?.title || "polyglot-transcript";
    const rawEntries = remote ? remote.entries : cloud?.entries ?? [];
    const entries = rawEntries.filter((e) => !e.branchId && !e.detached);
    const mdLines: string[] = [`# ${title}`, ""];
    for (const entry of entries) {
      if (entry.type === "user_prompt") {
        mdLines.push("## User", "", entry.text, "");
      } else if (entry.type === "assistant_message") {
        mdLines.push(
          `## Assistant (${entry.modelLabel || entry.agentId || "agent"})`,
          "",
          entry.text,
          "",
        );
      } else if (entry.type === "local_shell") {
        const cached = c2c.detailController?.getEntryDetailState(entry.id, null);
        const shellBody = (cached?.parts ?? [])
          .filter((p) => p.kind === "shell_stdout" || p.kind === "shell_stderr")
          .map((p) => p.text)
          .filter(Boolean)
          .join("\n");
        mdLines.push(
          `### Shell: \`${entry.command}\``,
          "",
          ...(shellBody
            ? ["```text", shellBody, "```", ""]
            : [
                entry.exitCode !== null && entry.exitCode !== undefined
                  ? `_exit ${entry.exitCode}_`
                  : "_output not loaded_",
                "",
              ]),
        );
      } else if (entry.type === "child_completion") {
        const label = entry.childTitle || entry.childSessionId;
        const detail = entry.error || entry.summary || "";
        mdLines.push(
          `> **Child session (${entry.status})**: ${label} (\`${entry.sourceNodeId}\`)`,
          ...(detail ? [">", `> ${detail.replace(/\r?\n/g, "\n> ")}`] : []),
          "",
        );
      }
    }
    const blob = new Blob([mdLines.join("\n")], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    const safeName =
      title.replace(/[^a-zA-Z0-9\u4e00-\u9fa5_-]+/g, "-").slice(0, 60) || "transcript";
    a.href = url;
    a.download = `${safeName}.md`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }, [activeSession, c2c.activeRemoteSession, c2c.detailController]);

  const handleUniversalCommand = useCallback(
    (actionId: UniversalCommandActionId) => {
      switch (actionId) {
        case "new":
          handleNewSession();
          break;
        case "usage":
          setContextOpen(true);
          break;
        case "preview":
          setQuickOpenSignal((v) => v + 1);
          break;
        case "theme":
          setThemeMode(resolvedTheme === "dark" ? "light" : "dark");
          break;
        case "export":
          handleExportTranscript();
          break;
      }
    },
    [handleExportTranscript, handleNewSession, resolvedTheme],
  );

  const remoteShellTargetLabel = useMemo(() => {
    if (!c2c.activeRemoteSession) return null;
    const nodeName = c2c.activeRemoteNode?.name || c2c.activeRemoteSession.nodeId;
    const platform = c2c.remoteShellInfo?.platform || c2c.activeRemoteNode?.platform;
    const shell = c2c.remoteShellInfo?.shellName;
    return [platform, shell, nodeName].filter(Boolean).join(" · ");
  }, [
    c2c.activeRemoteNode?.name,
    c2c.activeRemoteNode?.platform,
    c2c.activeRemoteSession,
    c2c.remoteShellInfo?.platform,
    c2c.remoteShellInfo?.shellName,
  ]);

  const nodeNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const node of nodes) {
      if (node.nodeId && node.name?.trim()) {
        map.set(node.nodeId, node.name.trim());
      }
    }
    return map;
  }, [nodes]);

  const selectRemoteSession = c2c.selectRemoteSession;

  const handleOpenChildSession = useCallback(
    (sourceNodeId: string, childSessionId: string) => {
      const targetSessionId = childSessionId.trim();
      if (!targetSessionId) return;
      const trimmedNodeId = sourceNodeId.trim();
      const matchingNode =
        (trimmedNodeId ? nodes.find((n) => n.nodeId === trimmedNodeId) : undefined) ??
        nodes.find((n) => (n.sessions ?? []).some((s) => s.id === targetSessionId));
      const resolvedNodeId =
        matchingNode?.nodeId || trimmedNodeId || c2c.activeRemoteRef?.nodeId || "";
      if (!resolvedNodeId) return;
      setActivePage("workbench");
      selectRemoteSession(resolvedNodeId, targetSessionId);
    },
    [c2c.activeRemoteRef?.nodeId, nodes, selectRemoteSession],
  );

  // #10: Unified Fork Context Strip in the main Composer (reuses Model+Effort slot picker)
  const handleOpenForkContext = useCallback(
    (anchorEntryId: string) => {
      const entries = c2c.activeRemoteSession?.entries ?? [];
      let turnIndex = 0;
      let snippet = "";
      for (const entry of entries) {
        if (entry.branchId || entry.detached) continue;
        if (entry.type === "user_prompt") {
          turnIndex += 1;
        }
        if (entry.id === anchorEntryId) {
          const raw =
            entry.type === "user_prompt" || entry.type === "assistant_message"
              ? entry.text
              : entry.type === "local_shell"
                ? entry.command
                : entry.type === "child_completion"
                  ? entry.childTitle || entry.childSessionId
                  : "";
          const compact = raw.replace(/\s+/g, " ").trim();
          snippet =
            compact.length > 48 ? `${compact.slice(0, 47)}…` : compact;
          break;
        }
      }
      setActivePage("workbench");
      setPendingForkContext({
        anchorEntryId,
        turnIndex: Math.max(1, turnIndex),
        snippet: snippet || anchorEntryId.slice(0, 8),
      });
      window.setTimeout(() => composerRef.current?.focus(), 0);
    },
    [c2c.activeRemoteSession?.entries],
  );

  const handleInspectBranch = useCallback((branchId: string) => {
    setInspectedBranchReopen(false);
    setInspectedBranchId(branchId);
  }, []);

  const handleReopenBranch = useCallback((branchId: string) => {
    setInspectedBranchReopen(true);
    setInspectedBranchId(branchId);
  }, []);

  // #11: Accurate Turn Graph jump (supports same-session & cross-session targets)
  const handleOpenTurnGraph = useCallback(
    (targetSessionId?: string, targetBranchId?: string) => {
      setInspectedBranchId(null);
      setInspectedBranchReopen(false);
      setActivePage("workbench");
      setContextOpen(true);
      setContextTabOverride({ tab: "graph", seq: Date.now() });

      if (
        targetSessionId &&
        targetSessionId !== c2c.activeRemoteRef?.sessionId
      ) {
        const activeNode = c2c.activeRemoteNode;
        const owningNode =
          activeNode?.sessions?.some((s) => s.id === targetSessionId)
            ? activeNode
            : nodes.find((n) =>
                (n.sessions ?? []).some((s) => s.id === targetSessionId),
              );
        if (owningNode) {
          pendingGraphFocusRef.current = {
            sessionId: targetSessionId,
            branchId: targetBranchId ?? null,
          };
          setFocusedGraphBranchId(targetBranchId ?? null);
          selectRemoteSession(owningNode.nodeId, targetSessionId);
          return;
        }
      }
      setFocusedGraphBranchId(targetBranchId ?? null);
    },
    [
      c2c.activeRemoteNode,
      c2c.activeRemoteRef?.sessionId,
      nodes,
      selectRemoteSession,
    ],
  );

  // #16: Closed-interval reset + pre-fill withdrawn user prompt into Composer
  const handleResetMainline = useCallback(
    async (anchorEntryId: string, opts?: MainlineResetTriggerOptions) => {
      const res = await c2c.resetMainline(anchorEntryId, {
        includeAnchor: opts?.includeAnchor,
      });
      if (res && !res.noOp && opts?.includeAnchor && opts?.prefillText) {
        setComposerText(opts.prefillText);
        window.setTimeout(() => composerRef.current?.focus(), 0);
      }
    },
    [c2c.resetMainline],
  );

  const paletteCommands = useMemo<PaletteCommand[]>(() => {
    const remoteCmds: PaletteCommand[] = nodes.flatMap((node) =>
      (node.sessions ?? []).map((sess) => ({
        id: `remote-${node.nodeId}-${sess.id}`,
        label: `${node.name || node.nodeId} · ${sess.customTitle || sess.title || sess.id}`,
        hint: "c2c",
        run: () => selectRemoteSession(node.nodeId, sess.id),
      })),
    );

    return [
      { id: "new", label: messages.newSession, hint: "⌘N", run: handleNewSession },
      { id: "workbench", label: messages.workbench, run: () => setActivePage("workbench") },
      { id: "admin", label: messages.adminConsole, run: () => setActivePage("admin") },
      { id: "settings", label: messages.settings, run: () => setActivePage("settings") },
      {
        id: "toggle-sidebar",
        label: "Toggle Sidebar",
        hint: "⌘B",
        run: () => setSidebarOpen((v) => !v),
      },
      {
        id: "toggle-context",
        label: "Toggle Context Panel",
        hint: "⌘J",
        run: () => setContextOpen((v) => !v),
      },
      ...(c2c.activeRemoteSession
        ? [
            {
              id: "toggle-turn-graph",
              label: messages.cmdToggleTurnGraph,
              hint: "graph",
              run: () => {
                setActivePage("workbench");
                setContextOpen(true);
                setContextTabOverride({ tab: "graph", seq: Date.now() });
              },
            },
          ]
        : []),
      ...(c2c.activeRemoteSession || selectedHeroNodeId
        ? [
            {
              id: "toggle-broadcast",
              label: messages.cmdToggleBroadcast,
              hint: "broadcast",
              run: () => {
                setActivePage("workbench");
                setBroadcastToggleSeq((s) => s + 1);
                window.setTimeout(() => composerRef.current?.focus(), 0);
              },
            },
          ]
        : []),
      {
        id: "toggle-chain-of-thought",
        label: messages.cmdToggleChainOfThought,
        hint: "cot",
        run: () => setShowChainOfThought((v) => !v),
      },
      {
        id: "theme-toggle",
        label:
          resolvedTheme === "dark"
            ? "Switch to Light Theme"
            : "Switch to Dark Theme",
        run: () => setThemeMode(resolvedTheme === "dark" ? "light" : "dark"),
      },
      ...ACCENT_PRESETS.map((p) => ({
        id: `accent-${p.id}`,
        label: `Accent: ${p.name}`,
        hint: p.id,
        run: () => setAccent(p.id),
      })),
      ...cloudChat.sessions.map((s) => ({
        id: `sess-${s.id}`,
        label: `Session: ${s.title}`,
        hint: s.track,
        run: () => {
          detachRemote();
          setActivePage("workbench");
          setActiveSessionId(s.id);
        },
      })),
      ...remoteCmds,
    ];
  }, [
    c2c.activeRemoteSession,
    cloudChat.sessions,
    detachRemote,
    handleNewSession,
    messages,
    nodes,
    resolvedTheme,
    selectedHeroNodeId,
    selectRemoteSession,
    setActiveSessionId,
  ]);

  if (!connection) {
    const defaultHub =
      (import.meta.env.VITE_DEFAULT_HUB_URL as string | undefined)?.trim() ||
      (typeof window !== "undefined" ? window.location.origin : "");
    return (
      <ConnectGate
        initialHubUrl={defaultHub}
        messages={messages}
        locale={locale}
        onToggleLocale={() => setLocale((l) => (l === "zh" ? "en" : "zh"))}
        onConnected={handleConnected}
      />
    );
  }

  const starterPrompts =
    locale === "zh"
      ? [
          "总结今天最新的 AI 领域动态（联网搜索）",
          "帮我用通俗中文解释什么是零信任 OIDC",
          "对比 Rust Podman Quadlet 和 Docker Compose 的内存开销",
        ]
      : [
          "Summarize today's top AI engineering news (Web Search)",
          "Explain zero-trust OIDC in plain terms",
          "Compare Podman Quadlet vs Docker Compose memory overhead",
        ];

  const topbarTitle =
    activePage === "workbench"
      ? c2c.activeRemoteSession
        ? c2c.activeRemoteSession.header.customTitle ||
          c2c.activeRemoteSession.header.title ||
          c2c.activeRemoteSession.sessionId
        : activeSession?.title ?? messages.appName
      : activePage === "admin"
        ? messages.adminConsole
        : messages.settings;

  return (
    <MotionConfig reducedMotion="user">
      <div className="app-shell">
      <AerospaceAtmosphere
        active={
          activePage === "workbench" &&
          !c2c.activeRemoteSession &&
          !activeSession
        }
        remoteMode={selectedHeroNodeId !== null}
        pluginId={atmosphereId}
        ambientReveal={heroAmbientIdle}
        options={atmosphereOptions}
      />
      <header className="topbar">
        <div className="topbar-left">
          <button
            type="button"
            className={`icon-btn ${sidebarOpen ? "active" : ""}`}
            onClick={() => setSidebarOpen((v) => !v)}
            title="Toggle Sidebar (Ctrl+B)"
            aria-label="Toggle Sidebar"
          >
            <PanelLeft size={16} />
          </button>

          <div className="topbar-title-group">
            {activePage === "workbench" && c2c.activeRemoteSession?.header.agentId && (
              <ProviderGlyph
                agentId={c2c.activeRemoteSession.header.agentId}
                size={14}
                branded
              />
            )}
            {activePage === "workbench" && !c2c.activeRemoteSession && activeSession && (
              <ProviderGlyph agentId={activeSession.providerId} size={14} branded />
            )}
            {activePage === "workbench" && !c2c.activeRemoteSession && !activeSession && (
              <SupernovaCompassMark size={16} remoteMode={selectedHeroNodeId !== null} />
            )}
            <span className="topbar-title">{topbarTitle}</span>
            {activePage === "workbench" && c2c.activeRemoteSession && (
              <span className="topbar-context-meta">
                {c2c.activeRemoteNode?.name || c2c.activeRemoteSession.nodeId}
                {c2c.activeRemoteSession.header.worktreeBranch
                  ? ` · ${c2c.activeRemoteSession.header.worktreeBranch}`
                  : ""}
              </span>
            )}
            {activePage === "workbench" && !c2c.activeRemoteSession && activeSession && (
              <span className="topbar-context-meta">
                {activeSession.track} · {activeSession.model ?? activeSession.providerId}
              </span>
            )}
          </div>
        </div>

        <div className="topbar-right">
          {activePage === "workbench" &&
            c2c.activeRemoteSession &&
            ((c2c.activeRemoteSession.sideBranches ?? []).filter(
              (b) => b.status === "active",
            ).length > 0 ||
              c2c.streamingBranchIds.size > 0) && (
              <button
                type="button"
                className="topbar-branch-pill"
                data-testid="topbar-active-branches-pill"
                onClick={() => {
                  setContextOpen(true);
                  setContextTabOverride({ tab: "graph", seq: Date.now() });
                }}
                title={messages.turnGraphTitle}
              >
                <span
                  className={`topbar-branch-dot ${
                    c2c.streamingBranchIds.size > 0 ? "streaming" : ""
                  }`}
                />
                <GitBranch size={11.5} />
                <span>
                  {messages.topbarActiveBranches(
                    Math.max(
                      c2c.streamingBranchIds.size,
                      (c2c.activeRemoteSession.sideBranches ?? []).filter(
                        (b) => b.status === "active",
                      ).length,
                    ),
                  )}
                </span>
              </button>
            )}

          <button
            type="button"
            className="icon-btn"
            onClick={() => setPaletteOpen(true)}
            title={messages.commandPalette}
            aria-label={messages.commandPalette}
          >
            <Search size={13.5} />
            <span className="kbd-chip">⌘K</span>
          </button>

          <button
            type="button"
            className={`icon-btn ${showChainOfThought ? "active" : ""}`}
            data-testid="topbar-toggle-cot"
            onClick={() => setShowChainOfThought((v) => !v)}
            title={
              showChainOfThought
                ? messages.toggleChainOfThoughtHide
                : messages.toggleChainOfThoughtShow
            }
            aria-label={
              showChainOfThought
                ? messages.toggleChainOfThoughtHide
                : messages.toggleChainOfThoughtShow
            }
            aria-pressed={showChainOfThought}
          >
            <Brain size={15} />
          </button>

          <button
            type="button"
            className="icon-btn"
            onClick={() => setThemeMode(resolvedTheme === "dark" ? "light" : "dark")}
            title="Toggle Theme"
            aria-label="Toggle Theme"
          >
            {resolvedTheme === "dark" ? <Sun size={15} /> : <Moon size={15} />}
          </button>

          {activePage === "workbench" && (
            <button
              type="button"
              className={`icon-btn ${contextOpen ? "active" : ""}`}
              onClick={() => setContextOpen((v) => !v)}
              title="Toggle Context Panel (Ctrl+J)"
              aria-label="Toggle Context Panel"
            >
              <PanelRight size={16} />
            </button>
          )}
        </div>
      </header>

      <div className="workspace-body">
        <Sidebar
          open={sidebarOpen}
          width={sidebarWidth}
          resizing={sidebarResizing}
          activePage={activePage}
          sessions={cloudChat.sessions}
          hasMoreCloudSessions={cloudChat.hasMoreSessions}
          loadingMoreCloudSessions={cloudChat.loadingMoreSessions}
          onLoadMoreCloudSessions={() => void cloudChat.loadMoreCloudSessions()}
          activeSessionId={cloudChat.activeSessionId}
          activeRemoteRef={c2c.activeRemoteRef}
          nodes={nodes}
          loadingMoreNodeIds={c2c.loadingMoreNodeIds}
          onLoadMoreNodeSessions={(nodeId) => void c2c.loadMoreNodeSessions(nodeId)}
          messages={messages}
          onStartResize={handleStartSidebarResize}
          onResetWidth={handleResetSidebarWidth}
          onSelectPage={(page) => {
            setActivePage(page);
            if (typeof window !== "undefined" && window.innerWidth < 900) {
              setSidebarOpen(false);
            }
          }}
          onNewSession={() => {
            handleNewSession();
            if (typeof window !== "undefined" && window.innerWidth < 900) {
              setSidebarOpen(false);
            }
          }}
          onSelectSession={(id) => {
            const found = cloudChat.sessions.find((s) => s.id === id);
            if (
              found &&
              found.track === "worker" &&
              found.nodeId &&
              nodes.some((n) => n.nodeId === found.nodeId && n.online)
            ) {
              c2c.selectRemoteSession(found.nodeId, found.id);
              if (typeof window !== "undefined" && window.innerWidth < 900) {
                setSidebarOpen(false);
              }
              return;
            }
            detachRemote();
            setActivePage("workbench");
            void cloudChat.selectCloudSession(id);
            if (found) {
              setProviderId(found.providerId);
              if (found.model) setModel(found.model);
              setEnableGoogleSearch(found.enableGoogleSearch);
            }
            if (typeof window !== "undefined" && window.innerWidth < 900) {
              setSidebarOpen(false);
            }
          }}
          onRenameSession={cloudChat.renameSession}
          onDeleteSession={cloudChat.deleteSession}
          onSelectRemoteSession={(nodeId, sessionId) => {
            c2c.selectRemoteSession(nodeId, sessionId);
            if (typeof window !== "undefined" && window.innerWidth < 900) {
              setSidebarOpen(false);
            }
          }}
          onOpenCreateRemote={(nodeId, opts) => {
            detachRemote();
            setActivePage("workbench");
            setActiveSessionId(null);
            setErrorBanner(null);
            setSelectedHeroNodeId(nodeId);
            setHeroDraftPreset({
              nodeId,
              projectId: opts?.projectId,
              workspacePath: opts?.workspacePath,
              seq: Date.now(),
            });
            if (typeof window !== "undefined" && window.innerWidth < 900) {
              setSidebarOpen(false);
            }
            window.setTimeout(() => composerRef.current?.focus(), 0);
          }}
          sidebarMode={sidebarMode}
          onSidebarModeChange={setSidebarMode}
          renderKnowledgeView={(searchQuery) => (
            <KnowledgeSidebarSection
              state={knowledge.state}
              authorityNode={knowledge.authorityNode}
              wsStatus={c2c.wsStatus}
              nodes={nodes}
              activeRemoteRef={c2c.activeRemoteRef}
              searchQuery={searchQuery}
              locale={locale}
              mutatingSessionKey={knowledge.mutatingSessionKey}
              onSelectRemoteSession={(nodeId, sessionId) => {
                c2c.selectRemoteSession(nodeId, sessionId);
                if (typeof window !== "undefined" && window.innerWidth < 900) {
                  setSidebarOpen(false);
                }
              }}
              onFileSession={knowledge.fileSession}
              onToggleSessionPin={knowledge.toggleSessionPin}
              onRefresh={knowledge.refresh}
              onSwitchToProjects={() => setSidebarMode("projects")}
            />
          )}
        />

        {(sidebarOpen || contextOpen) && (
          <div
            className="mobile-drawer-backdrop"
            onClick={() => {
              setSidebarOpen(false);
              setContextOpen(false);
            }}
          />
        )}

        <main className="main-stage">
          {connection.demoMode && (
            <div className="demo-banner">
              <span className="demo-banner-text">{messages.demoBanner}</span>
              <button
                type="button"
                className="btn-secondary demo-banner-cta"
                onClick={handleDisconnect}
              >
                {messages.connectAction}
              </button>
            </div>
          )}

          {errorBanner && (
            <div style={{ padding: "8px 20px 0" }}>
              <div
                className="error-callout"
                style={{ maxWidth: "var(--column-max-width)", margin: "0 auto" }}
              >
                <span>{errorBanner}</span>
                <button
                  type="button"
                  className="icon-btn"
                  onClick={() => setErrorBanner(null)}
                >
                  ×
                </button>
              </div>
            </div>
          )}

          {activePage === "workbench" &&
            (c2c.activeRemoteSession ? (
              <>
                <div
                  ref={transcriptScrollRef}
                  className="transcript-scroll"
                  onScroll={handleTranscriptScroll}
                >
                  <div className="transcript-column">
                    <RemoteTranscriptView
                      session={c2c.activeRemoteSession}
                      node={c2c.activeRemoteNode}
                      nodes={nodes}
                      wsStatus={c2c.wsStatus}
                      demoMode={connection.demoMode}
                      decidingApprovalIds={c2c.decidingApprovalIds}
                      messages={messages}
                      detailController={c2c.detailController}
                      approvalDetailsById={c2c.approvalDetailsById}
                      onLoadMoreApprovalDetail={(approval) =>
                        void c2c.loadMoreApprovalDetail(approval)
                      }
                      showThoughts={showChainOfThought}
                      quickOpenSignal={quickOpenSignal}
                      onDecideApproval={c2c.decideApproval}
                      onOpenChildSession={handleOpenChildSession}
                      onOpenFile={(path, line) => void c2c.openRemoteFile(path, line)}
                      imageResolver={c2c.remoteImageResolver}
                      onOpenLightbox={(src, alt, resolvedPath) =>
                        setLightboxImage({ src, alt, resolvedPath })
                      }
                      onQuote={handleQuoteAttachment}
                      jumpToEntryRequest={jumpToEntryRequest}
                      scrollElementRef={transcriptScrollRef}
                      onRetrySubscribe={c2c.retrySubscribeActiveSession}
                      onLoadEarlier={() => void c2c.loadOlderRemoteEntries()}
                      streamingBranchIds={c2c.streamingBranchIds}
                      landingBranchIds={c2c.landingBranchIds}
                      onForkBranch={handleOpenForkContext}
                      onLandBranch={(branchId, opts) =>
                        void c2c.landBranch(branchId, opts)
                      }
                      onLandBranches={(branchIds, opts) =>
                        void c2c.landBranchesBatch(branchIds, opts)
                      }
                      onPruneBranch={(branchId) => void c2c.pruneBranch(branchId)}
                      onTogglePinBranch={(branchId, nextPinned) =>
                        void c2c.updateBranch(branchId, { pinned: nextPinned })
                      }
                      onCancelBranch={(branchId) => void c2c.cancelBranch(branchId)}
                      onInspectBranch={handleInspectBranch}
                      onReopenBranch={handleReopenBranch}
                      onOpenTurnGraph={handleOpenTurnGraph}
                      onUndoMainlineReset={() => void c2c.undoMainlineReset()}
                    />
                    <div ref={transcriptEndRef} />
                  </div>
                </div>

                <div className="composer-dock">
                  <AeroPresence>
                    {showJumpToBottom && (
                      <motion.button
                        key="jump-to-latest"
                        type="button"
                        className="jump-to-bottom-btn"
                        initial={{ opacity: 0, y: 12, scale: 0.92 }}
                        animate={{ opacity: 1, y: 0, scale: 1 }}
                        exit={{ opacity: 0, y: 10, scale: 0.92 }}
                        transition={AERO_SNAPPY}
                        whileHover={{ y: -1.5 }}
                        whileTap={{ scale: 0.96 }}
                        onClick={() => scrollTranscriptToBottom(true)}
                      >
                        <ArrowDown size={13} />
                        <span>{messages.jumpToLatest}</span>
                      </motion.button>
                    )}
                  </AeroPresence>
                  <Composer
                    value={composerText}
                    onChange={setComposerText}
                    onSubmit={(payload) => void handleSubmitPrompt(payload)}
                    onStop={handleStop}
                    busy={c2c.isRemoteBusy}
                    providerId={providerId}
                    model={model}
                    modePreference={modePreference}
                    enableGoogleSearch={enableGoogleSearch}
                    onSelectProvider={handleSelectProvider}
                    onSelectModel={setModel}
                    onSelectMode={setModePreference}
                    onToggleGoogleSearch={() => setEnableGoogleSearch((v) => !v)}
                    availableSessions={availableMentionSessions}
                    incomingAttachments={pendingComposerAttachments}
                    onConsumeIncomingAttachments={consumePendingComposerAttachments}
                    onJumpToQuote={handleJumpToQuote}
                    onUniversalCommand={handleUniversalCommand}
                    locale={locale}
                    remoteContext={{
                      nodeName: c2c.activeRemoteNode?.name || c2c.activeRemoteSession.nodeId,
                      agentId: c2c.activeRemoteSession.header.agentId,
                      offline: !connection.demoMode && !c2c.activeRemoteNode,
                      allowBusyDispatch: true,
                      agents: c2c.activeRemoteNode?.agents,
                      configOptions: c2c.activeRemoteSession.configOptions,
                      updatingConfigId: c2c.updatingConfigId,
                      switchingProvider: c2c.switchingProvider,
                      runningShell: c2c.runningRemoteShell,
                      shellTargetLabel: remoteShellTargetLabel,
                      skills: c2c.remoteSkillsCatalog.skills,
                      commands: c2c.remoteSkillsCatalog.commands,
                      queuedPrompts: c2c.activeRemoteSession.queuedPrompts,
                      isQueuePaused: c2c.activeRemoteSession.isQueuePaused,
                      queuePauseReason: c2c.activeRemoteSession.queuePauseReason,
                      steerPhase: c2c.activeRemoteSession.steerPhase,
                      steerBuffer: c2c.activeRemoteSession.steerBuffer,
                      backgroundTasks: c2c.activeRemoteSession.backgroundTasks,
                      defaultSingleRoundDispatch,
                      defaultBranchReturnPolicy,
                      agentAutonomousBranchingEnabled,
                      savedBroadcastTargets,
                      onChangeSavedBroadcastTargets: setSavedBroadcastTargets,
                      forkContext: pendingForkContext,
                      onDismissForkContext: () => setPendingForkContext(null),
                      broadcastToggleSeq,
                      onForceInterruptSteer: () => void c2c.forceInterruptSteer(),
                      onSetConfig: (configId, val) => void c2c.setRemoteConfig(configId, val),
                      onSwitchProvider: (targetAgentId) =>
                        void c2c.switchRemoteProvider(targetAgentId),
                      onControlQueue: (action, opts) => void c2c.controlRemoteQueue(action, opts),
                      onRunShellCommand: (cmd, shared) => c2c.runRemoteShell(cmd, shared),
                      onHighlightShell: c2c.highlightRemoteShell,
                      onCompleteShell: c2c.completeRemoteShell,
                      onSearchWorkspaceFiles: c2c.searchRemoteWorkspaceFiles,
                      onPreviewFile: (path) => void c2c.openRemoteFile(path),
                      onUploadFile: c2c.uploadRemoteFile,
                      onAbortFileTransfer: (transferId) =>
                        void c2c.abortRemoteFileTransfer(transferId, "user_removed_attachment"),
                    }}
                    textareaRef={composerRef}
                    messages={messages}
                  />
                </div>
              </>
            ) : activeSession ? (
              <>
                <div
                  ref={transcriptScrollRef}
                  className="transcript-scroll"
                  onScroll={handleTranscriptScroll}
                >
                  <div className="transcript-column">
                    <CloudTranscriptView
                      session={activeSession}
                      streaming={cloudChat.streamingSessionId === activeSession.id}
                      streamingDraft={cloudChat.streamingDraft}
                      activeModel={model}
                      telemetry={activeTelemetry}
                      messages={messages}
                      showThoughts={showChainOfThought}
                      scrollElementRef={transcriptScrollRef}
                      loadingOlderEntries={cloudChat.loadingOlderEntries}
                      onLoadEarlier={() => void cloudChat.loadOlderCloudEntries(activeSession.id)}
                      onOpenLightbox={(src, alt, resolvedPath) =>
                        setLightboxImage({ src, alt, resolvedPath })
                      }
                      onQuote={handleQuoteAttachment}
                      jumpToEntryRequest={jumpToEntryRequest}
                    />
                    <div ref={transcriptEndRef} />
                  </div>
                </div>

                <div className="composer-dock">
                  <AeroPresence>
                    {showJumpToBottom && (
                      <motion.button
                        key="jump-to-latest"
                        type="button"
                        className="jump-to-bottom-btn"
                        initial={{ opacity: 0, y: 12, scale: 0.92 }}
                        animate={{ opacity: 1, y: 0, scale: 1 }}
                        exit={{ opacity: 0, y: 10, scale: 0.92 }}
                        transition={AERO_SNAPPY}
                        whileHover={{ y: -1.5 }}
                        whileTap={{ scale: 0.96 }}
                        onClick={() => scrollTranscriptToBottom(true)}
                      >
                        <ArrowDown size={13} />
                        <span>{messages.jumpToLatest}</span>
                      </motion.button>
                    )}
                  </AeroPresence>
                  <Composer
                    value={composerText}
                    onChange={setComposerText}
                    onSubmit={(payload) => void handleSubmitPrompt(payload)}
                    onStop={handleStop}
                    busy={cloudChat.streamingSessionId !== null}
                    providerId={activeSession.providerId}
                    model={model}
                    modePreference={activeSession.modePreference}
                    enableGoogleSearch={enableGoogleSearch}
                    onSelectProvider={handleSelectProvider}
                    onSelectModel={setModel}
                    onSelectMode={setModePreference}
                    onToggleGoogleSearch={() => setEnableGoogleSearch((v) => !v)}
                    availableSessions={availableMentionSessions}
                    incomingAttachments={pendingComposerAttachments}
                    onConsumeIncomingAttachments={consumePendingComposerAttachments}
                    onJumpToQuote={handleJumpToQuote}
                    onUniversalCommand={handleUniversalCommand}
                    locale={locale}
                    lockSessionConfig
                    textareaRef={composerRef}
                    messages={messages}
                  />
                </div>
              </>
            ) : (
              <HeroStage
                connection={connection}
                health={health}
                wsStatus={c2c.wsStatus}
                nodes={nodes}
                locale={locale}
                messages={messages}
                composerText={composerText}
                onChangeComposerText={setComposerText}
                composerRef={composerRef}
                busy={cloudChat.streamingSessionId !== null}
                creatingRemote={c2c.creatingRemoteNodeId !== null}
                providerId={providerId}
                model={model}
                modePreference={modePreference}
                enableGoogleSearch={enableGoogleSearch}
                onSelectProvider={handleSelectProvider}
                onSelectModel={setModel}
                onSelectMode={setModePreference}
                onToggleGoogleSearch={() => setEnableGoogleSearch((v) => !v)}
                availableMentionSessions={availableMentionSessions}
                onUniversalCommand={handleUniversalCommand}
                starterPrompts={starterPrompts}
                atmospherePluginId={atmosphereId}
                atmosphereOptions={atmosphereOptions}
                hoistedAtmosphere
                onAmbientIdleChange={setHeroAmbientIdle}
                selectedHeroNodeId={selectedHeroNodeId}
                onSelectHeroNodeId={setSelectedHeroNodeId}
                draftWorkspacePreset={heroDraftPreset}
                runningRemoteShell={c2c.runningRemoteShell}
                remoteShellInfo={c2c.remoteShellInfo}
                defaultSingleRoundDispatch={defaultSingleRoundDispatch}
                defaultBranchReturnPolicy={defaultBranchReturnPolicy}
                agentAutonomousBranchingEnabled={agentAutonomousBranchingEnabled}
                savedBroadcastTargets={savedBroadcastTargets}
                onChangeSavedBroadcastTargets={setSavedBroadcastTargets}
                broadcastToggleSeq={broadcastToggleSeq}
                onSubmitCloudPrompt={(payload) => void handleSubmitPrompt(payload)}
                onSubmitHeroRemotePrompt={(
                  target: HeroRemoteDraftTarget,
                  payload: ComposerSubmitPayload,
                ) => {
                  const text = payload.text.trim();
                  if (!text && payload.attachments.length === 0 && !payload.workflowModeName) {
                    return;
                  }
                  setComposerText("");
                  if (payload.broadcast && payload.broadcast.targets.length > 0 && text) {
                    const attachmentSummaries: PromptAttachmentSummary[] = payload.attachments.map((a) => ({
                      kind: a.kind,
                      displayName: a.displayName,
                      path: a.path ?? a.relativePath ?? null,
                      sourceEntryId: a.sourceEntryId ?? null,
                      turnIndex: a.turnIndex ?? null,
                      endTurnIndex: a.endTurnIndex ?? null,
                      quotedText: a.quotedText ?? null,
                      comment: a.comment ?? null,
                    }));
                    void c2c.createAndBroadcastRemotePrompt({
                      nodeId: target.nodeId,
                      projectId: target.projectId,
                      workspacePath: target.workspacePath,
                      agentId: target.agentId,
                      modelId: target.modelId,
                      thoughtLevel: target.thoughtLevel,
                      modeId: target.modeId,
                      prompt: payload.text,
                      targets: payload.broadcast.targets,
                      autoLand: payload.broadcast.autoLand,
                      returnPolicy: payload.broadcast.returnPolicy,
                      maxRounds: payload.broadcast.maxRounds,
                      attachments: attachmentSummaries.length > 0 ? attachmentSummaries : undefined,
                    });
                    return;
                  }
                  void c2c.createAndSendRemotePrompt({
                    nodeId: target.nodeId,
                    projectId: target.projectId,
                    workspacePath: target.workspacePath,
                    agentId: target.agentId,
                    modelId: target.modelId,
                    thoughtLevel: target.thoughtLevel,
                    modeId: target.modeId,
                    prompt: payload.text,
                    attachments: payload.attachments,
                    workflowModeName: payload.workflowModeName,
                  });
                }}
                onSubmitHeroRemoteShell={(target, cmd, shared) =>
                  c2c.createAndRunRemoteShell({
                    nodeId: target.nodeId,
                    projectId: target.projectId,
                    workspacePath: target.workspacePath,
                    agentId: target.agentId,
                    modelId: target.modelId,
                    thoughtLevel: target.thoughtLevel,
                    modeId: target.modeId,
                    command: cmd,
                    sharedWithAgent: shared,
                  })
                }
                onHighlightNodeShell={c2c.highlightNodeShell}
                onCompleteNodeShell={c2c.completeNodeShell}
                onSearchNodeWorkspaceFiles={c2c.searchNodeWorkspaceFiles}
                onFetchNodeSkills={c2c.fetchNodeSkills}
                onUploadNodeFile={c2c.uploadFileToNode}
                onAbortNodeFileTransfer={(nodeId, transferId, reason) =>
                  void c2c.abortNodeFileTransfer(nodeId, transferId, reason)
                }
                onStop={handleStop}
              />
            ))}

          {activePage === "admin" && (
            <motion.div
              key="page-admin"
              className="page-transition-stage"
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              transition={AERO_GENTLE}
            >
              <Suspense fallback={null}>
                <AdminView
                  client={client}
                  demoMode={connection.demoMode}
                  me={me}
                  messages={messages}
                  onRefreshMe={refreshHubState}
                />
              </Suspense>
            </motion.div>
          )}

          {activePage === "settings" && (
            <motion.div
              key="page-settings"
              className="page-transition-stage"
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              transition={AERO_GENTLE}
            >
              <Suspense fallback={null}>
                <SettingsView
                  themeMode={themeMode}
                  resolvedTheme={resolvedTheme}
                  accent={accent}
                  atmosphereId={atmosphereId}
                  atmosphereOptions={atmosphereOptions}
                  locale={locale}
                  showChainOfThought={showChainOfThought}
                  defaultBranchReturnPolicy={defaultBranchReturnPolicy}
                  agentAutonomousBranchingEnabled={agentAutonomousBranchingEnabled}
                  connection={connection}
                  health={health}
                  me={me}
                  messages={messages}
                  onChangeTheme={setThemeMode}
                  onChangeAccent={setAccent}
                  onChangeAtmosphere={setAtmosphereId}
                  onChangeAtmosphereOption={handleChangeAtmosphereOption}
                  onChangeLocale={setLocale}
                  onChangeShowChainOfThought={setShowChainOfThought}
                  onChangeDefaultBranchReturnPolicy={setDefaultBranchReturnPolicy}
                  onChangeAgentAutonomousBranchingEnabled={setAgentAutonomousBranchingEnabled}
                  onDisconnect={handleDisconnect}
                />
              </Suspense>
            </motion.div>
          )}
        </main>

        {activePage === "workbench" && (
          <ContextPanel
            open={contextOpen}
            width={contextWidth}
            resizing={contextResizing}
            session={activeSession}
            remoteSession={c2c.activeRemoteSession}
            remoteNode={c2c.activeRemoteNode}
            telemetry={activeTelemetry}
            nodes={nodes}
            workerEnabled={Boolean(health?.workerLauncher?.enabled) || connection.demoMode}
            switching={cloudChat.switchingTrack}
            messages={messages}
            tabOverride={contextTabOverride}
            onActiveTabChange={setContextActiveTab}
            focusedBranchId={focusedGraphBranchId}
            onClearFocusedBranch={() => setFocusedGraphBranchId(null)}
            activeMainlineEntryId={activeMainlineEntryId}
            transcriptAtBottom={transcriptAtBottom}
            streamingBranchIds={c2c.streamingBranchIds}
            landingBranchIds={c2c.landingBranchIds}
            onStartResize={handleStartContextResize}
            onResetWidth={handleResetContextWidth}
            onSwitchTrack={(target, nodeId) => void cloudChat.switchTrack(target, nodeId)}
            linkedCloudSession={linkedCloudWorkerSession}
            onStopCloudWorker={(sessionId) => {
              void (async () => {
                const updated = await cloudChat.switchTrack("direct", undefined, sessionId);
                if (updated) {
                  c2c.detachRemote();
                  void cloudChat.selectCloudSession(updated.id);
                }
              })();
            }}
            onForkBranch={handleOpenForkContext}
            onLandBranch={(branchId, opts) => void c2c.landBranch(branchId, opts)}
            onLandBranches={(branchIds, opts) =>
              void c2c.landBranchesBatch(branchIds, opts)
            }
            onPruneBranch={(branchId) => void c2c.pruneBranch(branchId)}
            onRestoreBranch={(branchId) => void c2c.restoreBranch(branchId)}
            onUpdateBranch={(branchId, update) =>
              void c2c.updateBranch(branchId, update)
            }
            onSendBranchPrompt={(branchId, prompt) =>
              void c2c.sendBranchPrompt(branchId, prompt)
            }
            onCancelBranch={(branchId) => void c2c.cancelBranch(branchId)}
            onPeekBranch={(branchId) => c2c.peekBranch(branchId)}
            onResetMainline={(anchorEntryId, opts) =>
              void handleResetMainline(anchorEntryId, opts)
            }
            onUndoMainlineReset={() => void c2c.undoMainlineReset()}
            onSelectEntry={handleJumpToEntryId}
            onInspectBranch={handleInspectBranch}
            onOpenTurnGraph={handleOpenTurnGraph}
            onLoadEarlier={() => void c2c.loadOlderRemoteEntries()}
            onOpenFile={(path, line) => void c2c.openRemoteFile(path, line)}
            imageResolver={c2c.remoteImageResolver}
            onOpenLightbox={(src, alt) => setLightboxImage({ src, alt })}
          />
        )}
      </div>

      {c2c.activeRemoteSession && (
        <BranchInspectorDrawer
          branch={
            inspectedBranchId
              ? (c2c.activeRemoteSession.sideBranches ?? []).find(
                  (b) => b.branchId === inspectedBranchId,
                ) ?? null
              : null
          }
          entries={c2c.activeRemoteSession.entries}
          sessionId={c2c.activeRemoteSession.sessionId}
          workspacePath={c2c.activeRemoteSession.header.workspacePath}
          showThoughts={showChainOfThought}
          siblingBranches={c2c.activeRemoteSession.sideBranches ?? []}
          agentNameById={buildAgentNameMap(c2c.activeRemoteNode?.agents)}
          nodeNameById={nodeNameById}
          isStreaming={Boolean(
            inspectedBranchId && c2c.streamingBranchIds.has(inspectedBranchId),
          )}
          isLanding={Boolean(
            inspectedBranchId && c2c.landingBranchIds.has(inspectedBranchId),
          )}
          initialReopened={inspectedBranchReopen}
          messages={messages}
          detailController={c2c.detailController}
          onOpenChildSession={handleOpenChildSession}
          onClose={() => {
            setInspectedBranchId(null);
            setInspectedBranchReopen(false);
          }}
          onLand={(branchId, opts) => void c2c.landBranch(branchId, opts)}
          onPrune={(branchId) => void c2c.pruneBranch(branchId)}
          onRestoreBranch={(branchId) => void c2c.restoreBranch(branchId)}
          onUpdateBranch={(branchId, update) =>
            void c2c.updateBranch(branchId, update)
          }
          onSendBranchPrompt={(branchId, prompt) =>
            void c2c.sendBranchPrompt(branchId, prompt)
          }
          onCancelBranch={(branchId) => void c2c.cancelBranch(branchId)}
          onPeekBranch={(branchId) => c2c.peekBranch(branchId)}
          onSelectBranch={(branchId) => handleInspectBranch(branchId)}
          onSelectEntry={handleJumpToEntryId}
          onOpenTurnGraph={handleOpenTurnGraph}
          onQuote={handleQuoteAttachment}
          onOpenFile={(path, line) => void c2c.openRemoteFile(path, line)}
          imageResolver={c2c.remoteImageResolver}
          onOpenLightbox={(src, alt) => setLightboxImage({ src, alt })}
        />
      )}

      <CommandPalette
        open={paletteOpen}
        commands={paletteCommands}
        placeholder={`${messages.commandPalette}…`}
        onClose={() => setPaletteOpen(false)}
      />

      <FilePreviewDrawer
        request={c2c.previewRequest}
        loading={c2c.previewLoading}
        file={c2c.previewFile}
        error={c2c.previewError}
        resolvedTheme={resolvedTheme}
        nodeName={c2c.activeRemoteNode?.name || c2c.activeRemoteSession?.nodeId}
        messages={messages}
        onRefresh={() => void c2c.refreshRemoteFile()}
        onClose={c2c.closeRemoteFile}
        onOpenFile={(path, line) => void c2c.openRemoteFile(path, line)}
        getCachedRemoteImage={c2c.getCachedRemoteImage}
        loadRemoteImage={c2c.loadRemoteImage}
        onOpenLightbox={(src, alt, resolvedPath) =>
          setLightboxImage({ src, alt, resolvedPath })
        }
      />

      <ImageLightboxDialog
        open={Boolean(lightboxImage)}
        src={lightboxImage?.src ?? null}
        alt={lightboxImage?.alt ?? ""}
        resolvedPath={lightboxImage?.resolvedPath}
        onClose={() => setLightboxImage(null)}
        onOpenInDrawer={(path) => void c2c.openRemoteFile(path)}
      />

      <Toaster theme={resolvedTheme} position="bottom-right" richColors closeButton />
      </div>
    </MotionConfig>
  );
}
