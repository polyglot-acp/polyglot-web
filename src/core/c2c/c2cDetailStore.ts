import { useCallback, useMemo, useRef, useState } from "react";
import type { MutableRefObject } from "react";

import { HubPagePriority } from "../api/hubPageScheduler";
import type { HubSocket } from "../api/hubSocket";
import type {
  ApprovalDetailViewSnapshot,
  ConnectionConfig,
  DetailPageCursor,
  DetailTarget,
  EntryAssetSource,
  EntryDetailController,
  RemoteApprovalRequest,
  DeltaOp,
  RemoteSessionRef,
  SessionEntryDetailResult,
  TranscriptEntry,
} from "../api/types";
import { buildDemoEntryDetailResult } from "../demo/fixtures";
import {
  EntryDetailReassembler,
  RunningDetailPullController,
  TextSliceReassembler,
} from "./detailReassembler";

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

interface DetailControllerMeta {
  nodeId: string;
  sessionId: string;
  entryId: string;
  traceEntryId: string | null;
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

function createApprovalDetailTracker(
  approval: RemoteApprovalRequest,
): ApprovalDetailTracker | null {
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
    return {
      kind: "permission",
      reassembler,
      nextCursor: approval.permission.nextDetailCursor,
      hasMore: approval.permission.hasMoreDetail,
      isLoading: false,
      error: null,
      isTimedOut: false,
    };
  }
  if (
    approval.kind === "cross_session_dispatch" &&
    approval.crossSessionDispatch
  ) {
    const promptReassembler = new TextSliceReassembler();
    promptReassembler.addSlice(
      approval.crossSessionDispatch.prompt,
      approval.crossSessionDispatch.promptSlice,
      { reset: true },
    );
    return {
      kind: "cross_session_dispatch",
      promptReassembler,
      nextCursor: approval.crossSessionDispatch.nextDetailCursor,
      hasMore: approval.crossSessionDispatch.hasMoreDetail,
      isLoading: false,
      error: null,
      isTimedOut: false,
    };
  }
  return null;
}

function applyApprovalDetailPage(
  tracker: ApprovalDetailTracker,
  page: SessionEntryDetailResult,
  fromStart: boolean,
  isDemoMode: boolean,
): void {
  if (tracker.kind === "permission" && tracker.reassembler) {
    tracker.reassembler.applyPage(page, {
      fromStart,
      preValidated: !isDemoMode,
    });
    return;
  }
  if (tracker.kind === "cross_session_dispatch" && tracker.promptReassembler) {
    for (const item of page.items) {
      if (item.kind === "tool_input") {
        tracker.promptReassembler.addSlice(item.data, item.slice, {
          reset: page.resetToStart || item.replaced || fromStart,
        });
      }
    }
  }
}

function isPageTimeoutError(err: unknown): boolean {
  return (
    typeof err === "object" &&
    err !== null &&
    (err as { code?: unknown }).code === "page_timeout"
  );
}

function extractDeltaDetailTagTarget(
  op: DeltaOp,
): { entryId: string; detailTag: string } | null {
  if (
    op.op === "tool_call_patch" ||
    op.op === "thought_patch" ||
    op.op === "local_shell_patch"
  ) {
    if (op.entryId && typeof op.detailTag === "string") {
      return { entryId: op.entryId, detailTag: op.detailTag };
    }
    return null;
  }
  if (op.op === "entry_update" && op.entry) {
    const entry = op.entry;
    if (
      (entry.type === "thought" ||
        entry.type === "tool_call" ||
        entry.type === "local_shell") &&
      entry.detailTag
    ) {
      return { entryId: entry.id, detailTag: entry.detailTag };
    }
  }
  return null;
}

interface UseC2CDetailStoreOptions {
  connection: ConnectionConfig | null;
  activeRemoteRef: RemoteSessionRef | null;
  activeRemoteRefCurrent: MutableRefObject<RemoteSessionRef | null>;
  hubSocketRef: MutableRefObject<HubSocket | null>;
  demoDynamicDetailsRef: MutableRefObject<Map<string, SessionEntryDetailResult>>;
  loadEntryAssetImage: (
    source: EntryAssetSource,
    maxWidth?: number,
  ) => Promise<{ ok: boolean; src?: string; error?: string }>;
}

export function useC2CDetailStore({
  connection,
  activeRemoteRef,
  activeRemoteRefCurrent,
  hubSocketRef,
  demoDynamicDetailsRef,
  loadEntryAssetImage,
}: UseC2CDetailStoreOptions) {
  const detailControllersRef = useRef<Map<string, RunningDetailPullController>>(
    new Map(),
  );
  const detailControllerMetaRef = useRef<Map<string, DetailControllerMeta>>(
    new Map(),
  );
  const approvalDetailsRef = useRef<Map<string, ApprovalDetailTracker>>(
    new Map(),
  );
  const [detailRevision, setDetailRevision] = useState(0);
  const [approvalDetailsById, setApprovalDetailsById] = useState<
    ReadonlyMap<string, ApprovalDetailViewSnapshot>
  >(() => new Map());

  const bumpDetailRevision = useCallback(() => {
    setDetailRevision((v) => v + 1);
  }, []);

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

  const clearAllDetailState = useCallback(() => {
    for (const ctrl of detailControllersRef.current.values()) {
      ctrl.onLeaveSession();
    }
    detailControllersRef.current.clear();
    detailControllerMetaRef.current.clear();
    demoDynamicDetailsRef.current.clear();
    approvalDetailsRef.current.clear();
    setApprovalDetailsById(new Map());
    bumpDetailRevision();
  }, [bumpDetailRevision, demoDynamicDetailsRef]);

  const onSocketDisconnected = useCallback(() => {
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
  }, [syncApprovalDetailsState]);

  const onResyncSnapshot = useCallback(
    (
      nodeId: string,
      sessionId: string,
      entries: readonly TranscriptEntry[],
      activeApprovalIds: ReadonlySet<string>,
    ) => {
      for (const [ctrlKey, meta] of detailControllerMetaRef.current.entries()) {
        if (meta.nodeId !== nodeId || meta.sessionId !== sessionId) continue;
        const ctrl = detailControllersRef.current.get(ctrlKey);
        if (!ctrl) continue;
        const nextTag = extractEntryDetailTag(
          entries,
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
    [syncApprovalDetailsState],
  );

  const onDeltaDetailTags = useCallback(
    (
      nodeId: string,
      sessionId: string,
      ops: readonly DeltaOp[],
    ) => {
      // Notify only ALREADY-EXISTING expanded detail controllers when
      // detailTag changes on a running card (0 requests when collapsed).
      for (const op of ops) {
        const hit = extractDeltaDetailTagTarget(op);
        if (!hit) continue;
        const ctrlKey = detailControllerKey(
          nodeId,
          sessionId,
          hit.entryId,
          null,
        );
        detailControllersRef.current
          .get(ctrlKey)
          ?.onCatalogDetailTagChanged(hit.detailTag);
      }
    },
    [],
  );

  const onApprovalResolved = useCallback(
    (approvalId: string) => {
      if (approvalDetailsRef.current.delete(approvalId)) {
        syncApprovalDetailsState();
      }
    },
    [syncApprovalDetailsState],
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
        fetcher: async ({
          target: reqTarget,
          cursor,
          ifNoneMatchTag,
          reason,
          signal,
        }) => {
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
    [bumpDetailRevision, connection?.demoMode, demoDynamicDetailsRef, hubSocketRef],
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
        const created = createApprovalDetailTracker(approval);
        if (!created) return;
        tracker = created;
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
        applyApprovalDetailPage(
          tracker,
          page,
          requestCursor === null,
          Boolean(connection.demoMode),
        );
        tracker.hasMore = page.hasMore;
        tracker.nextCursor = page.nextCursor;
        tracker.error = null;
        tracker.isTimedOut = false;
      } catch (err) {
        tracker.error =
          err instanceof Error
            ? err.message
            : "Failed to load additional approval details.";
        tracker.isTimedOut = isPageTimeoutError(err);
      } finally {
        tracker.isLoading = false;
        syncApprovalDetailsState();
      }
    },
    [activeRemoteRefCurrent, connection, hubSocketRef, syncApprovalDetailsState],
  );

  return {
    detailController,
    approvalDetailsById,
    loadMoreApprovalDetail,
    stopSessionDetailControllers,
    clearAllDetailState,
    onSocketDisconnected,
    onResyncSnapshot,
    onDeltaDetailTags,
    onApprovalResolved,
  };
}
