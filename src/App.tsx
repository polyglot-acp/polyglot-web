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
import { HubSocket, type HubSocketStatus } from "./api/hubSocket";
import {
  applyApprovalRequested,
  applyApprovalResolved,
  applyNodeInventory,
  applySessionDelta,
  applySessionSnapshot,
  createInitialRemoteSessionState,
  mergeNodePresence,
  remoteSessionKey,
  upsertNodeSessionHeader,
} from "./api/remoteSessionState";
import type {
  ApprovalOutcome,
  CloudSessionRecord,
  ConnectionConfig,
  ExecutionTrack,
  HealthResponse,
  HubNodeInfo,
  MeResponse,
  ModePreference,
  ProfileRecord,
  RemoteApprovalRequest,
  RemoteSessionHeader,
  RemoteSessionRef,
  RemoteSessionState,
  SessionTelemetry,
} from "./api/types";
import { CommandPalette, type PaletteCommand } from "./components/CommandPalette";
import { Composer } from "./components/Composer";
import { ConnectGate } from "./components/ConnectGate";
import { ContextPanel } from "./components/ContextPanel";
import { MarkdownView } from "./components/MarkdownView";
import { RemoteTranscriptView } from "./components/RemoteTranscriptView";
import {
  Sidebar,
  type ActivePage,
  type CreateRemoteSessionFormInput,
} from "./components/Sidebar";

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

function isOptionalCloudRouteError(err: unknown): boolean {
  return err instanceof ApiError && (err.status === 404 || err.status === 501 || err.status === 503);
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
      pendingApprovalCount: 1,
      agents: [
        { id: "codex", name: "Codex CLI", installed: true },
        { id: "antigravity", name: "Antigravity ACP", installed: true },
      ],
      projects: [
        {
          id: "proj_demo_server",
          displayName: "polyglot-server",
          rootPath: "/workspace/polyglot-server",
          workspaces: [
            {
              path: "/workspace/polyglot-server",
              kind: "main",
              branch: "main",
              displayLabel: "main",
            },
          ],
        },
      ],
      sessions: [
        {
          id: "sess_local_1",
          nodeId: "desktop-workstation",
          title: "polyglot-server",
          workspacePath: "/workspace/polyglot-server",
          worktreeBranch: "main",
          agentId: "codex",
          status: "needs_permission",
          hasPendingPermission: true,
          currentModelLabel: "gpt-5-codex",
          entryCount: 4,
        },
      ],
    },
  ];
}

function buildDemoRemoteSessionState(
  nodeId: string,
  sessionId: string,
  seedHeader?: RemoteSessionHeader,
): RemoteSessionState {
  const now = new Date().toISOString();
  const earlier = new Date(Date.now() - 4500).toISOString();
  if (sessionId !== "sess_local_1") {
    return {
      nodeId,
      sessionId,
      header: {
        id: sessionId,
        nodeId,
        title: seedHeader?.title || sessionId,
        workspacePath: seedHeader?.workspacePath || "/workspace/polyglot-server",
        worktreeBranch: seedHeader?.worktreeBranch || "main",
        agentId: seedHeader?.agentId || "codex",
        status: "idle",
        ...seedHeader,
      },
      seq: 1,
      entries: [],
      pendingApprovals: [],
      plan: [],
      loading: false,
    };
  }

  return {
    nodeId,
    sessionId,
    header: {
      id: sessionId,
      nodeId,
      title: seedHeader?.title || "polyglot-server",
      workspacePath: "/workspace/polyglot-server",
      worktreeBranch: "main",
      agentId: "codex",
      currentModelLabel: "gpt-5-codex",
      status: "needs_permission",
      hasPendingPermission: true,
    },
    seq: 4,
    entries: [
      {
        type: "user_prompt",
        id: "demo_u1",
        timestamp: earlier,
        text: "Run Hub WebSocket ticket unit tests and verify /v1/ws upgrade handling.",
      },
      {
        type: "thought",
        id: "demo_th1",
        timestamp: earlier,
        startedAt: earlier,
        completedAt: now,
        modelLabel: "gpt-5-codex",
        text: "Inspecting internal/auth/ws_tickets.go and running targeted Go tests to confirm single-use ticket consumption.",
      },
      {
        type: "tool_call",
        id: "demo_tc1",
        timestamp: earlier,
        toolCallId: "call_read_ws",
        title: "Read internal/auth/ws_tickets.go",
        kind: "read",
        status: "completed",
        locations: [{ path: "internal/auth/ws_tickets.go", line: 21 }],
        output: "IssueWSTicket mints 30s single-use pgtkt_* tickets consumed by RequireBearerOrWorker.",
      },
      {
        type: "local_shell",
        id: "demo_sh1",
        timestamp: now,
        command: "go test ./internal/auth/... ./internal/hub/...",
        workingDirectory: "/workspace/polyglot-server",
        stdout: "ok  \tgithub.com/polyglot-acp/polyglot-server/internal/auth\t0.142s\nok  \tgithub.com/polyglot-acp/polyglot-server/internal/hub\t0.218s",
        exitCode: 0,
        isRunning: false,
        durationMs: 360,
      },
      {
        type: "assistant_message",
        id: "demo_a1",
        timestamp: now,
        agentId: "codex",
        modelLabel: "gpt-5-codex",
        isStreaming: false,
        turnDurationMs: 1420,
        turnUsage: { inputTokens: 820, outputTokens: 194, totalTokens: 1014 },
        text: "All `internal/auth` and `internal/hub` WebSocket ticket tests passed. Requesting permission to inspect the working tree diff before reporting final status.",
      },
    ],
    pendingApprovals: [
      {
        approvalId: "appr_demo_1",
        nodeId,
        sessionId,
        kind: "permission",
        receivedAt: now,
        permission: {
          toolCallId: "call_git_diff",
          toolName: "run_shell",
          title: "Run git status & diff summary",
          commandPreview: "git status -sb && git diff --stat",
          options: [
            { optionId: "allow_once", name: "Allow Once", kind: "allow_once" },
            { optionId: "reject_once", name: "Reject", kind: "reject_once" },
          ],
        },
      },
    ],
    plan: [
      { content: "Verify WS ticket auth tests", status: "completed" },
      { content: "Review working tree diff", status: "in_progress" },
    ],
    usage: {
      contextUsed: 18400,
      contextSize: 128000,
      lastTurnUsage: { inputTokens: 820, outputTokens: 194, totalTokens: 1014 },
    },
    loading: false,
  };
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

  // C2C Desktop remote session state (realtime WebSocket)
  const [wsStatus, setWsStatus] = useState<HubSocketStatus>("disconnected");
  const [activeRemoteRef, setActiveRemoteRef] = useState<RemoteSessionRef | null>(null);
  const [remoteSessionsByKey, setRemoteSessionsByKey] = useState<
    Record<string, RemoteSessionState>
  >({});
  const [creatingRemoteNodeId, setCreatingRemoteNodeId] = useState<string | null>(null);
  const [decidingApprovalIds, setDecidingApprovalIds] = useState<Set<string>>(() => new Set());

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
  const demoRemoteAbortRef = useRef<AbortController | null>(null);
  const hubSocketRef = useRef<HubSocket | null>(null);
  const activeRemoteRefCurrent = useRef<RemoteSessionRef | null>(null);
  const remoteSessionsRef = useRef<Record<string, RemoteSessionState>>({});
  const nodesRef = useRef<HubNodeInfo[]>([]);
  const composerRef = useRef<HTMLTextAreaElement | null>(null);
  const transcriptEndRef = useRef<HTMLDivElement | null>(null);

  activeRemoteRefCurrent.current = activeRemoteRef;
  remoteSessionsRef.current = remoteSessionsByKey;
  nodesRef.current = nodes;

  const messages = MESSAGES[locale];

  const client = useMemo(() => {
    if (!connection || connection.demoMode) return null;
    return new PolyglotClient(connection.hubUrl, connection.token);
  }, [connection]);

  const activeSession = useMemo(
    () => (activeRemoteRef ? null : sessions.find((s) => s.id === activeSessionId) ?? null),
    [sessions, activeSessionId, activeRemoteRef],
  );

  const activeRemoteSession = useMemo(() => {
    if (!activeRemoteRef) return null;
    const key = remoteSessionKey(activeRemoteRef.nodeId, activeRemoteRef.sessionId);
    return (
      remoteSessionsByKey[key] ??
      createInitialRemoteSessionState(activeRemoteRef.nodeId, activeRemoteRef.sessionId)
    );
  }, [activeRemoteRef, remoteSessionsByKey]);

  const activeRemoteNode = useMemo(() => {
    if (!activeRemoteRef) return null;
    return nodes.find((n) => n.nodeId === activeRemoteRef.nodeId) ?? null;
  }, [activeRemoteRef, nodes]);

  const isRemoteBusy = useMemo(() => {
    if (!activeRemoteSession) return false;
    const st = activeRemoteSession.header.status;
    if (st === "running" || st === "connecting") return true;
    return activeRemoteSession.entries.some(
      (e) => e.type === "assistant_message" && e.isStreaming,
    );
  }, [activeRemoteSession]);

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
        client.listCloudSessions().catch((err) => {
          if (isOptionalCloudRouteError(err)) {
            return { sessions: [] as CloudSessionRecord[], providers: [] as string[] };
          }
          throw err;
        }),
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

  // One-shot initial Hub state hydration (zero 15s HTTP polling)
  useEffect(() => {
    void refreshHubState();
  }, [refreshHubState]);

  // Realtime Hub WebSocket lifecycle (presence, inventory, snapshots, deltas, approvals)
  useEffect(() => {
    if (!client || !connection || connection.demoMode) {
      hubSocketRef.current?.close();
      hubSocketRef.current = null;
      setWsStatus("disconnected");
      return;
    }

    const socket = new HubSocket(client, {
      onStatusChange: (status) => {
        setWsStatus(status);
      },
      onAuthError: () => {
        setErrorBanner("Session token expired or revoked. Please reconnect.");
      },
      onError: (_code, message) => {
        setErrorBanner(message);
      },
      onNodePresence: (incomingNodes) => {
        setNodes((prev) => mergeNodePresence(prev, incomingNodes));
      },
      onNodeInventory: (inventory) => {
        setNodes((prev) => applyNodeInventory(prev, inventory));
      },
      onSessionSnapshot: (nodeId, snapshot) => {
        const sessionId = snapshot.header?.id;
        if (!sessionId) return;
        const key = remoteSessionKey(nodeId, sessionId);
        setRemoteSessionsByKey((prev) => ({
          ...prev,
          [key]: applySessionSnapshot(prev[key], nodeId, snapshot),
        }));
        if (snapshot.header) {
          setNodes((prev) => upsertNodeSessionHeader(prev, nodeId, snapshot.header));
        }
      },
      onSessionDelta: (nodeId, delta) => {
        const key = remoteSessionKey(nodeId, delta.sessionId);
        setRemoteSessionsByKey((prev) => {
          const base =
            prev[key] ?? createInitialRemoteSessionState(nodeId, delta.sessionId);
          return {
            ...prev,
            [key]: applySessionDelta(base, delta),
          };
        });

        const statusOp = delta.ops?.find(
          (op) =>
            op.op === "status_update" ||
            op.op === "title_update" ||
            op.op === "session_meta_update",
        );
        if (statusOp) {
          setNodes((prev) =>
            upsertNodeSessionHeader(prev, nodeId, {
              id: delta.sessionId,
              nodeId,
              ...(statusOp.status ? { status: statusOp.status } : {}),
              ...(statusOp.activityState ? { activityState: statusOp.activityState } : {}),
              ...(typeof statusOp.title === "string" && statusOp.title.trim()
                ? { title: statusOp.title.trim() }
                : {}),
            }),
          );
        }
      },
      onApprovalRequested: (approval) => {
        const nodeId = approval.nodeId || activeRemoteRefCurrent.current?.nodeId || "";
        if (!nodeId || !approval.sessionId) return;
        const normalized: RemoteApprovalRequest = { ...approval, nodeId };
        const key = remoteSessionKey(nodeId, approval.sessionId);
        setRemoteSessionsByKey((prev) => {
          const base =
            prev[key] ?? createInitialRemoteSessionState(nodeId, approval.sessionId);
          return {
            ...prev,
            [key]: applyApprovalRequested(base, normalized),
          };
        });
        setNodes((prev) =>
          upsertNodeSessionHeader(prev, nodeId, {
            id: approval.sessionId,
            nodeId,
            status: "needs_permission",
            hasPendingPermission: approval.kind === "permission",
            hasPendingQuestion: approval.kind === "question",
          }),
        );
      },
      onApprovalResolved: (resolved) => {
        setDecidingApprovalIds((prev) => {
          if (!prev.has(resolved.approvalId)) return prev;
          const next = new Set(prev);
          next.delete(resolved.approvalId);
          return next;
        });
        const affectedTargets: Array<{ nodeId: string; sessionId: string }> = [];
        const snapshotMap = remoteSessionsRef.current;
        const explicitKey =
          resolved.nodeId && resolved.sessionId
            ? remoteSessionKey(resolved.nodeId, resolved.sessionId)
            : null;
        if (explicitKey && snapshotMap[explicitKey]) {
          const remaining = snapshotMap[explicitKey].pendingApprovals.filter(
            (a) => a.approvalId !== resolved.approvalId,
          );
          if (remaining.length === 0) {
            affectedTargets.push({
              nodeId: snapshotMap[explicitKey].nodeId,
              sessionId: snapshotMap[explicitKey].sessionId,
            });
          }
        } else {
          for (const st of Object.values(snapshotMap)) {
            if (st.pendingApprovals.some((a) => a.approvalId === resolved.approvalId)) {
              const remaining = st.pendingApprovals.filter(
                (a) => a.approvalId !== resolved.approvalId,
              );
              if (remaining.length === 0) {
                affectedTargets.push({ nodeId: st.nodeId, sessionId: st.sessionId });
              }
            }
          }
        }

        setRemoteSessionsByKey((prev) => {
          let mutated = false;
          const next: Record<string, RemoteSessionState> = { ...prev };
          if (explicitKey && next[explicitKey]) {
            next[explicitKey] = applyApprovalResolved(next[explicitKey], resolved.approvalId);
            mutated = true;
          } else {
            for (const [k, st] of Object.entries(next)) {
              if (st.pendingApprovals.some((a) => a.approvalId === resolved.approvalId)) {
                next[k] = applyApprovalResolved(st, resolved.approvalId);
                mutated = true;
              }
            }
          }
          return mutated ? next : prev;
        });

        if (affectedTargets.length > 0) {
          setNodes((prevNodes) => {
            let updatedNodes = prevNodes;
            for (const t of affectedTargets) {
              updatedNodes = upsertNodeSessionHeader(updatedNodes, t.nodeId, {
                id: t.sessionId,
                nodeId: t.nodeId,
                status: "running",
                hasPendingPermission: false,
                hasPendingQuestion: false,
              });
            }
            return updatedNodes;
          });
        }
      },
    });

    hubSocketRef.current = socket;
    socket.connect();

    // If a remote session was already selected before reconnect, subscribe it now.
    const currentRef = activeRemoteRefCurrent.current;
    if (currentRef) {
      const existing =
        remoteSessionsRef.current[remoteSessionKey(currentRef.nodeId, currentRef.sessionId)];
      socket.subscribeSession(currentRef.nodeId, currentRef.sessionId, existing?.seq);
    }

    return () => {
      socket.close();
      if (hubSocketRef.current === socket) {
        hubSocketRef.current = null;
      }
      setWsStatus("disconnected");
    };
  }, [client, connection]);

  // Auto-scroll transcript as cloud SSE tokens or remote C2C deltas arrive
  useEffect(() => {
    if (typeof transcriptEndRef.current?.scrollIntoView === "function") {
      transcriptEndRef.current.scrollIntoView({ behavior: "smooth", block: "end" });
    }
  }, [
    activeSession?.transcript?.length,
    streamingDraft,
    activeRemoteSession?.entries.length,
    activeRemoteSession?.seq,
    activeRemoteSession?.pendingApprovals.length,
  ]);

  const detachActiveRemoteSubscription = useCallback(() => {
    const prevRef = activeRemoteRefCurrent.current;
    if (prevRef) {
      hubSocketRef.current?.unsubscribeSession(prevRef.nodeId, prevRef.sessionId);
    }
    demoRemoteAbortRef.current?.abort();
    demoRemoteAbortRef.current = null;
  }, []);

  const handleSelectRemoteSession = useCallback(
    (nodeId: string, sessionId: string) => {
      const prevRef = activeRemoteRefCurrent.current;
      if (prevRef && (prevRef.nodeId !== nodeId || prevRef.sessionId !== sessionId)) {
        hubSocketRef.current?.unsubscribeSession(prevRef.nodeId, prevRef.sessionId);
        demoRemoteAbortRef.current?.abort();
        demoRemoteAbortRef.current = null;
      }

      setActivePage("workbench");
      setActiveSessionId(null);
      setActiveRemoteRef({ nodeId, sessionId });
      setErrorBanner(null);

      const key = remoteSessionKey(nodeId, sessionId);
      const seedHeader = nodesRef.current
        .find((n) => n.nodeId === nodeId)
        ?.sessions?.find((s) => s.id === sessionId);

      if (connection?.demoMode) {
        setRemoteSessionsByKey((prev) =>
          prev[key]
            ? prev
            : {
                ...prev,
                [key]: buildDemoRemoteSessionState(nodeId, sessionId, seedHeader),
              },
        );
        return;
      }

      const existing = remoteSessionsRef.current[key];
      if (!existing) {
        setRemoteSessionsByKey((prev) => ({
          ...prev,
          [key]: createInitialRemoteSessionState(nodeId, sessionId, seedHeader),
        }));
      }
      hubSocketRef.current?.subscribeSession(nodeId, sessionId, existing?.seq);
    },
    [connection?.demoMode],
  );

  const handleCreateRemoteSession = useCallback(
    async (nodeId: string, input: CreateRemoteSessionFormInput) => {
      if (!connection) return;
      setErrorBanner(null);
      setCreatingRemoteNodeId(nodeId);
      try {
        if (connection.demoMode) {
          const sessionId = `sess_demo_${Date.now()}`;
          const createdHeader: RemoteSessionHeader = {
            id: sessionId,
            nodeId,
            title: input.title || "New Desktop Session",
            projectId: input.projectId,
            workspacePath: input.workspacePath || "/workspace/polyglot-server",
            worktreeBranch: "main",
            agentId: input.agentId || "codex",
            status: "idle",
            entryCount: 0,
          };
          setNodes((prev) => upsertNodeSessionHeader(prev, nodeId, createdHeader));
          const key = remoteSessionKey(nodeId, sessionId);
          setRemoteSessionsByKey((prev) => ({
            ...prev,
            [key]: buildDemoRemoteSessionState(nodeId, sessionId, createdHeader),
          }));
          handleSelectRemoteSession(nodeId, sessionId);
          return;
        }

        const socket = hubSocketRef.current;
        if (!socket) {
          throw new Error("Hub WebSocket is not connected.");
        }
        const created = await socket.createSession({
          nodeId,
          projectId: input.projectId,
          workspacePath: input.workspacePath,
          agentId: input.agentId,
          title: input.title,
          select: false,
        });
        const header: RemoteSessionHeader = created.session ?? {
          id: created.sessionId,
          nodeId,
          title: input.title || created.sessionId,
          projectId: input.projectId,
          workspacePath: input.workspacePath,
          agentId: input.agentId,
          status: "idle",
        };
        setNodes((prev) => upsertNodeSessionHeader(prev, nodeId, header));
        handleSelectRemoteSession(nodeId, created.sessionId);
      } catch (err) {
        setErrorBanner(
          err instanceof Error ? err.message : "Failed to create remote session",
        );
      } finally {
        setCreatingRemoteNodeId(null);
      }
    },
    [connection, handleSelectRemoteSession],
  );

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
    demoRemoteAbortRef.current?.abort();
    hubSocketRef.current?.close();
    hubSocketRef.current = null;
    setWsStatus("disconnected");
    setConnection(null);
    setSessions([]);
    setActiveSessionId(null);
    setActiveRemoteRef(null);
    setRemoteSessionsByKey({});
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
    detachActiveRemoteSubscription();
    setActivePage("workbench");
    setActiveSessionId(null);
    setActiveRemoteRef(null);
    setErrorBanner(null);
    window.setTimeout(() => composerRef.current?.focus(), 0);
  }, [detachActiveRemoteSubscription]);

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
    if (activeRemoteRef) {
      if (connection?.demoMode) {
        demoRemoteAbortRef.current?.abort();
        demoRemoteAbortRef.current = null;
        const key = remoteSessionKey(activeRemoteRef.nodeId, activeRemoteRef.sessionId);
        setRemoteSessionsByKey((prev) => {
          const cur = prev[key];
          if (!cur) return prev;
          return {
            ...prev,
            [key]: applySessionDelta(cur, {
              nodeId: activeRemoteRef.nodeId,
              sessionId: activeRemoteRef.sessionId,
              seq: cur.seq + 1,
              ops: [{ op: "status_update", status: "idle", activityState: "idle" }],
            }),
          };
        });
        return;
      }
      try {
        hubSocketRef.current?.cancelPrompt(
          activeRemoteRef.nodeId,
          activeRemoteRef.sessionId,
        );
      } catch (err) {
        setErrorBanner(err instanceof Error ? err.message : "Failed to cancel remote turn");
      }
      return;
    }

    abortRef.current?.abort();
    abortRef.current = null;
    setStreamingSessionId(null);
    setStreamingDraft("");
  }

  async function runDemoRemoteTurn(nodeId: string, sessionId: string, prompt: string) {
    const key = remoteSessionKey(nodeId, sessionId);
    const ts = new Date().toISOString();
    const turnTag = Date.now().toString(36);
    const userId = `demo_u_${turnTag}`;
    const thoughtId = `demo_th_${turnTag}`;
    const msgId = `demo_a_${turnTag}`;

    const applyDemoOps = (ops: Parameters<typeof applySessionDelta>[1]["ops"]) => {
      setRemoteSessionsByKey((prev) => {
        const cur = prev[key] ?? buildDemoRemoteSessionState(nodeId, sessionId);
        return {
          ...prev,
          [key]: applySessionDelta(cur, {
            nodeId,
            sessionId,
            seq: cur.seq + 1,
            ops,
          }),
        };
      });
    };

    applyDemoOps([
      {
        op: "entry_append",
        entry: { type: "user_prompt", id: userId, timestamp: ts, text: prompt },
      },
      { op: "status_update", status: "running", activityState: "thinking" },
      {
        op: "entry_append",
        entry: {
          type: "thought",
          id: thoughtId,
          timestamp: ts,
          startedAt: ts,
          text: "Routing prompt to local Desktop ACP runtime over C2C relay…",
        },
      },
    ]);

    const ac = new AbortController();
    demoRemoteAbortRef.current = ac;

    await new Promise((r) => window.setTimeout(r, 80));
    if (ac.signal.aborted) return;

    applyDemoOps([
      { op: "entry_finalize", entryId: thoughtId, completedAt: new Date().toISOString() },
      {
        op: "entry_append",
        entry: {
          type: "assistant_message",
          id: msgId,
          timestamp: new Date().toISOString(),
          agentId: "codex",
          modelLabel: "gpt-5-codex",
          isStreaming: true,
          text: "",
        },
      },
    ]);

    const reply =
      locale === "zh"
        ? `已在 **Home Desktop (C2C)** 节点执行远程指令：\n\n> ${prompt}\n\n所有增量均通过 \`session.delta\` 实时流回浏览器工作台。`
        : `Executed remotely on **Home Desktop (C2C)**:\n\n> ${prompt}\n\nDeltas stream in realtime via \`session.delta\`.`;

    const step = 20;
    for (let i = 0; i < reply.length; i += step) {
      if (ac.signal.aborted) break;
      applyDemoOps([
        {
          op: "text_append",
          entryId: msgId,
          field: "text",
          delta: reply.slice(i, i + step),
          isStreaming: true,
        },
      ]);
      await new Promise((r) => window.setTimeout(r, 12));
    }

    applyDemoOps([
      { op: "entry_finalize", entryId: msgId, isStreaming: false, turnDurationMs: 420 },
      { op: "status_update", status: "idle", activityState: "idle" },
    ]);
    demoRemoteAbortRef.current = null;
  }

  async function handleSubmitRemotePrompt() {
    const prompt = composerText.trim();
    if (!prompt || !connection || !activeRemoteRef || isRemoteBusy) return;
    setErrorBanner(null);
    setComposerText("");

    if (connection.demoMode) {
      await runDemoRemoteTurn(activeRemoteRef.nodeId, activeRemoteRef.sessionId, prompt);
      return;
    }

    try {
      const socket = hubSocketRef.current;
      if (!socket) {
        throw new Error("Hub WebSocket is not connected.");
      }
      socket.sendPrompt({
        nodeId: activeRemoteRef.nodeId,
        sessionId: activeRemoteRef.sessionId,
        prompt,
        senderDeviceName: me?.device?.name || "Polyglot Web",
      });
    } catch (err) {
      setComposerText(prompt);
      setErrorBanner(err instanceof Error ? err.message : "Failed to send remote prompt");
    }
  }

  function handleDecideApproval(
    approval: RemoteApprovalRequest,
    outcome: ApprovalOutcome,
  ) {
    const nodeId = approval.nodeId || activeRemoteRef?.nodeId;
    if (!nodeId || !connection) return;
    setErrorBanner(null);

    if (connection.demoMode) {
      const key = remoteSessionKey(nodeId, approval.sessionId);
      setRemoteSessionsByKey((prev) => {
        const cur = prev[key];
        if (!cur) return prev;
        let next = applyApprovalResolved(cur, approval.approvalId);
        const approved =
          outcome.kind === "permission_selected" &&
          !outcome.optionId.startsWith("reject");
        next = applySessionDelta(next, {
          nodeId,
          sessionId: approval.sessionId,
          seq: next.seq + 1,
          ops: [
            ...(approved
              ? [
                  {
                    op: "entry_append",
                    entry: {
                      type: "local_shell" as const,
                      id: `demo_sh_appr_${Date.now()}`,
                      timestamp: new Date().toISOString(),
                      command: approval.permission?.commandPreview || "git status -sb",
                      workingDirectory: "/workspace/polyglot-server",
                      stdout: "## main...origin/main\n 0 files changed",
                      exitCode: 0,
                      isRunning: false,
                      durationMs: 42,
                    },
                  },
                ]
              : []),
            { op: "status_update", status: "idle", activityState: "idle" },
          ],
        });
        return { ...prev, [key]: next };
      });
      setNodes((prev) =>
        prev.map((n) =>
          n.nodeId === nodeId
            ? {
                ...n,
                pendingApprovalCount: Math.max(0, (n.pendingApprovalCount ?? 1) - 1),
                sessions: (n.sessions ?? []).map((s) =>
                  s.id === approval.sessionId
                    ? { ...s, status: "idle", hasPendingPermission: false }
                    : s,
                ),
              }
            : n,
        ),
      );
      return;
    }

    setDecidingApprovalIds((prev) => {
      const next = new Set(prev);
      next.add(approval.approvalId);
      return next;
    });

    try {
      const socket = hubSocketRef.current;
      if (!socket) {
        throw new Error("Hub WebSocket is not connected.");
      }
      socket.decideApproval({
        approvalId: approval.approvalId,
        nodeId,
        sessionId: approval.sessionId,
        outcome,
      });
    } catch (err) {
      setDecidingApprovalIds((prev) => {
        const next = new Set(prev);
        next.delete(approval.approvalId);
        return next;
      });
      setErrorBanner(
        err instanceof Error ? err.message : "Failed to submit approval decision",
      );
    }
  }

  async function handleSubmitPrompt() {
    if (activeRemoteRef) {
      await handleSubmitRemotePrompt();
      return;
    }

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
    const remoteCmds: PaletteCommand[] = nodes.flatMap((node) =>
      (node.sessions ?? []).map((sess) => ({
        id: `remote-${node.nodeId}-${sess.id}`,
        label: `${node.name || node.nodeId} · ${sess.customTitle || sess.title || sess.id}`,
        hint: "c2c",
        run: () => handleSelectRemoteSession(node.nodeId, sess.id),
      })),
    );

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
          detachActiveRemoteSubscription();
          setActiveRemoteRef(null);
          setActivePage("workbench");
          setActiveSessionId(s.id);
        },
      })),
      ...remoteCmds,
    ];
    return base;
  }, [
    detachActiveRemoteSubscription,
    handleNewSession,
    handleSelectRemoteSession,
    messages,
    nodes,
    resolvedTheme,
    sessions,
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

  const activeTelemetry = activeSession
    ? telemetryBySession[activeSession.id] ?? null
    : null;

  const topbarTitle =
    activePage === "workbench"
      ? activeRemoteSession
        ? activeRemoteSession.header.customTitle ||
          activeRemoteSession.header.title ||
          activeRemoteSession.sessionId
        : activeSession?.title ?? messages.appName
      : activePage === "admin"
        ? messages.adminConsole
        : messages.settings;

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
            <span className="topbar-title">{topbarTitle}</span>
            {activePage === "workbench" && activeRemoteSession && (
              <>
                <span className="pill accent mono">c2c</span>
                <span className="pill mono">
                  {activeRemoteNode?.name || activeRemoteSession.nodeId}
                </span>
              </>
            )}
            {activePage === "workbench" && !activeRemoteSession && activeSession && (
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
                <span className="pill mono">
                  {activeSession.model ?? activeSession.providerId}
                </span>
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
          activeRemoteRef={activeRemoteRef}
          nodes={nodes}
          creatingRemoteNodeId={creatingRemoteNodeId}
          messages={messages}
          onSelectPage={(page) => setActivePage(page)}
          onNewSession={handleNewSession}
          onSelectSession={(id) => {
            detachActiveRemoteSubscription();
            setActiveRemoteRef(null);
            setActivePage("workbench");
            setActiveSessionId(id);
            const found = sessions.find((s) => s.id === id);
            if (found) {
              setProviderId(found.providerId);
              if (found.model) setModel(found.model);
              setEnableGoogleSearch(found.enableGoogleSearch);
            }
          }}
          onSelectRemoteSession={handleSelectRemoteSession}
          onCreateRemoteSession={handleCreateRemoteSession}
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
            (activeRemoteSession ? (
              <>
                <div className="transcript-scroll">
                  <div className="transcript-column">
                    <RemoteTranscriptView
                      session={activeRemoteSession}
                      node={activeRemoteNode}
                      wsStatus={wsStatus}
                      demoMode={connection.demoMode}
                      decidingApprovalIds={decidingApprovalIds}
                      messages={messages}
                      onDecideApproval={handleDecideApproval}
                    />
                    <div ref={transcriptEndRef} />
                  </div>
                </div>

                <div className="composer-dock">
                  <Composer
                    value={composerText}
                    onChange={setComposerText}
                    onSubmit={() => void handleSubmitPrompt()}
                    onStop={handleStop}
                    busy={isRemoteBusy}
                    providerId={providerId}
                    model={model}
                    modePreference={modePreference}
                    enableGoogleSearch={enableGoogleSearch}
                    onSelectProvider={handleSelectProvider}
                    onSelectModel={setModel}
                    onSelectMode={setModePreference}
                    onToggleGoogleSearch={() => setEnableGoogleSearch((v) => !v)}
                    remoteContext={{
                      nodeName: activeRemoteNode?.name || activeRemoteSession.nodeId,
                      agentId: activeRemoteSession.header.agentId,
                      offline: !connection.demoMode && !activeRemoteNode,
                    }}
                    textareaRef={composerRef}
                    messages={messages}
                  />
                </div>
              </>
            ) : activeSession ? (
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
                  {!connection.demoMode && (
                    <>
                      <span>·</span>
                      <span
                        className={`ws-link-label ${wsStatus === "connected" ? "ok" : ""}`}
                      >
                        {wsStatus === "connected"
                          ? messages.wsLive
                          : wsStatus === "reconnecting"
                            ? messages.wsReconnecting
                            : messages.wsOffline}
                      </span>
                    </>
                  )}
                  <span>·</span>
                  <span>{health?.storageDriver ?? "sqlite"}</span>
                  <span>·</span>
                  <span>
                    {health?.vaultConfigured
                      ? messages.vaultActive
                      : messages.vaultUnconfigured}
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
            remoteSession={activeRemoteSession}
            remoteNode={activeRemoteNode}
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
