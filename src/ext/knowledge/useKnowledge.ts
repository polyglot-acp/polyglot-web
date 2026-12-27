import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";

import type { HubSocketStatus } from "../../core/api/hubSocket";
import type { HubNodeInfo } from "../../core/api/types";
import {
  buildCurationPatch,
  KnowledgeClient,
  type KnowledgeSocketTransport,
} from "./knowledgeClient";
import {
  createInitialKnowledgeState,
  knowledgeReducer,
  selectPrimaryAuthorityNode,
  type KnowledgeState,
} from "./knowledgeStore";
import { sourceAnchorSessionKey, type FileSessionOp, type SourceAnchor } from "./types";

export interface FileSessionMutationInput {
  anchor: SourceAnchor;
  folderId: string | null;
  tags: string[];
  userPinned: boolean;
  digestSummary?: string | null;
}

export interface UseKnowledgeOptions {
  transport: KnowledgeSocketTransport | null;
  wsStatus: HubSocketStatus;
  nodes: HubNodeInfo[];
  deviceId?: string;
  onError?: (message: string | null) => void;
}

export interface UseKnowledgeResult {
  state: KnowledgeState;
  authorityNode: HubNodeInfo | null;
  mutatingSessionKey: string | null;
  refresh: (forceSnapshot?: boolean) => Promise<void>;
  fileSession: (input: FileSessionMutationInput) => Promise<boolean>;
  toggleSessionPin: (anchor: SourceAnchor, nextPinned: boolean) => Promise<boolean>;
}

/**
 * Reactive, zero-polling knowledge sync hook over `polyglot-web`'s existing Hub WebSocket.
 *
 * Sync triggers strictly on:
 * 1. WS connect / reconnect when a Primary Authority node is online.
 * 2. Inbound `knowledge.changed { authorityNodeId, rev }` push events.
 * 3. Explicit user mutations or manual refresh.
 */
export function useKnowledge({
  transport,
  wsStatus,
  nodes,
  deviceId,
  onError,
}: UseKnowledgeOptions): UseKnowledgeResult {
  const [state, dispatch] = useReducer(
    knowledgeReducer,
    undefined,
    createInitialKnowledgeState,
  );
  const [mutatingSessionKey, setMutatingSessionKey] = useState<string | null>(null);

  const authorityNode = useMemo(
    () => (transport ? selectPrimaryAuthorityNode(nodes) : null),
    [transport, nodes],
  );
  const authorityNodeId = authorityNode?.nodeId ?? null;

  const client = useMemo(
    () => (transport ? new KnowledgeClient(transport) : null),
    [transport],
  );

  const stateRef = useRef<KnowledgeState>(state);
  stateRef.current = state;
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;

  // Synchronously tracked sync metadata so async `finally` / rapid pushes
  // never observe stale pre-render `{ hydrated, authorityNodeId, rev }`.
  const syncMetaRef = useRef<{
    hydrated: boolean;
    authorityNodeId: string | null;
    rev: number;
  }>({
    hydrated: false,
    authorityNodeId: null,
    rev: 0,
  });

  const syncGenRef = useRef(0);
  const inFlightGenRef = useRef<number | null>(null);
  const queuedTargetRevRef = useRef<number | null>(null);
  const queuedForceSnapshotRef = useRef(false);
  const latestAuthorityIdRef = useRef<string | null>(authorityNodeId);
  const latestWsStatusRef = useRef<HubSocketStatus>(wsStatus);
  const prevWsStatusRef = useRef<HubSocketStatus>(wsStatus);
  const syncedAuthorityRef = useRef<string | null>(null);

  useEffect(() => {
    return () => {
      syncGenRef.current += 1;
      latestAuthorityIdRef.current = null;
      inFlightGenRef.current = null;
    };
  }, []);

  const runSync = useCallback(
    async (targetAuthorityId: string, opts?: { forceSnapshot?: boolean }) => {
      if (
        !client ||
        latestWsStatusRef.current !== "connected" ||
        targetAuthorityId !== latestAuthorityIdRef.current
      ) {
        return;
      }

      const gen = syncGenRef.current;
      if (inFlightGenRef.current === gen) {
        if (opts?.forceSnapshot) {
          queuedForceSnapshotRef.current = true;
        }
        queuedTargetRevRef.current = Math.max(
          queuedTargetRevRef.current ?? 0,
          syncMetaRef.current.rev + 1,
        );
        return;
      }

      inFlightGenRef.current = gen;
      dispatch({
        type: "SET_SYNC_STATUS",
        status: "syncing",
        authorityNodeId: targetAuthorityId,
        error: null,
      });

      try {
        const outcome = await client.syncFromAuthority(
          targetAuthorityId,
          syncMetaRef.current,
          { forceSnapshot: opts?.forceSnapshot },
        );

        if (gen !== syncGenRef.current || targetAuthorityId !== latestAuthorityIdRef.current) {
          return;
        }

        if (outcome.mode === "snapshot") {
          syncMetaRef.current = {
            hydrated: true,
            authorityNodeId: outcome.snapshot.authorityNodeId || targetAuthorityId,
            rev: outcome.snapshot.rev,
          };
          dispatch({
            type: "APPLY_SNAPSHOT",
            snapshot: outcome.snapshot,
            syncedAtMs: Date.now(),
          });
        } else if (outcome.mode === "patches") {
          const appliedRev =
            outcome.patches.length === 0
              ? Math.max(syncMetaRef.current.rev, outcome.currentRev)
              : outcome.patches.reduce(
                  (max, p) => (typeof p.rev === "number" ? Math.max(max, p.rev) : max),
                  syncMetaRef.current.rev,
                );
          syncMetaRef.current = {
            hydrated: true,
            authorityNodeId: targetAuthorityId,
            rev: appliedRev,
          };
          dispatch({
            type: "APPLY_PATCHES",
            patches: outcome.patches,
            currentRev: outcome.currentRev,
            syncedAtMs: Date.now(),
          });
        } else {
          syncMetaRef.current = {
            hydrated: true,
            authorityNodeId: targetAuthorityId,
            rev: Math.max(syncMetaRef.current.rev, outcome.currentRev),
          };
          dispatch({
            type: "SET_SYNC_STATUS",
            status: "synced",
            authorityNodeId: targetAuthorityId,
            error: null,
          });
        }
        syncedAuthorityRef.current = targetAuthorityId;
      } catch (err) {
        if (gen !== syncGenRef.current || targetAuthorityId !== latestAuthorityIdRef.current) {
          return;
        }
        const msg = err instanceof Error ? err.message : "Knowledge sync failed";
        dispatch({
          type: "SET_SYNC_STATUS",
          status: "error",
          authorityNodeId: targetAuthorityId,
          error: msg,
        });
      } finally {
        if (inFlightGenRef.current === gen) {
          inFlightGenRef.current = null;
          const queuedRev = queuedTargetRevRef.current;
          const queuedForce = queuedForceSnapshotRef.current;
          queuedTargetRevRef.current = null;
          queuedForceSnapshotRef.current = false;

          const activeAuthority = latestAuthorityIdRef.current;
          if (
            activeAuthority &&
            latestWsStatusRef.current === "connected" &&
            gen === syncGenRef.current &&
            (queuedForce ||
              (queuedRev !== null && queuedRev > syncMetaRef.current.rev))
          ) {
            void runSync(activeAuthority, { forceSnapshot: queuedForce });
          }
        }
      }
    },
    [client],
  );

  // Trigger 1: Sync on WS connect/reconnect or when Primary Authority node changes / returns online.
  useEffect(() => {
    const prevStatus = prevWsStatusRef.current;
    prevWsStatusRef.current = wsStatus;
    const prevAuthority = latestAuthorityIdRef.current;
    latestAuthorityIdRef.current = authorityNodeId;
    latestWsStatusRef.current = wsStatus;

    if (prevAuthority !== authorityNodeId) {
      syncGenRef.current += 1;
      queuedTargetRevRef.current = null;
      queuedForceSnapshotRef.current = false;
    }

    if (!client || !authorityNodeId) {
      syncedAuthorityRef.current = null;
      if (stateRef.current.syncStatus !== "offline" && stateRef.current.syncStatus !== "idle") {
        dispatch({
          type: "SET_SYNC_STATUS",
          status: "offline",
          authorityNodeId,
        });
      }
      return;
    }

    if (wsStatus !== "connected") {
      if (stateRef.current.syncStatus !== "offline") {
        dispatch({
          type: "SET_SYNC_STATUS",
          status: "offline",
          authorityNodeId,
        });
      }
      return;
    }

    const reconnected = prevStatus !== "connected";
    const authorityChanged = syncedAuthorityRef.current !== authorityNodeId;
    if (reconnected || authorityChanged || !syncMetaRef.current.hydrated) {
      void runSync(authorityNodeId);
    }
  }, [authorityNodeId, client, runSync, wsStatus]);

  // Trigger 2: Reactive inbound `knowledge.changed { authorityNodeId, rev }` push.
  useEffect(() => {
    if (!client || !authorityNodeId) return;
    return client.subscribeChanged((evt) => {
      if (evt.authorityNodeId !== latestAuthorityIdRef.current) return;
      if (evt.rev <= syncMetaRef.current.rev) return;
      if (inFlightGenRef.current === syncGenRef.current) {
        queuedTargetRevRef.current = Math.max(
          queuedTargetRevRef.current ?? 0,
          evt.rev,
        );
        return;
      }
      void runSync(authorityNodeId);
    });
  }, [authorityNodeId, client, runSync]);

  // Reset store cleanly on disconnect / transport teardown (including Demo Mode).
  useEffect(() => {
    if (!transport) {
      syncGenRef.current += 1;
      inFlightGenRef.current = null;
      queuedTargetRevRef.current = null;
      queuedForceSnapshotRef.current = false;
      syncedAuthorityRef.current = null;
      syncMetaRef.current = { hydrated: false, authorityNodeId: null, rev: 0 };
      dispatch({ type: "RESET" });
    }
  }, [transport]);

  const refresh = useCallback(
    async (forceSnapshot = false) => {
      if (!authorityNodeId) return;
      await runSync(authorityNodeId, { forceSnapshot });
    },
    [authorityNodeId, runSync],
  );

  // Trigger 3: Explicit user mutations emitting `knowledge.patch.commit.req`.
  const commitOps = useCallback(
    async (
      sessionKey: string,
      ops: FileSessionOp[],
      reason: string,
    ): Promise<boolean> => {
      if (!client || !authorityNodeId || latestWsStatusRef.current !== "connected") {
        onErrorRef.current?.("Primary knowledge authority is offline.");
        return false;
      }

      const prevRev = syncMetaRef.current.rev;
      const prevOverlay = stateRef.current.overlaysBySessionKey[sessionKey] ?? null;
      const prevTagsById = stateRef.current.tagsById;
      const commitGen = syncGenRef.current;

      const patch = buildCurationPatch({
        baseRev: prevRev,
        actor: "user",
        deviceId: deviceId?.trim() || "polyglot-web",
        ops,
        reason,
      });

      setMutatingSessionKey(sessionKey);
      dispatch({ type: "APPLY_OPTIMISTIC_PATCH", patch });

      try {
        const { response } = await client.commitPatch(authorityNodeId, patch);
        if (commitGen !== syncGenRef.current) {
          return false;
        }
        if (!response.ok) {
          dispatch({
            type: "ROLLBACK_OPTIMISTIC",
            sessionKey,
            prevOverlay,
            prevTagsById:
              syncMetaRef.current.rev === prevRev ? prevTagsById : stateRef.current.tagsById,
          });
          onErrorRef.current?.(
            response.error || response.conflictCode || "Knowledge update rejected",
          );
          if (latestWsStatusRef.current === "connected") {
            await runSync(authorityNodeId, { forceSnapshot: true });
          }
          return false;
        }

        if (response.rev === prevRev + 1 && !response.duplicate) {
          syncMetaRef.current = {
            hydrated: true,
            authorityNodeId,
            rev: response.rev,
          };
          dispatch({
            type: "ACK_OPTIMISTIC_COMMIT",
            rev: response.rev,
            syncedAtMs: Date.now(),
          });
        } else if (latestWsStatusRef.current === "connected") {
          // Concurrent peer commit(s) landed before our patch (rev > prevRev + 1)
          // or idempotent duplicate: avoid clobbering newer concurrent sync state
          // with stale pre-commit tags, and force snapshot when sync interleaved.
          const concurrentSyncActiveOrAdvanced =
            syncMetaRef.current.rev !== prevRev || inFlightGenRef.current === commitGen;
          if (!concurrentSyncActiveOrAdvanced) {
            dispatch({
              type: "ROLLBACK_OPTIMISTIC",
              sessionKey,
              prevOverlay,
              prevTagsById,
            });
          }
          await runSync(authorityNodeId, {
            forceSnapshot: concurrentSyncActiveOrAdvanced,
          });
        }
        return true;
      } catch (err) {
        if (commitGen === syncGenRef.current) {
          dispatch({
            type: "ROLLBACK_OPTIMISTIC",
            sessionKey,
            prevOverlay,
            prevTagsById:
              syncMetaRef.current.rev === prevRev ? prevTagsById : stateRef.current.tagsById,
          });
          const msg = err instanceof Error ? err.message : "Failed to save knowledge update";
          onErrorRef.current?.(msg);
          if (latestWsStatusRef.current === "connected") {
            await runSync(authorityNodeId, { forceSnapshot: true });
          }
        }
        return false;
      } finally {
        setMutatingSessionKey((cur) => (cur === sessionKey ? null : cur));
      }
    },
    [authorityNodeId, client, deviceId, runSync],
  );

  const fileSession = useCallback(
    async (input: FileSessionMutationInput): Promise<boolean> => {
      const sessionKey = sourceAnchorSessionKey(input.anchor);
      const op: FileSessionOp = {
        op: "file_session",
        anchor: {
          nodeId: input.anchor.nodeId,
          sessionId: input.anchor.sessionId,
          entryId: null,
        },
        folderId: input.folderId,
        tags: input.tags,
        replaceTags: true,
        userPinned: input.userPinned,
        ...(input.digestSummary !== undefined
          ? { digestSummary: input.digestSummary }
          : {}),
      };
      return commitOps(sessionKey, [op], "web_user_file_session");
    },
    [commitOps],
  );

  const toggleSessionPin = useCallback(
    async (anchor: SourceAnchor, nextPinned: boolean): Promise<boolean> => {
      const sessionKey = sourceAnchorSessionKey(anchor);
      const op: FileSessionOp = {
        op: "file_session",
        anchor: {
          nodeId: anchor.nodeId,
          sessionId: anchor.sessionId,
          entryId: null,
        },
        userPinned: nextPinned,
      };
      return commitOps(sessionKey, [op], "web_user_toggle_pin");
    },
    [commitOps],
  );

  return {
    state,
    authorityNode,
    mutatingSessionKey,
    refresh,
    fileSession,
    toggleSessionPin,
  };
}
