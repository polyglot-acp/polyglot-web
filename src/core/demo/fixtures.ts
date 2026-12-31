import { utf8ByteLength } from "../api/catalogProtocol";
import type {
  DetailPageCursor,
  DetailTarget,
  HealthResponse,
  HubNodeInfo,
  MeResponse,
  NodeSkillsListResult,
  RemoteConfigOption,
  RemoteFileReadResult,
  RemoteSessionHeader,
  RemoteSessionState,
  SessionEntryDetailResult,
  ShellCompletionItem,
  ShellCompletionResult,
  ShellHighlightResult,
  ShellHighlightSpan,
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
  if (clean.toLowerCase().includes("missing")) {
    return {
      path,
      resolvedPath: resolved,
      exists: false,
      isBinary: /\.(?:png|jpe?g|gif|webp)$/i.test(clean),
      mimeType: clean.endsWith(".jpg") || clean.endsWith(".jpeg") ? "image/jpeg" : "image/png",
      error: `File not found on remote node: ${resolved}`,
    };
  }
  if (/\.(?:svg|png|jpe?g|webp)$/i.test(clean)) {
    const label = clean.split("/").pop() || "diagram.svg";
    const svgText = `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="320" viewBox="0 0 640 320">
  <defs>
    <linearGradient id="bg" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#111521"/>
      <stop offset="100%" stop-color="#1b2235"/>
    </linearGradient>
    <linearGradient id="accent" x1="0%" y1="0%" x2="100%" y2="0%">
      <stop offset="0%" stop-color="#ec6b36"/>
      <stop offset="100%" stop-color="#f59e0b"/>
    </linearGradient>
  </defs>
  <rect width="640" height="320" rx="14" fill="url(#bg)"/>
  <g opacity="0.22" stroke="#94a3b8" stroke-width="1">
    <line x1="36" y1="68" x2="604" y2="68"/>
    <line x1="36" y1="264" x2="604" y2="264"/>
  </g>
  <text x="40" y="46" fill="#e2e8f0" font-family="ui-monospace, monospace" font-size="13" font-weight="600">HUB PROTOCOL V1 · WS TICKET HANDSHAKE</text>
  <rect x="44" y="110" width="144" height="84" rx="10" fill="#182032" stroke="#334155"/>
  <text x="116" y="148" text-anchor="middle" fill="#f8fafc" font-family="system-ui, sans-serif" font-size="13" font-weight="600">Web Client</text>
  <text x="116" y="170" text-anchor="middle" fill="#94a3b8" font-family="ui-monospace, monospace" font-size="11">POST /v1/ws-ticket</text>
  <rect x="248" y="110" width="144" height="84" rx="10" fill="#182032" stroke="url(#accent)" stroke-width="1.5"/>
  <text x="320" y="148" text-anchor="middle" fill="#f8fafc" font-family="system-ui, sans-serif" font-size="13" font-weight="600">Polyglot Hub</text>
  <text x="320" y="170" text-anchor="middle" fill="#fb923c" font-family="ui-monospace, monospace" font-size="11">30s single-use</text>
  <rect x="452" y="110" width="144" height="84" rx="10" fill="#182032" stroke="#334155"/>
  <text x="524" y="148" text-anchor="middle" fill="#f8fafc" font-family="system-ui, sans-serif" font-size="13" font-weight="600">Desktop Node</text>
  <text x="524" y="170" text-anchor="middle" fill="#34d399" font-family="ui-monospace, monospace" font-size="11">node.file.read</text>
  <path d="M188 152 H244" stroke="#ec6b36" stroke-width="2" fill="none"/>
  <polygon points="244,147 252,152 244,157" fill="#ec6b36"/>
  <path d="M392 152 H448" stroke="#34d399" stroke-width="2" fill="none"/>
  <polygon points="448,147 456,152 448,157" fill="#34d399"/>
  <text x="40" y="290" fill="#64748b" font-family="ui-monospace, monospace" font-size="11">${label}</text>
</svg>`;
    return {
      path,
      resolvedPath: resolved,
      exists: true,
      isBinary: false,
      mimeType: "image/svg+xml",
      byteSize: svgText.length,
      text: svgText,
    };
  }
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
        {
          id: "codex",
          name: "Codex CLI",
          providerKind: "codex",
          installed: true,
          version: "0.42.0",
          tierLabel: "ChatGPT Plus",
          configOptions: buildDemoConfigOptions("codex"),
          modelConfigOptions: {
            "gpt-5-codex": buildDemoConfigOptions("codex").filter(
              (opt) => opt.category === "thought_level",
            ),
            "gpt-5-mini": [
              {
                id: "reasoning_effort",
                name: "Reasoning Effort",
                category: "thought_level",
                currentValue: "medium",
                options: [
                  { value: "low", name: "Low", description: "Fastest responses" },
                  { value: "medium", name: "Medium", description: "Balanced reasoning" },
                ],
              },
            ],
          },
          availableCommands: [
            { name: "review", description: "Review local git changes" },
            { name: "compact", description: "Compact conversation context" },
          ],
        },
        {
          id: "antigravity",
          name: "Antigravity ACP",
          providerKind: "antigravity",
          installed: true,
          version: "1.5.30",
          tierLabel: "Google AI Ultra",
          configOptions: buildDemoConfigOptions("antigravity"),
          modelConfigOptions: {
            "gemini-4-hydrogen": buildDemoConfigOptions("antigravity").filter(
              (opt) => opt.category === "thought_level",
            ),
            "gemini-4-neon": [],
          },
          availableCommands: [
            { name: "plan", description: "Draft an implementation plan" },
            { name: "review", description: "Audit staged changes" },
          ],
        },
        {
          id: "grok",
          name: "Grok CLI",
          providerKind: "grok",
          installed: false,
        },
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
      queuedPrompts: [],
      isQueuePaused: false,
      queuePauseReason: null,
      steerPhase: "idle",
      steerBuffer: [],
      backgroundTasks: [],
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
      mainlineEpoch: 1,
      activeBranchCount: 1,
    },
    seq: 4,
    mainlineEpoch: 1,
    sideBranches: [
      {
        branchId: "demo-br-codex",
        anchorEntryId: "demo_u1",
        agentProfileId: "codex",
        status: "landed",
        mainlineEpoch: 1,
        title: "Concurrency & Race Check",
        summaryEntryId: "demo_a1_landed_codex",
        mergeGroupId: "demo-mg-1",
        returnPolicy: "direct",
        landedBy: "auto",
        turnStatus: "idle",
        tags: ["concurrency"],
        createdAt: earlier,
        updatedAt: now,
      },
      {
        branchId: "demo-br-agy-landed",
        anchorEntryId: "demo_u1",
        agentProfileId: "antigravity",
        status: "landed",
        mainlineEpoch: 1,
        title: "Ticket TTL & Replay Check",
        summaryEntryId: "demo_a1_landed_agy",
        mergeGroupId: "demo-mg-1",
        returnPolicy: "direct",
        landedBy: "auto",
        turnStatus: "idle",
        tags: ["auth"],
        createdAt: earlier,
        updatedAt: now,
      },
      {
        branchId: "demo-br-agy",
        anchorEntryId: "demo_u2",
        agentProfileId: "antigravity",
        status: "active",
        mainlineEpoch: 1,
        title: "Security & Replay Audit",
        returnPolicy: "manual",
        turnStatus: "idle",
        pinned: true,
        tags: ["security", "review"],
        createdAt: earlier,
        updatedAt: now,
      },
      {
        branchId: "demo-br-archived",
        anchorEntryId: "demo_u1",
        agentProfileId: "antigravity",
        status: "detached",
        mainlineEpoch: 0,
        detachedAtEpoch: 1,
        title: "Legacy Polling Fallback",
        createdAt: earlier,
        updatedAt: earlier,
      },
    ],
    branchHandles: [],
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
        durationMs: 4500,
        modelLabel: "gpt-5-codex",
        detailTag: "sha256:demo_th1",
        details: [{ kind: "thought", byteSize: 121, count: 1 }],
      },
      {
        type: "tool_call",
        id: "demo_tc1",
        timestamp: earlier,
        toolCallId: "call_read_ws",
        title: "Read internal/auth/ws_tickets.go",
        kind: "read",
        status: "completed",
        durationMs: 45,
        changedFiles: [
          {
            path: "internal/auth/ws_tickets.go",
            addedLines: 0,
            removedLines: 0,
            isDeleted: false,
          },
        ],
        detailTag: "sha256:demo_tc1",
        details: [{ kind: "tool_output", byteSize: 82, count: 1 }],
      },
      {
        type: "local_shell",
        id: "demo_sh1",
        timestamp: now,
        command: "go test ./internal/auth/... ./internal/hub/...",
        workingDirectory: "/workspace/polyglot-server",
        sharedWithAgent: true,
        contextDelivered: true,
        exitCode: 0,
        isRunning: false,
        durationMs: 360,
        detailTag: "sha256:demo_sh1",
        details: [{ kind: "shell_stdout", byteSize: 132, count: 1 }],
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
        text: "All `internal/auth` and `internal/hub` WebSocket ticket tests passed. Requesting permission to inspect the working tree diff before reporting final status.\n\n![Hub WS Ticket Handshake](docs/ws-ticket-flow.svg)",
      },
      {
        type: "thought",
        id: "demo_br_codex_th1",
        timestamp: earlier,
        startedAt: earlier,
        completedAt: now,
        durationMs: 920,
        agentId: "codex",
        modelLabel: "gpt-5-codex",
        branchId: "demo-br-codex",
        detailTag: "sha256:demo_br_codex_th1",
        details: [{ kind: "thought", byteSize: 97, count: 1 }],
      },
      {
        type: "assistant_message",
        id: "demo_br_codex_a1",
        timestamp: now,
        agentId: "codex",
        modelLabel: "gpt-5-codex",
        branchId: "demo-br-codex",
        isStreaming: false,
        turnDurationMs: 920,
        turnUsage: { inputTokens: 540, outputTokens: 120, totalTokens: 660 },
        text: "Verified `go test -race ./internal/auth/... ./internal/hub/...` with zero data races on ticket consumption and hub fan-out.",
      },
      {
        type: "thought",
        id: "demo_br_agy_landed_th1",
        timestamp: earlier,
        startedAt: earlier,
        completedAt: now,
        durationMs: 840,
        agentId: "antigravity",
        modelLabel: "gemini-4-hydrogen",
        branchId: "demo-br-agy-landed",
        detailTag: "sha256:demo_br_agy_landed_th1",
        details: [{ kind: "thought", byteSize: 90, count: 1 }],
      },
      {
        type: "assistant_message",
        id: "demo_br_agy_landed_a1",
        timestamp: now,
        agentId: "antigravity",
        modelLabel: "gemini-4-hydrogen",
        branchId: "demo-br-agy-landed",
        isStreaming: false,
        turnDurationMs: 840,
        turnUsage: { inputTokens: 480, outputTokens: 138, totalTokens: 618 },
        text: "Confirmed 30s TTL enforcement and immediate map deletion on first upgrade — replay attempts return HTTP 401.",
      },
      {
        type: "assistant_message",
        id: "demo_a1_landed_codex",
        timestamp: now,
        agentId: "codex",
        modelLabel: "gpt-5-codex",
        summaryOfBranchId: "demo-br-codex",
        mergeGroupId: "demo-mg-1",
        landedBy: "auto",
        isStreaming: false,
        turnDurationMs: 920,
        turnUsage: { inputTokens: 540, outputTokens: 120, totalTokens: 660 },
        text: "**Concurrency check landed**: `go test -race` confirmed zero races across WS ticket consumption and hub broadcast fan-out.",
      },
      {
        type: "assistant_message",
        id: "demo_a1_landed_agy",
        timestamp: now,
        agentId: "antigravity",
        modelLabel: "gemini-4-hydrogen",
        summaryOfBranchId: "demo-br-agy-landed",
        mergeGroupId: "demo-mg-1",
        landedBy: "auto",
        isStreaming: false,
        turnDurationMs: 840,
        turnUsage: { inputTokens: 480, outputTokens: 138, totalTokens: 618 },
        text: "**TTL & replay audit landed**: 30s single-use expiry and atomic delete verified under parallel upgrade attempts.",
      },
      {
        type: "user_prompt",
        id: "demo_u2",
        timestamp: now,
        text: "Audit concurrent ticket replay edge cases and propose a per-device cap patch.",
      },
      {
        type: "assistant_message",
        id: "demo_a2",
        timestamp: now,
        agentId: "codex",
        modelLabel: "gpt-5-codex",
        isStreaming: false,
        turnDurationMs: 680,
        turnUsage: { inputTokens: 420, outputTokens: 112, totalTokens: 532 },
        text: "Mainline baseline is ready for a per-device pending-ticket cap once the active security side branch confirms the upper bound.",
      },
      {
        type: "thought",
        id: "demo_br_agy_th1",
        timestamp: earlier,
        startedAt: earlier,
        completedAt: now,
        durationMs: 1180,
        agentId: "antigravity",
        modelLabel: "gemini-4-neon",
        branchId: "demo-br-agy",
        detailTag: "sha256:demo_br_agy_th1",
        details: [{ kind: "thought", byteSize: 109, count: 1 }],
      },
      {
        type: "tool_call",
        id: "demo_br_agy_peek",
        timestamp: earlier,
        toolCallId: "call_branch_peek_demo",
        toolName: "polyglot_branch_peek",
        title: "polyglot_branch_peek",
        kind: "read",
        status: "completed",
        durationMs: 32,
        changedFiles: [],
        branchId: "demo-br-agy",
        portal: {
          action: "branch_peek",
          outcome: "ok",
          targetSessionId: "sess_local_1",
          branchId: "demo-br-codex",
          branches: [{ branchId: "demo-br-codex", agentProfileId: "codex" }],
        },
        detailTag: "sha256:demo_br_agy_peek",
        details: [
          { kind: "tool_input", byteSize: 66, count: 1 },
          { kind: "tool_output", byteSize: 65, count: 1 },
        ],
      },
      {
        type: "assistant_message",
        id: "demo_br_agy_a1",
        timestamp: now,
        agentId: "antigravity",
        modelLabel: "gemini-4-neon",
        branchId: "demo-br-agy",
        isStreaming: false,
        turnDurationMs: 1180,
        turnUsage: { inputTokens: 610, outputTokens: 215, totalTokens: 825 },
        text: "### Replay Resistance Audit\n\n- Single-use `pgtkt_*` tickets are deleted atomically under mutex in `ConsumeTicket`.\n- Suggested follow-up: cap concurrent unconsumed tickets per device to prevent memory pressure:\n\n```go\nif len(m.byDevice[deviceID]) >= maxPendingTicketsPerDevice {\n    return ErrTooManyTickets\n}\n```",
      },
      {
        type: "user_prompt",
        id: "demo_br_agy_u2",
        timestamp: now,
        branchId: "demo-br-agy",
        text: "What threshold works best for multi-tab Web clients?",
      },
      {
        type: "assistant_message",
        id: "demo_br_agy_a2",
        timestamp: now,
        agentId: "antigravity",
        modelLabel: "gemini-4-neon",
        branchId: "demo-br-agy",
        isStreaming: false,
        turnDurationMs: 540,
        turnUsage: { inputTokens: 320, outputTokens: 96, totalTokens: 416 },
        text: "A cap of `maxPendingTicketsPerDevice = 16` accommodates rapid multi-tab reconnect bursts while bounding memory to < 2 KB per device.",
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
          changedFiles: [],
          details: [],
          inlineDetail: [],
          hasMoreDetail: false,
          nextDetailCursor: null,
          totalDetailBytes: 0,
        },
      },
    ],
    queuedPrompts: [],
    isQueuePaused: false,
    queuePauseReason: null,
    steerPhase: "idle",
    steerBuffer: [],
    backgroundTasks: [],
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

export function buildDemoEntryDetailResult(
  sessionId: string,
  target: DetailTarget,
  _cursor: DetailPageCursor | null = null,
): SessionEntryDetailResult {
  const utf8Len = utf8ByteLength;
  const entryId =
    target.kind === "entry"
      ? target.traceEntryId || target.entryId
      : target.approvalId;

  const thoughtById: Record<string, string> = {
    demo_th1:
      "Inspecting `internal/auth/ws_tickets.go` and running targeted Go tests to confirm single-use ticket consumption.",
    demo_br_codex_th1:
      "Running `-race` across `internal/auth` and `internal/hub` before returning branch summary to mainline.",
    demo_br_agy_landed_th1:
      "Auditing 30s ticket TTL window and atomic deletion semantics on concurrent WebSocket upgrades.",
    demo_br_agy_th1:
      "Verifying **constant-time** ticket lookup and checking sibling concurrency findings via `polyglot_branch_peek`.",
  };

  if (thoughtById[entryId]) {
    const text = thoughtById[entryId];
    const len = utf8Len(text);
    return {
      sessionId,
      target,
      detailTag: `sha256:${entryId}`,
      notModified: false,
      resetToStart: false,
      items: [
        {
          kind: "thought",
          partIndex: 0,
          partGeneration: `sha256:${entryId}`,
          replaced: false,
          text,
          slice: { offsetBytes: 0, lengthBytes: len, totalBytes: len, isComplete: true },
        },
      ],
      hasMore: false,
      nextCursor: null,
    };
  }

  if (entryId === "demo_tc1") {
    const out =
      "IssueWSTicket mints 30s single-use pgtkt_* tickets consumed by RequireBearerOrWorker.";
    const len = utf8Len(out);
    return {
      sessionId,
      target,
      detailTag: "sha256:demo_tc1",
      notModified: false,
      resetToStart: false,
      items: [
        {
          kind: "tool_output",
          partIndex: 0,
          partGeneration: "sha256:demo_tc1",
          replaced: false,
          origin: "content_text",
          encoding: "text",
          data: out,
          slice: { offsetBytes: 0, lengthBytes: len, totalBytes: len, isComplete: true },
        },
      ],
      hasMore: false,
      nextCursor: null,
    };
  }

  if (entryId === "demo_sh1") {
    const out =
      "ok  \tgithub.com/polyglot-acp/polyglot-server/internal/auth\t0.142s\nok  \tgithub.com/polyglot-acp/polyglot-server/internal/hub\t0.218s";
    const len = utf8Len(out);
    return {
      sessionId,
      target,
      detailTag: "sha256:demo_sh1",
      notModified: false,
      resetToStart: false,
      items: [
        {
          kind: "shell_stdout",
          partIndex: 0,
          partGeneration: "sha256:demo_sh1",
          replaced: false,
          data: out,
          slice: { offsetBytes: 0, lengthBytes: len, totalBytes: len, isComplete: true },
        },
      ],
      hasMore: false,
      nextCursor: null,
    };
  }

  if (entryId === "demo_br_agy_peek") {
    const input = JSON.stringify({
      branchId: "demo-br-codex",
      sessionId: "sess_local_1",
    });
    const out =
      "Read sibling summary from demo-br-codex (Concurrency & Race Check).";
    return {
      sessionId,
      target,
      detailTag: "sha256:demo_br_agy_peek",
      notModified: false,
      resetToStart: false,
      items: [
        {
          kind: "tool_input",
          partIndex: 0,
          partGeneration: "sha256:demo_br_agy_peek_in",
          replaced: false,
          encoding: "json",
          data: input,
          slice: {
            offsetBytes: 0,
            lengthBytes: utf8Len(input),
            totalBytes: utf8Len(input),
            isComplete: true,
          },
        },
        {
          kind: "tool_output",
          partIndex: 1,
          partGeneration: "sha256:demo_br_agy_peek_out",
          replaced: false,
          origin: "content_text",
          encoding: "text",
          data: out,
          slice: {
            offsetBytes: 0,
            lengthBytes: utf8Len(out),
            totalBytes: utf8Len(out),
            isComplete: true,
          },
        },
      ],
      hasMore: false,
      nextCursor: null,
    };
  }

  return {
    sessionId,
    target,
    detailTag: `sha256:${entryId}`,
    notModified: false,
    resetToStart: false,
    items: [],
    hasMore: false,
    nextCursor: null,
  };
}

export function buildDemoNodeSkillsList(): NodeSkillsListResult {
  return {
    commands: [
      {
        name: "goal",
        description: "Run an autonomous goal loop until verified complete",
        inputHint: "<goal description>",
      },
      {
        name: "plan",
        description: "Draft a step-by-step plan before editing files",
        inputHint: "<task>",
      },
      {
        name: "review",
        description: "Review uncommitted changes or a PR diff",
      },
      {
        name: "compact",
        description: "Compact conversation context to save tokens",
      },
      {
        name: "status",
        description: "Show active session status and workspace info",
      },
    ],
    skills: [
      {
        slug: "flutter-build-responsive-layout",
        name: "Flutter Responsive Layout",
        description: "Build adaptive mobile, tablet, and desktop layouts with LayoutBuilder",
        sourceId: "hub",
        argumentHint: "<screen>",
        tags: ["flutter", "ui"],
      },
      {
        slug: "go-test-triage",
        name: "Go Test Triage",
        description: "Isolate flaky Go tests and verify race-detector cleanliness",
        sourceId: "workspace",
        argumentHint: "<pkg>",
        tags: ["go", "testing"],
      },
      {
        slug: "a11y-debugging",
        name: "Accessibility Audit",
        description: "Audit ARIA semantics, keyboard navigation, and contrast ratios",
        sourceId: "antigravity",
        tags: ["a11y", "web"],
      },
    ],
  };
}

export function buildDemoShellHighlight(command: string): ShellHighlightResult {
  const spans: ShellHighlightSpan[] = [];
  const trimmed = command.trimStart();
  if (!trimmed) {
    return { platform: "windows", shellName: "pwsh", spans };
  }
  const leadOffset = command.length - trimmed.length;
  const knownCmds = new Set([
    "git",
    "go",
    "npm",
    "pnpm",
    "flutter",
    "dart",
    "ls",
    "dir",
    "cat",
    "rg",
    "cd",
    "pwd",
    "echo",
    "cargo",
    "python",
  ]);
  const tokenRe = /"[^"]*"|'[^']*'|[^\s]+/g;
  let match: RegExpExecArray | null;
  let idx = 0;
  while ((match = tokenRe.exec(command)) !== null) {
    const token = match[0];
    const start = match.index;
    const end = start + token.length;
    if (start === leadOffset || idx === 0) {
      spans.push({
        start,
        end,
        fg: knownCmds.has(token.toLowerCase()) ? "green" : "red",
        bold: true,
      });
    } else if (token.startsWith('"') || token.startsWith("'")) {
      spans.push({ start, end, fg: "yellow" });
    } else if (token.startsWith("-")) {
      spans.push({ start, end, fg: "cyan" });
    } else if (token === "|" || token === "&&" || token === ";" || token === ">") {
      spans.push({ start, end, fg: "magenta", bold: true });
    } else if (token.includes("/") || token.includes("\\") || token.includes(".")) {
      spans.push({ start, end, fg: "blue", underline: true });
    }
    idx += 1;
  }
  return { platform: "windows", shellName: "pwsh", spans };
}

export function buildDemoShellComplete(
  command: string,
  cursorOffset: number,
): ShellCompletionResult {
  const safeCursor = Math.max(0, Math.min(cursorOffset, command.length));
  const before = command.slice(0, safeCursor);
  const lastSpace = before.lastIndexOf(" ");
  const replaceStart = lastSpace + 1;
  const prefix = before.slice(replaceStart);
  const isFirstToken = lastSpace === -1;

  const catalog: ShellCompletionItem[] = isFirstToken
    ? [
        { value: "git", label: "git", kind: "command", detail: "Distributed VCS", appendSpaceOnComplete: true },
        { value: "go", label: "go", kind: "command", detail: "Go toolchain", appendSpaceOnComplete: true },
        { value: "npm", label: "npm", kind: "command", detail: "Node package runner", appendSpaceOnComplete: true },
        { value: "flutter", label: "flutter", kind: "command", detail: "Flutter CLI", appendSpaceOnComplete: true },
        { value: "gs", label: "gs", kind: "alias", detail: "git status -sb", appendSpaceOnComplete: true },
        { value: "cat", label: "cat", kind: "command", detail: "Inspect file", appendSpaceOnComplete: true },
      ]
    : before.trimStart().startsWith("git ")
      ? [
          { value: "status", label: "status", kind: "command", detail: "Working tree status", appendSpaceOnComplete: true },
          { value: "diff", label: "diff", kind: "command", detail: "Show changes", appendSpaceOnComplete: true },
          { value: "main", label: "main", kind: "branch", detail: "Default branch", appendSpaceOnComplete: true },
          { value: "internal/auth/ws_tickets.go", label: "internal/auth/ws_tickets.go", kind: "file", appendSpaceOnComplete: true },
        ]
      : [
          { value: "internal/", label: "internal/", kind: "directory", appendSpaceOnComplete: false },
          { value: "internal/auth/ws_tickets.go", label: "internal/auth/ws_tickets.go", kind: "file", appendSpaceOnComplete: true },
          { value: "internal/hub/hub.go", label: "internal/hub/hub.go", kind: "file", appendSpaceOnComplete: true },
          { value: "docs/ws-ticket-flow.svg", label: "docs/ws-ticket-flow.svg", kind: "file", appendSpaceOnComplete: true },
          { value: "README.md", label: "README.md", kind: "file", appendSpaceOnComplete: true },
        ];

  const q = prefix.toLowerCase();
  const items = catalog.filter(
    (c) => !q || c.label.toLowerCase().includes(q) || c.value.toLowerCase().includes(q),
  );
  return {
    replaceStart,
    replaceEnd: safeCursor,
    prefix,
    commonPrefix: items.length === 1 ? items[0].value : prefix,
    items,
  };
}

export function buildDemoThoughtEntryDetail(
  sessionId: string,
  entryId: string,
  text: string,
): { detail: SessionEntryDetailResult; byteSize: number } {
  const byteSize = utf8ByteLength(text);
  return {
    byteSize,
    detail: {
      sessionId,
      target: { kind: "entry", entryId, traceEntryId: null },
      detailTag: `sha256:${entryId}`,
      notModified: false,
      resetToStart: false,
      items: [
        {
          kind: "thought",
          partIndex: 0,
          partGeneration: `sha256:${entryId}`,
          replaced: false,
          text,
          slice: { offsetBytes: 0, lengthBytes: byteSize, totalBytes: byteSize, isComplete: true },
        },
      ],
      hasMore: false,
      nextCursor: null,
    },
  };
}
