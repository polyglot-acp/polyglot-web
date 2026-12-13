import type {
  HealthResponse,
  HubNodeInfo,
  MeResponse,
  RemoteSessionHeader,
  RemoteSessionState,
} from "../api/types";

export function buildDemoMe(): MeResponse {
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

export function buildDemoHealth(): HealthResponse {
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
      persistent: true,
    },
  };
}

export function buildDemoNodes(): HubNodeInfo[] {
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

export function buildDemoRemoteSessionState(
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
        output:
          "IssueWSTicket mints 30s single-use pgtkt_* tickets consumed by RequireBearerOrWorker.",
      },
      {
        type: "local_shell",
        id: "demo_sh1",
        timestamp: now,
        command: "go test ./internal/auth/... ./internal/hub/...",
        workingDirectory: "/workspace/polyglot-server",
        stdout:
          "ok  \tgithub.com/polyglot-acp/polyglot-server/internal/auth\t0.142s\nok  \tgithub.com/polyglot-acp/polyglot-server/internal/hub\t0.218s",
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
