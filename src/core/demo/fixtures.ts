import type {
  HealthResponse,
  HubNodeInfo,
  MeResponse,
  RemoteConfigOption,
  RemoteFileReadResult,
  RemoteSessionHeader,
  RemoteSessionState,
} from "../api/types";

export function buildDemoConfigOptions(agentId = "codex"): RemoteConfigOption[] {
  if (agentId === "antigravity" || agentId === "agy") {
    return [
      {
        id: "model",
        name: "Model",
        category: "model",
        currentValue: "gemini-4-hydrogen",
        options: [
          {
            value: "gemini-4-hydrogen",
            name: "Gemini 4 Hydrogen",
            description: "Flagship coding & reasoning",
          },
          {
            value: "gemini-4-neon",
            name: "Gemini 4 Neon",
            description: "Fast balanced iteration",
          },
        ],
      },
      {
        id: "thought_level",
        name: "Reasoning Effort",
        category: "thought_level",
        currentValue: "high",
        options: [
          { value: "low", name: "Low", description: "Fastest responses for simple tasks" },
          { value: "medium", name: "Medium", description: "Balanced reasoning & speed" },
          { value: "high", name: "High", description: "Thorough reasoning and quality" },
        ],
      },
      {
        id: "speed",
        name: "Fast mode",
        category: "speed",
        currentValue: "off",
        options: [
          { value: "off", name: "Off" },
          { value: "fast", name: "Fast" },
        ],
      },
      {
        id: "mode",
        name: "Mode",
        category: "mode",
        currentValue: "default",
        options: [
          { value: "default", name: "Ask before edits", description: "Confirm file writes and commands" },
          { value: "auto_edit", name: "Accept edits", description: "Auto-approve workspace edits" },
          { value: "plan", name: "Plan only", description: "Read-only exploration & planning" },
        ],
      },
      {
        id: "collaboration_mode",
        name: "Collaboration",
        category: "collaboration_mode",
        currentValue: "default",
        options: [
          { value: "default", name: "Default" },
          { value: "plan", name: "Plan" },
        ],
      },
    ];
  }

  return [
    {
      id: "model",
      name: "Model",
      category: "model",
      currentValue: "gpt-5-codex",
      options: [
        {
          value: "gpt-5-codex",
          name: "gpt-5-codex",
          description: "High-precision agentic engineering",
        },
        {
          value: "gpt-5-mini",
          name: "gpt-5-mini",
          description: "Fast lightweight edits",
        },
      ],
    },
    {
      id: "reasoning_effort",
      name: "Reasoning Effort",
      category: "thought_level",
      currentValue: "high",
      options: [
        { value: "low", name: "Low", description: "Fastest responses for quick tasks" },
        { value: "medium", name: "Medium", description: "Strong quality with faster turnaround" },
        { value: "high", name: "High", description: "Thorough reasoning and quality. Recommended." },
        { value: "xhigh", name: "Extra High", description: "Maximum reasoning for the hardest tasks" },
      ],
    },
    {
      id: "speed",
      name: "Fast mode",
      category: "speed",
      currentValue: "off",
      options: [
        { value: "off", name: "Off" },
        { value: "fast", name: "Fast" },
      ],
    },
    {
      id: "mode",
      name: "Mode",
      category: "mode",
      currentValue: "default",
      options: [
        { value: "default", name: "Ask Approval", description: "Confirm commands before running" },
        { value: "full_auto", name: "Accept edits", description: "Autonomous edits inside workspace" },
        { value: "read_only", name: "Read Only", description: "Inspect files without mutating disk" },
      ],
    },
    {
      id: "collaboration_mode",
      name: "Collaboration",
      category: "collaboration_mode",
      currentValue: "default",
      options: [
        { value: "default", name: "Default" },
        { value: "plan", name: "Plan" },
      ],
    },
  ];
}

export function buildDemoRemoteFileReadResult(
  path: string,
  workspacePath = "/workspace/polyglot-server",
): RemoteFileReadResult {
  const clean = path.replaceAll("\\", "/").trim();
  const resolved = clean.startsWith("/") ? clean : `${workspacePath.replace(/\/+$/, "")}/${clean}`;
  if (clean.endsWith(".md") || clean.endsWith(".markdown")) {
    return {
      path,
      resolvedPath: resolved,
      exists: true,
      isBinary: false,
      mimeType: "text/markdown",
      byteSize: 420,
      text: `# ${clean.split("/").pop() || "README.md"}\n\nRemote Markdown preview streamed over **Hub Protocol v1** (\`node.file.read\`).\n\n- Zero local checkout required\n- Supports code, Markdown, and inline images\n`,
    };
  }
  return {
    path,
    resolvedPath: resolved,
    exists: true,
    isBinary: false,
    mimeType: clean.endsWith(".go") ? "text/x-go" : "text/plain",
    byteSize: 642,
    text: `package auth

import (
\t"crypto/rand"
\t"encoding/hex"
\t"time"
)

// IssueWSTicket mints a single-use short-lived WebSocket upgrade ticket.
func (s *Store) IssueWSTicket(deviceID string) (WSTicket, error) {
\tvar buf [16]byte
\tif _, err := rand.Read(buf[:]); err != nil {
\t\treturn WSTicket{}, err
\t}
\tticket := "pgtkt_" + hex.EncodeToString(buf[:])
\texpiresAt := time.Now().UTC().Add(30 * time.Second)
\ts.mu.Lock()
\ts.wsTickets[ticket] = wsTicketEntry{DeviceID: deviceID, ExpiresAt: expiresAt}
\ts.mu.Unlock()
\treturn WSTicket{Ticket: ticket, ExpiresAt: expiresAt, TTLSeconds: 30}, nil
}
`,
  };
}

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
          projectId: "proj_demo_server",
          title: "Verify Hub WS ticket auth",
          workspacePath: "/workspace/polyglot-server",
          worktreeBranch: "main",
          agentId: "codex",
          status: "needs_permission",
          hasPendingPermission: true,
          currentModelLabel: "gpt-5-codex",
          entryCount: 4,
          updatedAt: new Date(Date.now() - 180_000).toISOString(),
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
      configOptions: buildDemoConfigOptions(seedHeader?.agentId || "codex"),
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
      currentModelId: "gpt-5-codex",
      currentModelLabel: "gpt-5-codex",
      currentThoughtLevelLabel: "High",
      currentModeId: "default",
      status: "needs_permission",
      hasPendingPermission: true,
    },
    seq: 4,
    configOptions: buildDemoConfigOptions("codex"),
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
