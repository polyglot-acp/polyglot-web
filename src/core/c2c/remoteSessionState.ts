import type {
  DeltaOp,
  HubNodeInfo,
  NodeInventoryPayload,
  RemoteApprovalRequest,
  RemoteSessionHeader,
  RemoteSessionSnapshot,
  RemoteSessionState,
  SessionDeltaPayload,
  ToolCallContent,
  TranscriptEntry,
} from "../api/types";

export function remoteSessionKey(nodeId: string, sessionId: string): string {
  return `${nodeId}::${sessionId}`;
}

function isRunningSessionStatus(status?: string): boolean {
  return (
    status === "running" ||
    status === "connecting" ||
    status === "needs_permission" ||
    status === "needsPermission"
  );
}

/**
 * Merges a Hub `node.presence` broadcast into the current node list while
 * preserving per-node inventory fields (projects, sessions, agents) that
 * presence frames intentionally omit.
 */
export function mergeNodePresence(
  existing: HubNodeInfo[],
  incoming: HubNodeInfo[],
): HubNodeInfo[] {
  const byId = new Map<string, HubNodeInfo>();
  for (const node of existing) {
    byId.set(node.nodeId, node);
  }

  const next: HubNodeInfo[] = [];
  for (const entry of incoming) {
    if (entry.online === false) continue;
    const prev = byId.get(entry.nodeId);
    next.push({
      ...prev,
      ...entry,
      online: true,
      agents: entry.agents ?? prev?.agents,
      projects: entry.projects ?? prev?.projects,
      sessions: entry.sessions ?? prev?.sessions,
      arch: entry.arch ?? prev?.arch,
      appVersion: entry.appVersion ?? prev?.appVersion,
      activeWorkspacePath: entry.activeWorkspacePath ?? prev?.activeWorkspacePath,
      activeSessionId: entry.activeSessionId ?? prev?.activeSessionId,
    });
  }
  return next;
}

/**
 * Applies a realtime `node.inventory` push onto the current node list.
 */
export function applyNodeInventory(
  existing: HubNodeInfo[],
  inventory: NodeInventoryPayload,
): HubNodeInfo[] {
  const nodeId = inventory.nodeId?.trim();
  if (!nodeId) return existing;

  const stampedSessions = Array.isArray(inventory.sessions)
    ? inventory.sessions.map((s) => ({ ...s, nodeId: s.nodeId || nodeId }))
    : undefined;

  let found = false;
  const updated = existing.map((node) => {
    if (node.nodeId !== nodeId) return node;
    found = true;
    const nextSessions = stampedSessions ?? node.sessions ?? [];
    return {
      ...node,
      online: true,
      projects: Array.isArray(inventory.projects) ? inventory.projects : node.projects,
      sessions: nextSessions,
      agents: Array.isArray(inventory.agents) ? inventory.agents : node.agents,
      activeWorkspacePath:
        inventory.activeWorkspacePath !== undefined
          ? inventory.activeWorkspacePath
          : node.activeWorkspacePath,
      activeSessionId:
        inventory.activeSessionId !== undefined
          ? inventory.activeSessionId
          : node.activeSessionId,
      activeSessionCount: nextSessions.length,
      runningSessionCount: nextSessions.filter((s) => isRunningSessionStatus(s.status)).length,
    };
  });

  if (found) return updated;

  const sessions = stampedSessions ?? [];
  return [
    ...updated,
    {
      nodeId,
      name: nodeId,
      online: true,
      projects: Array.isArray(inventory.projects) ? inventory.projects : [],
      sessions,
      agents: Array.isArray(inventory.agents) ? inventory.agents : [],
      activeWorkspacePath: inventory.activeWorkspacePath,
      activeSessionId: inventory.activeSessionId,
      activeSessionCount: sessions.length,
      runningSessionCount: sessions.filter((s) => isRunningSessionStatus(s.status)).length,
    },
  ];
}

export function upsertNodeSessionHeader(
  existing: HubNodeInfo[],
  nodeId: string,
  header: RemoteSessionHeader,
): HubNodeInfo[] {
  return existing.map((node) => {
    if (node.nodeId !== nodeId) return node;
    const currentSessions = node.sessions ?? [];
    const idx = currentSessions.findIndex((s) => s.id === header.id);
    const merged: RemoteSessionHeader =
      idx >= 0
        ? { ...currentSessions[idx], ...header, nodeId }
        : { ...header, nodeId };
    const nextSessions =
      idx >= 0
        ? currentSessions.map((s, i) => (i === idx ? merged : s))
        : [merged, ...currentSessions];
    return {
      ...node,
      sessions: nextSessions,
      activeSessionCount: nextSessions.length,
      runningSessionCount: nextSessions.filter((s) => isRunningSessionStatus(s.status)).length,
    };
  });
}

export function createInitialRemoteSessionState(
  nodeId: string,
  sessionId: string,
  seedHeader?: RemoteSessionHeader,
): RemoteSessionState {
  return {
    nodeId,
    sessionId,
    header: {
      id: sessionId,
      nodeId,
      title: seedHeader?.customTitle || seedHeader?.title || sessionId,
      ...seedHeader,
    },
    seq: 0,
    entries: [],
    pendingApprovals: [],
    plan: [],
    loading: true,
  };
}

function mergePendingApprovals(
  existing: RemoteApprovalRequest[],
  incoming: RemoteApprovalRequest[],
): RemoteApprovalRequest[] {
  const byId = new Map<string, RemoteApprovalRequest>();
  for (const item of existing) {
    byId.set(item.approvalId, item);
  }
  for (const item of incoming) {
    byId.set(item.approvalId, item);
  }
  return Array.from(byId.values());
}

export function applySessionSnapshot(
  current: RemoteSessionState | undefined,
  nodeId: string,
  snapshot: RemoteSessionSnapshot,
): RemoteSessionState {
  const sessionId = snapshot.header?.id || current?.sessionId || "";
  const snapshotApprovals: RemoteApprovalRequest[] = [];
  if (snapshot.pendingApproval) {
    snapshotApprovals.push({
      ...snapshot.pendingApproval,
      nodeId: snapshot.pendingApproval.nodeId || nodeId,
      sessionId: snapshot.pendingApproval.sessionId || sessionId,
    });
  }
  if (Array.isArray(snapshot.pendingApprovals)) {
    for (const appr of snapshot.pendingApprovals) {
      snapshotApprovals.push({
        ...appr,
        nodeId: appr.nodeId || nodeId,
        sessionId: appr.sessionId || sessionId,
      });
    }
  }

  // During initial subscribe (`loading === true`), preserve approvals replayed by
  // the Hub milliseconds before `session.snapshot` arrives. On subsequent
  // authoritative snapshots (e.g. reconnect), trust the snapshot's approval state.
  const pendingApprovals = current?.loading
    ? mergePendingApprovals(current.pendingApprovals, snapshotApprovals)
    : snapshotApprovals;

  return {
    nodeId,
    sessionId,
    header: {
      ...(current?.header ?? { id: sessionId }),
      ...snapshot.header,
      id: sessionId,
      nodeId,
    },
    seq: typeof snapshot.seq === "number" ? snapshot.seq : current?.seq ?? 0,
    entries: Array.isArray(snapshot.entries) ? snapshot.entries : [],
    pendingApprovals,
    plan: Array.isArray(snapshot.plan) ? snapshot.plan : current?.plan ?? [],
    usage: snapshot.usage ?? current?.usage,
    error: snapshot.error ?? null,
    loading: false,
  };
}

function applyTerminalDelta(
  content: ToolCallContent[],
  terminalId: string,
  delta?: string,
  exitCode?: number,
): ToolCallContent[] {
  const idx = content.findIndex(
    (item) => item.type === "terminal" && item.terminalId === terminalId,
  );
  if (idx >= 0) {
    const existing = content[idx];
    if (existing.type === "terminal") {
      const next = content.slice();
      next[idx] = {
        ...existing,
        output: delta !== undefined ? `${existing.output ?? ""}${delta}` : existing.output,
        exitCode: exitCode !== undefined ? exitCode : existing.exitCode,
      };
      return next;
    }
  }
  return [
    ...content,
    {
      type: "terminal",
      terminalId,
      output: delta ?? "",
      exitCode: exitCode ?? null,
    },
  ];
}

function applySingleDeltaOp(state: RemoteSessionState, op: DeltaOp): RemoteSessionState {
  switch (op.op) {
    case "entry_append": {
      if (!op.entry) return state;
      const idx = state.entries.findIndex((e) => e.id === op.entry!.id);
      const nextEntries =
        idx >= 0
          ? state.entries.map((e, i) => (i === idx ? op.entry! : e))
          : [...state.entries, op.entry];
      return { ...state, entries: nextEntries };
    }

    case "entry_update": {
      if (!op.entry) return state;
      const targetId = op.entryId || op.entry.id;
      const idx = state.entries.findIndex((e) => e.id === targetId);
      const nextEntries =
        idx >= 0
          ? state.entries.map((e, i) => (i === idx ? op.entry! : e))
          : [...state.entries, op.entry];
      return { ...state, entries: nextEntries };
    }

    case "text_append":
    case "text_delta":
    case "entry_text_append": {
      if (!op.entryId) return state;
      const chunk = op.delta ?? op.text ?? "";
      const idx = state.entries.findIndex((e) => e.id === op.entryId);
      if (idx < 0) return state;

      const existing = state.entries[idx];
      let updated: TranscriptEntry = existing;
      if (existing.type === "assistant_message") {
        updated = {
          ...existing,
          text: `${existing.text}${chunk}`,
          isStreaming: op.isStreaming ?? existing.isStreaming,
        };
      } else if (existing.type === "thought") {
        updated = {
          ...existing,
          text: `${existing.text}${chunk}`,
          completedAt:
            op.isStreaming === false
              ? existing.completedAt ?? new Date().toISOString()
              : existing.completedAt,
        };
      } else if (existing.type === "local_shell") {
        const field = op.field === "stderr" ? "stderr" : "stdout";
        updated = {
          ...existing,
          [field]: `${existing[field] ?? ""}${chunk}`,
        };
      } else {
        return state;
      }

      const nextEntries = state.entries.slice();
      nextEntries[idx] = updated;
      return { ...state, entries: nextEntries };
    }

    case "entry_finalize": {
      if (!op.entryId) return state;
      const idx = state.entries.findIndex((e) => e.id === op.entryId);
      if (idx < 0) return state;

      const existing = state.entries[idx];
      let updated: TranscriptEntry = existing;
      if (existing.type === "assistant_message") {
        updated = {
          ...existing,
          isStreaming: op.isStreaming ?? false,
          turnUsage: op.turnUsage !== undefined ? op.turnUsage : existing.turnUsage,
          turnDurationMs:
            op.turnDurationMs !== undefined ? op.turnDurationMs : existing.turnDurationMs,
        };
      } else if (existing.type === "thought") {
        updated = {
          ...existing,
          completedAt: op.completedAt ?? new Date().toISOString(),
        };
      } else if (existing.type === "local_shell") {
        updated = {
          ...existing,
          isRunning: false,
          exitCode: op.exitCode !== undefined ? op.exitCode : existing.exitCode,
          durationMs: op.durationMs !== undefined ? op.durationMs : existing.durationMs,
        };
      } else {
        return state;
      }

      const nextEntries = state.entries.slice();
      nextEntries[idx] = updated;
      return { ...state, entries: nextEntries };
    }

    case "tool_call_patch": {
      const idx = state.entries.findIndex(
        (e) =>
          (op.entryId && e.id === op.entryId) ||
          (op.toolCallId && e.type === "tool_call" && e.toolCallId === op.toolCallId),
      );
      if (idx < 0) return state;
      const existing = state.entries[idx];
      if (existing.type !== "tool_call") return state;

      let content: ToolCallContent[] = Array.isArray(op.content)
        ? op.content
        : existing.content ?? [];
      if (op.terminalOutputDelta !== undefined || op.terminalExitCode !== undefined) {
        const termId = op.terminalMetaId || existing.toolCallId;
        content = applyTerminalDelta(
          content,
          termId,
          op.terminalOutputDelta,
          op.terminalExitCode,
        );
      }

      const nextEntries = state.entries.slice();
      nextEntries[idx] = {
        ...existing,
        title: op.title ?? existing.title,
        kind: op.kind !== undefined ? op.kind : existing.kind,
        status: op.status ?? existing.status,
        locations: Array.isArray(op.locations) ? op.locations : existing.locations,
        content,
        rawInput: op.rawInput !== undefined ? op.rawInput : existing.rawInput,
        rawOutput: op.rawOutput !== undefined ? op.rawOutput : existing.rawOutput,
      };
      return { ...state, entries: nextEntries };
    }

    case "status_update": {
      const nextStatus = op.status ?? state.header.status;
      const nextActivity = op.activityState ?? state.header.activityState;
      const nextTitle =
        typeof op.title === "string" && op.title.trim().length > 0
          ? op.title.trim()
          : state.header.title;
      const nextError =
        op.error !== undefined
          ? op.error
          : nextStatus === "error" && op.detail
            ? { message: op.detail }
            : nextStatus === "running" || nextStatus === "idle"
              ? null
              : state.error;
      return {
        ...state,
        header: {
          ...state.header,
          status: nextStatus,
          activityState: nextActivity,
          title: nextTitle,
        },
        error: nextError,
      };
    }

    case "title_update":
    case "session_meta_update": {
      const nextTitle =
        typeof op.title === "string" && op.title.trim().length > 0
          ? op.title.trim()
          : state.header.title;
      return {
        ...state,
        header: {
          ...state.header,
          title: nextTitle,
          agentId: op.agentId ?? state.header.agentId,
          updatedAt: op.updatedAt ?? state.header.updatedAt,
        },
      };
    }

    case "plan_replace": {
      if (!Array.isArray(op.entries)) return state;
      return { ...state, plan: op.entries };
    }

    case "usage_update": {
      if (!op.usage) return state;
      return { ...state, usage: op.usage };
    }

    default:
      return state;
  }
}

export function applySessionDelta(
  current: RemoteSessionState,
  delta: SessionDeltaPayload,
): RemoteSessionState {
  if (typeof delta.seq === "number" && delta.seq > 0 && delta.seq <= current.seq) {
    return current;
  }

  let next: RemoteSessionState = { ...current, loading: false };
  const ops = Array.isArray(delta.ops) ? delta.ops : [];
  for (const op of ops) {
    next = applySingleDeltaOp(next, op);
  }
  if (typeof delta.seq === "number" && delta.seq > next.seq) {
    next = { ...next, seq: delta.seq };
  }
  return next;
}

export function applyApprovalRequested(
  current: RemoteSessionState,
  approval: RemoteApprovalRequest,
): RemoteSessionState {
  const pendingApprovals = mergePendingApprovals(current.pendingApprovals, [approval]);
  return {
    ...current,
    pendingApprovals,
    header: {
      ...current.header,
      status: "needs_permission",
      activityState: "needs_permission",
      hasPendingPermission: approval.kind === "permission" || current.header.hasPendingPermission,
      hasPendingQuestion: approval.kind === "question" || current.header.hasPendingQuestion,
    },
  };
}

export function applyApprovalResolved(
  current: RemoteSessionState,
  approvalId: string,
): RemoteSessionState {
  const pendingApprovals = current.pendingApprovals.filter(
    (item) => item.approvalId !== approvalId,
  );
  const stillPending = pendingApprovals.length > 0;
  const wasWaiting =
    current.header.status === "needs_permission" ||
    current.header.status === "needsPermission";

  return {
    ...current,
    pendingApprovals,
    header: {
      ...current.header,
      status: !stillPending && wasWaiting ? "running" : current.header.status,
      activityState:
        !stillPending && current.header.activityState === "needs_permission"
          ? "working"
          : current.header.activityState,
      hasPendingPermission: pendingApprovals.some((a) => a.kind === "permission"),
      hasPendingQuestion: pendingApprovals.some((a) => a.kind === "question"),
    },
  };
}
