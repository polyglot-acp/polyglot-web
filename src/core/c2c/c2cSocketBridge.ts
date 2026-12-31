import { useCallback, useEffect, useRef } from "react";
import type { Dispatch, MutableRefObject, SetStateAction } from "react";

import type { PolyglotClient } from "../api/client";
import { HubSocket, type HubSocketStatus } from "../api/hubSocket";
import type {
  ApprovalResolvedPayload,
  BranchDisposedPayload,
  ConnectionConfig,
  HubNodeInfo,
  NodeInventoryPayload,
  OrchestrationChildCompletedEvent,
  RemoteApprovalRequest,
  RemoteSessionHeader,
  RemoteSessionRef,
  RemoteSessionSnapshot,
  RemoteSessionState,
  SessionDeltaPayload,
} from "../api/types";
import {
  applyApprovalRequested,
  applyApprovalResolved,
  applyBranchDisposed,
  applyChildCompletedEvent,
  applyNodeInventory,
  applySessionDelta,
  applySessionSnapshot,
  backfillNodeAgentCapabilities,
  createInitialRemoteSessionState,
  hasDeltaSeqGap,
  hydrateNodesWithAgentCache,
  mergeNodeInventoryIntoSessionState,
  mergeNodePresence,
  normalizeConfigOptions,
  remoteSessionKey,
  saveCachedNodeAgents,
  shouldResyncFromInventory,
  upsertNodeSessionHeader,
} from "./remoteSessionState";
import type { CredentialScopeState } from "./c2cTypes";

interface UseC2CSocketBridgeOptions {
  client: PolyglotClient | null;
  connection: ConnectionConfig | null;
  hubSocketRef: MutableRefObject<HubSocket | null>;
  activeRemoteRefCurrent: MutableRefObject<RemoteSessionRef | null>;
  remoteSessionsRef: MutableRefObject<Record<string, RemoteSessionState>>;
  nodesRef: MutableRefObject<HubNodeInfo[]>;
  onErrorRef: MutableRefObject<(message: string | null) => void>;
  credentialScopeRef: MutableRefObject<CredentialScopeState>;
  setWsStatus: Dispatch<SetStateAction<HubSocketStatus>>;
  setHubSocket: Dispatch<SetStateAction<HubSocket | null>>;
  setActiveRemoteRef: Dispatch<SetStateAction<RemoteSessionRef | null>>;
  setRemoteSessionsByKey: Dispatch<SetStateAction<Record<string, RemoteSessionState>>>;
  setDecidingApprovalIds: Dispatch<SetStateAction<Set<string>>>;
  setNodes: Dispatch<SetStateAction<HubNodeInfo[]>>;
  onRemoteSelected: () => void;
  clearConnectionScopedCaches: () => void;
  onSocketDisconnected: () => void;
  onResyncSnapshot: (
    nodeId: string,
    sessionId: string,
    entries: RemoteSessionSnapshot["entries"],
    activeApprovalIds: ReadonlySet<string>,
  ) => void;
  onDeltaDetailTags: (
    nodeId: string,
    sessionId: string,
    ops: SessionDeltaPayload["ops"],
  ) => void;
  onApprovalResolved: (approvalId: string) => void;
  stopSessionDetailControllers: (nodeId: string, sessionId: string) => void;
  invalidateNodeSkillsCache: (nodeId: string) => void;
  seedPendingImagesFromDelta: (
    nodeId: string,
    sessionId: string,
    workspacePath: string | undefined,
    ops: SessionDeltaPayload["ops"],
  ) => void;
  abortDemoTurn: () => void;
  selectDemoSession: (
    nodeId: string,
    sessionId: string,
    seedHeader?: RemoteSessionHeader,
  ) => void;
}

const APPROVAL_ERROR_CODES = new Set([
  "approval_already_resolved",
  "invalid_approval_option",
  "approval_reply_failed",
]);

const FATAL_SUBSCRIBE_ERROR_CODES = new Set([
  "subscribe_failed",
  "session_not_found",
  "engine_unavailable",
  "node_offline",
]);

const TRUTHY_HEADER_SYNC_FIELDS = [
  "title",
  "status",
  "activityState",
  "agentId",
] as const;

const DEFINED_HEADER_SYNC_FIELDS = [
  "customTitle",
  "currentModelId",
  "currentModelLabel",
  "currentThoughtLevelLabel",
  "currentModeId",
  "activeBranchCount",
  "mainlineEpoch",
] as const;

function hasHeaderChanged(prevH: RemoteSessionHeader, nextH: RemoteSessionHeader): boolean {
  for (const field of TRUTHY_HEADER_SYNC_FIELDS) {
    if (prevH[field] !== nextH[field]) return true;
  }
  for (const field of DEFINED_HEADER_SYNC_FIELDS) {
    if (prevH[field] !== nextH[field]) return true;
  }
  return false;
}

function buildHeaderDeltaPatch(
  sessionId: string,
  nodeId: string,
  nextH: RemoteSessionHeader,
): Partial<RemoteSessionHeader> & { id: string; nodeId: string } {
  const patch: Partial<RemoteSessionHeader> & { id: string; nodeId: string } = {
    id: sessionId,
    nodeId,
  };
  for (const field of TRUTHY_HEADER_SYNC_FIELDS) {
    if (nextH[field]) Object.assign(patch, { [field]: nextH[field] });
  }
  for (const field of DEFINED_HEADER_SYNC_FIELDS) {
    if (nextH[field] !== undefined) Object.assign(patch, { [field]: nextH[field] });
  }
  return patch;
}

function pruneResolvedDecidingIds(
  prev: Set<string>,
  activeApprovalIds: ReadonlySet<string>,
): Set<string> {
  if (prev.size === 0) return prev;
  let changed = false;
  const next = new Set<string>();
  for (const id of prev) {
    if (activeApprovalIds.has(id)) {
      next.add(id);
    } else {
      changed = true;
    }
  }
  return changed ? next : prev;
}

function mergeInventoryIntoSessionsMap(
  prev: Record<string, RemoteSessionState>,
  nodeId: string,
  sessions: RemoteSessionHeader[],
): Record<string, RemoteSessionState> {
  let mutated = false;
  const next: Record<string, RemoteSessionState> = { ...prev };
  for (const sess of sessions) {
    const key = remoteSessionKey(nodeId, sess.id);
    const cached = next[key];
    if (cached) {
      next[key] = mergeNodeInventoryIntoSessionState(cached, sess);
      mutated = true;
    }
  }
  return mutated ? next : prev;
}

function findSessionsClearedByResolvedApproval(
  snapshotMap: Record<string, RemoteSessionState>,
  approvalId: string,
  explicitKey: string | null,
): Array<{ nodeId: string; sessionId: string }> {
  const targets: Array<{ nodeId: string; sessionId: string }> = [];
  if (explicitKey && snapshotMap[explicitKey]) {
    const remaining = snapshotMap[explicitKey].pendingApprovals.filter(
      (a) => a.approvalId !== approvalId,
    );
    if (remaining.length === 0) {
      targets.push({
        nodeId: snapshotMap[explicitKey].nodeId,
        sessionId: snapshotMap[explicitKey].sessionId,
      });
    }
    return targets;
  }
  for (const st of Object.values(snapshotMap)) {
    if (!st.pendingApprovals.some((a) => a.approvalId === approvalId)) continue;
    const remaining = st.pendingApprovals.filter((a) => a.approvalId !== approvalId);
    if (remaining.length === 0) {
      targets.push({ nodeId: st.nodeId, sessionId: st.sessionId });
    }
  }
  return targets;
}

function applyApprovalResolvedToSessionsMap(
  prev: Record<string, RemoteSessionState>,
  approvalId: string,
  explicitKey: string | null,
): Record<string, RemoteSessionState> {
  let mutated = false;
  const next: Record<string, RemoteSessionState> = { ...prev };
  if (explicitKey && next[explicitKey]) {
    next[explicitKey] = applyApprovalResolved(next[explicitKey], approvalId);
    mutated = true;
  } else {
    for (const [k, st] of Object.entries(next)) {
      if (st.pendingApprovals.some((a) => a.approvalId === approvalId)) {
        next[k] = applyApprovalResolved(st, approvalId);
        mutated = true;
      }
    }
  }
  return mutated ? next : prev;
}

function resolveChildCompletedTargetKey(
  prev: Record<string, RemoteSessionState>,
  event: OrchestrationChildCompletedEvent,
  parentSessionId: string,
  active: RemoteSessionRef | null,
): string | null {
  const explicitNodeId = event.parentNodeId?.trim();
  if (explicitNodeId) {
    const candidate = remoteSessionKey(explicitNodeId, parentSessionId);
    return prev[candidate] ? candidate : null;
  }
  if (active && active.sessionId === parentSessionId) {
    const activeKey = remoteSessionKey(active.nodeId, active.sessionId);
    if (prev[activeKey]) return activeKey;
  }
  const sourceNodeId = event.sourceNodeId.trim();
  if (sourceNodeId) {
    const sameNodeKey = remoteSessionKey(sourceNodeId, parentSessionId);
    if (prev[sameNodeKey]) return sameNodeKey;
  }
  for (const [k, st] of Object.entries(prev)) {
    if (st.sessionId === parentSessionId) return k;
  }
  return null;
}

function applySocketErrorState(params: {
  code: string;
  message: string;
  active: RemoteSessionRef | null;
  hubSocketRef: MutableRefObject<HubSocket | null>;
  setDecidingApprovalIds: Dispatch<SetStateAction<Set<string>>>;
  setRemoteSessionsByKey: Dispatch<SetStateAction<Record<string, RemoteSessionState>>>;
}): void {
  const { code, message, active, hubSocketRef, setDecidingApprovalIds, setRemoteSessionsByKey } =
    params;
  if (APPROVAL_ERROR_CODES.has(code)) {
    setDecidingApprovalIds((prev) => (prev.size > 0 ? new Set() : prev));
    if (active) {
      hubSocketRef.current?.subscribeSession(active.nodeId, active.sessionId, "auto", 0);
    }
    return;
  }
  if (!active) return;
  const key = remoteSessionKey(active.nodeId, active.sessionId);
  if (code === "page_timeout") {
    setRemoteSessionsByKey((prev) => {
      const cur = prev[key];
      if (!cur || !cur.loading || cur.entries.length > 0) return prev;
      return { ...prev, [key]: { ...cur, subscribeTimedOut: true } };
    });
    return;
  }
  if (FATAL_SUBSCRIBE_ERROR_CODES.has(code)) {
    setRemoteSessionsByKey((prev) => {
      const cur = prev[key];
      if (!cur || !cur.loading) return prev;
      return {
        ...prev,
        [key]: { ...cur, loading: false, subscribeTimedOut: false, error: { message } },
      };
    });
  }
}

export function useC2CSocketBridge({
  client,
  connection,
  hubSocketRef,
  activeRemoteRefCurrent,
  remoteSessionsRef,
  nodesRef,
  onErrorRef,
  credentialScopeRef,
  setWsStatus,
  setHubSocket,
  setActiveRemoteRef,
  setRemoteSessionsByKey,
  setDecidingApprovalIds,
  setNodes,
  onRemoteSelected,
  clearConnectionScopedCaches,
  onSocketDisconnected,
  onResyncSnapshot,
  onDeltaDetailTags,
  onApprovalResolved,
  stopSessionDetailControllers,
  invalidateNodeSkillsCache,
  seedPendingImagesFromDelta,
  abortDemoTurn,
  selectDemoSession,
}: UseC2CSocketBridgeOptions) {
  const resyncCooldownRef = useRef<Record<string, number>>({});
  const lastConnectionScopeEpochRef = useRef<number>(credentialScopeRef.current.epoch);

  const callbacksRef = useRef({
    onSocketDisconnected,
    onResyncSnapshot,
    onDeltaDetailTags,
    onApprovalResolved,
    stopSessionDetailControllers,
    invalidateNodeSkillsCache,
    seedPendingImagesFromDelta,
    abortDemoTurn,
    selectDemoSession,
  });
  callbacksRef.current = {
    onSocketDisconnected,
    onResyncSnapshot,
    onDeltaDetailTags,
    onApprovalResolved,
    stopSessionDetailControllers,
    invalidateNodeSkillsCache,
    seedPendingImagesFromDelta,
    abortDemoTurn,
    selectDemoSession,
  };

  // Realtime Hub WebSocket lifecycle (presence, inventory, snapshots, deltas, approvals)
  useEffect(() => {
    if (lastConnectionScopeEpochRef.current !== credentialScopeRef.current.epoch) {
      lastConnectionScopeEpochRef.current = credentialScopeRef.current.epoch;
      clearConnectionScopedCaches();
    }

    if (!client || !connection || connection.demoMode) {
      hubSocketRef.current?.close();
      hubSocketRef.current = null;
      setHubSocket(null);
      setWsStatus("disconnected");
      return;
    }

    const requestSessionResync = (nodeId: string, sessionId: string) => {
      const key = remoteSessionKey(nodeId, sessionId);
      const now = Date.now();
      const last = resyncCooldownRef.current[key] ?? 0;
      if (now - last < 1500) return;
      resyncCooldownRef.current[key] = now;
      socket.subscribeSession(nodeId, sessionId, "auto", 0);
    };

    const handleNodePresence = (incomingNodes: HubNodeInfo[]) => {
      const active = activeRemoteRefCurrent.current;
      const wasOffline = active
        ? !(nodesRef.current.find((n) => n.nodeId === active.nodeId)?.online ?? false)
        : false;
      const isNowOnline = active
        ? Boolean(incomingNodes.find((n) => n.nodeId === active.nodeId)?.online)
        : false;
      setNodes((prev) => hydrateNodesWithAgentCache(mergeNodePresence(prev, incomingNodes)));
      if (active && wasOffline && isNowOnline) {
        requestSessionResync(active.nodeId, active.sessionId);
      }
    };

    const handleNodeInventory = (inventory: NodeInventoryPayload) => {
      if (inventory.nodeId && Array.isArray(inventory.agents) && inventory.agents.length > 0) {
        saveCachedNodeAgents(inventory.nodeId, inventory.agents);
        callbacksRef.current.invalidateNodeSkillsCache(inventory.nodeId);
      }
      setNodes((prev) => applyNodeInventory(prev, inventory));
      const sessions = inventory.sessions;
      if (!inventory.nodeId || !Array.isArray(sessions) || sessions.length === 0) return;

      const active = activeRemoteRefCurrent.current;
      let shouldResyncActive = false;
      if (active && active.nodeId === inventory.nodeId) {
        const activeSess = sessions.find((s) => s.id === active.sessionId);
        const activeCached =
          remoteSessionsRef.current[remoteSessionKey(inventory.nodeId, active.sessionId)];
        if (activeSess && activeCached && shouldResyncFromInventory(activeCached, activeSess)) {
          shouldResyncActive = true;
        }
      }
      setRemoteSessionsByKey((prev) =>
        mergeInventoryIntoSessionsMap(prev, inventory.nodeId, sessions),
      );
      if (shouldResyncActive && active) {
        requestSessionResync(active.nodeId, active.sessionId);
      }
    };

    const handleSessionSnapshot = (nodeId: string, snapshot: RemoteSessionSnapshot) => {
      const sessionId = snapshot.header?.id;
      if (!sessionId) return;
      const key = remoteSessionKey(nodeId, sessionId);
      const nextState = applySessionSnapshot(remoteSessionsRef.current[key], nodeId, snapshot, {
        preValidated: true,
      });
      remoteSessionsRef.current = { ...remoteSessionsRef.current, [key]: nextState };

      const activeApprovalIds = new Set<string>(snapshot.pendingApprovalIds);
      for (const approval of nextState.pendingApprovals) {
        activeApprovalIds.add(approval.approvalId);
      }
      setRemoteSessionsByKey((prev) => ({
        ...prev,
        [key]: applySessionSnapshot(prev[key], nodeId, snapshot, { preValidated: true }),
      }));
      setDecidingApprovalIds((prev) => pruneResolvedDecidingIds(prev, activeApprovalIds));

      const headerToSync = nextState.header ?? snapshot.header;
      const normalizedSnapshotOpts = Array.isArray(snapshot.configOptions)
        ? normalizeConfigOptions(snapshot.configOptions)
        : [];
      if (headerToSync || normalizedSnapshotOpts.length > 0) {
        setNodes((prev) => {
          let next = headerToSync ? upsertNodeSessionHeader(prev, nodeId, headerToSync) : prev;
          if (normalizedSnapshotOpts.length > 0) {
            next = backfillNodeAgentCapabilities(
              next,
              nodeId,
              headerToSync?.agentId,
              normalizedSnapshotOpts,
            );
          }
          return next;
        });
      }
      callbacksRef.current.onResyncSnapshot(nodeId, sessionId, snapshot.entries, activeApprovalIds);
    };

    const handleSessionDelta = (nodeId: string, delta: SessionDeltaPayload) => {
      const key = remoteSessionKey(nodeId, delta.sessionId);
      const currentState =
        remoteSessionsRef.current[key] ?? createInitialRemoteSessionState(nodeId, delta.sessionId);
      const seqGap = hasDeltaSeqGap(currentState.seq, delta.seq);
      const nextState = applySessionDelta(currentState, delta, { preValidated: true });
      remoteSessionsRef.current = { ...remoteSessionsRef.current, [key]: nextState };

      callbacksRef.current.seedPendingImagesFromDelta(
        nodeId,
        delta.sessionId,
        nextState.header.workspacePath || currentState.header.workspacePath,
        delta.ops,
      );

      setRemoteSessionsByKey((prev) => {
        const base = prev[key] ?? createInitialRemoteSessionState(nodeId, delta.sessionId);
        return { ...prev, [key]: applySessionDelta(base, delta) };
      });
      if (seqGap) {
        requestSessionResync(nodeId, delta.sessionId);
      }

      callbacksRef.current.onDeltaDetailTags(nodeId, delta.sessionId, delta.ops);

      if (hasHeaderChanged(currentState.header, nextState.header)) {
        const patch = buildHeaderDeltaPatch(delta.sessionId, nodeId, nextState.header);
        setNodes((prev) => upsertNodeSessionHeader(prev, nodeId, patch));
      }
    };

    const handleApprovalRequested = (approval: RemoteApprovalRequest) => {
      const nodeId = approval.nodeId || activeRemoteRefCurrent.current?.nodeId || "";
      if (!nodeId || !approval.sessionId) return;
      const normalized: RemoteApprovalRequest = { ...approval, nodeId };
      const key = remoteSessionKey(nodeId, approval.sessionId);
      setRemoteSessionsByKey((prev) => {
        const base = prev[key] ?? createInitialRemoteSessionState(nodeId, approval.sessionId);
        return {
          ...prev,
          [key]: applyApprovalRequested(base, normalized, { preValidated: true }),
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
    };

    const handleApprovalResolved = (resolved: ApprovalResolvedPayload) => {
      callbacksRef.current.onApprovalResolved(resolved.approvalId);
      setDecidingApprovalIds((prev) => {
        if (!prev.has(resolved.approvalId)) return prev;
        const next = new Set(prev);
        next.delete(resolved.approvalId);
        return next;
      });
      const explicitKey =
        resolved.nodeId && resolved.sessionId
          ? remoteSessionKey(resolved.nodeId, resolved.sessionId)
          : null;
      const affectedTargets = findSessionsClearedByResolvedApproval(
        remoteSessionsRef.current,
        resolved.approvalId,
        explicitKey,
      );
      setRemoteSessionsByKey((prev) =>
        applyApprovalResolvedToSessionsMap(prev, resolved.approvalId, explicitKey),
      );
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
    };

    const handleBranchDisposed = (nodeId: string, disposed: BranchDisposedPayload) => {
      const resolvedNodeId = nodeId || activeRemoteRefCurrent.current?.nodeId || "";
      if (!resolvedNodeId || !disposed.sessionId) return;
      const key = remoteSessionKey(resolvedNodeId, disposed.sessionId);
      setRemoteSessionsByKey((prev) => {
        const base = prev[key];
        if (!base) return prev;
        const next = applyBranchDisposed(base, disposed);
        return next === base ? prev : { ...prev, [key]: next };
      });
    };

    const handleChildCompleted = (event: OrchestrationChildCompletedEvent) => {
      const parentSessionId = event.parentSessionId.trim();
      if (!parentSessionId) return;
      setRemoteSessionsByKey((prev) => {
        const targetKey = resolveChildCompletedTargetKey(
          prev,
          event,
          parentSessionId,
          activeRemoteRefCurrent.current,
        );
        if (!targetKey) return prev;
        const base = prev[targetKey];
        if (!base) return prev;
        const next = applyChildCompletedEvent(base, event);
        return next === base ? prev : { ...prev, [targetKey]: next };
      });
    };

    const socket = new HubSocket(client, {
      onStatusChange: (status) => {
        setWsStatus(status);
        if (status !== "connected") {
          callbacksRef.current.onSocketDisconnected();
        }
      },
      onAuthError: () => {
        onErrorRef.current("Session token expired or revoked. Please reconnect.");
      },
      onError: (code, message) => {
        onErrorRef.current(message);
        applySocketErrorState({
          code,
          message,
          active: activeRemoteRefCurrent.current,
          hubSocketRef,
          setDecidingApprovalIds,
          setRemoteSessionsByKey,
        });
      },
      onNodePresence: handleNodePresence,
      onNodeInventory: handleNodeInventory,
      onSessionSnapshot: handleSessionSnapshot,
      onSessionDelta: handleSessionDelta,
      onApprovalRequested: handleApprovalRequested,
      onApprovalResolved: handleApprovalResolved,
      onBranchDisposed: handleBranchDisposed,
      onChildCompleted: handleChildCompleted,
    });

    hubSocketRef.current = socket;
    setHubSocket(socket);
    socket.connect();

    const currentRef = activeRemoteRefCurrent.current;
    if (currentRef) {
      const existing =
        remoteSessionsRef.current[remoteSessionKey(currentRef.nodeId, currentRef.sessionId)];
      socket.subscribeSession(currentRef.nodeId, currentRef.sessionId, "auto", existing?.seq);
    }

    return () => {
      socket.close();
      if (hubSocketRef.current === socket) {
        hubSocketRef.current = null;
        setHubSocket(null);
      }
      setWsStatus("disconnected");
    };
  }, [
    activeRemoteRefCurrent,
    clearConnectionScopedCaches,
    client,
    connection,
    credentialScopeRef,
    hubSocketRef,
    nodesRef,
    onErrorRef,
    remoteSessionsRef,
    setDecidingApprovalIds,
    setHubSocket,
    setNodes,
    setRemoteSessionsByKey,
    setWsStatus,
  ]);

  const selectRemoteSession = useCallback(
    (nodeId: string, sessionId: string) => {
      const prevRef = activeRemoteRefCurrent.current;
      if (prevRef && (prevRef.nodeId !== nodeId || prevRef.sessionId !== sessionId)) {
        callbacksRef.current.stopSessionDetailControllers(prevRef.nodeId, prevRef.sessionId);
        hubSocketRef.current?.unsubscribeSession(prevRef.nodeId, prevRef.sessionId);
        callbacksRef.current.abortDemoTurn();
      }

      onRemoteSelected();
      activeRemoteRefCurrent.current = { nodeId, sessionId };
      setActiveRemoteRef({ nodeId, sessionId });
      onErrorRef.current(null);

      const key = remoteSessionKey(nodeId, sessionId);
      const seedHeader = nodesRef.current
        .find((n) => n.nodeId === nodeId)
        ?.sessions?.find((s) => s.id === sessionId);

      if (connection?.demoMode) {
        callbacksRef.current.selectDemoSession(nodeId, sessionId, seedHeader);
        return;
      }

      const existing = remoteSessionsRef.current[key];
      if (!existing) {
        setRemoteSessionsByKey((prev) => ({
          ...prev,
          [key]: createInitialRemoteSessionState(nodeId, sessionId, seedHeader),
        }));
      }
      hubSocketRef.current?.subscribeSession(nodeId, sessionId, "manual", existing?.seq);
    },
    [
      activeRemoteRefCurrent,
      connection?.demoMode,
      hubSocketRef,
      nodesRef,
      onErrorRef,
      onRemoteSelected,
      remoteSessionsRef,
      setActiveRemoteRef,
      setRemoteSessionsByKey,
    ],
  );

  const retrySubscribeActiveSession = useCallback(() => {
    const active = activeRemoteRefCurrent.current;
    if (!active || connection?.demoMode) return;
    const key = remoteSessionKey(active.nodeId, active.sessionId);
    setRemoteSessionsByKey((prev) => {
      const cur = prev[key];
      if (!cur) return prev;
      return {
        ...prev,
        [key]: { ...cur, loading: true, subscribeTimedOut: false, error: null },
      };
    });
    hubSocketRef.current?.subscribeSession(active.nodeId, active.sessionId, "manual", 0);
  }, [activeRemoteRefCurrent, connection?.demoMode, hubSocketRef, setRemoteSessionsByKey]);

  const resetSocketState = useCallback(() => {
    resyncCooldownRef.current = {};
    hubSocketRef.current?.close();
    hubSocketRef.current = null;
    setHubSocket(null);
    setWsStatus("disconnected");
  }, [hubSocketRef, setHubSocket, setWsStatus]);

  return {
    selectRemoteSession,
    retrySubscribeActiveSession,
    resetSocketState,
  };
}
