import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Dispatch, SetStateAction } from "react";

import type { PolyglotClient } from "../api/client";
import { HubPagePriority } from "../api/hubPageScheduler";
import { HubRpcError, HubSocket, type HubSocketStatus } from "../api/hubSocket";
import {
  MAX_BROADCAST_TARGETS,
  type ApprovalDetailViewSnapshot,
  type ApprovalOutcome,
  type BranchBroadcastResult,
  type BranchLandBatchResult,
  type BranchLandResult,
  type BranchLandedBy,
  type BranchPeekResult,
  type BranchReturnPolicy,
  type BranchTargetSpec,
  type ComposerAttachment,
  type ConnectionConfig,
  type DetailPageCursor,
  type DetailTarget,
  type EntryAssetSource,
  type EntryDetailController,
  type HubNodeInfo,
  type MainlineResetResult,
  type NodeFileTransferResultFile,
  type NodeSkillsListResult,
  type PromptAttachmentSummary,
  type PromptDispatchMode,
  type PromptQueueControlAction,
  type QueuedPromptItem,
  type RemoteApprovalRequest,
  type RemoteFileReadResult,
  type RemoteSessionHeader,
  type RemoteSessionRef,
  type RemoteSessionState,
  type SessionEntryDetailResult,
  type ShellCompletionItem,
  type ShellCompletionResult,
  type ShellHighlightResult,
  type SideBranchRecord,
  type SideBranchSummaryIndex,
  type TranscriptEntry,
} from "../api/types";
import {
  buildDemoConfigOptions,
  buildDemoEntryDetailResult,
  buildDemoNodeSkillsList,
  buildDemoRemoteFileReadResult,
  buildDemoRemoteSessionState,
  buildDemoShellComplete,
  buildDemoShellHighlight,
} from "../demo/fixtures";
import type { Locale } from "../i18n/messages";
import type { CreateRemoteSessionFormInput } from "../ui/Sidebar";
import type { InlineImageResult, RemoteImageResolver } from "../ui/MarkdownView";
import {
  buildAgentNameMap,
  resolveAgentDisplayName,
  stripMarkdownForPreview,
} from "../ui/branchHelpers";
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
  buildPreviewImageSrc,
  countActiveBranches,
  createInitialRemoteSessionState,
  extractHeaderConfigSummary,
  getStreamingBranchIds,
  hasDeltaSeqGap,
  hydrateNodesWithAgentCache,
  isActiveMainlineEntry,
  isActiveTurnSessionStatus,
  isPermissionOptionAllow,
  isPlaceholderTitle,
  isPreviewableImageFile,
  mergeNodeInventoryIntoSessionState,
  mergeNodePresence,
  normalizeConfigOptions,
  prependRemoteEntriesPage,
  projectAgentConfigOptions,
  shouldResyncFromInventory,
  remoteSessionKey,
  saveCachedNodeAgents,
  upsertNodeSessionHeader,
} from "./remoteSessionState";
import {
  generateTransferId,
  stripClientAttachmentFields,
  uploadFileToRemoteNode,
} from "./fileTransfer";
import { utf8ByteLength } from "../api/catalogProtocol";
import {
  EntryDetailReassembler,
  RunningDetailPullController,
  TextSliceReassembler,
} from "./detailReassembler";
import {
  RemoteBlobImageCache,
  buildEntryAssetCacheKey,
  buildImageCacheScopeKey,
  buildPathImageCacheKey,
} from "./remoteBlobImageCache";

const MAX_REMOTE_ASSET_CACHE = 64;

const UNSUPPORTED_RPC_ERROR_CODES = new Set<string>([
  "unsupported_type",
  "unknown_type",
  "unsupported_in_headless_acpd",
]);

/**
 * Returns true only when `landBranchesBatch` failed with a structured Hub/node
 * unsupported-RPC error code, preventing transient or entity-missing errors
 * (e.g. `Session not found` / `Branch not found`) from triggering side-effect
 * replay via sequential `landBranch`.
 */
export function isUnsupportedBatchLandError(err: unknown): boolean {
  if (!(err instanceof HubRpcError)) return false;
  return UNSUPPORTED_RPC_ERROR_CODES.has(err.code.trim().toLowerCase());
}

/**
 * Resolves demo approval decision strictly from the selected `PermissionOption`
 * structured `kind` rather than guessing from opaque `optionId` strings.
 */
export function isPermissionOutcomeApproved(
  approval: RemoteApprovalRequest,
  outcome: ApprovalOutcome,
): boolean {
  if (outcome.kind !== "permission_selected") return false;
  const selectedOption = approval.permission?.options?.find(
    (opt) => opt.optionId === outcome.optionId,
  );
  return isPermissionOptionAllow(selectedOption?.kind);
}

function remoteAssetCacheKey(
  scopeKey: string,
  nodeId: string,
  path: string,
  workspacePath?: string,
): string {
  return buildPathImageCacheKey(scopeKey, nodeId, path, workspacePath);
}

interface CredentialScopeState {
  hubUrl: string;
  token: string;
  demoMode: boolean;
  epoch: number;
  scopeKey: string;
}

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

function detailControllerKey(
  nodeId: string,
  sessionId: string,
  entryId: string,
  traceEntryId?: string | null,
): string {
  return `${nodeId}::${sessionId}::${entryId}::${traceEntryId ?? ""}`;
}

function extractEntryDetailTag(
  entries: readonly TranscriptEntry[],
  entryId: string,
  traceEntryId: string | null,
): string | null {
  for (const entry of entries) {
    if (entry.id !== entryId) continue;
    if (traceEntryId) {
      if (entry.type === "assistant_message" && entry.landedTrace) {
        const nested = entry.landedTrace.find((t) => t.id === traceEntryId);
        return nested?.detailTag ?? null;
      }
      return null;
    }
    if (
      entry.type === "thought" ||
      entry.type === "tool_call" ||
      entry.type === "local_shell"
    ) {
      return entry.detailTag ?? null;
    }
    return null;
  }
  return null;
}

interface ApprovalDetailTracker {
  kind: "permission" | "cross_session_dispatch";
  reassembler?: EntryDetailReassembler;
  promptReassembler?: TextSliceReassembler;
  nextCursor: DetailPageCursor | null;
  hasMore: boolean;
  isLoading: boolean;
  error: string | null;
  isTimedOut: boolean;
}

function toApprovalDetailSnapshot(
  approvalId: string,
  tracker: ApprovalDetailTracker,
): ApprovalDetailViewSnapshot {
  return {
    approvalId,
    isLoading: tracker.isLoading,
    parts: tracker.reassembler ? tracker.reassembler.parts : [],
    promptText: tracker.promptReassembler
      ? tracker.promptReassembler.text
      : undefined,
    hasMore: tracker.hasMore,
    nextCursor: tracker.nextCursor,
    isIncomplete:
      tracker.hasMore ||
      Boolean(tracker.reassembler?.isIncomplete) ||
      Boolean(tracker.promptReassembler?.isIncomplete),
    error: tracker.error,
    isTimedOut: tracker.isTimedOut,
  };
}

function toInlineImageResult(file: RemoteFileReadResult): InlineImageResult {
  const src = isPreviewableImageFile(file) ? buildPreviewImageSrc(file) : null;
  return {
    exists: Boolean(file.exists && src),
    src,
    resolvedPath: file.resolvedPath,
    byteSize: file.byteSize ?? null,
    mimeType: file.mimeType ?? null,
    error: file.error ?? null,
  };
}

export interface RemoteFilePreviewRequest {
  nodeId: string;
  path: string;
  line?: number;
  workspacePath?: string;
}

export interface UseC2CRemoteOptions {
  client: PolyglotClient | null;
  connection: ConnectionConfig | null;
  nodes: HubNodeInfo[];
  setNodes: Dispatch<SetStateAction<HubNodeInfo[]>>;
  deviceName?: string;
  locale: Locale;
  onError: (message: string | null) => void;
  onRemoteSelected: () => void;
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
  const [updatingConfigId, setUpdatingConfigId] = useState<string | null>(null);
  const [switchingProvider, setSwitchingProvider] = useState(false);
  const [loadingMoreNodeIds, setLoadingMoreNodeIds] = useState<Set<string>>(() => new Set());

  const [previewRequest, setPreviewRequest] = useState<RemoteFilePreviewRequest | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewFile, setPreviewFile] = useState<RemoteFileReadResult | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [runningRemoteShell, setRunningRemoteShell] = useState(false);
  const [remoteShellInfo, setRemoteShellInfo] = useState<{
    platform?: string;
    shellName?: string;
  } | null>(null);
  const [remoteSkillsCatalog, setRemoteSkillsCatalog] = useState<NodeSkillsListResult>({
    skills: [],
    commands: [],
  });

  const demoRemoteAbortRef = useRef<AbortController | null>(null);
  const previewReqSeqRef = useRef(0);
  const blobImageCacheRef = useRef<RemoteBlobImageCache>(
    new RemoteBlobImageCache({ maxEntries: MAX_REMOTE_ASSET_CACHE }),
  );
  const assetCacheRef = useRef<Map<string, InlineImageResult>>(new Map());
  const detailControllersRef = useRef<Map<string, RunningDetailPullController>>(
    new Map(),
  );
  const detailControllerMetaRef = useRef<
    Map<
      string,
      {
        nodeId: string;
        sessionId: string;
        entryId: string;
        traceEntryId: string | null;
      }
    >
  >(new Map());
  const demoDynamicDetailsRef = useRef<Map<string, SessionEntryDetailResult>>(
    new Map(),
  );
  const approvalDetailsRef = useRef<Map<string, ApprovalDetailTracker>>(
    new Map(),
  );
  const [detailRevision, setDetailRevision] = useState(0);
  const [approvalDetailsById, setApprovalDetailsById] = useState<
    ReadonlyMap<string, ApprovalDetailViewSnapshot>
  >(() => new Map());
  const pendingSentImagesRef = useRef<
    Map<
      string,
      Array<{
        displayName: string;
        src: string;
        byteSize?: number;
        createdAt: number;
      }>
    >
  >(new Map());
  const assetInflightRef = useRef<Map<string, Promise<InlineImageResult | null>>>(new Map());
  const skillsCacheRef = useRef<Map<string, NodeSkillsListResult>>(new Map());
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

  const bumpDetailRevision = useCallback(() => {
    setDetailRevision((v) => v + 1);
  }, []);

  const clearConnectionScopedCaches = useCallback(() => {
    for (const ctrl of detailControllersRef.current.values()) {
      ctrl.onLeaveSession();
    }
    detailControllersRef.current.clear();
    detailControllerMetaRef.current.clear();
    demoDynamicDetailsRef.current.clear();
    approvalDetailsRef.current.clear();
    setApprovalDetailsById(new Map());
    blobImageCacheRef.current.revokeAll(false);
    assetCacheRef.current.clear();
    assetInflightRef.current.clear();
    pendingSentImagesRef.current.clear();
    skillsCacheRef.current.clear();
    bumpDetailRevision();
  }, [bumpDetailRevision]);

  const syncApprovalDetailsState = useCallback(() => {
    const next = new Map<string, ApprovalDetailViewSnapshot>();
    for (const [id, tracker] of approvalDetailsRef.current.entries()) {
      next.set(id, toApprovalDetailSnapshot(id, tracker));
    }
    setApprovalDetailsById(next);
  }, []);

  const stopSessionDetailControllers = useCallback(
    (nodeId: string, sessionId: string) => {
      for (const [key, meta] of detailControllerMetaRef.current.entries()) {
        if (meta.nodeId === nodeId && meta.sessionId === sessionId) {
          detailControllersRef.current.get(key)?.onLeaveSession();
        }
      }
    },
    [],
  );

  // Abort any in-flight Demo simulated turn and revoke every created Blob URL on hook unmount.
  useEffect(() => {
    const blobCache = blobImageCacheRef.current;
    return () => {
      demoRemoteAbortRef.current?.abort();
      demoRemoteAbortRef.current = null;
      blobCache.revokeAll(true);
    };
  }, []);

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
  const demoResetUndoRef = useRef<
    Map<
      string,
      {
        previousEpoch: number;
        nextEpoch: number;
        detachedEntryIds: string[];
        detachedBranchIds: string[];
        unlandedBranches: Array<{
          branchId: string;
          summaryEntryId: string | null;
          mergeGroupId: string | null;
          landedBy?: BranchLandedBy;
        }>;
      }
    >
  >(new Map());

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
          for (const ctrl of detailControllersRef.current.values()) {
            ctrl.onDisconnected();
          }
          let approvalMutated = false;
          for (const tracker of approvalDetailsRef.current.values()) {
            if (tracker.isLoading) {
              tracker.isLoading = false;
              tracker.error = "Disconnected while loading approval details.";
              tracker.isTimedOut = false;
              approvalMutated = true;
            }
          }
          if (approvalMutated) {
            syncApprovalDetailsState();
          }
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
          const prefix = `${inventory.nodeId}::`;
          for (const k of skillsCacheRef.current.keys()) {
            if (k.startsWith(prefix)) {
              skillsCacheRef.current.delete(k);
            }
          }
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
        for (const [ctrlKey, meta] of detailControllerMetaRef.current.entries()) {
          if (meta.nodeId !== nodeId || meta.sessionId !== sessionId) continue;
          const ctrl = detailControllersRef.current.get(ctrlKey);
          if (!ctrl) continue;
          const nextTag = extractEntryDetailTag(
            snapshot.entries,
            meta.entryId,
            meta.traceEntryId,
          );
          ctrl.onResyncSnapshot(nextTag);
        }
        let approvalPruned = false;
        for (const approvalId of Array.from(approvalDetailsRef.current.keys())) {
          if (!activeApprovalIds.has(approvalId)) {
            approvalDetailsRef.current.delete(approvalId);
            approvalPruned = true;
          }
        }
        if (approvalPruned) {
          syncApprovalDetailsState();
        }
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

        // Seed assetCacheRef from recently uploaded Web images so the sender can
        // immediately see thumbnails & lightbox without re-downloading via `node.file.read`.
        const pendingImgs = pendingSentImagesRef.current.get(key);
        if (pendingImgs && pendingImgs.length > 0) {
          const now = Date.now();
          const ws = nextState.header.workspacePath || currentState.header.workspacePath;
          const remaining = pendingImgs.filter((p) => now - p.createdAt < 60_000);
          for (const op of delta.ops) {
            if (op.op !== "entry_append" || !op.entry || op.entry.type !== "user_prompt") continue;
            for (const att of op.entry.attachments ?? []) {
              const attPath = att.path?.trim();
              if (att.kind !== "image" || !attPath) continue;
              const matchIdx = remaining.findIndex((p) => p.displayName === att.displayName);
              if (matchIdx < 0) continue;
              const [matched] = remaining.splice(matchIdx, 1);
              const cacheKey = remoteAssetCacheKey(
                credentialScopeRef.current.scopeKey,
                nodeId,
                attPath,
                ws,
              );
              if (assetCacheRef.current.size >= MAX_REMOTE_ASSET_CACHE) {
                const oldestKey = assetCacheRef.current.keys().next().value;
                if (oldestKey !== undefined) assetCacheRef.current.delete(oldestKey);
              }
              assetCacheRef.current.set(cacheKey, {
                exists: true,
                src: matched.src,
                resolvedPath: attPath,
                byteSize: matched.byteSize,
              });
            }
          }
          if (remaining.length > 0) {
            pendingSentImagesRef.current.set(key, remaining);
          } else {
            pendingSentImagesRef.current.delete(key);
          }
        }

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

        // Notify only ALREADY-EXISTING expanded detail controllers when
        // detailTag changes on a running card (0 requests when collapsed).
        for (const op of delta.ops) {
          let targetEntryId: string | null = null;
          let nextTag: string | null = null;
          if (
            op.op === "tool_call_patch" ||
            op.op === "thought_patch" ||
            op.op === "local_shell_patch"
          ) {
            targetEntryId = op.entryId ?? null;
            nextTag = typeof op.detailTag === "string" ? op.detailTag : null;
          } else if (op.op === "entry_update" && op.entry) {
            targetEntryId = op.entry.id;
            if (
              op.entry.type === "thought" ||
              op.entry.type === "tool_call" ||
              op.entry.type === "local_shell"
            ) {
              nextTag = op.entry.detailTag ?? null;
            }
          }
          if (targetEntryId && nextTag) {
            const ctrlKey = detailControllerKey(
              nodeId,
              delta.sessionId,
              targetEntryId,
              null,
            );
            detailControllersRef.current
              .get(ctrlKey)
              ?.onCatalogDetailTagChanged(nextTag);
          }
        }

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
        if (approvalDetailsRef.current.delete(resolved.approvalId)) {
          syncApprovalDetailsState();
        }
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
      stopSessionDetailControllers(prevRef.nodeId, prevRef.sessionId);
      hubSocketRef.current?.unsubscribeSession(prevRef.nodeId, prevRef.sessionId);
    }
    demoRemoteAbortRef.current?.abort();
    demoRemoteAbortRef.current = null;
    previewReqSeqRef.current += 1;
    activeRemoteRefCurrent.current = null;
    setActiveRemoteRef(null);
    setPreviewRequest(null);
    setPreviewLoading(false);
    setPreviewFile(null);
    setPreviewError(null);
    setRemoteShellInfo(null);
    setRemoteSkillsCatalog({ skills: [], commands: [] });
    blobImageCacheRef.current.revokeAll(false);
    assetCacheRef.current.clear();
    assetInflightRef.current.clear();
    skillsCacheRef.current.clear();
  }, [stopSessionDetailControllers]);

  const resetRemote = useCallback(() => {
    demoRemoteAbortRef.current?.abort();
    demoRemoteAbortRef.current = null;
    previewReqSeqRef.current += 1;
    resyncCooldownRef.current = {};
    demoResetUndoRef.current.clear();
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
    setPreviewRequest(null);
    setPreviewLoading(false);
    setPreviewFile(null);
    setPreviewError(null);
    setRemoteShellInfo(null);
    setRemoteSkillsCatalog({ skills: [], commands: [] });
  }, [clearConnectionScopedCaches]);

  const selectRemoteSession = useCallback(
    (nodeId: string, sessionId: string) => {
      const prevRef = activeRemoteRefCurrent.current;
      if (prevRef && (prevRef.nodeId !== nodeId || prevRef.sessionId !== sessionId)) {
        stopSessionDetailControllers(prevRef.nodeId, prevRef.sessionId);
        hubSocketRef.current?.unsubscribeSession(prevRef.nodeId, prevRef.sessionId);
        demoRemoteAbortRef.current?.abort();
        demoRemoteAbortRef.current = null;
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
        if (!remoteSessionsRef.current[key]) {
          const demoState = buildDemoRemoteSessionState(nodeId, sessionId, seedHeader);
          remoteSessionsRef.current = {
            ...remoteSessionsRef.current,
            [key]: demoState,
          };
          setRemoteSessionsByKey((prev) =>
            prev[key] ? prev : { ...prev, [key]: demoState },
          );
        }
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

  const runDemoRemoteTurn = useCallback(
    async (
      nodeId: string,
      sessionId: string,
      prompt: string,
      opts?: { attachments?: ComposerAttachment[]; workflowModeName?: string },
    ) => {
      const key = remoteSessionKey(nodeId, sessionId);
      const ts = new Date().toISOString();
      const turnTag = Date.now().toString(36);
      const userId = `demo_u_${turnTag}`;
      const thoughtId = `demo_th_${turnTag}`;
      const msgId = `demo_a_${turnTag}`;

      const applyDemoOps = (ops: Parameters<typeof applySessionDelta>[1]["ops"]) => {
        setRemoteSessionsByKey((prev) => {
          const cur = prev[key] ?? buildDemoRemoteSessionState(nodeId, sessionId);
          let nextEntrySeq = cur.entries.reduce(
            (max, e) => Math.max(max, e.seq ?? 0),
            cur.entries.length,
          );
          const stampedOps = ops.map((op) => {
            if (op.op === "entry_append" && op.entry && op.entry.seq === undefined) {
              nextEntrySeq += 1;
              return { ...op, entry: { ...op.entry, seq: nextEntrySeq } };
            }
            return op;
          });
          return {
            ...prev,
            [key]: applySessionDelta(cur, {
              nodeId,
              sessionId,
              seq: cur.seq + 1,
              ops: stampedOps,
            }),
          };
        });
      };

      const thoughtDetailText =
        "Routing prompt to local Desktop ACP runtime over C2C relay…";
      const thoughtBytes = utf8ByteLength(thoughtDetailText);
      demoDynamicDetailsRef.current.set(thoughtId, {
        sessionId,
        target: { kind: "entry", entryId: thoughtId, traceEntryId: null },
        detailTag: `sha256:${thoughtId}`,
        notModified: false,
        resetToStart: false,
        items: [
          {
            kind: "thought",
            partIndex: 0,
            partGeneration: `sha256:${thoughtId}`,
            replaced: false,
            text: thoughtDetailText,
            slice: {
              offsetBytes: 0,
              lengthBytes: thoughtBytes,
              totalBytes: thoughtBytes,
              isComplete: true,
            },
          },
        ],
        hasMore: false,
        nextCursor: null,
      });

      const promptBytes = utf8ByteLength(prompt);
      applyDemoOps([
        {
          op: "entry_append",
          entry: {
            type: "user_prompt",
            id: userId,
            timestamp: ts,
            text: prompt,
            textSlice: {
              offsetBytes: 0,
              lengthBytes: promptBytes,
              totalBytes: promptBytes,
              isComplete: true,
            },
            ...(opts?.workflowModeName ? { invokedSkillLabel: opts.workflowModeName } : {}),
            ...(opts?.attachments?.length
              ? {
                  attachments: opts.attachments.map((att) => ({
                    kind: att.kind,
                    displayName: att.displayName,
                    path: att.path ?? att.relativePath ?? null,
                  })),
                }
              : {}),
          },
        },
        { op: "status_update", status: "running", activityState: "thinking" },
        {
          op: "entry_append",
          entry: {
            type: "thought",
            id: thoughtId,
            timestamp: ts,
            startedAt: ts,
            completedAt: null,
            durationMs: null,
            detailTag: `sha256:${thoughtId}`,
            details: [{ kind: "thought", byteSize: thoughtBytes, count: 1 }],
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
            textSlice: {
              offsetBytes: 0,
              lengthBytes: 0,
              totalBytes: 0,
              isComplete: true,
            },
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
    },
    [locale],
  );

  const recordPendingSentImages = useCallback(
    (nodeId: string, sessionId: string, attachments?: ComposerAttachment[]) => {
      const previewImages = (attachments ?? []).filter(
        (att) =>
          att.kind === "image" &&
          ((typeof att.bytesBase64 === "string" && att.bytesBase64.length > 0) ||
            (typeof att.previewUrl === "string" && att.previewUrl.length > 0)),
      );
      if (previewImages.length === 0) return;
      const key = remoteSessionKey(nodeId, sessionId);
      const now = Date.now();
      const existing = (pendingSentImagesRef.current.get(key) ?? []).filter(
        (p) => now - p.createdAt < 60_000,
      );
      for (const img of previewImages) {
        const src =
          typeof img.previewUrl === "string" && img.previewUrl.length > 0
            ? img.previewUrl
            : img.bytesBase64!.startsWith("data:")
              ? img.bytesBase64!
              : `data:${img.mimeType || "image/png"};base64,${img.bytesBase64!}`;
        existing.push({
          displayName: img.displayName,
          src,
          byteSize: img.byteSize,
          createdAt: now,
        });
        if (img.path) {
          const scopeKey = credentialScopeRef.current.scopeKey;
          const cacheKey = remoteAssetCacheKey(
            scopeKey,
            nodeId,
            img.path,
            img.workspacePath,
          );
          assetCacheRef.current.set(cacheKey, {
            exists: true,
            src,
            resolvedPath: img.path,
            byteSize: img.byteSize ?? null,
            mimeType: img.mimeType ?? null,
            error: null,
          });
          // Also seed without workspacePath so staged absolute paths hit cache regardless of workspacePath argument.
          const absCacheKey = remoteAssetCacheKey(scopeKey, nodeId, img.path, undefined);
          if (absCacheKey !== cacheKey) {
            assetCacheRef.current.set(absCacheKey, {
              exists: true,
              src,
              resolvedPath: img.path,
              byteSize: img.byteSize ?? null,
              mimeType: img.mimeType ?? null,
              error: null,
            });
          }
        }
      }
      pendingSentImagesRef.current.set(key, existing.slice(-16));
    },
    [],
  );

  const uploadFileToNode = useCallback(
    async (
      nodeId: string,
      file: File,
      opts?: {
        sessionId?: string;
        workspacePath?: string;
        transferId?: string;
        onProgress?: (percent: number) => void;
        signal?: AbortSignal;
      },
    ): Promise<NodeFileTransferResultFile> => {
      if (!connection) {
        throw new Error("Hub connection is not configured.");
      }
      if (connection.demoMode) {
        const transferId = opts?.transferId || generateTransferId();
        opts?.onProgress?.(25);
        await new Promise((r) => window.setTimeout(r, 80));
        if (opts?.signal?.aborted) {
          throw new DOMException("Upload aborted", "AbortError");
        }
        opts?.onProgress?.(75);
        await new Promise((r) => window.setTimeout(r, 80));
        if (opts?.signal?.aborted) {
          throw new DOMException("Upload aborted", "AbortError");
        }
        opts?.onProgress?.(100);
        const safeName = (file.name || "attachment.bin").replace(/[^a-zA-Z0-9._-]/g, "_");
        const mimeType = file.type || "application/octet-stream";
        return {
          transferId,
          resolvedPath: `/tmp/polyglot-demo-transfers/${opts?.sessionId || "_unscoped"}/${transferId}/${safeName}`,
          displayName: file.name || safeName,
          sanitizedFilename: safeName,
          mimeType,
          byteSize: file.size,
          sha256: "0".repeat(64),
          isImage: mimeType.startsWith("image/"),
        };
      }
      const socket = hubSocketRef.current;
      if (!client || !socket) {
        throw new Error("Hub connection is not ready for file transfer.");
      }
      return uploadFileToRemoteNode({
        client,
        socket,
        nodeId,
        file,
        sessionId: opts?.sessionId,
        workspacePath: opts?.workspacePath,
        transferId: opts?.transferId,
        onProgress: opts?.onProgress,
        signal: opts?.signal,
      });
    },
    [client, connection],
  );

  const abortNodeFileTransfer = useCallback(
    async (nodeId: string, transferId: string, reason?: string): Promise<void> => {
      if (!connection || connection.demoMode) return;
      const socket = hubSocketRef.current;
      if (!socket) return;
      try {
        await socket.abortFileTransfer({ nodeId, transferId, reason });
      } catch {
        // best-effort cleanup on remote node
      }
    },
    [connection],
  );

  const uploadRemoteFile = useCallback(
    async (
      file: File,
      opts?: {
        transferId?: string;
        onProgress?: (percent: number) => void;
        signal?: AbortSignal;
      },
    ): Promise<NodeFileTransferResultFile> => {
      const target = activeRemoteRefCurrent.current;
      if (!target) {
        throw new Error("No active remote session selected.");
      }
      const sess = remoteSessionsRef.current[remoteSessionKey(target.nodeId, target.sessionId)];
      return uploadFileToNode(target.nodeId, file, {
        sessionId: target.sessionId,
        workspacePath: sess?.header.workspacePath,
        transferId: opts?.transferId,
        onProgress: opts?.onProgress,
        signal: opts?.signal,
      });
    },
    [uploadFileToNode],
  );

  const abortRemoteFileTransfer = useCallback(
    async (transferId: string, reason?: string): Promise<void> => {
      const target = activeRemoteRefCurrent.current;
      if (!target) return;
      await abortNodeFileTransfer(target.nodeId, transferId, reason);
    },
    [abortNodeFileTransfer],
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
        const key = remoteSessionKey(target.nodeId, target.sessionId);
        if (!opts?.targetRef && isRemoteBusy && effectiveDispatchMode === "enqueue") {
          const newItem: QueuedPromptItem = {
            id: `demo_q_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
            text: prompt,
            ...(opts?.workflowModeName ? { workflowModeName: opts.workflowModeName } : {}),
            senderDeviceName: deviceName || "Polyglot Web",
            createdAt: new Date().toISOString(),
          };
          setRemoteSessionsByKey((prev) => {
            const cur =
              prev[key] ??
              buildDemoRemoteSessionState(target.nodeId, target.sessionId);
            const nextQueue = [...cur.queuedPrompts, newItem];
            return {
              ...prev,
              [key]: applySessionDelta(cur, {
                nodeId: target.nodeId,
                sessionId: target.sessionId,
                seq: cur.seq + 1,
                ops: [
                  {
                    op: "queue_replace",
                    queuedPrompts: nextQueue,
                    isPaused: cur.isQueuePaused,
                    pauseReason: cur.queuePauseReason ?? null,
                  },
                ],
              }),
            };
          });
          return true;
        }
        if (!opts?.targetRef && isRemoteBusy && effectiveDispatchMode === "steer") {
          demoRemoteAbortRef.current?.abort();
          demoRemoteAbortRef.current = null;
          if (!prompt.trim() && effectiveForceInterrupt) {
            return true;
          }
        }
        await runDemoRemoteTurn(target.nodeId, target.sessionId, prompt, opts);
        return true;
      }

      try {
        const socket = hubSocketRef.current;
        if (!socket) {
          throw new Error("Hub WebSocket is not connected.");
        }
        recordPendingSentImages(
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
      deviceName,
      isRemoteBusy,
      runDemoRemoteTurn,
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
        const key = remoteSessionKey(target.nodeId, target.sessionId);
        setRemoteSessionsByKey((prev) => {
          const cur = prev[key];
          if (!cur) return prev;
          let nextQueue = [...cur.queuedPrompts];
          let nextPaused = cur.isQueuePaused;
          let nextReason = cur.queuePauseReason ?? null;

          if (action === "pause") {
            nextPaused = true;
            nextReason = opts?.pauseReason ?? "manual";
          } else if (action === "resume") {
            nextPaused = false;
            nextReason = null;
          } else if (action === "clear") {
            nextQueue = [];
            nextPaused = false;
            nextReason = null;
          } else if (action === "remove" && opts?.itemId) {
            nextQueue = nextQueue.filter((q) => q.id !== opts.itemId);
          } else if (action === "update" && opts?.itemId && opts.text !== undefined) {
            nextQueue = nextQueue.map((q) =>
              q.id === opts.itemId ? { ...q, text: opts.text! } : q,
            );
          }

          return {
            ...prev,
            [key]: applySessionDelta(cur, {
              nodeId: target.nodeId,
              sessionId: target.sessionId,
              seq: cur.seq + 1,
              ops: [
                {
                  op: "queue_replace",
                  queuedPrompts: nextQueue,
                  isPaused: nextPaused,
                  pauseReason: nextReason,
                },
              ],
            }),
          };
        });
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
    [connection],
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
        const ts = new Date().toISOString();
        const shellId = `demo_sh_${Date.now().toString(36)}`;
        const stdout = trimmed.startsWith("git status")
          ? "## main...origin/main\n M internal/auth/ws_tickets.go\n"
          : `[demo ${sharedWithAgent ? "! shared" : "!! private"}] executed: ${trimmed}\n`;
        const outBytes = utf8ByteLength(stdout);
        demoDynamicDetailsRef.current.set(shellId, {
          sessionId: target.sessionId,
          target: { kind: "entry", entryId: shellId, traceEntryId: null },
          detailTag: `sha256:${shellId}`,
          notModified: false,
          resetToStart: false,
          items: [
            {
              kind: "shell_stdout",
              partIndex: 0,
              partGeneration: `sha256:${shellId}`,
              replaced: false,
              data: stdout,
              slice: {
                offsetBytes: 0,
                lengthBytes: outBytes,
                totalBytes: outBytes,
                isComplete: true,
              },
            },
          ],
          hasMore: false,
          nextCursor: null,
        });
        setRemoteSessionsByKey((prev) => {
          const cur = prev[key] ?? buildDemoRemoteSessionState(target.nodeId, target.sessionId);
          const nextEntrySeq =
            cur.entries.reduce((max, e) => Math.max(max, e.seq ?? 0), cur.entries.length) + 1;
          return {
            ...prev,
            [key]: applySessionDelta(cur, {
              nodeId: target.nodeId,
              sessionId: target.sessionId,
              seq: cur.seq + 1,
              ops: [
                {
                  op: "entry_append",
                  entry: {
                    type: "local_shell",
                    id: shellId,
                    seq: nextEntrySeq,
                    timestamp: ts,
                    command: trimmed,
                    workingDirectory: workspacePath || "/workspace/polyglot-server",
                    sharedWithAgent,
                    contextDelivered: sharedWithAgent,
                    exitCode: 0,
                    isRunning: false,
                    durationMs: 42,
                    detailTag: `sha256:${shellId}`,
                    details: [{ kind: "shell_stdout", byteSize: outBytes, count: 1 }],
                  },
                },
              ],
            }),
          };
        });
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
    [connection],
  );

  const highlightNodeShell = useCallback(
    async (
      nodeId: string,
      command: string,
      workspacePath?: string,
    ): Promise<ShellHighlightResult> => {
      if (!nodeId || !connection) return { spans: [] };
      if (connection.demoMode) {
        const res = buildDemoShellHighlight(command);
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
    [connection],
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
        return buildDemoShellComplete(command, cursorOffset);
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

  const fetchNodeSkills = useCallback(
    async (
      nodeId: string,
      workspacePath?: string,
      agentId?: string,
    ): Promise<NodeSkillsListResult> => {
      if (!nodeId || !connection) return { skills: [], commands: [] };
      if (connection.demoMode) {
        return buildDemoNodeSkillsList();
      }
      const cacheKey = `${nodeId}::${workspacePath ?? ""}::${agentId ?? ""}`;
      const cached = skillsCacheRef.current.get(cacheKey);
      if (cached) return cached;

      const socket = hubSocketRef.current;
      if (!socket || socket.getStatus() !== "connected") {
        return { skills: [], commands: [] };
      }
      try {
        const res = await socket.listNodeSkills({
          nodeId,
          workspacePath: workspacePath || undefined,
          agentId: agentId || undefined,
        });
        skillsCacheRef.current.set(cacheKey, res);
        return res;
      } catch {
        return { skills: [], commands: [] };
      }
    },
    [connection],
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
      hubSocketRef.current?.cancelPrompt(activeRemoteRef.nodeId, activeRemoteRef.sessionId);
    } catch (err) {
      onErrorRef.current(err instanceof Error ? err.message : "Failed to cancel remote turn");
    }
  }, [activeRemoteRef, connection?.demoMode]);

  const decideApproval = useCallback(
    (approval: RemoteApprovalRequest, outcome: ApprovalOutcome) => {
      const nodeId = approval.nodeId || activeRemoteRef?.nodeId;
      if (!nodeId || !connection) return;
      onErrorRef.current(null);

      if (connection.demoMode) {
        const key = remoteSessionKey(nodeId, approval.sessionId);
        setRemoteSessionsByKey((prev) => {
          const cur = prev[key];
          if (!cur) return prev;
          let next = applyApprovalResolved(cur, approval.approvalId);
          const approved = isPermissionOutcomeApproved(approval, outcome);
          const demoShellId = `demo_sh_appr_${Date.now()}`;
          if (approved) {
            const out = "## main...origin/main\n 0 files changed";
            const outBytes = utf8ByteLength(out);
            demoDynamicDetailsRef.current.set(demoShellId, {
              sessionId: approval.sessionId,
              target: { kind: "entry", entryId: demoShellId, traceEntryId: null },
              detailTag: `sha256:${demoShellId}`,
              notModified: false,
              resetToStart: false,
              items: [
                {
                  kind: "shell_stdout",
                  partIndex: 0,
                  partGeneration: `sha256:${demoShellId}`,
                  replaced: false,
                  data: out,
                  slice: {
                    offsetBytes: 0,
                    lengthBytes: outBytes,
                    totalBytes: outBytes,
                    isComplete: true,
                  },
                },
              ],
              hasMore: false,
              nextCursor: null,
            });
          }
          const nextEntrySeq =
            next.entries.reduce((max, e) => Math.max(max, e.seq ?? 0), next.entries.length) + 1;
          next = applySessionDelta(next, {
            nodeId,
            sessionId: approval.sessionId,
            seq: next.seq + 1,
            ops: [
              ...(approved
                ? [
                    {
                      op: "entry_append" as const,
                      entry: {
                        type: "local_shell" as const,
                        id: demoShellId,
                        seq: nextEntrySeq,
                        timestamp: new Date().toISOString(),
                        command: approval.permission?.commandPreview || "git status -sb",
                        workingDirectory: "/workspace/polyglot-server",
                        sharedWithAgent: true,
                        contextDelivered: true,
                        exitCode: 0,
                        isRunning: false,
                        durationMs: 42,
                        detailTag: `sha256:${demoShellId}`,
                        details: [
                          {
                            kind: "shell_stdout" as const,
                            byteSize: 38,
                            count: 1,
                          },
                        ],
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
        const nextConfigOptions = buildDemoConfigOptions(targetAgentId);
        const summary = extractHeaderConfigSummary(nextConfigOptions);
        setRemoteSessionsByKey((prev) => {
          const cur = prev[key];
          if (!cur) return prev;
          const handoffApplied = applySessionDelta(cur, {
            nodeId: target.nodeId,
            sessionId: target.sessionId,
            seq: cur.seq + 1,
            ops: [
              {
                op: "entry_append",
                entry: {
                  type: "provider_handoff",
                  id: `demo_ho_${Date.now()}`,
                  seq:
                    cur.entries.reduce(
                      (max, e) => Math.max(max, e.seq ?? 0),
                      cur.entries.length,
                    ) + 1,
                  timestamp: new Date().toISOString(),
                  fromAgentId,
                  toAgentId: targetAgentId,
                  toAgentName: targetAgentName,
                  toModelLabel: summary.currentModelLabel ?? null,
                },
              },
              {
                op: "config_options_replace",
                configOptions: nextConfigOptions,
              },
            ],
          });
          return { ...prev, [key]: handoffApplied };
        });
        setNodes((prev) =>
          upsertNodeSessionHeader(prev, target.nodeId, {
            id: target.sessionId,
            nodeId: target.nodeId,
            agentId: targetAgentId,
            ...summary,
          }),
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

  const loadRemoteFile = useCallback(
    async (req: RemoteFilePreviewRequest) => {
      if (!connection) return;
      const reqId = ++previewReqSeqRef.current;
      setPreviewRequest(req);
      setPreviewLoading(true);
      setPreviewError(null);

      if (connection.demoMode) {
        const demoFile = buildDemoRemoteFileReadResult(req.path, req.workspacePath);
        if (previewReqSeqRef.current === reqId) {
          setPreviewFile(demoFile);
          setPreviewLoading(false);
        }
        return;
      }

      try {
        const socket = hubSocketRef.current;
        if (!socket) {
          throw new Error("Hub WebSocket is not connected.");
        }
        const file = await socket.readNodeFile({
          nodeId: req.nodeId,
          path: req.path,
          workspacePath: req.workspacePath,
        });
        if (previewReqSeqRef.current === reqId) {
          if (isPreviewableImageFile(file) || !file.exists) {
            const cacheKey = remoteAssetCacheKey(
              credentialScopeRef.current.scopeKey,
              req.nodeId,
              req.path,
              req.workspacePath,
            );
            assetCacheRef.current.set(cacheKey, toInlineImageResult(file));
          }
          setPreviewFile(file);
          setPreviewError(file.error ?? null);
        }
      } catch (err) {
        if (previewReqSeqRef.current === reqId) {
          setPreviewFile(null);
          setPreviewError(err instanceof Error ? err.message : "Failed to read remote file");
        }
      } finally {
        if (previewReqSeqRef.current === reqId) {
          setPreviewLoading(false);
        }
      }
    },
    [connection],
  );

  // Clear negative/failed image cache entries and stale skills catalog whenever
  // the Hub WebSocket reconnects so updated host state recovers automatically.
  useEffect(() => {
    if (wsStatus !== "connected") return;
    skillsCacheRef.current.clear();
    for (const [k, v] of assetCacheRef.current.entries()) {
      if (!v.exists) {
        assetCacheRef.current.delete(k);
      }
    }
  }, [wsStatus]);

  const getCachedRemoteImage = useCallback(
    (path: string, workspacePathOverride?: string): InlineImageResult | undefined => {
      const target = activeRemoteRefCurrent.current;
      const trimmed = path.trim();
      if (!target || !trimmed) return undefined;
      const key = remoteSessionKey(target.nodeId, target.sessionId);
      const ws = workspacePathOverride ?? remoteSessionsRef.current[key]?.header.workspacePath;
      const cacheKey = remoteAssetCacheKey(
        credentialScopeRef.current.scopeKey,
        target.nodeId,
        trimmed,
        ws,
      );
      const blobHit = blobImageCacheRef.current.peek(cacheKey);
      if (blobHit) {
        return {
          exists: true,
          src: blobHit.objectUrl,
          resolvedPath: trimmed,
          byteSize: blobHit.byteSize,
          mimeType: blobHit.contentType,
          error: null,
        };
      }
      return assetCacheRef.current.get(cacheKey);
    },
    [],
  );

  const loadRemoteImage = useCallback(
    async (path: string, workspacePathOverride?: string): Promise<InlineImageResult | null> => {
      const target = activeRemoteRefCurrent.current;
      const trimmed = path.trim();
      if (!target || !trimmed || !connection) return null;
      const sessKey = remoteSessionKey(target.nodeId, target.sessionId);
      const ws = workspacePathOverride ?? remoteSessionsRef.current[sessKey]?.header.workspacePath;
      const cacheKey = remoteAssetCacheKey(
        credentialScopeRef.current.scopeKey,
        target.nodeId,
        trimmed,
        ws,
      );

      const blobCached = blobImageCacheRef.current.peek(cacheKey);
      if (blobCached) {
        return {
          exists: true,
          src: blobCached.objectUrl,
          resolvedPath: trimmed,
          byteSize: blobCached.byteSize,
          mimeType: blobCached.contentType,
          error: null,
        };
      }

      const cached = assetCacheRef.current.get(cacheKey);
      if (cached !== undefined) {
        return cached;
      }

      const inflight = assetInflightRef.current.get(cacheKey);
      if (inflight) {
        return inflight;
      }

      let promise: Promise<InlineImageResult | null> | null = null;
      promise = (async (): Promise<InlineImageResult | null> => {
        try {
          if (connection.demoMode) {
            const demoFile = buildDemoRemoteFileReadResult(trimmed, ws);
            const result = toInlineImageResult(demoFile);
            assetCacheRef.current.set(cacheKey, result);
            return result;
          }
          if (!client) {
            return { exists: false, src: null, error: "Hub HTTP client is not configured." };
          }
          const entry = await blobImageCacheRef.current.getOrFetch(
            cacheKey,
            async () => {
              const res = await client.fetchNodeRawFile({
                kind: "path",
                nodeId: target.nodeId,
                path: trimmed,
                workspacePath: ws,
              });
              if (!res.blob) {
                throw new Error("Remote image response contained no body.");
              }
              return {
                blob: res.blob,
                contentType: res.contentType,
                etag: res.etag,
              };
            },
          );
          return {
            exists: true,
            src: entry.objectUrl,
            resolvedPath: trimmed,
            byteSize: entry.byteSize,
            mimeType: entry.contentType,
            error: null,
          };
        } catch (err) {
          return {
            exists: false,
            src: null,
            error: err instanceof Error ? err.message : "Failed to load remote image",
          };
        } finally {
          if (assetInflightRef.current.get(cacheKey) === promise) {
            assetInflightRef.current.delete(cacheKey);
          }
        }
      })();

      assetInflightRef.current.set(cacheKey, promise);
      return promise;
    },
    [client, connection],
  );

  const loadEntryAssetImage = useCallback(
    async (
      source: EntryAssetSource,
      maxWidth?: number,
    ): Promise<{ ok: boolean; src?: string; error?: string }> => {
      const target = activeRemoteRefCurrent.current;
      if (!target || !connection) {
        return { ok: false, error: "No active remote session." };
      }
      if (connection.demoMode) {
        const demoFile = buildDemoRemoteFileReadResult(`${source.assetId}.svg`);
        const res = toInlineImageResult(demoFile);
        return res.exists && res.src
          ? { ok: true, src: res.src }
          : { ok: false, error: res.error ?? "Demo image unavailable" };
      }
      if (!client) {
        return { ok: false, error: "Hub HTTP client is not configured." };
      }
      const cacheKey = buildEntryAssetCacheKey(
        credentialScopeRef.current.scopeKey,
        target.nodeId,
        source.sessionId,
        source.entryId,
        source.assetId,
        source.traceEntryId,
        maxWidth,
      );
      try {
        const entry = await blobImageCacheRef.current.getOrFetch(
          cacheKey,
          async () => {
            const res = await client.fetchNodeRawFile({
              kind: "entry_asset",
              nodeId: target.nodeId,
              sessionId: source.sessionId,
              entryId: source.entryId,
              assetId: source.assetId,
              traceEntryId: source.traceEntryId,
              maxWidth,
            });
            if (!res.blob) {
              throw new Error("Remote image response contained no body.");
            }
            return {
              blob: res.blob,
              contentType: res.contentType,
              etag: res.etag,
            };
          },
        );
        return { ok: true, src: entry.objectUrl };
      } catch (err) {
        return {
          ok: false,
          error:
            err instanceof Error ? err.message : "Failed to load entry image",
        };
      }
    },
    [client, connection],
  );

  const getOrCreateDetailController = useCallback(
    (
      nodeId: string,
      sessionId: string,
      entryId: string,
      traceEntryId: string | null,
    ): RunningDetailPullController => {
      const key = detailControllerKey(nodeId, sessionId, entryId, traceEntryId);
      const existing = detailControllersRef.current.get(key);
      if (existing) return existing;

      const target: DetailTarget = {
        kind: "entry",
        entryId,
        traceEntryId,
      };
      const ctrl = new RunningDetailPullController({
        target,
        onUpdated: bumpDetailRevision,
        fetcher: async ({ target: reqTarget, cursor, ifNoneMatchTag, reason, signal }) => {
          if (connection?.demoMode) {
            const lookupId =
              reqTarget.kind === "entry"
                ? reqTarget.traceEntryId || reqTarget.entryId
                : reqTarget.approvalId;
            return (
              demoDynamicDetailsRef.current.get(lookupId) ??
              buildDemoEntryDetailResult(sessionId, reqTarget, cursor)
            );
          }
          const socket = hubSocketRef.current;
          if (!socket) {
            throw new Error("Hub WebSocket is not connected.");
          }
          const priority =
            reason === "running_refresh"
              ? HubPagePriority.RunningCardRefresh
              : HubPagePriority.UserDetailOrHistory;
          return socket.fetchEntryDetail({
            nodeId,
            sessionId,
            target: reqTarget,
            cursor,
            ifNoneMatchTag,
            priority,
            signal,
          });
        },
      });
      detailControllersRef.current.set(key, ctrl);
      detailControllerMetaRef.current.set(key, {
        nodeId,
        sessionId,
        entryId,
        traceEntryId,
      });
      return ctrl;
    },
    [bumpDetailRevision, connection?.demoMode],
  );

  const detailController = useMemo<EntryDetailController | undefined>(() => {
    if (!activeRemoteRef || !connection) return undefined;
    const { nodeId, sessionId } = activeRemoteRef;
    // Reference `detailRevision` so memoized transcript rows see updated snapshots.
    void detailRevision;
    return {
      getEntryDetailState: (entryId, traceEntryId = null) => {
        const key = detailControllerKey(nodeId, sessionId, entryId, traceEntryId);
        return detailControllersRef.current.get(key)?.snapshot ?? null;
      },
      expandEntryDetail: (entryId, detailTag = null, traceEntryId = null) => {
        getOrCreateDetailController(nodeId, sessionId, entryId, traceEntryId).expand(
          detailTag,
        );
      },
      collapseEntryDetail: (entryId, traceEntryId = null) => {
        const key = detailControllerKey(nodeId, sessionId, entryId, traceEntryId);
        detailControllersRef.current.get(key)?.collapse();
      },
      retryEntryDetail: (entryId, detailTag = null, traceEntryId = null) => {
        getOrCreateDetailController(nodeId, sessionId, entryId, traceEntryId).retry(
          detailTag,
        );
      },
      loadEntryAssetImage,
    };
  }, [
    activeRemoteRef,
    connection,
    detailRevision,
    getOrCreateDetailController,
    loadEntryAssetImage,
  ]);

  const loadMoreApprovalDetail = useCallback(
    async (approval: RemoteApprovalRequest): Promise<void> => {
      if (!connection) return;
      const nodeId = approval.nodeId || activeRemoteRefCurrent.current?.nodeId;
      if (!nodeId) return;

      let tracker = approvalDetailsRef.current.get(approval.approvalId);
      if (!tracker) {
        if (approval.kind === "permission" && approval.permission) {
          const reassembler = new EntryDetailReassembler();
          if (approval.permission.inlineDetail.length > 0) {
            reassembler.applyInlineApprovalItems({
              items: approval.permission.inlineDetail,
              hasMoreDetail: approval.permission.hasMoreDetail,
              nextDetailCursor: approval.permission.nextDetailCursor,
              preValidated: true,
            });
          }
          tracker = {
            kind: "permission",
            reassembler,
            nextCursor: approval.permission.nextDetailCursor,
            hasMore: approval.permission.hasMoreDetail,
            isLoading: false,
            error: null,
            isTimedOut: false,
          };
        } else if (
          approval.kind === "cross_session_dispatch" &&
          approval.crossSessionDispatch
        ) {
          const promptReassembler = new TextSliceReassembler();
          promptReassembler.addSlice(
            approval.crossSessionDispatch.prompt,
            approval.crossSessionDispatch.promptSlice,
            { reset: true },
          );
          tracker = {
            kind: "cross_session_dispatch",
            promptReassembler,
            nextCursor: approval.crossSessionDispatch.nextDetailCursor,
            hasMore: approval.crossSessionDispatch.hasMoreDetail,
            isLoading: false,
            error: null,
            isTimedOut: false,
          };
        } else {
          return;
        }
        approvalDetailsRef.current.set(approval.approvalId, tracker);
      }

      const trackerIncomplete =
        tracker.kind === "permission"
          ? Boolean(tracker.reassembler?.isIncomplete)
          : Boolean(tracker.promptReassembler?.isIncomplete);
      if (tracker.isLoading || (!tracker.hasMore && !trackerIncomplete)) return;
      const requestCursor =
        !tracker.hasMore && trackerIncomplete ? null : tracker.nextCursor;
      tracker.isLoading = true;
      tracker.error = null;
      tracker.isTimedOut = false;
      syncApprovalDetailsState();

      try {
        let page: SessionEntryDetailResult;
        if (connection.demoMode) {
          page = buildDemoEntryDetailResult(
            approval.sessionId,
            { kind: "approval", approvalId: approval.approvalId },
            requestCursor,
          );
        } else {
          const socket = hubSocketRef.current;
          if (!socket) {
            throw new Error("Hub WebSocket is not connected.");
          }
          page = await socket.fetchEntryDetail({
            nodeId,
            sessionId: approval.sessionId,
            target: { kind: "approval", approvalId: approval.approvalId },
            cursor: requestCursor,
            priority: HubPagePriority.ActiveSubscribeOrApproval,
          });
        }
        if (tracker.kind === "permission" && tracker.reassembler) {
          tracker.reassembler.applyPage(page, {
            fromStart: requestCursor === null,
            preValidated: !connection.demoMode,
          });
        } else if (
          tracker.kind === "cross_session_dispatch" &&
          tracker.promptReassembler
        ) {
          for (const item of page.items) {
            if (item.kind === "tool_input") {
              tracker.promptReassembler.addSlice(item.data, item.slice, {
                reset: page.resetToStart || item.replaced || requestCursor === null,
              });
            }
          }
        }
        tracker.hasMore = page.hasMore;
        tracker.nextCursor = page.nextCursor;
        tracker.error = null;
        tracker.isTimedOut = false;
      } catch (err) {
        tracker.error =
          err instanceof Error
            ? err.message
            : "Failed to load additional approval details.";
        tracker.isTimedOut =
          typeof err === "object" &&
          err !== null &&
          (err as { code?: unknown }).code === "page_timeout";
      } finally {
        tracker.isLoading = false;
        syncApprovalDetailsState();
      }
    },
    [connection, syncApprovalDetailsState],
  );

  const activeRemoteNodeId = activeRemoteRef?.nodeId ?? null;
  const activeRemoteWorkspace = activeRemoteSession?.header.workspacePath ?? null;
  const activeRemoteAgentId = activeRemoteSession?.header.agentId ?? null;
  const wsConnectedFlag = Boolean(connection?.demoMode) || wsStatus === "connected";

  // Automatically hydrate remote Skills Hub & provider slash commands via `node.skills.list`
  useEffect(() => {
    if (!activeRemoteNodeId || !connection) {
      setRemoteSkillsCatalog({ skills: [], commands: [] });
      return;
    }
    if (connection.demoMode) {
      setRemoteSkillsCatalog(buildDemoNodeSkillsList());
      return;
    }
    if (wsStatus !== "connected") return;

    const cacheKey = `${activeRemoteNodeId}::${activeRemoteWorkspace ?? ""}::${activeRemoteAgentId ?? ""}`;
    const cached = skillsCacheRef.current.get(cacheKey);
    if (cached) {
      setRemoteSkillsCatalog(cached);
      return;
    }

    const socket = hubSocketRef.current;
    if (!socket) return;
    let cancelled = false;
    void socket
      .listNodeSkills({
        nodeId: activeRemoteNodeId,
        workspacePath: activeRemoteWorkspace ?? undefined,
        agentId: activeRemoteAgentId ?? undefined,
      })
      .then((res) => {
        if (cancelled) return;
        skillsCacheRef.current.set(cacheKey, res);
        setRemoteSkillsCatalog(res);
      })
      .catch(() => {
        if (!cancelled) {
          setRemoteSkillsCatalog({ skills: [], commands: [] });
        }
      });

    return () => {
      cancelled = true;
    };
  }, [activeRemoteAgentId, activeRemoteNodeId, activeRemoteWorkspace, connection, wsStatus]);

  const remoteImageResolver = useMemo<RemoteImageResolver | undefined>(() => {
    if (!activeRemoteNodeId || !connection) return undefined;
    return {
      getCached: (path: string) => getCachedRemoteImage(path, activeRemoteWorkspace ?? undefined),
      load: (path: string) => loadRemoteImage(path, activeRemoteWorkspace ?? undefined),
    };
  }, [
    activeRemoteNodeId,
    activeRemoteWorkspace,
    connection,
    wsConnectedFlag,
    getCachedRemoteImage,
    loadRemoteImage,
  ]);

  const openRemoteFile = useCallback(
    async (path: string, line?: number) => {
      const target = activeRemoteRefCurrent.current;
      const trimmed = path.trim();
      if (!target || !trimmed) return;
      const key = remoteSessionKey(target.nodeId, target.sessionId);
      const workspacePath = remoteSessionsRef.current[key]?.header.workspacePath;
      await loadRemoteFile({
        nodeId: target.nodeId,
        path: trimmed,
        line,
        workspacePath,
      });
    },
    [loadRemoteFile],
  );

  const refreshRemoteFile = useCallback(async () => {
    if (!previewRequest) return;
    const key = remoteAssetCacheKey(
      credentialScopeRef.current.scopeKey,
      previewRequest.nodeId,
      previewRequest.path,
      previewRequest.workspacePath,
    );
    blobImageCacheRef.current.delete(key);
    assetCacheRef.current.delete(key);
    await loadRemoteFile(previewRequest);
  }, [loadRemoteFile, previewRequest]);

  const closeRemoteFile = useCallback(() => {
    previewReqSeqRef.current += 1;
    setPreviewRequest(null);
    setPreviewFile(null);
    setPreviewError(null);
    setPreviewLoading(false);
  }, []);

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
          const sessionId = `sess_demo_${Date.now()}`;
          const demoNode = nodesRef.current.find((n) => n.nodeId === input.nodeId);
          const demoAgent = demoNode?.agents?.find((a) => a.id === (input.agentId || "codex"));
          const projectedOpts = demoAgent?.configOptions?.length
            ? projectAgentConfigOptions(demoAgent, {
                modelId: input.modelId,
                thoughtLevel: input.thoughtLevel,
                modeId: input.modeId,
              })
            : buildDemoConfigOptions(input.agentId || "codex");
          const summary = extractHeaderConfigSummary(projectedOpts);
          const createdHeader: RemoteSessionHeader = {
            id: sessionId,
            nodeId: input.nodeId,
            title: title || "New Desktop Session",
            projectId: input.projectId,
            workspacePath: input.workspacePath || "/workspace/polyglot-server",
            worktreeBranch: "main",
            agentId: input.agentId || "codex",
            status: "idle",
            entryCount: 0,
            ...summary,
            ...(input.modeId === BYPASS_PERMISSIONS_MODE_ID
              ? { currentModeId: BYPASS_PERMISSIONS_MODE_ID }
              : {}),
          };
          setNodes((prev) => upsertNodeSessionHeader(prev, input.nodeId, createdHeader));
          const key = remoteSessionKey(input.nodeId, sessionId);
          setRemoteSessionsByKey((prev) => ({
            ...prev,
            [key]: {
              ...buildDemoRemoteSessionState(input.nodeId, sessionId, createdHeader),
              configOptions: projectedOpts,
            },
          }));
          selectRemoteSession(input.nodeId, sessionId);
          await runDemoRemoteTurn(input.nodeId, sessionId, input.prompt, {
            attachments: input.attachments,
            workflowModeName: input.workflowModeName,
          });
          return true;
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
        recordPendingSentImages(input.nodeId, created.sessionId, input.attachments);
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
    [connection, deviceName, runDemoRemoteTurn, selectRemoteSession, setNodes],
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
          const sessionId = `sess_demo_${Date.now()}`;
          const createdHeader: RemoteSessionHeader = {
            id: sessionId,
            nodeId: input.nodeId,
            title,
            projectId: input.projectId,
            workspacePath: input.workspacePath || "/workspace/polyglot-server",
            worktreeBranch: "main",
            agentId: input.agentId || "codex",
            status: "idle",
            entryCount: 0,
          };
          setNodes((prev) => upsertNodeSessionHeader(prev, input.nodeId, createdHeader));
          const key = remoteSessionKey(input.nodeId, sessionId);
          const base = buildDemoRemoteSessionState(input.nodeId, sessionId, createdHeader);
          const demoShellId = `demo_sh_${Date.now().toString(36)}`;
          const stdout = trimmed.startsWith("git status")
            ? "## main...origin/main\n M internal/auth/ws_tickets.go\n"
            : `[demo ${input.sharedWithAgent ? "! shared" : "!! private"}] executed: ${trimmed}\n`;
          const outBytes = utf8ByteLength(stdout);
          demoDynamicDetailsRef.current.set(demoShellId, {
            sessionId,
            target: { kind: "entry", entryId: demoShellId, traceEntryId: null },
            detailTag: `sha256:${demoShellId}`,
            notModified: false,
            resetToStart: false,
            items: [
              {
                kind: "shell_stdout",
                partIndex: 0,
                partGeneration: `sha256:${demoShellId}`,
                replaced: false,
                data: stdout,
                slice: {
                  offsetBytes: 0,
                  lengthBytes: outBytes,
                  totalBytes: outBytes,
                  isComplete: true,
                },
              },
            ],
            hasMore: false,
            nextCursor: null,
          });
          setRemoteSessionsByKey((prev) => ({
            ...prev,
            [key]: applySessionDelta(base, {
              nodeId: input.nodeId,
              sessionId,
              seq: base.seq + 1,
              ops: [
                {
                  op: "entry_append",
                  entry: {
                    type: "local_shell",
                    id: demoShellId,
                    seq:
                      base.entries.reduce(
                        (max, e) => Math.max(max, e.seq ?? 0),
                        base.entries.length,
                      ) + 1,
                    timestamp: new Date().toISOString(),
                    command: trimmed,
                    workingDirectory: createdHeader.workspacePath || "/workspace/polyglot-server",
                    sharedWithAgent: input.sharedWithAgent,
                    contextDelivered: input.sharedWithAgent,
                    exitCode: 0,
                    isRunning: false,
                    durationMs: 42,
                    detailTag: `sha256:${demoShellId}`,
                    details: [{ kind: "shell_stdout", byteSize: outBytes, count: 1 }],
                  },
                },
              ],
            }),
          }));
          selectRemoteSession(input.nodeId, sessionId);
          return true;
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

  const updateActiveSessionDemo = useCallback(
    (
      updater: (session: RemoteSessionState) => RemoteSessionState,
    ): RemoteSessionState | null => {
      const ref = activeRemoteRefCurrent.current;
      if (!ref) return null;
      const key = remoteSessionKey(ref.nodeId, ref.sessionId);
      const base = remoteSessionsRef.current[key];
      if (!base) return null;
      const next = updater(base);
      if (next !== base) {
        remoteSessionsRef.current = {
          ...remoteSessionsRef.current,
          [key]: next,
        };
        setRemoteSessionsByKey((prev) => ({ ...prev, [key]: next }));
        setNodes((prev) =>
          upsertNodeSessionHeader(prev, ref.nodeId, {
            id: ref.sessionId,
            nodeId: ref.nodeId,
            activeBranchCount: countActiveBranches(next.sideBranches),
            mainlineEpoch: next.mainlineEpoch ?? next.header.mainlineEpoch ?? 0,
          }),
        );
      }
      return next;
    },
    [setNodes],
  );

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
        const nowMs = Date.now();
        const nowIso = new Date(nowMs).toISOString();
        const key = remoteSessionKey(ref.nodeId, ref.sessionId);
        const cur = remoteSessionsRef.current[key];
        if (!cur) return null;
        const epoch = cur.mainlineEpoch ?? cur.header.mainlineEpoch ?? 0;
        const anchorId = input.anchorEntryId || `demo-anchor-${nowMs}`;
        const createdBranches: SideBranchRecord[] = [];
        const newEntries: RemoteSessionState["entries"] = [];

        if (!input.anchorEntryId) {
          newEntries.push({
            type: "user_prompt",
            id: anchorId,
            timestamp: nowIso,
            text: trimmed,
            ...(input.attachments?.length ? { attachments: input.attachments } : {}),
          });
        }

        const demoNode = nodesRef.current.find((n) => n.nodeId === ref.nodeId);
        const demoAgentNames = buildAgentNameMap(demoNode?.agents);
        const sharedMergeGroupId =
          autoLand && cappedTargets.length >= 2 ? `demo-mg-${nowMs}` : null;

        cappedTargets.forEach((target, idx) => {
          const branchId = `demo-br-${nowMs}-${idx}`;
          const replyId = `demo-br-msg-${nowMs}-${idx}`;
          const summaryId = `demo-land-${nowMs}-${idx}`;
          const modelId = target.configOverrides?.model || undefined;
          const effort = target.configOverrides?.thought_level || undefined;
          const agentObj = demoNode?.agents?.find((a) => a.id === target.agentProfileId);
          const modelOpt = agentObj?.configOptions?.find((o) => o.category === "model" || o.id === "model");
          const modelLabel =
            (modelId && modelOpt?.options.find((c) => c.value === modelId)?.name) ||
            modelId ||
            modelOpt?.options.find((c) => c.value === modelOpt.currentValue)?.name ||
            undefined;
          const displayAgent =
            target.title ||
            modelLabel ||
            resolveAgentDisplayName(target.agentProfileId, demoAgentNames);
          const replyText =
            `### ${displayAgent} perspective\n\n` +
            `Evaluated **"${trimmed.slice(0, 80)}"** on isolated side branch \`${branchId}\`.\n\n` +
            `- **Policy**: \`${returnPolicy}\`${effort ? ` · **Effort**: \`${effort}\`` : ""}\n` +
            `- **Recommendation**: Keep mainline linear and adopt selectively or combine findings across peers.`;
          const startedIso = new Date(nowMs - (1100 + idx * 240)).toISOString();
          const turnDurationMs = 1100 + idx * 240;
          const turnUsage = {
            inputTokens: 480 + idx * 65,
            outputTokens: 142 + idx * 18,
            totalTokens: 622 + idx * 83,
          };

          const thoughtId = `demo-br-th-${nowMs}-${idx}`;
          const thoughtText = `Inspecting workspace state for **${displayAgent}** before drafting side-branch recommendation.`;
          const thoughtBytes = utf8ByteLength(thoughtText);
          demoDynamicDetailsRef.current.set(thoughtId, {
            sessionId: ref.sessionId,
            target: { kind: "entry", entryId: thoughtId, traceEntryId: null },
            detailTag: `sha256:${thoughtId}`,
            notModified: false,
            resetToStart: false,
            items: [
              {
                kind: "thought",
                partIndex: 0,
                partGeneration: `sha256:${thoughtId}`,
                replaced: false,
                text: thoughtText,
                slice: {
                  offsetBytes: 0,
                  lengthBytes: thoughtBytes,
                  totalBytes: thoughtBytes,
                  isComplete: true,
                },
              },
            ],
            hasMore: false,
            nextCursor: null,
          });
          newEntries.push(
            {
              type: "thought",
              id: thoughtId,
              timestamp: startedIso,
              startedAt: startedIso,
              completedAt: nowIso,
              durationMs: turnDurationMs,
              agentId: target.agentProfileId,
              modelId,
              modelLabel,
              branchId,
              detailTag: `sha256:${thoughtId}`,
              details: [{ kind: "thought", byteSize: thoughtBytes, count: 1 }],
            },
            {
              type: "assistant_message",
              id: replyId,
              timestamp: nowIso,
              agentId: target.agentProfileId,
              modelId,
              modelLabel,
              turnDurationMs,
              turnUsage,
              branchId,
              isStreaming: false,
              text: replyText,
            },
          );

          const branch: SideBranchRecord = {
            branchId,
            anchorEntryId: anchorId,
            agentProfileId: target.agentProfileId,
            status: autoLand ? "landed" : "active",
            mainlineEpoch: epoch,
            title: target.title ?? (modelLabel ? `${modelLabel}${effort ? ` · ${effort}` : ""}` : null),
            worktreePath: target.worktreePath ?? null,
            summaryEntryId: autoLand ? summaryId : null,
            ...(sharedMergeGroupId ? { mergeGroupId: sharedMergeGroupId } : {}),
            returnPolicy,
            ...(autoLand ? { landedBy: "auto" as const } : {}),
            turnStatus: "idle",
            createdAt: nowIso,
            updatedAt: nowIso,
          };
          createdBranches.push(branch);

          if (autoLand) {
            newEntries.push({
              type: "assistant_message",
              id: summaryId,
              timestamp: nowIso,
              agentId: target.agentProfileId,
              modelId,
              modelLabel,
              turnDurationMs,
              turnUsage,
              summaryOfBranchId: branchId,
              ...(sharedMergeGroupId ? { mergeGroupId: sharedMergeGroupId } : {}),
              landedBy: "auto",
              isStreaming: false,
              text: replyText,
            });
          }
        });

        updateActiveSessionDemo((session) => {
          const nextBranches = [...(session.sideBranches ?? []), ...createdBranches];
          return {
            ...session,
            seq: session.seq + 1,
            entries: [...session.entries, ...newEntries],
            sideBranches: nextBranches,
            header: {
              ...session.header,
              activeBranchCount: countActiveBranches(nextBranches),
            },
          };
        });

        return {
          sessionId: ref.sessionId,
          anchorEntryId: anchorId,
          mainlineEpoch: epoch,
          branches: createdBranches,
        };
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
    [connection?.demoMode, updateActiveSessionDemo],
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
          sessionId = `sess_demo_${Date.now()}`;
          const demoNode = nodesRef.current.find((n) => n.nodeId === input.nodeId);
          const demoAgent = demoNode?.agents?.find((a) => a.id === primaryAgent);
          const projectedOpts = demoAgent?.configOptions?.length
            ? projectAgentConfigOptions(demoAgent, {
                modelId: input.modelId,
                thoughtLevel: input.thoughtLevel,
                modeId: input.modeId,
              })
            : buildDemoConfigOptions(primaryAgent);
          const summary = extractHeaderConfigSummary(projectedOpts);
          const createdHeader: RemoteSessionHeader = {
            id: sessionId,
            nodeId: input.nodeId,
            title,
            projectId: input.projectId,
            workspacePath: input.workspacePath || "/workspace/polyglot-server",
            worktreeBranch: "main",
            agentId: primaryAgent,
            status: "idle",
            entryCount: 0,
            ...summary,
          };
          const initialState: RemoteSessionState = {
            ...createInitialRemoteSessionState(input.nodeId, sessionId, createdHeader),
            loading: false,
            configOptions: projectedOpts,
          };
          const key = remoteSessionKey(input.nodeId, sessionId);
          remoteSessionsRef.current = { ...remoteSessionsRef.current, [key]: initialState };
          setNodes((prev) => upsertNodeSessionHeader(prev, input.nodeId, createdHeader));
          setRemoteSessionsByKey((prev) => ({ ...prev, [key]: initialState }));
          selectRemoteSession(input.nodeId, sessionId);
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
        const nowIso = new Date().toISOString();
        const thoughtId = `demo-br-t-${Date.now()}`;
        const thoughtText =
          "Cross-checking branch context against mainline anchor before answering follow-up.";
        const thoughtBytes = utf8ByteLength(thoughtText);
        demoDynamicDetailsRef.current.set(thoughtId, {
          sessionId: ref.sessionId,
          target: { kind: "entry", entryId: thoughtId, traceEntryId: null },
          detailTag: `sha256:${thoughtId}`,
          notModified: false,
          resetToStart: false,
          items: [
            {
              kind: "thought",
              partIndex: 0,
              partGeneration: `sha256:${thoughtId}`,
              replaced: false,
              text: thoughtText,
              slice: {
                offsetBytes: 0,
                lengthBytes: thoughtBytes,
                totalBytes: thoughtBytes,
                isComplete: true,
              },
            },
          ],
          hasMore: false,
          nextCursor: null,
        });
        updateActiveSessionDemo((session) => {
          const branch = (session.sideBranches ?? []).find((b) => b.branchId === branchId);
          if (!branch) return session;
          const nextEntries: RemoteSessionState["entries"] = [
            ...session.entries,
            {
              type: "user_prompt",
              id: `demo-br-u-${Date.now()}`,
              timestamp: nowIso,
              branchId,
              text: trimmed,
            },
            {
              type: "thought",
              id: thoughtId,
              timestamp: nowIso,
              startedAt: nowIso,
              completedAt: nowIso,
              durationMs: 120,
              agentId: branch.agentProfileId,
              branchId,
              detailTag: `sha256:${thoughtId}`,
              details: [{ kind: "thought", byteSize: thoughtBytes, count: 1 }],
            },
            {
              type: "assistant_message",
              id: `demo-br-a-${Date.now()}`,
              timestamp: nowIso,
              agentId: branch.agentProfileId,
              branchId,
              isStreaming: false,
              text: `Follow-up in **${branch.title || branch.agentProfileId}**:\n\nConfirmed \`${trimmed}\`. Ready to land or re-land onto mainline whenever you choose.`,
            },
          ];
          const nextBranches = (session.sideBranches ?? []).map((b) =>
            b.branchId === branchId
              ? {
                  ...b,
                  updatedAt: nowIso,
                  hasUnlandedUpdates: b.status === "landed" ? true : b.hasUnlandedUpdates,
                }
              : b,
          );
          return {
            ...session,
            seq: session.seq + 1,
            entries: nextEntries,
            sideBranches: nextBranches,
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
    [connection?.demoMode, updateActiveSessionDemo],
  );

  const landBranchDemo = useCallback(
    (
      session: RemoteSessionState,
      branchId: string,
      options?: {
        switchAdopted?: boolean;
        summaryText?: string;
        landedBy?: BranchLandedBy;
        mergeGroupId?: string | null;
        skipSummarization?: boolean;
      },
    ): { next: RemoteSessionState; result: BranchLandResult } | null => {
      const branch = (session.sideBranches ?? []).find((b) => b.branchId === branchId);
      if (!branch) return null;
      const nowIso = new Date().toISOString();
      const assistantEntries = session.entries.filter(
        (e): e is Extract<RemoteSessionState["entries"][number], { type: "assistant_message" }> =>
          e.branchId === branchId &&
          !e.detached &&
          e.type === "assistant_message" &&
          e.text.trim().length > 0,
      );
      const latestAssistant = assistantEntries[assistantEntries.length - 1] ?? null;
      const shouldSummarize =
        !options?.summaryText?.trim() &&
        !options?.skipSummarization &&
        (assistantEntries.length > 1 || (latestAssistant?.text.length ?? 0) > 2000);
      const landedTrace = session.entries
        .filter(
          (
            e,
          ): e is Extract<
            RemoteSessionState["entries"][number],
            { type: "thought" | "tool_call" }
          > =>
            e.branchId === branchId &&
            !e.detached &&
            (e.type === "thought" || e.type === "tool_call"),
        )
        .map((e) => ({
          ...e,
          branchId: undefined,
          detached: false,
          detachedAtEpoch: undefined,
        }));
      const summaryText =
        options?.summaryText?.trim() ||
        (shouldSummarize && latestAssistant
          ? `${stripMarkdownForPreview(latestAssistant.text).slice(0, 260)}…`
          : latestAssistant
            ? latestAssistant.text
            : landedTrace.length > 0
              ? ""
              : `Landed findings from ${branch.title || branch.agentProfileId}.`);
      const summaryEntryId = `demo-land-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      let nextEpoch = session.mainlineEpoch ?? session.header.mainlineEpoch ?? 0;
      let replacedExisting = false;

      const detachedSummaryIds = new Set<string>();
      const supersededBranchIds = new Set<string>();
      const alreadyLandedSiblings: SideBranchRecord[] = [];
      for (const sibling of session.sideBranches ?? []) {
        if (
          sibling.branchId !== branchId &&
          sibling.anchorEntryId === branch.anchorEntryId &&
          sibling.status === "landed"
        ) {
          if (options?.switchAdopted) {
            replacedExisting = true;
            supersededBranchIds.add(sibling.branchId);
            if (sibling.summaryEntryId) detachedSummaryIds.add(sibling.summaryEntryId);
          } else {
            alreadyLandedSiblings.push(sibling);
          }
        }
      }
      if (replacedExisting) nextEpoch += 1;

      // If re-landing the same already-landed branch, supersede its old summary entry cleanly.
      if (branch.status === "landed" && branch.summaryEntryId) {
        detachedSummaryIds.add(branch.summaryEntryId);
        replacedExisting = true;
      }

      // #1 Converged Merge Group invariant: 2+ sibling landed branches share ONE mergeGroupId
      const existingGroupId =
        options?.mergeGroupId ||
        alreadyLandedSiblings.find((s) => Boolean(s.mergeGroupId))?.mergeGroupId ||
        (alreadyLandedSiblings.length > 0 ? `demo-mg-${Date.now()}` : null);
      const siblingIdsToStamp =
        existingGroupId && alreadyLandedSiblings.length > 0
          ? new Set(alreadyLandedSiblings.map((s) => s.branchId))
          : new Set<string>();
      const siblingSummaryIdsToStamp =
        existingGroupId && alreadyLandedSiblings.length > 0
          ? new Set(
              alreadyLandedSiblings
                .map((s) => s.summaryEntryId)
                .filter((id): id is string => Boolean(id)),
            )
          : new Set<string>();

      const nextEntries = [
        ...session.entries.map((e) => {
          if (detachedSummaryIds.has(e.id)) {
            return { ...e, detached: true, detachedAtEpoch: nextEpoch };
          }
          if (
            existingGroupId &&
            e.type === "assistant_message" &&
            siblingSummaryIdsToStamp.has(e.id)
          ) {
            return { ...e, mergeGroupId: existingGroupId };
          }
          return e;
        }),
        {
          type: "assistant_message" as const,
          id: summaryEntryId,
          timestamp: nowIso,
          agentId: branch.agentProfileId,
          modelId: latestAssistant?.modelId ?? undefined,
          modelLabel: latestAssistant?.modelLabel ?? undefined,
          turnDurationMs: latestAssistant?.turnDurationMs ?? undefined,
          turnUsage: latestAssistant?.turnUsage ?? undefined,
          summaryOfBranchId: branchId,
          ...(existingGroupId ? { mergeGroupId: existingGroupId } : {}),
          ...(landedTrace.length > 0 ? { landedTrace } : {}),
          landedBy: options?.landedBy ?? "user",
          isStreaming: false,
          text: summaryText,
        },
      ];

      const nextBranches = (session.sideBranches ?? []).map((b) => {
        if (b.branchId === branchId) {
          return {
            ...b,
            status: "landed" as const,
            summaryEntryId,
            mergeGroupId: existingGroupId,
            landedBy: options?.landedBy ?? "user",
            hasUnlandedUpdates: false,
            updatedAt: nowIso,
          };
        }
        if (supersededBranchIds.has(b.branchId)) {
          return {
            ...b,
            status: "active" as const,
            summaryEntryId: null,
            mergeGroupId: null,
            updatedAt: nowIso,
          };
        }
        if (existingGroupId && siblingIdsToStamp.has(b.branchId)) {
          return {
            ...b,
            mergeGroupId: existingGroupId,
          };
        }
        return b;
      });

      const next: RemoteSessionState = {
        ...session,
        seq: session.seq + 1,
        mainlineEpoch: nextEpoch,
        entries: nextEntries,
        sideBranches: nextBranches,
        header: {
          ...session.header,
          mainlineEpoch: nextEpoch,
          activeBranchCount: countActiveBranches(nextBranches),
        },
      };
      return {
        next,
        result: {
          sessionId: session.sessionId,
          branchId,
          summaryEntryId,
          directInserted: !shouldSummarize,
          disposedUpstream: true,
          disposalDeferred: false,
          mainlineEpoch: nextEpoch,
          replacedExisting,
          ...(existingGroupId ? { mergeGroupId: existingGroupId } : {}),
          ...(shouldSummarize ? { summarized: true } : {}),
        },
      };
    },
    [],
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
        const sessionKey = remoteSessionKey(ref.nodeId, ref.sessionId);
        const base = remoteSessionsRef.current[sessionKey];
        if (!base) return null;
        const applied = landBranchDemo(base, branchId, options);
        if (!applied) return null;
        updateActiveSessionDemo(() => applied.next);
        return applied.result;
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
    [connection?.demoMode, landBranchDemo, updateActiveSessionDemo],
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
        const sessionKey = remoteSessionKey(ref.nodeId, ref.sessionId);
        const base = remoteSessionsRef.current[sessionKey];
        if (!base) return null;
        const items: BranchLandBatchResult["items"] = [];
        let finalEpoch = base.mainlineEpoch ?? base.header.mainlineEpoch ?? 0;
        const batchGroupId = options?.mergeGroupId || `demo-mg-${Date.now()}`;
        let cur = base;
        deduped.forEach((id, idx) => {
          const applied = landBranchDemo(cur, id, {
            switchAdopted: idx === 0 ? Boolean(options?.switchAdopted) : false,
            summaryText: options?.summaryTexts?.[id],
            landedBy: options?.landedBy,
            mergeGroupId: batchGroupId,
            skipSummarization: options?.skipSummarization,
          });
          if (applied) {
            cur = applied.next;
            finalEpoch = applied.result.mainlineEpoch ?? cur.mainlineEpoch ?? 0;
            items.push({
              branchId: applied.result.branchId,
              summaryEntryId: applied.result.summaryEntryId,
              directInserted: applied.result.directInserted,
              disposedUpstream: applied.result.disposedUpstream,
              disposalDeferred: applied.result.disposalDeferred,
              replacedExisting: applied.result.replacedExisting,
              mergeGroupId: applied.result.mergeGroupId ?? batchGroupId,
              summarized: applied.result.summarized,
            });
          }
        });
        if (cur !== base) {
          updateActiveSessionDemo(() => cur);
        }
        return {
          sessionId: ref.sessionId,
          mainlineEpoch: finalEpoch,
          mergeGroupId: batchGroupId,
          items,
        };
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
    [connection?.demoMode, landBranch, landBranchDemo, updateActiveSessionDemo],
  );

  const cancelBranch = useCallback(
    async (branchId: string): Promise<void> => {
      const ref = activeRemoteRefCurrent.current;
      if (!ref || !branchId) return;
      if (connection?.demoMode) {
        const nowIso = new Date().toISOString();
        updateActiveSessionDemo((session) => ({
          ...session,
          entries: session.entries.map((e) => {
            if (e.branchId !== branchId) return e;
            if (e.type === "assistant_message" && e.isStreaming) {
              return { ...e, isStreaming: false };
            }
            if (e.type === "thought" && !e.completedAt) {
              return { ...e, completedAt: nowIso };
            }
            return e;
          }),
          sideBranches: (session.sideBranches ?? []).map((b) =>
            b.branchId === branchId ? { ...b, turnStatus: "idle" as const } : b,
          ),
        }));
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
    [connection?.demoMode, updateActiveSessionDemo],
  );

  const pruneBranch = useCallback(
    async (branchId: string, reason = "pruned"): Promise<void> => {
      const ref = activeRemoteRefCurrent.current;
      if (!ref || !branchId) return;
      if (connection?.demoMode) {
        updateActiveSessionDemo((session) => {
          const epoch = session.mainlineEpoch ?? session.header.mainlineEpoch ?? 0;
          const nextBranches = (session.sideBranches ?? []).map((b) =>
            b.branchId === branchId
              ? { ...b, status: "detached" as const, detachedAtEpoch: epoch }
              : b,
          );
          return {
            ...session,
            seq: session.seq + 1,
            entries: session.entries.map((e) =>
              e.branchId === branchId
                ? { ...e, detached: true, detachedAtEpoch: epoch }
                : e,
            ),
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
    [connection?.demoMode, updateActiveSessionDemo],
  );

  const restoreBranch = useCallback(
    async (branchId: string): Promise<void> => {
      const ref = activeRemoteRefCurrent.current;
      if (!ref || !branchId) return;
      if (connection?.demoMode) {
        updateActiveSessionDemo((session) => {
          const nextBranches = (session.sideBranches ?? []).map((b) =>
            b.branchId === branchId
              ? {
                  ...b,
                  status: b.summaryEntryId ? ("landed" as const) : ("active" as const),
                  detachedAtEpoch: null,
                }
              : b,
          );
          return {
            ...session,
            seq: session.seq + 1,
            entries: session.entries.map((e) =>
              e.branchId === branchId
                ? { ...e, detached: false, detachedAtEpoch: null }
                : e,
            ),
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
    [connection?.demoMode, updateActiveSessionDemo],
  );

  const updateBranch = useCallback(
    async (
      branchId: string,
      update: { title?: string; pinned?: boolean; tags?: string[] },
    ): Promise<void> => {
      const ref = activeRemoteRefCurrent.current;
      if (!ref || !branchId) return;
      if (connection?.demoMode) {
        const nowIso = new Date().toISOString();
        updateActiveSessionDemo((session) => ({
          ...session,
          seq: session.seq + 1,
          sideBranches: (session.sideBranches ?? []).map((b) =>
            b.branchId === branchId
              ? {
                  ...b,
                  ...(update.title !== undefined ? { title: update.title || null } : {}),
                  ...(update.pinned !== undefined ? { pinned: update.pinned } : {}),
                  ...(update.tags !== undefined ? { tags: update.tags } : {}),
                  updatedAt: nowIso,
                }
              : b,
          ),
        }));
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
    [connection?.demoMode, updateActiveSessionDemo],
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
        const key = remoteSessionKey(ref.nodeId, ref.sessionId);
        const session = remoteSessionsRef.current[key];
        if (!session) return null;
        const target = branchId
          ? (session.sideBranches ?? []).find((b) => b.branchId === branchId)
          : null;
        const mainline = session.entries.filter(isActiveMainlineEntry);
        const anchorIdx = target
          ? mainline.findIndex((e) => e.id === target.anchorEntryId)
          : -1;
        const mainlineDelta =
          anchorIdx >= 0 ? mainline.slice(anchorIdx + 1) : mainline.slice(-6);
        const siblingSummaries: SideBranchSummaryIndex[] = (session.sideBranches ?? [])
          .filter(
            (b) =>
              b.status !== "detached" &&
              (!branchId || b.branchId !== branchId) &&
              (!target || b.anchorEntryId === target.anchorEntryId),
          )
          .map((b) => {
            const branchEntries = session.entries.filter(
              (e) => e.branchId === b.branchId && !e.detached,
            );
            const latestAssistant = [...branchEntries]
              .reverse()
              .find((e) => e.type === "assistant_message" && e.text.trim().length > 0);
            return {
              branchId: b.branchId,
              agentProfileId: b.agentProfileId,
              status: b.status,
              anchorEntryId: b.anchorEntryId,
              summaryEntryId: b.summaryEntryId ?? null,
              title: b.title ?? null,
              turnStatus: b.turnStatus ?? "idle",
              messageCount: branchEntries.filter(
                (e) => e.type === "user_prompt" || e.type === "assistant_message",
              ).length,
              summaryPreview:
                latestAssistant && latestAssistant.type === "assistant_message"
                  ? stripMarkdownForPreview(latestAssistant.text).slice(0, 240)
                  : null,
            };
          });
        return {
          sessionId: ref.sessionId,
          mainlineEpoch: session.mainlineEpoch ?? session.header.mainlineEpoch ?? 0,
          mainlineDelta,
          siblingSummaries,
        };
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
        const sessionKey = remoteSessionKey(ref.nodeId, ref.sessionId);
        const session = remoteSessionsRef.current[sessionKey];
        if (!session) return null;

        const prevEpoch = session.mainlineEpoch ?? session.header.mainlineEpoch ?? 0;
        const anchorIdx = session.entries.findIndex((e) => e.id === anchorEntryId);
        if (anchorIdx < 0) return null;

        // #16: Closed-interval reset must never empty the session (reject U_1)
        if (includeAnchor) {
          const hasActiveMainlineBefore = session.entries
            .slice(0, anchorIdx)
            .some((e) => !e.branchId && !e.detached);
          if (!hasActiveMainlineBefore) {
            onErrorRef.current("cannot_reset_first_turn");
            return null;
          }
        }

        const startIdx = includeAnchor ? anchorIdx : anchorIdx + 1;
        const detachedEntryIds: string[] = [];
        const detachedBranchIds: string[] = [];
        const detachedEntrySet = new Set<string>();
        for (let i = startIdx; i < session.entries.length; i += 1) {
          const e = session.entries[i];
          if (!e.detached && !e.branchId) {
            detachedEntryIds.push(e.id);
            detachedEntrySet.add(e.id);
          }
        }
        const detachedBranchSet = new Set<string>();
        for (const b of session.sideBranches ?? []) {
          if (b.status !== "detached" && detachedEntrySet.has(b.anchorEntryId)) {
            detachedBranchIds.push(b.branchId);
            detachedBranchSet.add(b.branchId);
          }
        }
        // #14: Any surviving non-detached landed branch whose summaryEntryId was detached reverts to active
        const unlandedBranches: Array<{
          branchId: string;
          summaryEntryId: string | null;
          mergeGroupId: string | null;
          landedBy?: BranchLandedBy;
        }> = [];
        const unlandedBranchSet = new Set<string>();
        for (const b of session.sideBranches ?? []) {
          if (
            !detachedBranchSet.has(b.branchId) &&
            b.status === "landed" &&
            b.summaryEntryId &&
            detachedEntrySet.has(b.summaryEntryId)
          ) {
            unlandedBranchSet.add(b.branchId);
            unlandedBranches.push({
              branchId: b.branchId,
              summaryEntryId: b.summaryEntryId ?? null,
              mergeGroupId: b.mergeGroupId ?? null,
              landedBy: b.landedBy,
            });
          }
        }
        const unlandedBranchIds = unlandedBranches.map((u) => u.branchId);

        // #15: No-op guard (do not bump epoch or clobber undo snapshot)
        if (
          detachedEntryIds.length === 0 &&
          detachedBranchIds.length === 0 &&
          unlandedBranchIds.length === 0
        ) {
          return {
            sessionId: session.sessionId,
            anchorEntryId,
            previousEpoch: prevEpoch,
            mainlineEpoch: prevEpoch,
            detachedEntryIds: [],
            detachedBranchIds: [],
            unlandedBranchIds: [],
            invalidatedHandleKeys: [],
            noOp: true,
          };
        }

        const nextEpoch = prevEpoch + 1;
        const nextEntries = session.entries.map((e) =>
          detachedEntrySet.has(e.id) || (e.branchId && detachedBranchSet.has(e.branchId))
            ? { ...e, detached: true, detachedAtEpoch: nextEpoch }
            : e,
        );
        const nextBranches = (session.sideBranches ?? []).map((b) => {
          if (detachedBranchSet.has(b.branchId)) {
            return { ...b, status: "detached" as const, detachedAtEpoch: nextEpoch };
          }
          if (unlandedBranchSet.has(b.branchId)) {
            return {
              ...b,
              status: "active" as const,
              summaryEntryId: null,
              mergeGroupId: null,
              landedBy: undefined,
              hasUnlandedUpdates: false,
            };
          }
          return b;
        });

        demoResetUndoRef.current.set(sessionKey, {
          previousEpoch: prevEpoch,
          nextEpoch,
          detachedEntryIds,
          detachedBranchIds,
          unlandedBranches,
        });

        const nextState: RemoteSessionState = {
          ...session,
          seq: session.seq + 1,
          mainlineEpoch: nextEpoch,
          entries: nextEntries,
          sideBranches: nextBranches,
          header: {
            ...session.header,
            mainlineEpoch: nextEpoch,
            activeBranchCount: countActiveBranches(nextBranches),
          },
        };
        updateActiveSessionDemo(() => nextState);

        return {
          sessionId: session.sessionId,
          anchorEntryId,
          previousEpoch: prevEpoch,
          mainlineEpoch: nextEpoch,
          detachedEntryIds,
          detachedBranchIds,
          unlandedBranchIds,
          invalidatedHandleKeys: [],
          noOp: false,
        };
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
    [connection?.demoMode, updateActiveSessionDemo],
  );

  const undoMainlineReset = useCallback(async (): Promise<void> => {
    const ref = activeRemoteRefCurrent.current;
    if (!ref) return;
    if (connection?.demoMode) {
      const sessionKey = remoteSessionKey(ref.nodeId, ref.sessionId);
      const snapshot = demoResetUndoRef.current.get(sessionKey);
      updateActiveSessionDemo((session) => {
        const curEpoch = session.mainlineEpoch ?? session.header.mainlineEpoch ?? 0;
        if (curEpoch <= 0) return session;
        const unlandedById = new Map(
          (snapshot?.unlandedBranches ?? []).map((u) => [u.branchId, u]),
        );
        const restoredEntries = session.entries.map((e) =>
          e.detached && e.detachedAtEpoch === curEpoch
            ? { ...e, detached: false, detachedAtEpoch: null }
            : e,
        );
        const nextBranches = (session.sideBranches ?? []).map((b) => {
          if (b.status === "detached" && b.detachedAtEpoch === curEpoch) {
            return {
              ...b,
              status: b.summaryEntryId ? ("landed" as const) : ("active" as const),
              detachedAtEpoch: null,
            };
          }
          const unlanded = unlandedById.get(b.branchId);
          if (unlanded) {
            return {
              ...b,
              status: "landed" as const,
              summaryEntryId: unlanded.summaryEntryId,
              mergeGroupId: unlanded.mergeGroupId,
              landedBy: unlanded.landedBy,
            };
          }
          return b;
        });
        const nextEpoch = snapshot ? snapshot.previousEpoch : Math.max(0, curEpoch - 1);
        demoResetUndoRef.current.delete(sessionKey);
        return {
          ...session,
          seq: session.seq + 1,
          mainlineEpoch: nextEpoch,
          entries: restoredEntries,
          sideBranches: nextBranches,
          header: {
            ...session.header,
            mainlineEpoch: nextEpoch,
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
    previewRequest,
    previewLoading,
    previewFile,
    previewError,
    runningRemoteShell,
    remoteShellInfo,
    remoteSkillsCatalog,
    remoteImageResolver,
    detailController,
    approvalDetailsById,
    loadMoreApprovalDetail,
    getCachedRemoteImage,
    loadRemoteImage,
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
    fetchNodeSkills,
    cancelRemoteTurn,
    decideApproval,
    setRemoteConfig,
    switchRemoteProvider,
    openRemoteFile,
    refreshRemoteFile,
    closeRemoteFile,
    uploadFileToNode,
    abortNodeFileTransfer,
    uploadRemoteFile,
    abortRemoteFileTransfer,
    detachRemote,
    resetRemote,
  };
}
