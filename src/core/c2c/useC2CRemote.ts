import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { HubSocket, type HubSocketStatus } from "../api/hubSocket";
import {
  MAX_BROADCAST_TARGETS,
  type ApprovalOutcome,
  type BranchBroadcastResult,
  type BranchLandBatchResult,
  type BranchLandResult,
  type BranchLandedBy,
  type BranchPeekResult,
  type BranchReturnPolicy,
  type BranchTargetSpec,
  type ComposerAttachment,
  type HubNodeInfo,
  type MainlineResetResult,
  type PromptAttachmentSummary,
  type PromptDispatchMode,
  type PromptQueueControlAction,
  type RemoteApprovalRequest,
  type RemoteSessionHeader,
  type RemoteSessionRef,
  type RemoteSessionState,
  type SessionEntryDetailResult,
  type ShellCompletionItem,
  type ShellCompletionResult,
  type ShellHighlightResult,
  type SideBranchRecord,
} from "../api/types";
import { buildDemoRemoteSessionState } from "../demo/fixtures";
import {
  BYPASS_PERMISSIONS_MODE_ID,
  applyApprovalRequested,
  applyApprovalResolved,
  applyBranchDisposed,
  applyChildCompletedEvent,
  applyNodeInventory,
  applySessionDelta,
  applySessionSnapshot,
  backfillNodeAgentCapabilities,
  countActiveBranches,
  createInitialRemoteSessionState,
  extractHeaderConfigSummary,
  getStreamingBranchIds,
  hasDeltaSeqGap,
  hydrateNodesWithAgentCache,
  isActiveMainlineEntry,
  isActiveTurnSessionStatus,
  isPlaceholderTitle,
  mergeNodeInventoryIntoSessionState,
  mergeNodePresence,
  normalizeConfigOptions,
  prependRemoteEntriesPage,
  shouldResyncFromInventory,
  remoteSessionKey,
  saveCachedNodeAgents,
  upsertNodeSessionHeader,
} from "./remoteSessionState";
import { stripClientAttachmentFields } from "./fileTransfer";
import { useC2CDetailStore } from "./c2cDetailStore";
import { useC2CDemoBranchEngine } from "./c2cDemoBranchEngine";
import { useC2CDemoSessionEngine } from "./c2cDemoSessionEngine";
import { useC2CMediaCache } from "./c2cMediaCache";
import {
  isUnsupportedBatchLandError,
  nextCredentialScope,
  type CreateRemoteSessionFormInput,
  type CredentialScopeState,
  type RemoteFilePreviewRequest,
  type RemoteShellInfo,
  type UseC2CRemoteOptions,
} from "./c2cTypes";

export type { RemoteFilePreviewRequest, UseC2CRemoteOptions };

export function useC2CRemote({
  client,
  connection,
  nodes,
  setNodes,
  deviceName,
  locale,
  onError,
  onRemoteSelected,
}: UseC2CRemoteOptions) {
  const [wsStatus, setWsStatus] = useState<HubSocketStatus>("disconnected");
  const [hubSocket, setHubSocket] = useState<HubSocket | null>(null);
  const [activeRemoteRef, setActiveRemoteRef] = useState<RemoteSessionRef | null>(null);
  const [remoteSessionsByKey, setRemoteSessionsByKey] = useState<
    Record<string, RemoteSessionState>
  >({});
  const [creatingRemoteNodeId, setCreatingRemoteNodeId] = useState<string | null>(null);
  const [decidingApprovalIds, setDecidingApprovalIds] = useState<Set<string>>(() => new Set());
  const [updatingConfigId, setUpdatingConfigId] = useState<string | null>(null);
  const [switchingProvider, setSwitchingProvider] = useState(false);
  const [loadingMoreNodeIds, setLoadingMoreNodeIds] = useState<Set<string>>(() => new Set());

  const [runningRemoteShell, setRunningRemoteShell] = useState(false);
  const [remoteShellInfo, setRemoteShellInfo] = useState<RemoteShellInfo | null>(null);

  const demoDynamicDetailsRef = useRef<Map<string, SessionEntryDetailResult>>(
    new Map(),
  );
  const hubSocketRef = useRef<HubSocket | null>(null);
  const resyncCooldownRef = useRef<Record<string, number>>({});
  const activeRemoteRefCurrent = useRef<RemoteSessionRef | null>(null);
  const remoteSessionsRef = useRef<Record<string, RemoteSessionState>>({});
  const nodesRef = useRef<HubNodeInfo[]>([]);
  const onErrorRef = useRef(onError);
  const credentialScopeRef = useRef<CredentialScopeState>(
    nextCredentialScope(null, connection),
  );
  credentialScopeRef.current = nextCredentialScope(
    credentialScopeRef.current,
    connection,
  );
  const lastConnectionScopeEpochRef = useRef<number>(
    credentialScopeRef.current.epoch,
  );

  activeRemoteRefCurrent.current = activeRemoteRef;
  remoteSessionsRef.current = remoteSessionsByKey;
  nodesRef.current = nodes;
  onErrorRef.current = onError;

  const activeRemoteSession = useMemo(() => {
    if (!activeRemoteRef) return null;
    const key = remoteSessionKey(activeRemoteRef.nodeId, activeRemoteRef.sessionId);
    return (
      remoteSessionsByKey[key] ??
      createInitialRemoteSessionState(activeRemoteRef.nodeId, activeRemoteRef.sessionId)
    );
  }, [activeRemoteRef, remoteSessionsByKey]);

  const activeRemoteNodeId = activeRemoteRef?.nodeId ?? null;
  const activeRemoteWorkspace = activeRemoteSession?.header.workspacePath ?? null;
  const activeRemoteAgentId = activeRemoteSession?.header.agentId ?? null;

  const demoSessionEngine = useC2CDemoSessionEngine({
    locale,
    deviceName,
    nodesRef,
    setNodes,
    remoteSessionsRef,
    setRemoteSessionsByKey,
    demoDynamicDetailsRef,
  });

  const demoBranchEngine = useC2CDemoBranchEngine({
    activeRemoteRefCurrent,
    remoteSessionsRef,
    setRemoteSessionsByKey,
    nodesRef,
    setNodes,
    onErrorRef,
    demoDynamicDetailsRef,
  });

  const mediaCache = useC2CMediaCache({
    client,
    connection,
    wsStatus,
    activeRemoteRefCurrent,
    activeRemoteNodeId,
    activeRemoteWorkspace,
    activeRemoteAgentId,
    remoteSessionsRef,
    hubSocketRef,
    credentialScopeRef,
    demoHandlers: demoSessionEngine.mediaDemoHandlers,
  });

  const detailStore = useC2CDetailStore({
    connection,
    activeRemoteRef,
    activeRemoteRefCurrent,
    hubSocketRef,
    demoDynamicDetailsRef,
    loadEntryAssetImage: mediaCache.loadEntryAssetImage,
  });

  const clearConnectionScopedCaches = useCallback(() => {
    detailStore.clearAllDetailState();
    mediaCache.clearConnectionScopedMediaCaches();
  }, [detailStore.clearAllDetailState, mediaCache.clearConnectionScopedMediaCaches]);

  const activeRemoteNode = useMemo(() => {
    if (!activeRemoteRef) return null;
    return nodes.find((n) => n.nodeId === activeRemoteRef.nodeId) ?? null;
  }, [activeRemoteRef, nodes]);

  const isRemoteBusy = useMemo(() => {
    if (!activeRemoteSession) return false;
    if (isActiveTurnSessionStatus(activeRemoteSession.header.status)) return true;
    return activeRemoteSession.entries.some(
      (e) =>
        isActiveMainlineEntry(e) && e.type === "assistant_message" && Boolean(e.isStreaming),
    );
  }, [activeRemoteSession]);

  const streamingBranchIds = useMemo(() => {
    if (!activeRemoteSession) return new Set<string>();
    return getStreamingBranchIds(
      activeRemoteSession.entries,
      activeRemoteSession.sideBranches,
    );
  }, [activeRemoteSession]);

  const [landingBranchIds, setLandingBranchIds] = useState<Set<string>>(() => new Set());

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

    const socket = new HubSocket(client, {
      onStatusChange: (status) => {
        setWsStatus(status);
        if (status !== "connected") {
          detailStore.onSocketDisconnected();
        }
      },
      onAuthError: () => {
        onErrorRef.current("Session token expired or revoked. Please reconnect.");
      },
      onError: (code, message) => {
        onErrorRef.current(message);
        const active = activeRemoteRefCurrent.current;
        if (
          code === "approval_already_resolved" ||
          code === "invalid_approval_option" ||
          code === "approval_reply_failed"
        ) {
          setDecidingApprovalIds((prev) => (prev.size > 0 ? new Set() : prev));
          if (active) {
            hubSocketRef.current?.subscribeSession(
              active.nodeId,
              active.sessionId,
              "auto",
              0,
            );
          }
          return;
        }
        if (active && code === "page_timeout") {
          const key = remoteSessionKey(active.nodeId, active.sessionId);
          setRemoteSessionsByKey((prev) => {
            const cur = prev[key];
            if (!cur || !cur.loading || cur.entries.length > 0) return prev;
            return {
              ...prev,
              [key]: { ...cur, subscribeTimedOut: true },
            };
          });
          return;
        }
        if (
          active &&
          (code === "subscribe_failed" ||
            code === "session_not_found" ||
            code === "engine_unavailable" ||
            code === "node_offline")
        ) {
          const key = remoteSessionKey(active.nodeId, active.sessionId);
          setRemoteSessionsByKey((prev) => {
            const cur = prev[key];
            if (!cur || !cur.loading) return prev;
            return {
              ...prev,
              [key]: {
                ...cur,
                loading: false,
                subscribeTimedOut: false,
                error: { message },
              },
            };
          });
        }
      },
      onNodePresence: (incomingNodes) => {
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
      },
      onNodeInventory: (inventory) => {
        if (inventory.nodeId && Array.isArray(inventory.agents) && inventory.agents.length > 0) {
          saveCachedNodeAgents(inventory.nodeId, inventory.agents);
          mediaCache.invalidateNodeSkillsCache(inventory.nodeId);
        }
        setNodes((prev) => applyNodeInventory(prev, inventory));
        if (inventory.nodeId && Array.isArray(inventory.sessions) && inventory.sessions.length > 0) {
          const active = activeRemoteRefCurrent.current;
          let shouldResyncActive = false;
          if (active && active.nodeId === inventory.nodeId) {
            const activeSess = inventory.sessions.find((s) => s.id === active.sessionId);
            const activeCached =
              remoteSessionsRef.current[remoteSessionKey(inventory.nodeId, active.sessionId)];
            if (activeSess && activeCached && shouldResyncFromInventory(activeCached, activeSess)) {
              shouldResyncActive = true;
            }
          }
          setRemoteSessionsByKey((prev) => {
            let mutated = false;
            const next: Record<string, RemoteSessionState> = { ...prev };
            for (const sess of inventory.sessions ?? []) {
              const key = remoteSessionKey(inventory.nodeId, sess.id);
              const cached = next[key];
              if (cached) {
                next[key] = mergeNodeInventoryIntoSessionState(cached, sess);
                mutated = true;
              }
            }
            return mutated ? next : prev;
          });
          if (shouldResyncActive && active) {
            requestSessionResync(active.nodeId, active.sessionId);
          }
        }
      },
      onSessionSnapshot: (nodeId, snapshot) => {
        const sessionId = snapshot.header?.id;
        if (!sessionId) return;
        const key = remoteSessionKey(nodeId, sessionId);
        const nextState = applySessionSnapshot(
          remoteSessionsRef.current[key],
          nodeId,
          snapshot,
          { preValidated: true },
        );
        remoteSessionsRef.current = {
          ...remoteSessionsRef.current,
          [key]: nextState,
        };
        const mergedHeader = nextState.header;
        const activeApprovalIds = new Set<string>(snapshot.pendingApprovalIds);
        for (const approval of nextState.pendingApprovals) {
          activeApprovalIds.add(approval.approvalId);
        }
        setRemoteSessionsByKey((prev) => ({
          ...prev,
          [key]: applySessionSnapshot(prev[key], nodeId, snapshot, {
            preValidated: true,
          }),
        }));
        setDecidingApprovalIds((prev) => {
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
        });
        const headerToSync = mergedHeader ?? snapshot.header;
        const normalizedSnapshotOpts = Array.isArray(snapshot.configOptions)
          ? normalizeConfigOptions(snapshot.configOptions)
          : [];
        if (headerToSync || normalizedSnapshotOpts.length > 0) {
          setNodes((prev) => {
            let next = headerToSync
              ? upsertNodeSessionHeader(prev, nodeId, headerToSync)
              : prev;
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
        detailStore.onResyncSnapshot(
          nodeId,
          sessionId,
          snapshot.entries,
          activeApprovalIds,
        );
      },
      onSessionDelta: (nodeId, delta) => {
        const key = remoteSessionKey(nodeId, delta.sessionId);
        const currentState =
          remoteSessionsRef.current[key] ??
          createInitialRemoteSessionState(nodeId, delta.sessionId);
        const seqGap = hasDeltaSeqGap(currentState.seq, delta.seq);
        const nextState = applySessionDelta(currentState, delta, {
          preValidated: true,
        });
        remoteSessionsRef.current = {
          ...remoteSessionsRef.current,
          [key]: nextState,
        };

        mediaCache.seedPendingImagesFromDelta(
          nodeId,
          delta.sessionId,
          nextState.header.workspacePath || currentState.header.workspacePath,
          delta.ops,
        );

        setRemoteSessionsByKey((prev) => {
          const base =
            prev[key] ?? createInitialRemoteSessionState(nodeId, delta.sessionId);
          return {
            ...prev,
            [key]: applySessionDelta(base, delta),
          };
        });
        if (seqGap) {
          requestSessionResync(nodeId, delta.sessionId);
        }

        detailStore.onDeltaDetailTags(nodeId, delta.sessionId, delta.ops);

        // Sync every header-affecting change across the entire coalesced delta
        // batch (title_update, first user_prompt displayTitle, status_update,
        // config_options_replace, provider_handoff) into the Sidebar node list.
        const prevH = currentState.header;
        const nextH = nextState.header;
        const headerChanged =
          prevH.title !== nextH.title ||
          prevH.customTitle !== nextH.customTitle ||
          prevH.status !== nextH.status ||
          prevH.activityState !== nextH.activityState ||
          prevH.agentId !== nextH.agentId ||
          prevH.currentModelId !== nextH.currentModelId ||
          prevH.currentModelLabel !== nextH.currentModelLabel ||
          prevH.currentThoughtLevelLabel !== nextH.currentThoughtLevelLabel ||
          prevH.currentModeId !== nextH.currentModeId ||
          prevH.activeBranchCount !== nextH.activeBranchCount ||
          prevH.mainlineEpoch !== nextH.mainlineEpoch;

        if (headerChanged) {
          setNodes((prev) =>
            upsertNodeSessionHeader(prev, nodeId, {
              id: delta.sessionId,
              nodeId,
              ...(nextH.title ? { title: nextH.title } : {}),
              ...(nextH.customTitle !== undefined ? { customTitle: nextH.customTitle } : {}),
              ...(nextH.status ? { status: nextH.status } : {}),
              ...(nextH.activityState ? { activityState: nextH.activityState } : {}),
              ...(nextH.agentId ? { agentId: nextH.agentId } : {}),
              ...(nextH.currentModelId !== undefined
                ? { currentModelId: nextH.currentModelId }
                : {}),
              ...(nextH.currentModelLabel !== undefined
                ? { currentModelLabel: nextH.currentModelLabel }
                : {}),
              ...(nextH.currentThoughtLevelLabel !== undefined
                ? { currentThoughtLevelLabel: nextH.currentThoughtLevelLabel }
                : {}),
              ...(nextH.currentModeId !== undefined ? { currentModeId: nextH.currentModeId } : {}),
              ...(nextH.activeBranchCount !== undefined
                ? { activeBranchCount: nextH.activeBranchCount }
                : {}),
              ...(nextH.mainlineEpoch !== undefined
                ? { mainlineEpoch: nextH.mainlineEpoch }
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
            [key]: applyApprovalRequested(base, normalized, {
              preValidated: true,
            }),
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
        detailStore.onApprovalResolved(resolved.approvalId);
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
      onBranchDisposed: (nodeId, disposed) => {
        const resolvedNodeId = nodeId || activeRemoteRefCurrent.current?.nodeId || "";
        if (!resolvedNodeId || !disposed.sessionId) return;
        const key = remoteSessionKey(resolvedNodeId, disposed.sessionId);
        setRemoteSessionsByKey((prev) => {
          const base = prev[key];
          if (!base) return prev;
          const next = applyBranchDisposed(base, disposed);
          if (next === base) return prev;
          return { ...prev, [key]: next };
        });
      },
      onChildCompleted: (event) => {
        const parentSessionId = event.parentSessionId.trim();
        if (!parentSessionId) return;
        setRemoteSessionsByKey((prev) => {
          const explicitNodeId = event.parentNodeId?.trim();
          let targetKey: string | null = null;
          if (explicitNodeId) {
            const candidate = remoteSessionKey(explicitNodeId, parentSessionId);
            if (prev[candidate]) {
              targetKey = candidate;
            }
          } else {
            const active = activeRemoteRefCurrent.current;
            if (active && active.sessionId === parentSessionId) {
              const activeKey = remoteSessionKey(active.nodeId, active.sessionId);
              if (prev[activeKey]) {
                targetKey = activeKey;
              }
            }
            if (!targetKey) {
              const sourceNodeId = event.sourceNodeId.trim();
              if (sourceNodeId) {
                const sameNodeKey = remoteSessionKey(sourceNodeId, parentSessionId);
                if (prev[sameNodeKey]) {
                  targetKey = sameNodeKey;
                }
              }
            }
            if (!targetKey) {
              for (const [k, st] of Object.entries(prev)) {
                if (st.sessionId === parentSessionId) {
                  targetKey = k;
                  break;
                }
              }
            }
          }
          if (!targetKey) return prev;
          const base = prev[targetKey];
          if (!base) return prev;
          const next = applyChildCompletedEvent(base, event);
          if (next === base) return prev;
          return { ...prev, [targetKey]: next };
        });
      },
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
  }, [clearConnectionScopedCaches, client, connection, setNodes]);

  const detachRemote = useCallback(() => {
    const prevRef = activeRemoteRefCurrent.current;
    if (prevRef) {
      detailStore.stopSessionDetailControllers(prevRef.nodeId, prevRef.sessionId);
      hubSocketRef.current?.unsubscribeSession(prevRef.nodeId, prevRef.sessionId);
    }
    demoSessionEngine.abortDemoTurn();
    activeRemoteRefCurrent.current = null;
    setActiveRemoteRef(null);
    setRemoteShellInfo(null);
    mediaCache.resetPreviewAndCachesOnDetach();
  }, [
    demoSessionEngine.abortDemoTurn,
    detailStore.stopSessionDetailControllers,
    mediaCache.resetPreviewAndCachesOnDetach,
  ]);

  const resetRemote = useCallback(() => {
    demoSessionEngine.abortDemoTurn();
    resyncCooldownRef.current = {};
    demoBranchEngine.clearDemoResetUndo();
    remoteSessionsRef.current = {};
    activeRemoteRefCurrent.current = null;
    clearConnectionScopedCaches();
    hubSocketRef.current?.close();
    hubSocketRef.current = null;
    setHubSocket(null);
    setWsStatus("disconnected");
    setActiveRemoteRef(null);
    setRemoteSessionsByKey({});
    setDecidingApprovalIds(new Set());
    setLandingBranchIds(new Set());
    setLoadingMoreNodeIds(new Set());
    setUpdatingConfigId(null);
    setSwitchingProvider(false);
    setRemoteShellInfo(null);
    mediaCache.resetPreviewOnReset();
  }, [
    clearConnectionScopedCaches,
    demoBranchEngine.clearDemoResetUndo,
    demoSessionEngine.abortDemoTurn,
    mediaCache.resetPreviewOnReset,
  ]);

  const selectRemoteSession = useCallback(
    (nodeId: string, sessionId: string) => {
      const prevRef = activeRemoteRefCurrent.current;
      if (prevRef && (prevRef.nodeId !== nodeId || prevRef.sessionId !== sessionId)) {
        detailStore.stopSessionDetailControllers(prevRef.nodeId, prevRef.sessionId);
        hubSocketRef.current?.unsubscribeSession(prevRef.nodeId, prevRef.sessionId);
        demoSessionEngine.abortDemoTurn();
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
        demoSessionEngine.selectDemoSession(nodeId, sessionId, seedHeader);
        return;
      }

      const existing = remoteSessionsRef.current[key];
      if (!existing) {
        setRemoteSessionsByKey((prev) => ({
          ...prev,
          [key]: createInitialRemoteSessionState(nodeId, sessionId, seedHeader),
        }));
      }
      hubSocketRef.current?.subscribeSession(
        nodeId,
        sessionId,
        "manual",
        existing?.seq,
      );
    },
    [connection?.demoMode, onRemoteSelected],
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
        [key]: {
          ...cur,
          loading: true,
          subscribeTimedOut: false,
          error: null,
        },
      };
    });
    hubSocketRef.current?.subscribeSession(
      active.nodeId,
      active.sessionId,
      "manual",
      0,
    );
  }, [connection?.demoMode]);

  const loadOlderRemoteEntries = useCallback(async () => {
    const active = activeRemoteRefCurrent.current;
    if (!active || !connection || connection.demoMode) return;
    const key = remoteSessionKey(active.nodeId, active.sessionId);
    const cur = remoteSessionsRef.current[key];
    if (!cur || !cur.hasMoreBefore || cur.loadingMoreBefore) return;
    const socket = hubSocketRef.current;
    if (!socket) return;

    setRemoteSessionsByKey((prev) => {
      const latest = prev[key];
      if (!latest) return prev;
      return { ...prev, [key]: { ...latest, loadingMoreBefore: true, loadMoreError: null } };
    });
    try {
      const page = await socket.fetchSessionEntriesPage({
        nodeId: active.nodeId,
        sessionId: active.sessionId,
        beforeCursor: cur.nextBeforeCursor ?? null,
        maxEntries: 60,
      });
      setRemoteSessionsByKey((prev) => {
        const latest = prev[key];
        if (!latest) return prev;
        return {
          ...prev,
          [key]: prependRemoteEntriesPage(latest, page, { preValidated: true }),
        };
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to load earlier messages";
      setRemoteSessionsByKey((prev) => {
        const latest = prev[key];
        if (!latest) return prev;
        return {
          ...prev,
          [key]: { ...latest, loadingMoreBefore: false, loadMoreError: msg },
        };
      });
      onErrorRef.current(msg);
    }
  }, [connection]);

  const loadMoreNodeSessions = useCallback(
    async (nodeId: string) => {
      if (!connection || connection.demoMode) return;
      const node = nodesRef.current.find((n) => n.nodeId === nodeId);
      if (!node || !node.hasMoreSessions) return;
      const socket = hubSocketRef.current;
      if (!socket) return;

      setLoadingMoreNodeIds((prev) => {
        const next = new Set(prev);
        next.add(nodeId);
        return next;
      });
      try {
        const offset = node.sessions?.length ?? 0;
        const page = await socket.listNodeSessions({ nodeId, offset, limit: 40 });
        setNodes((prev) =>
          prev.map((n) => {
            if (n.nodeId !== nodeId) return n;
            const existing = n.sessions ?? [];
            const seen = new Set(existing.map((s) => s.id));
            const merged = [...existing, ...page.sessions.filter((s) => !seen.has(s.id))];
            return {
              ...n,
              sessions: merged,
              totalSessionCount: Math.max(page.totalCount, merged.length),
              activeSessionCount: Math.max(page.totalCount, merged.length),
              hasMoreSessions: page.hasMore && merged.length < page.totalCount,
            };
          }),
        );
      } catch (err) {
        onErrorRef.current(
          err instanceof Error ? err.message : "Failed to load more node sessions",
        );
      } finally {
        setLoadingMoreNodeIds((prev) => {
          const next = new Set(prev);
          next.delete(nodeId);
          return next;
        });
      }
    },
    [connection, setNodes],
  );

  const createRemoteSession = useCallback(
    async (nodeId: string, input: CreateRemoteSessionFormInput) => {
      if (!connection) return;
      onErrorRef.current(null);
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
          const demoState = buildDemoRemoteSessionState(nodeId, sessionId, createdHeader);
          remoteSessionsRef.current = {
            ...remoteSessionsRef.current,
            [key]: demoState,
          };
          setRemoteSessionsByKey((prev) => ({
            ...prev,
            [key]: demoState,
          }));
          selectRemoteSession(nodeId, sessionId);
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
        selectRemoteSession(nodeId, created.sessionId);
      } catch (err) {
        onErrorRef.current(
          err instanceof Error ? err.message : "Failed to create remote session",
        );
      } finally {
        setCreatingRemoteNodeId(null);
      }
    },
    [connection, selectRemoteSession, setNodes],
  );

  const sendRemotePrompt = useCallback(
    async (
      prompt: string,
      opts?: {
        targetRef?: RemoteSessionRef;
        attachments?: ComposerAttachment[];
        workflowModeName?: string;
        dispatchMode?: PromptDispatchMode;
        configOverrides?: Record<string, string>;
        restoreConfigAfterTurn?: Record<string, string>;
        forceInterrupt?: boolean;
      },
    ): Promise<boolean> => {
      const target = opts?.targetRef ?? activeRemoteRef;
      if (!connection || !target) return false;
      const isAwaitingBoundary =
        !opts?.targetRef && activeRemoteSession?.steerPhase === "awaiting_tool_boundary";
      const effectiveDispatchMode: PromptDispatchMode =
        opts?.dispatchMode ?? (!opts?.targetRef && isRemoteBusy ? "enqueue" : "normal");
      const effectiveForceInterrupt = Boolean(
        opts?.forceInterrupt ||
          (effectiveDispatchMode === "steer" && isAwaitingBoundary),
      );
      const hasContent =
        prompt.trim().length > 0 ||
        Boolean(opts?.attachments && opts.attachments.length > 0) ||
        Boolean(opts?.workflowModeName) ||
        effectiveForceInterrupt;
      if (!hasContent) return false;
      onErrorRef.current(null);

      if (connection.demoMode) {
        return demoSessionEngine.sendDemoPrompt(
          target,
          prompt,
          opts,
          isRemoteBusy,
          effectiveDispatchMode,
          effectiveForceInterrupt,
        );
      }

      try {
        const socket = hubSocketRef.current;
        if (!socket) {
          throw new Error("Hub WebSocket is not connected.");
        }
        mediaCache.recordPendingSentImages(
          target.nodeId,
          target.sessionId,
          opts?.attachments,
        );
        const wireAttachments = opts?.attachments?.map(stripClientAttachmentFields);
        socket.sendPrompt({
          nodeId: target.nodeId,
          sessionId: target.sessionId,
          prompt,
          attachments: wireAttachments,
          workflowModeName: opts?.workflowModeName,
          dispatchMode: effectiveDispatchMode,
          configOverrides: opts?.configOverrides,
          restoreConfigAfterTurn: opts?.restoreConfigAfterTurn,
          forceInterrupt: effectiveForceInterrupt || undefined,
          senderDeviceName: deviceName || "Polyglot Web",
        });
        return true;
      } catch (err) {
        onErrorRef.current(err instanceof Error ? err.message : "Failed to send remote prompt");
        return false;
      }
    },
    [
      activeRemoteRef,
      activeRemoteSession?.steerPhase,
      connection,
      demoSessionEngine.sendDemoPrompt,
      deviceName,
      isRemoteBusy,
      mediaCache.recordPendingSentImages,
    ],
  );

  const forceInterruptSteer = useCallback(async (): Promise<boolean> => {
    return sendRemotePrompt("", {
      dispatchMode: "steer",
      forceInterrupt: true,
    });
  }, [sendRemotePrompt]);

  const controlRemoteQueue = useCallback(
    async (
      action: PromptQueueControlAction,
      opts?: {
        itemId?: string;
        text?: string;
        pauseReason?: string;
      },
    ): Promise<boolean> => {
      const target = activeRemoteRefCurrent.current;
      if (!target || !connection) return false;
      onErrorRef.current(null);

      if (connection.demoMode) {
        demoSessionEngine.controlDemoQueue(target, action, opts);
        return true;
      }

      try {
        const socket = hubSocketRef.current;
        if (!socket) {
          throw new Error("Hub WebSocket is not connected.");
        }
        await socket.controlPromptQueue({
          nodeId: target.nodeId,
          sessionId: target.sessionId,
          action,
          itemId: opts?.itemId,
          text: opts?.text,
          pauseReason: opts?.pauseReason,
        });
        return true;
      } catch (err) {
        onErrorRef.current(
          err instanceof Error ? err.message : "Failed to update remote prompt queue",
        );
        return false;
      }
    },
    [connection, demoSessionEngine.controlDemoQueue],
  );

  const runRemoteShell = useCallback(
    async (command: string, sharedWithAgent: boolean): Promise<boolean> => {
      const target = activeRemoteRefCurrent.current;
      const trimmed = command.trim();
      if (!target || !trimmed || !connection) return false;
      onErrorRef.current(null);
      const key = remoteSessionKey(target.nodeId, target.sessionId);
      const workspacePath = remoteSessionsRef.current[key]?.header.workspacePath;

      if (connection.demoMode) {
        demoSessionEngine.runDemoShell(target, trimmed, sharedWithAgent, workspacePath);
        return true;
      }

      setRunningRemoteShell(true);
      try {
        const socket = hubSocketRef.current;
        if (!socket) {
          throw new Error("Hub WebSocket is not connected.");
        }
        await socket.runSessionShell({
          nodeId: target.nodeId,
          sessionId: target.sessionId,
          command: trimmed,
          sharedWithAgent,
          workspacePath,
        });
        return true;
      } catch (err) {
        onErrorRef.current(
          err instanceof Error ? err.message : "Failed to run remote shell command",
        );
        return false;
      } finally {
        setRunningRemoteShell(false);
      }
    },
    [connection, demoSessionEngine.runDemoShell],
  );

  const highlightNodeShell = useCallback(
    async (
      nodeId: string,
      command: string,
      workspacePath?: string,
    ): Promise<ShellHighlightResult> => {
      if (!nodeId || !connection) return { spans: [] };
      if (connection.demoMode) {
        const res = demoSessionEngine.highlightDemoShell(command);
        setRemoteShellInfo({ platform: res.platform, shellName: res.shellName });
        return res;
      }
      const socket = hubSocketRef.current;
      if (!socket || socket.getStatus() !== "connected") {
        return { spans: [] };
      }
      try {
        const res = await socket.highlightShell({
          nodeId,
          command,
          workspacePath,
        });
        if (res.platform || res.shellName) {
          setRemoteShellInfo({ platform: res.platform, shellName: res.shellName });
        }
        return res;
      } catch {
        return { spans: [] };
      }
    },
    [connection, demoSessionEngine.highlightDemoShell],
  );

  const highlightRemoteShell = useCallback(
    async (command: string): Promise<ShellHighlightResult> => {
      const target = activeRemoteRefCurrent.current;
      if (!target) return { spans: [] };
      const key = remoteSessionKey(target.nodeId, target.sessionId);
      const workspacePath = remoteSessionsRef.current[key]?.header.workspacePath;
      return highlightNodeShell(target.nodeId, command, workspacePath);
    },
    [highlightNodeShell],
  );

  const completeNodeShell = useCallback(
    async (
      nodeId: string,
      command: string,
      cursorOffset: number,
      workspacePath?: string,
    ): Promise<ShellCompletionResult> => {
      const empty: ShellCompletionResult = {
        replaceStart: cursorOffset,
        replaceEnd: cursorOffset,
        prefix: "",
        commonPrefix: "",
        items: [],
      };
      if (!nodeId || !connection) return empty;
      if (connection.demoMode) {
        return demoSessionEngine.completeDemoShell(command, cursorOffset);
      }
      const socket = hubSocketRef.current;
      if (!socket || socket.getStatus() !== "connected") {
        return empty;
      }
      try {
        return await socket.completeShell({
          nodeId,
          command,
          cursorOffset,
          workspacePath,
        });
      } catch {
        return empty;
      }
    },
    [connection],
  );

  const completeRemoteShell = useCallback(
    async (command: string, cursorOffset: number): Promise<ShellCompletionResult> => {
      const target = activeRemoteRefCurrent.current;
      if (!target) {
        return {
          replaceStart: cursorOffset,
          replaceEnd: cursorOffset,
          prefix: "",
          commonPrefix: "",
          items: [],
        };
      }
      const key = remoteSessionKey(target.nodeId, target.sessionId);
      const workspacePath = remoteSessionsRef.current[key]?.header.workspacePath;
      return completeNodeShell(target.nodeId, command, cursorOffset, workspacePath);
    },
    [completeNodeShell],
  );

  const searchNodeWorkspaceFiles = useCallback(
    async (
      nodeId: string,
      query: string,
      workspacePath?: string,
    ): Promise<ShellCompletionItem[]> => {
      const trimmed = query.trim();
      if (!nodeId || !connection) return [];
      const seen = new Set<string>();
      const out: ShellCompletionItem[] = [];
      const syntheticCmd = `cat ${trimmed}`;
      const res = await completeNodeShell(
        nodeId,
        syntheticCmd,
        syntheticCmd.length,
        workspacePath,
      );
      for (const item of res.items) {
        if (item.kind === "file" || item.kind === "directory") {
          const cleanVal = item.value.replace(/^["']|["']$/g, "");
          const normKey = cleanVal.replaceAll("\\", "/").toLowerCase();
          if (!normKey || seen.has(normKey)) continue;
          seen.add(normKey);
          out.push({
            ...item,
            value: cleanVal,
            label: item.label || cleanVal,
          });
        }
      }
      return out.slice(0, 40);
    },
    [completeNodeShell, connection],
  );

  const searchRemoteWorkspaceFiles = useCallback(
    async (query: string): Promise<ShellCompletionItem[]> => {
      const trimmed = query.trim();
      const target = activeRemoteRefCurrent.current;
      if (!target || !connection) return [];
      const sessKey = remoteSessionKey(target.nodeId, target.sessionId);
      const session = remoteSessionsRef.current[sessKey];

      // 1. Zero-latency file candidates already referenced in the session transcript
      const seen = new Set<string>();
      const out: ShellCompletionItem[] = [];
      const lowerQ = trimmed.toLowerCase();

      const addItem = (item: ShellCompletionItem) => {
        const normKey = item.value.replaceAll("\\", "/").toLowerCase();
        if (!normKey || seen.has(normKey)) return;
        seen.add(normKey);
        out.push(item);
      };

      if (session) {
        for (const touched of session.touchedFiles ?? []) {
          const p = touched.path.trim();
          if (!p) continue;
          if (!lowerQ || p.toLowerCase().includes(lowerQ)) {
            addItem({
              value: p,
              label: p,
              kind: "file",
              detail: "Touched in thread",
            });
          }
        }
        for (const entry of session.entries) {
          if (entry.detached) continue;
          if (entry.type === "tool_call") {
            for (const f of entry.changedFiles ?? []) {
              const p = f.path.trim();
              if (!p) continue;
              if (!lowerQ || p.toLowerCase().includes(lowerQ)) {
                addItem({
                  value: p,
                  label: p,
                  kind: "file",
                  detail: "Modified in thread",
                });
              }
            }
          }
        }
      }

      // 2. Live remote workspace directory listing via Desktop's `shell.complete` path engine
      const syntheticCmd = `cat ${trimmed}`;
      const res = await completeRemoteShell(syntheticCmd, syntheticCmd.length);
      for (const item of res.items) {
        if (item.kind === "file" || item.kind === "directory") {
          const cleanVal = item.value.replace(/^["']|["']$/g, "");
          addItem({
            ...item,
            value: cleanVal,
            label: item.label || cleanVal,
          });
        }
      }

      return out.slice(0, 40);
    },
    [completeRemoteShell, connection],
  );

  const cancelRemoteTurn = useCallback(() => {
    if (!activeRemoteRef) return;
    if (connection?.demoMode) {
      demoSessionEngine.cancelDemoTurn(activeRemoteRef);
      return;
    }
    try {
      hubSocketRef.current?.cancelPrompt(activeRemoteRef.nodeId, activeRemoteRef.sessionId);
    } catch (err) {
      onErrorRef.current(err instanceof Error ? err.message : "Failed to cancel remote turn");
    }
  }, [activeRemoteRef, connection?.demoMode, demoSessionEngine.cancelDemoTurn]);

  const decideApproval = useCallback(
    (approval: RemoteApprovalRequest, outcome: ApprovalOutcome) => {
      const nodeId = approval.nodeId || activeRemoteRef?.nodeId;
      if (!nodeId || !connection) return;
      onErrorRef.current(null);

      if (connection.demoMode) {
        demoSessionEngine.decideDemoApproval(nodeId, approval, outcome);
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
        onErrorRef.current(
          err instanceof Error ? err.message : "Failed to submit approval decision",
        );
      }
    },
    [activeRemoteRef?.nodeId, connection, setNodes],
  );

  const setRemoteConfig = useCallback(
    async (configId: string, value: string) => {
      const target = activeRemoteRefCurrent.current;
      if (!target || !connection || !configId) return;
      onErrorRef.current(null);
      const key = remoteSessionKey(target.nodeId, target.sessionId);
      const prevState = remoteSessionsRef.current[key];
      if (!prevState) return;

      const isBypassMode = value === BYPASS_PERMISSIONS_MODE_ID;
      const wireConfigId = isBypassMode ? "mode" : configId;
      const matchesTargetOption = (opt: RemoteSessionState["configOptions"][number]) =>
        opt.id === configId || (isBypassMode && opt.id === "mode");
      const prevOptionValues = new Map<string, string>();
      for (const opt of prevState.configOptions) {
        if (matchesTargetOption(opt)) {
          prevOptionValues.set(opt.id, opt.currentValue);
        }
      }

      // Optimistically update local configOptions & header summary.
      const optimisticOptions = prevState.configOptions.map((opt) =>
        matchesTargetOption(opt) ? { ...opt, currentValue: value } : opt,
      );
      const summaryPatch: Partial<RemoteSessionHeader> = {
        ...extractHeaderConfigSummary(optimisticOptions),
        ...(isBypassMode ? { currentModeId: BYPASS_PERMISSIONS_MODE_ID } : {}),
      };
      const prevSummaryPatch: Partial<RemoteSessionHeader> = {};
      for (const field of Object.keys(summaryPatch) as Array<keyof RemoteSessionHeader>) {
        Object.assign(prevSummaryPatch, { [field]: prevState.header[field] });
      }
      setRemoteSessionsByKey((prev) => {
        const cur = prev[key];
        if (!cur) return prev;
        return {
          ...prev,
          [key]: {
            ...cur,
            configOptions: cur.configOptions.map((opt) =>
              matchesTargetOption(opt) ? { ...opt, currentValue: value } : opt,
            ),
            header: { ...cur.header, ...summaryPatch },
          },
        };
      });
      setNodes((prev) =>
        upsertNodeSessionHeader(prev, target.nodeId, {
          id: target.sessionId,
          nodeId: target.nodeId,
          ...summaryPatch,
        }),
      );

      if (connection.demoMode) {
        return;
      }

      setUpdatingConfigId(configId);
      try {
        const socket = hubSocketRef.current;
        if (!socket) {
          throw new Error("Hub WebSocket is not connected.");
        }
        await socket.setSessionConfig({
          nodeId: target.nodeId,
          sessionId: target.sessionId,
          configId: wireConfigId,
          value,
        });
      } catch (err) {
        // Targeted rollback: restore only optimistically edited fields and never resurrect cleared sessions.
        const buildHeaderRollbackPatch = (
          header: RemoteSessionHeader,
        ): Partial<RemoteSessionHeader> | null => {
          const patch: Partial<RemoteSessionHeader> = {};
          let changed = false;
          for (const field of Object.keys(summaryPatch) as Array<keyof RemoteSessionHeader>) {
            if (header[field] === summaryPatch[field]) {
              Object.assign(patch, { [field]: prevSummaryPatch[field] });
              changed = true;
            }
          }
          return changed ? patch : null;
        };
        setRemoteSessionsByKey((prev) => {
          const cur = prev[key];
          if (!cur) return prev;
          const rolledBackOptions = cur.configOptions.map((opt) => {
            const prevVal = prevOptionValues.get(opt.id);
            if (prevVal === undefined || opt.currentValue !== value) return opt;
            return { ...opt, currentValue: prevVal };
          });
          const headerPatch = buildHeaderRollbackPatch(cur.header);
          return {
            ...prev,
            [key]: {
              ...cur,
              configOptions: rolledBackOptions,
              header: headerPatch ? { ...cur.header, ...headerPatch } : cur.header,
            },
          };
        });
        if (remoteSessionsRef.current[key]) {
          setNodes((prev) =>
            prev.map((node) => {
              if (node.nodeId !== target.nodeId || !node.sessions) return node;
              let changed = false;
              const nextSessions = node.sessions.map((sess) => {
                if (sess.id !== target.sessionId) return sess;
                const headerPatch = buildHeaderRollbackPatch(sess);
                if (!headerPatch) return sess;
                changed = true;
                return { ...sess, ...headerPatch };
              });
              return changed ? { ...node, sessions: nextSessions } : node;
            }),
          );
        }
        onErrorRef.current(
          err instanceof Error ? err.message : "Failed to update remote session config",
        );
      } finally {
        setUpdatingConfigId(null);
      }
    },
    [connection, setNodes],
  );

  const switchRemoteProvider = useCallback(
    async (targetAgentId: string, opts?: { targetModelId?: string }) => {
      const target = activeRemoteRefCurrent.current;
      if (!target || !connection || !targetAgentId || isRemoteBusy) return;
      onErrorRef.current(null);
      const key = remoteSessionKey(target.nodeId, target.sessionId);
      const curState = remoteSessionsRef.current[key];
      const fromAgentId = curState?.header.agentId || "agent";
      if (fromAgentId === targetAgentId && !opts?.targetModelId) return;

      const node = nodesRef.current.find((n) => n.nodeId === target.nodeId);
      const targetAgentName =
        node?.agents?.find((a) => a.id === targetAgentId)?.name || targetAgentId;

      if (connection.demoMode) {
        demoSessionEngine.switchDemoProvider(
          target,
          fromAgentId,
          targetAgentId,
          targetAgentName,
        );
        return;
      }

      const prevStateSnapshot = curState;
      // Optimistically update the displayed agent so the selector transitions smoothly
      // without flickering or waiting for the full RPC round-trip.
      if (curState) {
        setRemoteSessionsByKey((prev) => {
          const cur = prev[key];
          if (!cur) return prev;
          return {
            ...prev,
            [key]: {
              ...cur,
              header: { ...cur.header, agentId: targetAgentId },
            },
          };
        });
      }

      setSwitchingProvider(true);
      try {
        const socket = hubSocketRef.current;
        if (!socket) {
          throw new Error("Hub WebSocket is not connected.");
        }
        const res = await socket.switchProvider({
          nodeId: target.nodeId,
          sessionId: target.sessionId,
          targetAgentId,
          targetModelId: opts?.targetModelId,
        });
        const nextConfigOptions = res.configOptions
          ? normalizeConfigOptions(res.configOptions)
          : null;
        const summary = nextConfigOptions ? extractHeaderConfigSummary(nextConfigOptions) : {};
        setRemoteSessionsByKey((prev) => {
          const cur = prev[key];
          if (!cur) return prev;
          return {
            ...prev,
            [key]: {
              ...cur,
              configOptions: nextConfigOptions ?? cur.configOptions,
              header: {
                ...cur.header,
                ...(res.session ?? {}),
                agentId: res.session?.agentId || targetAgentId,
                ...summary,
              },
            },
          };
        });
        setNodes((prev) => {
          let next = upsertNodeSessionHeader(prev, target.nodeId, {
            ...(res.session ?? { id: target.sessionId }),
            id: target.sessionId,
            nodeId: target.nodeId,
            agentId: res.session?.agentId || targetAgentId,
            ...summary,
          });
          if (nextConfigOptions && nextConfigOptions.length > 0) {
            next = backfillNodeAgentCapabilities(
              next,
              target.nodeId,
              res.session?.agentId || targetAgentId,
              nextConfigOptions,
            );
          }
          return next;
        });
      } catch (err) {
        if (prevStateSnapshot) {
          const prevAgentId = prevStateSnapshot.header.agentId;
          setRemoteSessionsByKey((prev) => {
            const cur = prev[key];
            if (!cur) return prev;
            if (cur.header.agentId !== targetAgentId) return prev;
            return {
              ...prev,
              [key]: {
                ...cur,
                header: { ...cur.header, agentId: prevAgentId },
              },
            };
          });
        }
        onErrorRef.current(
          err instanceof Error ? err.message : "Failed to switch remote agent",
        );
      } finally {
        setSwitchingProvider(false);
      }
    },
    [connection, isRemoteBusy, setNodes],
  );

  const createAndSendRemotePrompt = useCallback(
    async (input: {
      nodeId: string;
      projectId?: string;
      workspacePath?: string;
      agentId?: string;
      modelId?: string;
      thoughtLevel?: string;
      modeId?: string;
      prompt: string;
      attachments?: ComposerAttachment[];
      workflowModeName?: string;
    }): Promise<boolean> => {
      if (!connection) return false;
      const trimmed = input.prompt.trim();
      const hasContent =
        trimmed.length > 0 ||
        Boolean(input.attachments && input.attachments.length > 0) ||
        Boolean(input.workflowModeName);
      if (!hasContent) return false;
      onErrorRef.current(null);
      setCreatingRemoteNodeId(input.nodeId);

      try {
        const title = trimmed.length > 48 ? `${trimmed.slice(0, 48)}…` : trimmed || undefined;
        if (connection.demoMode) {
          return await demoSessionEngine.createAndSendDemoPrompt(
            input,
            title,
            selectRemoteSession,
          );
        }

        const socket = hubSocketRef.current;
        if (!socket) {
          throw new Error("Hub WebSocket is not connected.");
        }
        const created = await socket.createSession({
          nodeId: input.nodeId,
          projectId: input.projectId,
          workspacePath: input.workspacePath,
          agentId: input.agentId,
          modelId: input.modelId,
          thoughtLevel: input.thoughtLevel,
          modeId: input.modeId,
          select: false,
        });
        const baseHeader: RemoteSessionHeader = created.session ?? {
          id: created.sessionId,
          nodeId: input.nodeId,
          title: title || created.sessionId,
          projectId: input.projectId,
          workspacePath: input.workspacePath,
          agentId: input.agentId,
          status: "idle",
        };
        const header: RemoteSessionHeader =
          title && isPlaceholderTitle(baseHeader.title, created.sessionId)
            ? { ...baseHeader, title }
            : baseHeader;
        setNodes((prev) => upsertNodeSessionHeader(prev, input.nodeId, header));
        selectRemoteSession(input.nodeId, created.sessionId);
        mediaCache.recordPendingSentImages(input.nodeId, created.sessionId, input.attachments);
        const wireAttachments = input.attachments?.map(stripClientAttachmentFields);
        socket.sendPrompt({
          nodeId: input.nodeId,
          sessionId: created.sessionId,
          prompt: input.prompt,
          attachments: wireAttachments,
          workflowModeName: input.workflowModeName,
          senderDeviceName: deviceName || "Polyglot Web",
        });
        return true;
      } catch (err) {
        onErrorRef.current(
          err instanceof Error ? err.message : "Failed to start remote session",
        );
        return false;
      } finally {
        setCreatingRemoteNodeId(null);
      }
    },
    [
      connection,
      demoSessionEngine.createAndSendDemoPrompt,
      deviceName,
      mediaCache.recordPendingSentImages,
      selectRemoteSession,
      setNodes,
    ],
  );

  const createAndRunRemoteShell = useCallback(
    async (input: {
      nodeId: string;
      projectId?: string;
      workspacePath?: string;
      agentId?: string;
      modelId?: string;
      thoughtLevel?: string;
      modeId?: string;
      command: string;
      sharedWithAgent: boolean;
    }): Promise<boolean> => {
      if (!connection) return false;
      const trimmed = input.command.trim();
      if (!trimmed) return false;
      onErrorRef.current(null);
      setCreatingRemoteNodeId(input.nodeId);
      setRunningRemoteShell(true);

      try {
        const title = `! ${trimmed}`.slice(0, 56);
        if (connection.demoMode) {
          return demoSessionEngine.createAndRunDemoShell(
            input,
            title,
            selectRemoteSession,
          );
        }

        const socket = hubSocketRef.current;
        if (!socket) {
          throw new Error("Hub WebSocket is not connected.");
        }
        const created = await socket.createSession({
          nodeId: input.nodeId,
          projectId: input.projectId,
          workspacePath: input.workspacePath,
          agentId: input.agentId,
          modelId: input.modelId,
          thoughtLevel: input.thoughtLevel,
          modeId: input.modeId,
          title,
          select: false,
        });
        const header: RemoteSessionHeader = created.session ?? {
          id: created.sessionId,
          nodeId: input.nodeId,
          title,
          projectId: input.projectId,
          workspacePath: input.workspacePath,
          agentId: input.agentId,
          status: "idle",
        };
        setNodes((prev) => upsertNodeSessionHeader(prev, input.nodeId, header));
        selectRemoteSession(input.nodeId, created.sessionId);
        await socket.runSessionShell({
          nodeId: input.nodeId,
          sessionId: created.sessionId,
          command: trimmed,
          sharedWithAgent: input.sharedWithAgent,
          workspacePath: input.workspacePath,
        });
        return true;
      } catch (err) {
        onErrorRef.current(
          err instanceof Error ? err.message : "Failed to run remote shell command",
        );
        return false;
      } finally {
        setRunningRemoteShell(false);
        setCreatingRemoteNodeId(null);
      }
    },
    [connection, selectRemoteSession, setNodes],
  );

  // ============================================================================
  // ADR 0007 — Side Branches & Mainline Epoch C2C Actions (+ Demo Simulation)
  // ============================================================================

  const { updateActiveSessionDemo } = demoBranchEngine;

  const broadcastBranches = useCallback(
    async (input: {
      prompt: string;
      targets: BranchTargetSpec[];
      anchorEntryId?: string | null;
      autoLand?: boolean;
      returnPolicy?: BranchReturnPolicy;
      maxRounds?: number;
      attachments?: PromptAttachmentSummary[];
    }): Promise<BranchBroadcastResult | null> => {
      const ref = activeRemoteRefCurrent.current;
      const trimmed = input.prompt.trim();
      if (!ref || !trimmed || input.targets.length === 0) return null;
      const cappedTargets = input.targets.slice(0, MAX_BROADCAST_TARGETS);
      const returnPolicy: BranchReturnPolicy =
        input.returnPolicy ?? (input.autoLand ? "direct" : "manual");
      const autoLand =
        typeof input.autoLand === "boolean" ? input.autoLand : returnPolicy === "direct";

      if (connection?.demoMode) {
        return demoBranchEngine.broadcastBranchesDemo(ref, {
          prompt: trimmed,
          targets: cappedTargets,
          anchorEntryId: input.anchorEntryId,
          autoLand,
          returnPolicy,
          attachments: input.attachments,
        });
      }

      const socket = hubSocketRef.current;
      if (!socket) {
        onErrorRef.current("Hub WebSocket is not connected.");
        return null;
      }
      try {
        return await socket.broadcastBranches({
          nodeId: ref.nodeId,
          sessionId: ref.sessionId,
          prompt: trimmed,
          targets: cappedTargets,
          anchorEntryId: input.anchorEntryId ?? undefined,
          autoLand,
          returnPolicy,
          maxRounds: input.maxRounds,
          attachments: input.attachments,
        });
      } catch (err) {
        onErrorRef.current(
          err instanceof Error ? err.message : "Failed to broadcast prompt to side branches",
        );
        return null;
      }
    },
    [connection?.demoMode, demoBranchEngine.broadcastBranchesDemo],
  );

  const createAndBroadcastRemotePrompt = useCallback(
    async (input: {
      nodeId: string;
      projectId?: string;
      workspacePath?: string;
      agentId?: string;
      modelId?: string;
      thoughtLevel?: string;
      modeId?: string;
      prompt: string;
      targets: BranchTargetSpec[];
      autoLand?: boolean;
      returnPolicy?: BranchReturnPolicy;
      maxRounds?: number;
      attachments?: PromptAttachmentSummary[];
    }): Promise<boolean> => {
      if (!connection) return false;
      const trimmed = input.prompt.trim();
      if (!trimmed || input.targets.length === 0) return false;
      onErrorRef.current(null);
      setCreatingRemoteNodeId(input.nodeId);
      try {
        const title = trimmed.length > 48 ? `${trimmed.slice(0, 48)}…` : trimmed;
        const primaryAgent = input.agentId ?? input.targets[0]?.agentProfileId ?? "codex";
        let sessionId: string;
        if (connection.demoMode) {
          sessionId = demoBranchEngine.createDemoSessionForBroadcast(
            input,
            title,
            primaryAgent,
            selectRemoteSession,
          );
        } else {
          const socket = hubSocketRef.current;
          if (!socket) throw new Error("Hub WebSocket is not connected.");
          const created = await socket.createSession({
            nodeId: input.nodeId,
            projectId: input.projectId,
            workspacePath: input.workspacePath,
            agentId: primaryAgent,
            modelId: input.modelId,
            thoughtLevel: input.thoughtLevel,
            modeId: input.modeId,
            title,
            select: false,
          });
          sessionId = created.sessionId;
          const baseHeader: RemoteSessionHeader = created.session ?? {
            id: sessionId,
            nodeId: input.nodeId,
            title,
            projectId: input.projectId,
            workspacePath: input.workspacePath,
            agentId: primaryAgent,
            status: "idle",
          };
          setNodes((prev) => upsertNodeSessionHeader(prev, input.nodeId, baseHeader));
          selectRemoteSession(input.nodeId, sessionId);
        }
        activeRemoteRefCurrent.current = { nodeId: input.nodeId, sessionId };
        const res = await broadcastBranches({
          prompt: trimmed,
          targets: input.targets,
          autoLand: input.autoLand,
          returnPolicy: input.returnPolicy,
          maxRounds: input.maxRounds,
          attachments: input.attachments,
        });
        return res !== null;
      } catch (err) {
        onErrorRef.current(
          err instanceof Error ? err.message : "Failed to create session and broadcast prompt",
        );
        return false;
      } finally {
        setCreatingRemoteNodeId(null);
      }
    },
    [broadcastBranches, connection, selectRemoteSession, setNodes],
  );

  const forkBranch = useCallback(
    async (
      anchorEntryId: string,
      options?: {
        agentProfileId?: string;
        prompt?: string;
        title?: string;
        worktreePath?: string;
        bypassPermissions?: boolean;
        autoLand?: boolean;
        returnPolicy?: BranchReturnPolicy;
        configOverrides?: Record<string, string>;
      },
    ): Promise<void> => {
      const ref = activeRemoteRefCurrent.current;
      if (!ref || !anchorEntryId) return;
      const key = remoteSessionKey(ref.nodeId, ref.sessionId);
      const cur = remoteSessionsRef.current[key];
      const node = nodesRef.current.find((n) => n.nodeId === ref.nodeId);
      const agentProfileId =
        options?.agentProfileId ||
        cur?.header.agentId ||
        node?.agents?.find((a) => a.installed !== false)?.id ||
        "codex";

      if (connection?.demoMode) {
        const nowIso = new Date().toISOString();
        const branchId = `demo-fork-${Date.now()}`;
        const epoch = cur?.mainlineEpoch ?? cur?.header.mainlineEpoch ?? 0;
        const newBranch: SideBranchRecord = {
          branchId,
          anchorEntryId,
          agentProfileId,
          status: "active",
          mainlineEpoch: epoch,
          title: options?.title ?? null,
          worktreePath: options?.worktreePath ?? null,
          returnPolicy: options?.returnPolicy ?? (options?.autoLand ? "direct" : "manual"),
          turnStatus: "idle",
          createdAt: nowIso,
          updatedAt: nowIso,
        };
        updateActiveSessionDemo((session) => {
          const nextBranches = [...(session.sideBranches ?? []), newBranch];
          const extraEntries: RemoteSessionState["entries"] = options?.prompt?.trim()
            ? [
                {
                  type: "user_prompt",
                  id: `demo-fork-u-${Date.now()}`,
                  timestamp: nowIso,
                  branchId,
                  text: options.prompt.trim(),
                },
                {
                  type: "assistant_message",
                  id: `demo-fork-a-${Date.now()}`,
                  timestamp: nowIso,
                  agentId: agentProfileId,
                  branchId,
                  isStreaming: false,
                  text: `Forked branch \`${branchId}\` from anchor \`${anchorEntryId}\` and processed: _${options.prompt.trim()}_`,
                },
              ]
            : [];
          return {
            ...session,
            seq: session.seq + 1,
            entries: [...session.entries, ...extraEntries],
            sideBranches: nextBranches,
            header: {
              ...session.header,
              activeBranchCount: countActiveBranches(nextBranches),
            },
          };
        });
        return;
      }

      const socket = hubSocketRef.current;
      if (!socket) {
        onErrorRef.current("Hub WebSocket is not connected.");
        return;
      }
      try {
        await socket.forkBranch({
          nodeId: ref.nodeId,
          sessionId: ref.sessionId,
          anchorEntryId,
          agentProfileId,
          prompt: options?.prompt,
          title: options?.title,
          worktreePath: options?.worktreePath,
          bypassPermissions: options?.bypassPermissions,
          autoLand: options?.autoLand,
          returnPolicy: options?.returnPolicy,
          configOverrides: options?.configOverrides,
        });
      } catch (err) {
        onErrorRef.current(
          err instanceof Error ? err.message : "Failed to fork side branch",
        );
      }
    },
    [connection?.demoMode, updateActiveSessionDemo],
  );

  const sendBranchPrompt = useCallback(
    async (branchId: string, prompt: string): Promise<void> => {
      const ref = activeRemoteRefCurrent.current;
      const trimmed = prompt.trim();
      if (!ref || !branchId || !trimmed) return;

      if (connection?.demoMode) {
        demoBranchEngine.sendBranchPromptDemo(ref, branchId, trimmed);
        return;
      }

      const socket = hubSocketRef.current;
      if (!socket) {
        onErrorRef.current("Hub WebSocket is not connected.");
        return;
      }
      try {
        await socket.sendBranchPrompt({
          nodeId: ref.nodeId,
          sessionId: ref.sessionId,
          branchId,
          prompt: trimmed,
        });
      } catch (err) {
        onErrorRef.current(
          err instanceof Error ? err.message : "Failed to send follow-up to side branch",
        );
      }
    },
    [connection?.demoMode, demoBranchEngine.sendBranchPromptDemo],
  );

  const landBranch = useCallback(
    async (
      branchId: string,
      options?: {
        switchAdopted?: boolean;
        summaryText?: string;
        disposeUpstream?: boolean;
        landedBy?: BranchLandedBy;
        mergeGroupId?: string | null;
        skipSummarization?: boolean;
      },
    ): Promise<BranchLandResult | null> => {
      const ref = activeRemoteRefCurrent.current;
      if (!ref || !branchId) return null;

      if (connection?.demoMode) {
        return demoBranchEngine.landSingleBranchDemo(ref, branchId, options);
      }

      const socket = hubSocketRef.current;
      if (!socket) {
        onErrorRef.current("Hub WebSocket is not connected.");
        return null;
      }
      setLandingBranchIds((prev) => new Set(prev).add(branchId));
      try {
        return await socket.landBranch({
          nodeId: ref.nodeId,
          sessionId: ref.sessionId,
          branchId,
          switchAdopted: Boolean(options?.switchAdopted),
          summaryText: options?.summaryText,
          disposeUpstream: options?.disposeUpstream ?? true,
          landedBy: options?.landedBy ?? "user",
          mergeGroupId: options?.mergeGroupId,
          skipSummarization: options?.skipSummarization,
        });
      } catch (err) {
        onErrorRef.current(
          err instanceof Error ? err.message : "Failed to land side branch",
        );
        return null;
      } finally {
        setLandingBranchIds((prev) => {
          const next = new Set(prev);
          next.delete(branchId);
          return next;
        });
      }
    },
    [connection?.demoMode, demoBranchEngine.landSingleBranchDemo],
  );

  const landBranchesBatch = useCallback(
    async (
      branchIds: string[],
      options?: {
        switchAdopted?: boolean;
        summaryTexts?: Record<string, string>;
        disposeUpstream?: boolean;
        landedBy?: BranchLandedBy;
        mergeGroupId?: string | null;
        skipSummarization?: boolean;
      },
    ): Promise<BranchLandBatchResult | null> => {
      const ref = activeRemoteRefCurrent.current;
      const deduped = Array.from(new Set(branchIds.filter(Boolean)));
      if (!ref || deduped.length === 0) return null;
      if (deduped.length === 1) {
        const single = await landBranch(deduped[0], {
          switchAdopted: Boolean(options?.switchAdopted),
          summaryText: options?.summaryTexts?.[deduped[0]],
          disposeUpstream: options?.disposeUpstream,
          landedBy: options?.landedBy,
          mergeGroupId: options?.mergeGroupId,
          skipSummarization: options?.skipSummarization,
        });
        if (!single) return null;
        return {
          sessionId: single.sessionId,
          mainlineEpoch: single.mainlineEpoch,
          mergeGroupId: single.mergeGroupId,
          items: [
            {
              branchId: single.branchId,
              summaryEntryId: single.summaryEntryId,
              directInserted: single.directInserted,
              disposedUpstream: single.disposedUpstream,
              disposalDeferred: single.disposalDeferred,
              replacedExisting: single.replacedExisting,
              mergeGroupId: single.mergeGroupId,
              summarized: single.summarized,
            },
          ],
        };
      }

      if (connection?.demoMode) {
        return demoBranchEngine.landBranchesBatchDemo(ref, deduped, options);
      }

      const socket = hubSocketRef.current;
      if (!socket) {
        onErrorRef.current("Hub WebSocket is not connected.");
        return null;
      }
      setLandingBranchIds((prev) => {
        const next = new Set(prev);
        for (const id of deduped) next.add(id);
        return next;
      });
      try {
        try {
          return await socket.landBranchesBatch({
            nodeId: ref.nodeId,
            sessionId: ref.sessionId,
            branchIds: deduped,
            switchAdopted: Boolean(options?.switchAdopted),
            summaryTexts: options?.summaryTexts,
            disposeUpstream: options?.disposeUpstream ?? true,
            landedBy: options?.landedBy ?? "user",
            mergeGroupId: options?.mergeGroupId,
            skipSummarization: options?.skipSummarization,
          });
        } catch (batchErr) {
          // Graceful sequential fallback only when hub/node reports an explicit
          // unsupported-RPC code for `session.branch.land_batch`.
          if (!isUnsupportedBatchLandError(batchErr)) throw batchErr;

          const items: BranchLandBatchResult["items"] = [];
          let lastEpoch: number | undefined;
          const fallbackGroupId = options?.mergeGroupId || `mg-${Date.now()}`;
          for (let i = 0; i < deduped.length; i += 1) {
            const id = deduped[i];
            const res = await socket.landBranch({
              nodeId: ref.nodeId,
              sessionId: ref.sessionId,
              branchId: id,
              switchAdopted: i === 0 ? Boolean(options?.switchAdopted) : false,
              summaryText: options?.summaryTexts?.[id],
              disposeUpstream: options?.disposeUpstream ?? true,
              landedBy: options?.landedBy ?? "user",
              mergeGroupId: fallbackGroupId,
              skipSummarization: options?.skipSummarization,
            });
            lastEpoch = res.mainlineEpoch ?? lastEpoch;
            items.push({
              branchId: res.branchId,
              summaryEntryId: res.summaryEntryId,
              directInserted: res.directInserted,
              disposedUpstream: res.disposedUpstream,
              disposalDeferred: res.disposalDeferred,
              replacedExisting: res.replacedExisting,
              mergeGroupId: res.mergeGroupId ?? fallbackGroupId,
              summarized: res.summarized,
            });
          }
          return {
            sessionId: ref.sessionId,
            ...(lastEpoch !== undefined ? { mainlineEpoch: lastEpoch } : {}),
            mergeGroupId: fallbackGroupId,
            items,
          };
        }
      } catch (err) {
        onErrorRef.current(
          err instanceof Error ? err.message : "Failed to land selected side branches",
        );
        return null;
      } finally {
        setLandingBranchIds((prev) => {
          const next = new Set(prev);
          for (const id of deduped) next.delete(id);
          return next;
        });
      }
    },
    [connection?.demoMode, demoBranchEngine.landBranchesBatchDemo, landBranch],
  );

  const cancelBranch = useCallback(
    async (branchId: string): Promise<void> => {
      const ref = activeRemoteRefCurrent.current;
      if (!ref || !branchId) return;
      if (connection?.demoMode) {
        demoBranchEngine.cancelBranchDemo(branchId);
        return;
      }
      const socket = hubSocketRef.current;
      if (!socket) {
        onErrorRef.current("Hub WebSocket is not connected.");
        return;
      }
      try {
        await socket.cancelBranch({
          nodeId: ref.nodeId,
          sessionId: ref.sessionId,
          branchId,
        });
      } catch (err) {
        onErrorRef.current(
          err instanceof Error ? err.message : "Failed to cancel side branch turn",
        );
      }
    },
    [connection?.demoMode, demoBranchEngine.cancelBranchDemo],
  );

  const pruneBranch = useCallback(
    async (branchId: string, reason = "pruned"): Promise<void> => {
      const ref = activeRemoteRefCurrent.current;
      if (!ref || !branchId) return;
      if (connection?.demoMode) {
        demoBranchEngine.pruneBranchDemo(branchId);
        return;
      }
      const socket = hubSocketRef.current;
      if (!socket) {
        onErrorRef.current("Hub WebSocket is not connected.");
        return;
      }
      try {
        await socket.pruneBranch({
          nodeId: ref.nodeId,
          sessionId: ref.sessionId,
          branchId,
          reason,
        });
      } catch (err) {
        onErrorRef.current(
          err instanceof Error ? err.message : "Failed to prune side branch",
        );
      }
    },
    [connection?.demoMode, demoBranchEngine.pruneBranchDemo],
  );

  const restoreBranch = useCallback(
    async (branchId: string): Promise<void> => {
      const ref = activeRemoteRefCurrent.current;
      if (!ref || !branchId) return;
      if (connection?.demoMode) {
        demoBranchEngine.restoreBranchDemo(branchId);
        return;
      }
      const socket = hubSocketRef.current;
      if (!socket) {
        onErrorRef.current("Hub WebSocket is not connected.");
        return;
      }
      try {
        await socket.restoreBranch({
          nodeId: ref.nodeId,
          sessionId: ref.sessionId,
          branchId,
        });
      } catch (err) {
        onErrorRef.current(
          err instanceof Error ? err.message : "Failed to restore side branch",
        );
      }
    },
    [connection?.demoMode, demoBranchEngine.restoreBranchDemo],
  );

  const updateBranch = useCallback(
    async (
      branchId: string,
      update: { title?: string; pinned?: boolean; tags?: string[] },
    ): Promise<void> => {
      const ref = activeRemoteRefCurrent.current;
      if (!ref || !branchId) return;
      if (connection?.demoMode) {
        demoBranchEngine.updateBranchDemo(branchId, update);
        return;
      }
      const socket = hubSocketRef.current;
      if (!socket) {
        onErrorRef.current("Hub WebSocket is not connected.");
        return;
      }
      try {
        await socket.updateBranch({
          nodeId: ref.nodeId,
          sessionId: ref.sessionId,
          branchId,
          ...update,
        });
      } catch (err) {
        onErrorRef.current(
          err instanceof Error ? err.message : "Failed to update branch metadata",
        );
      }
    },
    [connection?.demoMode, demoBranchEngine.updateBranchDemo],
  );

  const peekBranch = useCallback(
    async (
      branchId?: string,
      options?: {
        includeSiblingSummaries?: boolean;
        sinceEntryId?: string;
        maxEntries?: number;
      },
    ): Promise<BranchPeekResult | null> => {
      const ref = activeRemoteRefCurrent.current;
      if (!ref) return null;
      if (connection?.demoMode) {
        return demoBranchEngine.peekBranchDemo(ref, branchId);
      }
      const socket = hubSocketRef.current;
      if (!socket) {
        onErrorRef.current("Hub WebSocket is not connected.");
        return null;
      }
      try {
        return await socket.peekBranch({
          nodeId: ref.nodeId,
          sessionId: ref.sessionId,
          branchId: branchId ?? undefined,
          includeSiblingSummaries: options?.includeSiblingSummaries ?? true,
          sinceEntryId: options?.sinceEntryId,
          maxEntries: options?.maxEntries,
        });
      } catch (err) {
        onErrorRef.current(
          err instanceof Error ? err.message : "Failed to peek peer branches",
        );
        return null;
      }
    },
    [connection?.demoMode],
  );

  const disposeBranch = useCallback(
    async (branchId: string, reason = "user_disposed"): Promise<void> => {
      const ref = activeRemoteRefCurrent.current;
      if (!ref || !branchId) return;
      if (connection?.demoMode) {
        updateActiveSessionDemo((session) =>
          applyBranchDisposed(session, {
            nodeId: ref.nodeId,
            sessionId: ref.sessionId,
            branchId,
            reason,
            closedUpstream: true,
          }),
        );
        return;
      }
      const socket = hubSocketRef.current;
      if (!socket) {
        onErrorRef.current("Hub WebSocket is not connected.");
        return;
      }
      try {
        await socket.disposeBranch({
          nodeId: ref.nodeId,
          sessionId: ref.sessionId,
          branchId,
          reason,
        });
      } catch (err) {
        onErrorRef.current(
          err instanceof Error ? err.message : "Failed to dispose branch handle",
        );
      }
    },
    [connection?.demoMode, updateActiveSessionDemo],
  );

  const resetMainline = useCallback(
    async (
      anchorEntryId: string,
      reasonOrOptions:
        | string
        | { reason?: string; includeAnchor?: boolean } = "user_reset",
    ): Promise<MainlineResetResult | null> => {
      const ref = activeRemoteRefCurrent.current;
      if (!ref || !anchorEntryId) return null;
      const reason =
        typeof reasonOrOptions === "string"
          ? reasonOrOptions
          : reasonOrOptions.reason ?? "user_reset";
      const includeAnchor =
        typeof reasonOrOptions === "object" && Boolean(reasonOrOptions.includeAnchor);

      if (connection?.demoMode) {
        return demoBranchEngine.resetMainlineDemo(ref, anchorEntryId, includeAnchor);
      }
      const socket = hubSocketRef.current;
      if (!socket) {
        onErrorRef.current("Hub WebSocket is not connected.");
        return null;
      }
      try {
        return await socket.resetMainline({
          nodeId: ref.nodeId,
          sessionId: ref.sessionId,
          anchorEntryId,
          reason,
          ...(includeAnchor ? { includeAnchor: true } : {}),
        });
      } catch (err) {
        onErrorRef.current(
          err instanceof Error ? err.message : "Failed to reset mainline to anchor",
        );
        return null;
      }
    },
    [connection?.demoMode, demoBranchEngine.resetMainlineDemo],
  );

  const undoMainlineReset = useCallback(async (): Promise<void> => {
    const ref = activeRemoteRefCurrent.current;
    if (!ref) return;
    if (connection?.demoMode) {
      demoBranchEngine.undoMainlineResetDemo(ref);
      return;
    }
    const socket = hubSocketRef.current;
    if (!socket) {
      onErrorRef.current("Hub WebSocket is not connected.");
      return;
    }
    try {
      await socket.undoMainlineReset({
        nodeId: ref.nodeId,
        sessionId: ref.sessionId,
      });
    } catch (err) {
      onErrorRef.current(
        err instanceof Error ? err.message : "Failed to undo mainline reset",
      );
    }
  }, [connection?.demoMode, updateActiveSessionDemo]);

  return {
    wsStatus,
    hubSocket,
    activeRemoteRef,
    activeRemoteSession,
    activeRemoteNode,
    isRemoteBusy,
    streamingBranchIds,
    landingBranchIds,
    creatingRemoteNodeId,
    decidingApprovalIds,
    updatingConfigId,
    switchingProvider,
    loadingMoreNodeIds,
    previewRequest: mediaCache.previewRequest,
    previewLoading: mediaCache.previewLoading,
    previewFile: mediaCache.previewFile,
    previewError: mediaCache.previewError,
    runningRemoteShell,
    remoteShellInfo,
    remoteSkillsCatalog: mediaCache.remoteSkillsCatalog,
    remoteImageResolver: mediaCache.remoteImageResolver,
    detailController: detailStore.detailController,
    approvalDetailsById: detailStore.approvalDetailsById,
    loadMoreApprovalDetail: detailStore.loadMoreApprovalDetail,
    getCachedRemoteImage: mediaCache.getCachedRemoteImage,
    loadRemoteImage: mediaCache.loadRemoteImage,
    selectRemoteSession,
    retrySubscribeActiveSession,
    loadOlderRemoteEntries,
    loadMoreNodeSessions,
    createRemoteSession,
    createAndSendRemotePrompt,
    createAndBroadcastRemotePrompt,
    createAndRunRemoteShell,
    sendRemotePrompt,
    broadcastBranches,
    forkBranch,
    sendBranchPrompt,
    landBranch,
    landBranchesBatch,
    cancelBranch,
    pruneBranch,
    restoreBranch,
    updateBranch,
    peekBranch,
    disposeBranch,
    resetMainline,
    undoMainlineReset,
    forceInterruptSteer,
    controlRemoteQueue,
    runRemoteShell,
    highlightRemoteShell,
    highlightNodeShell,
    completeRemoteShell,
    completeNodeShell,
    searchRemoteWorkspaceFiles,
    searchNodeWorkspaceFiles,
    fetchNodeSkills: mediaCache.fetchNodeSkills,
    cancelRemoteTurn,
    decideApproval,
    setRemoteConfig,
    switchRemoteProvider,
    openRemoteFile: mediaCache.openRemoteFile,
    refreshRemoteFile: mediaCache.refreshRemoteFile,
    closeRemoteFile: mediaCache.closeRemoteFile,
    uploadFileToNode: mediaCache.uploadFileToNode,
    abortNodeFileTransfer: mediaCache.abortNodeFileTransfer,
    uploadRemoteFile: mediaCache.uploadRemoteFile,
    abortRemoteFileTransfer: mediaCache.abortRemoteFileTransfer,
    detachRemote,
    resetRemote,
  };
}
