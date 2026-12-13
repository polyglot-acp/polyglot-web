import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowUpRight,
  Command,
  Globe,
  Moon,
  PanelLeft,
  PanelRight,
  Sun,
} from "lucide-react";

import { ApiError, PolyglotClient } from "./api/client";
import type {
  CloudSessionRecord,
  ConnectionConfig,
  ExecutionTrack,
  HealthResponse,
  HubNodeInfo,
  MeResponse,
  ModePreference,
  ProfileRecord,
  SessionTelemetry,
} from "./api/types";
import { CommandPalette, type PaletteCommand } from "./components/CommandPalette";
import { Composer } from "./components/Composer";
import { ConnectGate } from "./components/ConnectGate";
import { ContextPanel } from "./components/ContextPanel";
import { MarkdownView } from "./components/MarkdownView";
import { Sidebar, type ActivePage } from "./components/Sidebar";

const AdminView = lazy(() =>
  import("./components/AdminView").then((m) => ({ default: m.AdminView })),
);
const SettingsView = lazy(() =>
  import("./components/SettingsView").then((m) => ({ default: m.SettingsView })),
);
import { MESSAGES, type Locale } from "./i18n/messages";
import {
  ACCENT_PRESETS,
  PROVIDER_CATALOG,
  applyThemeToDocument,
  type AccentId,
  type ResolvedTheme,
  type ThemeMode,
} from "./theme/presets";

const STORAGE_CONN = "polyglot_web_connection_v1";
const STORAGE_PREFS = "polyglot_web_prefs_v1";

interface SavedPrefs {
  themeMode: ThemeMode;
  accent: AccentId;
  locale: Locale;
}

function loadPrefs(): SavedPrefs {
  try {
    const raw = localStorage.getItem(STORAGE_PREFS);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<SavedPrefs>;
      return {
        themeMode: parsed.themeMode ?? "dark",
        accent: parsed.accent ?? "supernova",
        locale: parsed.locale ?? "zh",
      };
    }
  } catch {
    // ignore storage errors
  }
  return { themeMode: "dark", accent: "supernova", locale: "zh" };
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

function buildDemoMe(): MeResponse {
  const now = new Date().toISOString();
  return {
    ok: true,
    vaultConfigured: true,
    device: {
      id: "dev_web_preview",
      userId: "usr_admin",
      name: "Polyglot Web Preview",
      role: "client",
      createdAt: now,
    },
    user: {
      id: "usr_admin",
      username: "admin",
      displayName: "Operator",
      roleId: "role_sa",
      createdAt: now,
      updatedAt: now,
    },
    role: {
      id: "role_sa",
      name: "Super Account",
      baseTier: "SA",
      isPreset: true,
      permissions: ["users:read", "users:manage_m", "roles:manage_m", "system:manage"],
      capabilityPolicy: {
        allowShell: true,
        allowFileWrite: true,
        allowNetwork: true,
        allowComputerUse: true,
        monthlyBudgetCents: 0,
      },
      createdAt: now,
      updatedAt: now,
    },
    profiles: [
      {
        id: "prof_demo",
        userId: "usr_admin",
        name: "Home · Gemini 4 Hydrogen",
        isDefault: true,
        capabilityPolicy: {
          allowedProviders: ["gemini", "openai", "anthropic"],
          allowedModels: ["gemini-4-hydrogen", "gemini-4-neon", "gemini-3.8-flash"],
          allowShell: true,
          allowFileWrite: true,
          allowNetwork: true,
          allowComputerUse: false,
          monthlyBudgetCents: 0,
        },
        createdAt: now,
        updatedAt: now,
      },
    ],
  };
}

function buildDemoHealth(): HealthResponse {
  return {
    ok: true,
    service: "polyglot-server",
    version: "demo-preview",
    protocolVersion: 1,
    onlineNodes: 1,
    storageDriver: "sqlite",
    vaultConfigured: true,
    workerLauncher: { enabled: true, activeWorkers: 0 },
    directLLM: {
      providers: ["anthropic", "gemini", "openai"],
      defaultGeminiModel: "gemini-4-hydrogen",
    },
  };
}

function buildDemoNodes(): HubNodeInfo[] {
  return [
    {
      nodeId: "desktop-workstation",
      name: "Home Desktop (C2C)",
      kind: "desktop",
      platform: "windows",
      appVersion: "0.3.0",
      online: true,
      sessions: [{ id: "sess_local_1", title: "polyglot-server", status: "idle" }],
    },
  ];
}

export function App() {
  const initialPrefs = useMemo(loadPrefs, []);
  const [themeMode, setThemeMode] = useState<ThemeMode>(initialPrefs.themeMode);
  const [accent, setAccent] = useState<AccentId>(initialPrefs.accent);
  const [locale, setLocale] = useState<Locale>(initialPrefs.locale);
  const [resolvedTheme, setResolvedTheme] = useState<ResolvedTheme>(() =>
    applyThemeToDocument(initialPrefs.themeMode, initialPrefs.accent),
  );

  const [connection, setConnection] = useState<ConnectionConfig | null>(loadConnection);
  const [activePage, setActivePage] = useState<ActivePage>("workbench");
  const [sidebarOpen, setSidebarOpen] = useState<boolean>(() =>
    typeof window !== "undefined" ? window.innerWidth >= 900 : true,
  );
  const [contextOpen, setContextOpen] = useState(false); // closed by default per UI_SPEC
  const [paletteOpen, setPaletteOpen] = useState(false);

  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [me, setMe] = useState<MeResponse | null>(null);
  const [profiles, setProfiles] = useState<ProfileRecord[]>([]);
  const [nodes, setNodes] = useState<HubNodeInfo[]>([]);
  const [sessions, setSessions] = useState<CloudSessionRecord[]>([]);
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const [telemetryBySession, setTelemetryBySession] = useState<
    Record<string, SessionTelemetry>
  >({});

  // Composer state
  const [composerText, setComposerText] = useState("");
  const [providerId, setProviderId] = useState("gemini");
  const [model, setModel] = useState("gemini-4-hydrogen");
  const [modePreference, setModePreference] = useState<ModePreference>("auto");
  const [enableGoogleSearch, setEnableGoogleSearch] = useState(true);
  const [streamingSessionId, setStreamingSessionId] = useState<string | null>(null);
  const [streamingDraft, setStreamingDraft] = useState("");
  const [switchingTrack, setSwitchingTrack] = useState(false);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const composerRef = useRef<HTMLTextAreaElement | null>(null);
  const transcriptEndRef = useRef<HTMLDivElement | null>(null);

  const messages = MESSAGES[locale];

  const client = useMemo(() => {
    if (!connection || connection.demoMode) return null;
    return new PolyglotClient(connection.hubUrl, connection.token);
  }, [connection]);

  const activeSession = useMemo(
    () => sessions.find((s) => s.id === activeSessionId) ?? null,
    [sessions, activeSessionId],
  );

  // Persist & apply theme/accent/locale
  useEffect(() => {
    const resolved = applyThemeToDocument(themeMode, accent);
    setResolvedTheme(resolved);
    try {
      localStorage.setItem(
        STORAGE_PREFS,
        JSON.stringify({ themeMode, accent, locale } satisfies SavedPrefs),
      );
    } catch {
      // ignore
    }
  }, [themeMode, accent, locale]);

  // Listen to OS color-scheme changes when themeMode === "system"
  useEffect(() => {
    if (themeMode !== "system" || !window.matchMedia) return;
    const mq = window.matchMedia("(prefers-color-scheme: light)");
    const listener = () => setResolvedTheme(applyThemeToDocument("system", accent));
    mq.addEventListener("change", listener);
    return () => mq.removeEventListener("change", listener);
  }, [themeMode, accent]);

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
        client.health(),
        client.me(),
        client.listProfiles(),
        client.listNodes(),
        client.listCloudSessions(),
      ]);
      setHealth(h);
      setMe(m);
      setProfiles(p);
      setNodes(n);
      setSessions(cs.sessions);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        setErrorBanner("Session token expired or revoked. Please reconnect.");
      } else {
        setErrorBanner(err instanceof Error ? err.message : "Failed to sync with Hub");
      }
    }
  }, [client, connection]);

  useEffect(() => {
    void refreshHubState();
    if (!connection || connection.demoMode) return;
    const timer = window.setInterval(() => {
      if (!client) return;
      void client.listNodes().then(setNodes).catch(() => {});
    }, 15_000);
    return () => window.clearInterval(timer);
  }, [client, connection, refreshHubState]);

  // Auto-scroll transcript as SSE tokens stream in
  useEffect(() => {
    if (typeof transcriptEndRef.current?.scrollIntoView === "function") {
      transcriptEndRef.current.scrollIntoView({ behavior: "smooth", block: "end" });
    }
  }, [activeSession?.transcript?.length, streamingDraft]);

  function handleConnected(cfg: ConnectionConfig) {
    setErrorBanner(null);
    setConnection(cfg);
    try {
      localStorage.setItem(STORAGE_CONN, JSON.stringify(cfg));
    } catch {
      // ignore
    }
  }

  function handleDisconnect() {
    abortRef.current?.abort();
    setConnection(null);
    setSessions([]);
    setActiveSessionId(null);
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

  const handleNewSession = useCallback(() => {
    setActivePage("workbench");
    setActiveSessionId(null);
    setErrorBanner(null);
    window.setTimeout(() => composerRef.current?.focus(), 0);
  }, []);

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
    abortRef.current?.abort();
    abortRef.current = null;
    setStreamingSessionId(null);
    setStreamingDraft("");
  }

  async function handleSubmitPrompt() {
    const prompt = composerText.trim();
    if (!prompt || !connection || streamingSessionId) return;
    setErrorBanner(null);
    setComposerText("");

    if (connection.demoMode || !client) {
      await runDemoTurn(prompt);
      return;
    }

    let targetSession = activeSession;
    try {
      if (!targetSession) {
        const title = prompt.length > 42 ? `${prompt.slice(0, 42)}…` : prompt;
        targetSession = await client.createCloudSession({
          profileId: profiles.find((p) => p.isDefault)?.id ?? profiles[0]?.id,
          title,
          mode: modePreference,
          providerId,
          model,
          enableGoogleSearch,
          targetNodeId: modePreference === "c2c" ? nodes[0]?.nodeId : undefined,
        });
        setSessions((prev) => [targetSession!, ...prev]);
        setActiveSessionId(targetSession.id);
      }

      if (targetSession.track !== "direct") {
        setErrorBanner(
          `Session is on ${targetSession.track} track. Switch back to direct track or continue on the attached node.`,
        );
        return;
      }

      // Optimistically render the user prompt immediately
      const sid = targetSession.id;
      setSessions((prev) =>
        prev.map((s) =>
          s.id === sid
            ? {
                ...s,
                transcript: [...(s.transcript ?? []), { role: "user", text: prompt }],
              }
            : s,
        ),
      );
      setStreamingSessionId(sid);
      setStreamingDraft("");

      const ac = new AbortController();
      abortRef.current = ac;

      const { result, session } = await client.streamDirectTurn(
        sid,
        {
          prompt,
          model,
          enableGoogleSearch,
        },
        {
          onDelta(chunk) {
            setStreamingDraft((prev) => prev + chunk);
          },
        },
        ac.signal,
      );

      setSessions((prev) => prev.map((s) => (s.id === sid ? session : s)));
      setTelemetryBySession((prev) => {
        const cur = prev[sid] ?? {
          totalInputTokens: 0,
          totalOutputTokens: 0,
          groundingSources: [],
          trackEvents: [],
        };
        const mergedSources = Array.from(
          new Set([...cur.groundingSources, ...(result.groundingSources ?? [])]),
        );
        return {
          ...prev,
          [sid]: {
            ...cur,
            lastUsage: result.usage,
            totalInputTokens: cur.totalInputTokens + (result.usage?.inputTokens ?? 0),
            totalOutputTokens: cur.totalOutputTokens + (result.usage?.outputTokens ?? 0),
            groundingSources: mergedSources,
          },
        };
      });
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") {
        // User clicked Stop
      } else {
        setErrorBanner(err instanceof Error ? err.message : "Failed to complete turn");
      }
    } finally {
      abortRef.current = null;
      setStreamingSessionId(null);
      setStreamingDraft("");
    }
  }

  async function runDemoTurn(prompt: string) {
    const now = new Date().toISOString();
    let sid = activeSessionId;
    if (!sid) {
      sid = `csess_demo_${Date.now()}`;
      const newSess: CloudSessionRecord = {
        id: sid,
        userId: "usr_admin",
        profileId: "prof_demo",
        title: prompt.length > 42 ? `${prompt.slice(0, 42)}…` : prompt,
        track: "direct",
        modePreference,
        routingReason: "auto_sandbox_free_api_key",
        providerId,
        model,
        enableGoogleSearch,
        transcript: [{ role: "user", text: prompt }],
        createdAt: now,
        updatedAt: now,
      };
      setSessions((prev) => [newSess, ...prev]);
      setActiveSessionId(sid);
    } else {
      setSessions((prev) =>
        prev.map((s) =>
          s.id === sid
            ? { ...s, transcript: [...s.transcript, { role: "user", text: prompt }] }
            : s,
        ),
      );
    }

    setStreamingSessionId(sid);
    setStreamingDraft("");

    const reply =
      locale === "zh"
        ? `### Aerospace 直连流式预览（\`${model}\`）\n\n已通过 **Sandbox-Free Direct Track** 收到你的请求：\n\n> ${prompt}\n\n- **零冷启延迟**：纯 Go \`FROM scratch\` 控制面直接走官方 HTTPS SSE，无需拉起容器。\n- **无缝升级**：打开右侧 **Context Panel (\`⌘J\`)** 即可一键将本对话历史 \`session.hydrate\` 升级至隔离 Worker 或家中桌面 C2C 节点。\n\n\`\`\`ts\n// Example: streaming direct turn via PolyglotClient\nawait client.streamDirectTurn(sessionId, { prompt, enableGoogleSearch: true });\n\`\`\``
        : `### Aerospace Direct Streaming Preview (\`${model}\`)\n\nReceived on the **Sandbox-Free Direct Track**:\n\n> ${prompt}\n\n- **Sub-second TTFT**: streamed directly from the \`FROM scratch\` Go Control Plane over official HTTPS SSE.\n- **Seamless Upgrade**: open the **Context Panel (\`⌘J\`)** to upgrade this transcript via \`session.hydrate\` to an isolated Worker or personal C2C Desktop Node.\n\n\`\`\`ts\nawait client.streamDirectTurn(sessionId, { prompt, enableGoogleSearch: true });\n\`\`\``;

    const ac = new AbortController();
    abortRef.current = ac;
    let built = "";
    const step = 18;
    for (let i = 0; i < reply.length; i += step) {
      if (ac.signal.aborted) break;
      built += reply.slice(i, i + step);
      setStreamingDraft(built);
      await new Promise((r) => window.setTimeout(r, 12));
    }

    if (!ac.signal.aborted) {
      const targetId = sid;
      setSessions((prev) =>
        prev.map((s) =>
          s.id === targetId
            ? {
                ...s,
                transcript: [...s.transcript, { role: "assistant", text: reply }],
                updatedAt: new Date().toISOString(),
              }
            : s,
        ),
      );
      setTelemetryBySession((prev) => {
        const cur = prev[targetId] ?? {
          totalInputTokens: 0,
          totalOutputTokens: 0,
          groundingSources: [],
          trackEvents: [],
        };
        return {
          ...prev,
          [targetId]: {
            ...cur,
            totalInputTokens: cur.totalInputTokens + 148,
            totalOutputTokens: cur.totalOutputTokens + 92,
            groundingSources: enableGoogleSearch
              ? ["https://ai.google.dev/gemini-api/docs"]
              : cur.groundingSources,
          },
        };
      });
    }

    abortRef.current = null;
    setStreamingSessionId(null);
    setStreamingDraft("");
  }

  async function handleSwitchTrack(targetTrack: ExecutionTrack, nodeId?: string) {
    if (!activeSession || !connection) return;
    setErrorBanner(null);
    setSwitchingTrack(true);
    const prevTrack = activeSession.track;

    try {
      if (connection.demoMode || !client) {
        setSessions((prev) =>
          prev.map((s) =>
            s.id === activeSession.id
              ? {
                  ...s,
                  track: targetTrack,
                  upgradedFrom: prevTrack,
                  workerId: targetTrack === "worker" ? "wrk_demo_isolated" : undefined,
                  nodeId:
                    targetTrack === "c2c"
                      ? nodeId ?? nodes[0]?.nodeId
                      : targetTrack === "worker"
                        ? "worker-demo-1"
                        : undefined,
                  hydrated: targetTrack !== "direct",
                  updatedAt: new Date().toISOString(),
                }
              : s,
          ),
        );
      } else {
        const updated = await client.switchCloudSessionTrack(activeSession.id, {
          targetTrack,
          targetNodeId: nodeId,
          requirements: targetTrack === "worker" ? { needShell: true } : undefined,
        });
        setSessions((prev) => prev.map((s) => (s.id === updated.id ? updated : s)));
      }

      setTelemetryBySession((prev) => {
        const cur = prev[activeSession.id] ?? {
          totalInputTokens: 0,
          totalOutputTokens: 0,
          groundingSources: [],
          trackEvents: [],
        };
        return {
          ...prev,
          [activeSession.id]: {
            ...cur,
            trackEvents: [
              ...cur.trackEvents,
              { from: prevTrack, to: targetTrack, at: new Date().toISOString() },
            ],
          },
        };
      });
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : "Failed to switch execution track");
    } finally {
      setSwitchingTrack(false);
    }
  }

  const paletteCommands = useMemo<PaletteCommand[]>(() => {
    const base: PaletteCommand[] = [
      { id: "new", label: messages.newSession, hint: "⌘N", run: handleNewSession },
      {
        id: "workbench",
        label: messages.workbench,
        run: () => setActivePage("workbench"),
      },
      {
        id: "admin",
        label: messages.adminConsole,
        run: () => setActivePage("admin"),
      },
      {
        id: "settings",
        label: messages.settings,
        run: () => setActivePage("settings"),
      },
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
      {
        id: "theme-toggle",
        label:
          resolvedTheme === "dark"
            ? "Switch to Light (Flight Manual)"
            : "Switch to Dark (Deep Field)",
        run: () => setThemeMode(resolvedTheme === "dark" ? "light" : "dark"),
      },
      ...ACCENT_PRESETS.map((p) => ({
        id: `accent-${p.id}`,
        label: `Accent: ${p.name}`,
        hint: p.id,
        run: () => setAccent(p.id),
      })),
      ...sessions.map((s) => ({
        id: `sess-${s.id}`,
        label: `Session: ${s.title}`,
        hint: s.track,
        run: () => {
          setActivePage("workbench");
          setActiveSessionId(s.id);
        },
      })),
    ];
    return base;
  }, [handleNewSession, messages, resolvedTheme, sessions]);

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

  const activeTelemetry = activeSession
    ? telemetryBySession[activeSession.id] ?? null
    : null;

  return (
    <div className="app-shell">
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
            <span className="topbar-title">
              {activePage === "workbench"
                ? activeSession?.title ?? messages.appName
                : activePage === "admin"
                  ? messages.adminConsole
                  : messages.settings}
            </span>
            {activePage === "workbench" && activeSession && (
              <>
                <span
                  className={`pill mono ${
                    activeSession.track === "direct"
                      ? "ok"
                      : activeSession.track === "worker"
                        ? "accent"
                        : ""
                  }`}
                >
                  {activeSession.track}
                </span>
                <span className="pill mono">{activeSession.model ?? activeSession.providerId}</span>
              </>
            )}
          </div>
        </div>

        <div className="topbar-right">
          <button
            type="button"
            className="icon-btn"
            onClick={() => setPaletteOpen(true)}
            title={messages.commandPalette}
            aria-label={messages.commandPalette}
          >
            <Command size={14} />
            <span className="kbd-chip">⌘K</span>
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
          activePage={activePage}
          sessions={sessions}
          activeSessionId={activeSessionId}
          nodes={nodes}
          messages={messages}
          onSelectPage={(page) => setActivePage(page)}
          onNewSession={handleNewSession}
          onSelectSession={(id) => {
            setActivePage("workbench");
            setActiveSessionId(id);
            const found = sessions.find((s) => s.id === id);
            if (found) {
              setProviderId(found.providerId);
              if (found.model) setModel(found.model);
              setEnableGoogleSearch(found.enableGoogleSearch);
            }
          }}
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
              <span>{messages.demoBanner}</span>
              <button
                type="button"
                className="btn-secondary"
                style={{ height: 24, padding: "0 10px", fontSize: 11.5 }}
                onClick={handleDisconnect}
              >
                {messages.connectAction}
              </button>
            </div>
          )}

          {errorBanner && (
            <div style={{ padding: "8px 20px 0" }}>
              <div className="error-callout" style={{ maxWidth: "var(--column-max-width)", margin: "0 auto" }}>
                <span>{errorBanner}</span>
                <button type="button" className="icon-btn" onClick={() => setErrorBanner(null)}>
                  ×
                </button>
              </div>
            </div>
          )}

          {activePage === "workbench" &&
            (activeSession ? (
              <>
                <div className="transcript-scroll">
                  <div className="transcript-column">
                    {(activeSession.transcript ?? []).map((msg, idx) =>
                      msg.role === "user" ? (
                        <div key={`u-${idx}`} className="turn-user">
                          {msg.text}
                        </div>
                      ) : (
                        <div key={`a-${idx}`} className="turn-assistant">
                          <div className="turn-meta">
                            <span>{activeSession.providerId}</span>
                            <span>·</span>
                            <span>{activeSession.model ?? "default"}</span>
                            <span>·</span>
                            <span>{activeSession.track}</span>
                          </div>
                          <MarkdownView
                            content={msg.text}
                            copyLabel={messages.copyCode}
                            copiedLabel={messages.copied}
                          />
                        </div>
                      ),
                    )}

                    {streamingSessionId === activeSession.id && (
                      <div className="turn-assistant">
                        <div className="turn-meta">
                          <span>{activeSession.providerId}</span>
                          <span>·</span>
                          <span>{activeSession.model ?? model}</span>
                          <span>·</span>
                          <span>streaming</span>
                        </div>
                        <MarkdownView
                          content={streamingDraft || " "}
                          streaming
                          copyLabel={messages.copyCode}
                          copiedLabel={messages.copied}
                        />
                      </div>
                    )}

                    {activeSession.upgradedFrom && (
                      <div className="track-divider">
                        <span>
                          {activeSession.upgradedFrom} → {activeSession.track}
                          {activeSession.hydrated ? " · hydrated" : ""}
                        </span>
                      </div>
                    )}

                    {activeTelemetry && activeTelemetry.groundingSources.length > 0 && (
                      <div className="grounding-strip">
                        <span className="pill mono">
                          <Globe size={11} />
                          {messages.groundingSources}
                        </span>
                        {activeTelemetry.groundingSources.map((url) => (
                          <a
                            key={url}
                            href={url}
                            target="_blank"
                            rel="noreferrer"
                            className="grounding-link"
                          >
                            <ArrowUpRight size={11} />
                            <span>{url.replace(/^https?:\/\//, "")}</span>
                          </a>
                        ))}
                      </div>
                    )}

                    <div ref={transcriptEndRef} />
                  </div>
                </div>

                <div className="composer-dock">
                  <Composer
                    value={composerText}
                    onChange={setComposerText}
                    onSubmit={() => void handleSubmitPrompt()}
                    onStop={handleStop}
                    busy={streamingSessionId !== null}
                    providerId={activeSession.providerId}
                    model={model}
                    modePreference={activeSession.modePreference}
                    enableGoogleSearch={enableGoogleSearch}
                    onSelectProvider={handleSelectProvider}
                    onSelectModel={setModel}
                    onSelectMode={setModePreference}
                    onToggleGoogleSearch={() => setEnableGoogleSearch((v) => !v)}
                    lockSessionConfig
                    textareaRef={composerRef}
                    messages={messages}
                  />
                </div>
              </>
            ) : (
              <div className="empty-state">
                <div className="empty-hero">
                  <div className="hero-heading">
                    <h1>{messages.heroTitle}</h1>
                    <p>{messages.heroSubtitle}</p>
                  </div>

                  <Composer
                    value={composerText}
                    onChange={setComposerText}
                    onSubmit={() => void handleSubmitPrompt()}
                    onStop={handleStop}
                    busy={streamingSessionId !== null}
                    providerId={providerId}
                    model={model}
                    modePreference={modePreference}
                    enableGoogleSearch={enableGoogleSearch}
                    onSelectProvider={handleSelectProvider}
                    onSelectModel={setModel}
                    onSelectMode={setModePreference}
                    onToggleGoogleSearch={() => setEnableGoogleSearch((v) => !v)}
                    textareaRef={composerRef}
                    messages={messages}
                  />

                  <div className="starter-chips">
                    {starterPrompts.map((prompt) => (
                      <button
                        key={prompt}
                        type="button"
                        className="starter-chip"
                        onClick={() => {
                          setComposerText(prompt);
                          composerRef.current?.focus();
                        }}
                      >
                        {prompt}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="status-strip">
                  <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                    <span className="status-dot ok" />
                    {connection.demoMode ? messages.demoModeBadge : messages.hubConnected}
                  </span>
                  <span>·</span>
                  <span>{health?.storageDriver ?? "sqlite"}</span>
                  <span>·</span>
                  <span>
                    {health?.vaultConfigured ? messages.vaultActive : messages.vaultUnconfigured}
                  </span>
                  <span>·</span>
                  <span>{messages.onlineNodesCount(nodes.length)}</span>
                </div>
              </div>
            ))}

          {activePage === "admin" && (
            <Suspense fallback={null}>
              <AdminView
                client={client}
                demoMode={connection.demoMode}
                me={me}
                messages={messages}
                onRefreshMe={refreshHubState}
              />
            </Suspense>
          )}

          {activePage === "settings" && (
            <Suspense fallback={null}>
              <SettingsView
                themeMode={themeMode}
                resolvedTheme={resolvedTheme}
                accent={accent}
                locale={locale}
                connection={connection}
                health={health}
                me={me}
                messages={messages}
                onChangeTheme={setThemeMode}
                onChangeAccent={setAccent}
                onChangeLocale={setLocale}
                onDisconnect={handleDisconnect}
              />
            </Suspense>
          )}
        </main>

        {activePage === "workbench" && (
          <ContextPanel
            open={contextOpen}
            session={activeSession}
            telemetry={activeTelemetry}
            nodes={nodes}
            workerEnabled={Boolean(health?.workerLauncher?.enabled) || connection.demoMode}
            switching={switchingTrack}
            messages={messages}
            onSwitchTrack={(target, nodeId) => void handleSwitchTrack(target, nodeId)}
          />
        )}
      </div>

      <CommandPalette
        open={paletteOpen}
        commands={paletteCommands}
        placeholder={`${messages.commandPalette}…`}
        onClose={() => setPaletteOpen(false)}
      />
    </div>
  );
}
