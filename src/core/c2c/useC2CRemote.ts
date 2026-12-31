import { useCallback, useMemo, useRef, useState } from "react";

import type { HubSocket, HubSocketStatus } from "../api/hubSocket";
import type {
  ConnectionConfig,
  HubNodeInfo,
  RemoteSessionRef,
  RemoteSessionState,
  SessionEntryDetailResult,
} from "../api/types";
import { buildImageCacheScopeKey } from "./remoteBlobImageCache";
import {
  createInitialRemoteSessionState,
  getStreamingBranchIds,
  isActiveMainlineEntry,
  isActiveTurnSessionStatus,
  remoteSessionKey,
} from "./remoteSessionState";
import { useC2CBranchActions } from "./c2cBranchActions";
import { useC2CDemoBranchEngine } from "./c2cDemoBranchEngine";
import { useC2CDemoSessionEngine } from "./c2cDemoSessionEngine";
import { useC2CDetailStore } from "./c2cDetailStore";
import { useC2CMediaCache } from "./c2cMediaCache";
import { useC2CSessionActions } from "./c2cSessionActions";
import { useC2CSocketBridge } from "./c2cSocketBridge";
import type {
  CredentialScopeState,
  RemoteFilePreviewRequest,
  UseC2CRemoteOptions,
} from "./c2cTypes";

export type { RemoteFilePreviewRequest, UseC2CRemoteOptions };

function nextCredentialScope(
  prev: CredentialScopeState | null,
  connection: ConnectionConfig | null,
): CredentialScopeState {
  const hubUrl = connection?.hubUrl ?? "";
  const token = connection?.token ?? "";
  const demoMode = Boolean(connection?.demoMode);
  if (
    prev &&
    prev.hubUrl === hubUrl &&
    prev.token === token &&
    prev.demoMode === demoMode
  ) {
    return prev;
  }
  const epoch = prev ? prev.epoch + 1 : 1;
  return {
    hubUrl,
    token,
    demoMode,
    epoch,
    scopeKey: buildImageCacheScopeKey(hubUrl, epoch, demoMode),
  };
}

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

  const demoDynamicDetailsRef = useRef<Map<string, SessionEntryDetailResult>>(new Map());
  const hubSocketRef = useRef<HubSocket | null>(null);
  const activeRemoteRefCurrent = useRef<RemoteSessionRef | null>(null);
  const remoteSessionsRef = useRef<Record<string, RemoteSessionState>>({});
  const nodesRef = useRef<HubNodeInfo[]>([]);
  const onErrorRef = useRef(onError);
  const credentialScopeRef = useRef<CredentialScopeState>(nextCredentialScope(null, connection));
  credentialScopeRef.current = nextCredentialScope(credentialScopeRef.current, connection);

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

  const activeRemoteNode = useMemo(() => {
    if (!activeRemoteRef) return null;
    return nodes.find((n) => n.nodeId === activeRemoteRef.nodeId) ?? null;
  }, [activeRemoteRef, nodes]);

  const isRemoteBusy = useMemo(() => {
    if (!activeRemoteSession) return false;
    if (isActiveTurnSessionStatus(activeRemoteSession.header.status)) return true;
    return activeRemoteSession.entries.some(
      (e) => isActiveMainlineEntry(e) && e.type === "assistant_message" && Boolean(e.isStreaming),
    );
  }, [activeRemoteSession]);

  const streamingBranchIds = useMemo(() => {
    if (!activeRemoteSession) return new Set<string>();
    return getStreamingBranchIds(activeRemoteSession.entries, activeRemoteSession.sideBranches);
  }, [activeRemoteSession]);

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
    activeRemoteNodeId: activeRemoteRef?.nodeId ?? null,
    activeRemoteWorkspace: activeRemoteSession?.header.workspacePath ?? null,
    activeRemoteAgentId: activeRemoteSession?.header.agentId ?? null,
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

  const socketBridge = useC2CSocketBridge({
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
    onSocketDisconnected: detailStore.onSocketDisconnected,
    onResyncSnapshot: detailStore.onResyncSnapshot,
    onDeltaDetailTags: detailStore.onDeltaDetailTags,
    onApprovalResolved: detailStore.onApprovalResolved,
    stopSessionDetailControllers: detailStore.stopSessionDetailControllers,
    invalidateNodeSkillsCache: mediaCache.invalidateNodeSkillsCache,
    seedPendingImagesFromDelta: mediaCache.seedPendingImagesFromDelta,
    abortDemoTurn: demoSessionEngine.abortDemoTurn,
    selectDemoSession: demoSessionEngine.selectDemoSession,
  });

  const sessionActions = useC2CSessionActions({
    connection,
    deviceName,
    activeRemoteRef,
    activeRemoteRefCurrent,
    activeRemoteSteerPhase: activeRemoteSession?.steerPhase,
    isRemoteBusy,
    remoteSessionsRef,
    nodesRef,
    hubSocketRef,
    onErrorRef,
    setRemoteSessionsByKey,
    setNodes,
    setCreatingRemoteNodeId,
    setDecidingApprovalIds,
    selectRemoteSession: socketBridge.selectRemoteSession,
    recordPendingSentImages: mediaCache.recordPendingSentImages,
    demoSessionEngine,
  });

  const branchActions = useC2CBranchActions({
    connection,
    activeRemoteRefCurrent,
    hubSocketRef,
    onErrorRef,
    setNodes,
    setCreatingRemoteNodeId,
    selectRemoteSession: socketBridge.selectRemoteSession,
    demoBranchEngine,
  });

  const detachRemote = useCallback(() => {
    const prevRef = activeRemoteRefCurrent.current;
    if (prevRef) {
      detailStore.stopSessionDetailControllers(prevRef.nodeId, prevRef.sessionId);
      hubSocketRef.current?.unsubscribeSession(prevRef.nodeId, prevRef.sessionId);
    }
    demoSessionEngine.abortDemoTurn();
    activeRemoteRefCurrent.current = null;
    setActiveRemoteRef(null);
    sessionActions.clearShellInfoOnDetach();
    mediaCache.resetPreviewAndCachesOnDetach();
  }, [
    demoSessionEngine.abortDemoTurn,
    detailStore.stopSessionDetailControllers,
    mediaCache.resetPreviewAndCachesOnDetach,
    sessionActions.clearShellInfoOnDetach,
  ]);

  const resetRemote = useCallback(() => {
    demoSessionEngine.abortDemoTurn();
    demoBranchEngine.clearDemoResetUndo();
    remoteSessionsRef.current = {};
    activeRemoteRefCurrent.current = null;
    clearConnectionScopedCaches();
    socketBridge.resetSocketState();
    setActiveRemoteRef(null);
    setRemoteSessionsByKey({});
    setDecidingApprovalIds(new Set());
    branchActions.resetBranchActionState();
    sessionActions.resetSessionActionState();
    mediaCache.resetPreviewOnReset();
  }, [
    branchActions.resetBranchActionState,
    clearConnectionScopedCaches,
    demoBranchEngine.clearDemoResetUndo,
    demoSessionEngine.abortDemoTurn,
    mediaCache.resetPreviewOnReset,
    sessionActions.resetSessionActionState,
    socketBridge.resetSocketState,
  ]);

  return {
    wsStatus,
    hubSocket,
    activeRemoteRef,
    activeRemoteSession,
    activeRemoteNode,
    isRemoteBusy,
    streamingBranchIds,
    landingBranchIds: branchActions.landingBranchIds,
    creatingRemoteNodeId,
    decidingApprovalIds,
    updatingConfigId: sessionActions.updatingConfigId,
    switchingProvider: sessionActions.switchingProvider,
    loadingMoreNodeIds: sessionActions.loadingMoreNodeIds,
    previewRequest: mediaCache.previewRequest,
    previewLoading: mediaCache.previewLoading,
    previewFile: mediaCache.previewFile,
    previewError: mediaCache.previewError,
    runningRemoteShell: sessionActions.runningRemoteShell,
    remoteShellInfo: sessionActions.remoteShellInfo,
    remoteSkillsCatalog: mediaCache.remoteSkillsCatalog,
    remoteImageResolver: mediaCache.remoteImageResolver,
    detailController: detailStore.detailController,
    approvalDetailsById: detailStore.approvalDetailsById,
    loadMoreApprovalDetail: detailStore.loadMoreApprovalDetail,
    getCachedRemoteImage: mediaCache.getCachedRemoteImage,
    loadRemoteImage: mediaCache.loadRemoteImage,
    selectRemoteSession: socketBridge.selectRemoteSession,
    retrySubscribeActiveSession: socketBridge.retrySubscribeActiveSession,
    loadOlderRemoteEntries: sessionActions.loadOlderRemoteEntries,
    loadMoreNodeSessions: sessionActions.loadMoreNodeSessions,
    createAndSendRemotePrompt: sessionActions.createAndSendRemotePrompt,
    createAndBroadcastRemotePrompt: branchActions.createAndBroadcastRemotePrompt,
    createAndRunRemoteShell: sessionActions.createAndRunRemoteShell,
    sendRemotePrompt: sessionActions.sendRemotePrompt,
    broadcastBranches: branchActions.broadcastBranches,
    sendBranchPrompt: branchActions.sendBranchPrompt,
    landBranch: branchActions.landBranch,
    landBranchesBatch: branchActions.landBranchesBatch,
    cancelBranch: branchActions.cancelBranch,
    pruneBranch: branchActions.pruneBranch,
    restoreBranch: branchActions.restoreBranch,
    updateBranch: branchActions.updateBranch,
    peekBranch: branchActions.peekBranch,
    resetMainline: branchActions.resetMainline,
    undoMainlineReset: branchActions.undoMainlineReset,
    forceInterruptSteer: sessionActions.forceInterruptSteer,
    controlRemoteQueue: sessionActions.controlRemoteQueue,
    runRemoteShell: sessionActions.runRemoteShell,
    highlightRemoteShell: sessionActions.highlightRemoteShell,
    highlightNodeShell: sessionActions.highlightNodeShell,
    completeRemoteShell: sessionActions.completeRemoteShell,
    completeNodeShell: sessionActions.completeNodeShell,
    searchRemoteWorkspaceFiles: sessionActions.searchRemoteWorkspaceFiles,
    searchNodeWorkspaceFiles: sessionActions.searchNodeWorkspaceFiles,
    fetchNodeSkills: mediaCache.fetchNodeSkills,
    cancelRemoteTurn: sessionActions.cancelRemoteTurn,
    cancelRemoteBackgroundTask: sessionActions.cancelRemoteBackgroundTask,
    decideApproval: sessionActions.decideApproval,
    setRemoteConfig: sessionActions.setRemoteConfig,
    switchRemoteProvider: sessionActions.switchRemoteProvider,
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
