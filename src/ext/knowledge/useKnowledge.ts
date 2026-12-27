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
import type { FileSessionOp, SourceAnchor } from "./types";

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
  demoMode?: boolean;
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
  demoMode = false,
  onError,
}: UseKnowledgeOptions): UseKnowledgeResult {
  const [state, dispatch] = useReducer(
    knowledgeReducer,
    undefined,
    createInitialKnowledgeState,
  );
  const [mutatingSessionKey, setMutatingSessionKey] = useState<string | null>(null);

  const authorityNode = useMemo(
    () => (demoMode ? null : selectPrimaryAuthorityNode(nodes)),
    [demoMode, nodes],
  );
  const authorityNodeId = authorityNode?.nodeId ?? null;

  const client = useMemo(
    () => (transport && !demoMode ? new KnowledgeClient(transport) : null),
    [transport, demoMode],
  );

  const stateRef = useRef<KnowledgeState>(state);
  stateRef.current = state;
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;

  const inFlightSyncRef = useRef(false);
  const queuedTargetRevRef = useRef<number | null>(null);
  const prevWsStatusRef = useRef<HubSocketStatus>(wsStatus);
  const syncedAuthorityRef = useRef<string | null>(null);

  const runSync = useCallback(
    async (targetAuthorityId: string, opts?: { forceSnapshot?: boolean }) => {
      if (!client || wsStatus !== "connected") return;
      if (inFlightSyncRef.current) {
        queuedTargetRevRef.current = Math.max(
          queuedTargetRevRef.current ?? 0,
          stateRef.current.rev + 1,
        );
        return;
      }

      inFlightSyncRef.current = true;
      dispatch({
        type: "SET_SYNC_STATUS",
        status: "syncing",
        authorityNodeId: targetAuthorityId,
        error: null,
      });

      try {
        const outcome = await client.syncFromAuthority(
          targetAuthorityId,
          stateRef.current,
          { forceSnapshot: opts?.forceSnapshot },
        );

        if (outcome.mode === "snapshot") {
          dispatch({
            type: "APPLY_SNAPSHOT",
            snapshot: outcome.snapshot,
            syncedAtMs: Date.now(),
          });
        } else if (outcome.mode === "patches") {
          dispatch({
            type: "APPLY_PATCHES",
            patches: outcome.patches,
            currentRev: outcome.currentRev,
            syncedAtMs: Date.now(),
          });
        } else {
          dispatch({
            type: "SET_SYNC_STATUS",
            status: "synced",
            authorityNodeId: targetAuthorityId,
            error: null,
          });
        }
        syncedAuthorityRef.current = targetAuthorityId;
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Knowledge sync failed";
        dispatch({
          type: "SET_SYNC_STATUS",
          status: "error",
          authorityNodeId: targetAuthorityId,
          error: msg,
        });
      } finally {
        inFlightSyncRef.current = false;
        const queuedRev = queuedTargetRevRef.current;
        queuedTargetRevRef.current = null;
        if (queuedRev !== null && queuedRev > stateRef.current.rev) {
          void runSync(targetAuthorityId);
        }
      }
    },
    [client, wsStatus],
  );

  // Trigger 1: Sync on WS connect/reconnect or when Primary Authority node becomes available.
  useEffect(() => {
    const prevStatus = prevWsStatusRef.current;
    prevWsStatusRef.current = wsStatus;

    if (!client || !authorityNodeId || demoMode) {
      if (stateRef.current.syncStatus !== "offline" && stateRef.current.syncStatus !== "idle") {
        dispatch({
          type: "SET_SYNC_STATUS",
          status: "offline",
          authorityNodeId,
        });
      }
      if (!client) {
        syncedAuthorityRef.current = null;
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
    if (reconnected || authorityChanged || !stateRef.current.hydrated) {
      void runSync(authorityNodeId);
    }
  }, [authorityNodeId, client, demoMode, runSync, wsStatus]);

  // Trigger 2: Reactive inbound `knowledge.changed { authorityNodeId, rev }` push.
  useEffect(() => {
    if (!client || !authorityNodeId || demoMode) return;
    return client.subscribeChanged((evt) => {
      if (evt.authorityNodeId !== authorityNodeId) return;
      if (evt.rev <= stateRef.current.rev) return;
      if (inFlightSyncRef.current) {
        queuedTargetRevRef.current = Math.max(
          queuedTargetRevRef.current ?? 0,
          evt.rev,
        );
        return;
      }
      void runSync(authorityNodeId);
    });
  }, [authorityNodeId, client, demoMode, runSync]);

  // Reset store cleanly on disconnect / transport teardown.
  useEffect(() => {
    if (!transport && !demoMode) {
      dispatch({ type: "RESET" });
      syncedAuthorityRef.current = null;
    }
  }, [demoMode, transport]);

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
      if (!client || !authorityNodeId || wsStatus !== "connected") {
        onErrorRef.current?.("Primary knowledge authority is offline.");
        return false;
      }

      const patch = buildCurationPatch({
        baseRev: stateRef.current.rev,
        actor: "user",
        deviceId: deviceId?.trim() || "polyglot-web",
        ops,
        reason,
      });

      setMutatingSessionKey(sessionKey);
      dispatch({ type: "APPLY_OPTIMISTIC_PATCH", patch });

      try {
        const { response } = await client.commitPatch(authorityNodeId, patch);
        if (!response.ok) {
          onErrorRef.current?.(
            response.error || response.conflictCode || "Knowledge update rejected",
          );
          await runSync(authorityNodeId, { forceSnapshot: true });
          return false;
        }
        dispatch({
          type: "APPLY_PATCHES",
          patches: [{ ...patch, rev: response.rev }],
          currentRev: response.rev,
          syncedAtMs: Date.now(),
        });
        return true;
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Failed to save knowledge update";
        onErrorRef.current?.(msg);
        await runSync(authorityNodeId, { forceSnapshot: true });
        return false;
      } finally {
        setMutatingSessionKey((cur) => (cur === sessionKey ? null : cur));
      }
    },
    [authorityNodeId, client, deviceId, runSync, wsStatus],
  );

  const fileSession = useCallback(
    async (input: FileSessionMutationInput): Promise<boolean> => {
      const sessionKey = `${input.anchor.nodeId}::${input.anchor.sessionId}`;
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
      const sessionKey = `${anchor.nodeId}::${anchor.sessionId}`;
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
