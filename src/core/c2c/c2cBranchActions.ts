import { useCallback, useState } from "react";
import type { Dispatch, MutableRefObject, SetStateAction } from "react";

import type { HubSocket } from "../api/hubSocket";
import {
  MAX_BROADCAST_TARGETS,
  type BranchBroadcastResult,
  type BranchLandBatchResult,
  type BranchLandResult,
  type BranchLandedBy,
  type BranchPeekResult,
  type BranchReturnPolicy,
  type BranchTargetSpec,
  type ConnectionConfig,
  type HubNodeInfo,
  type MainlineResetResult,
  type PromptAttachmentSummary,
  type RemoteSessionHeader,
  type RemoteSessionRef,
} from "../api/types";
import { upsertNodeSessionHeader } from "./remoteSessionState";
import type { C2CDemoBranchEngine } from "./c2cDemoBranchEngine";
import { isUnsupportedBatchLandError } from "./c2cTypes";

interface UseC2CBranchActionsOptions {
  connection: ConnectionConfig | null;
  activeRemoteRefCurrent: MutableRefObject<RemoteSessionRef | null>;
  hubSocketRef: MutableRefObject<HubSocket | null>;
  onErrorRef: MutableRefObject<(message: string | null) => void>;
  setNodes: Dispatch<SetStateAction<HubNodeInfo[]>>;
  setCreatingRemoteNodeId: Dispatch<SetStateAction<string | null>>;
  selectRemoteSession: (nodeId: string, sessionId: string) => void;
  demoBranchEngine: Pick<
    C2CDemoBranchEngine,
    | "broadcastBranchesDemo"
    | "createDemoSessionForBroadcast"
    | "sendBranchPromptDemo"
    | "landSingleBranchDemo"
    | "landBranchesBatchDemo"
    | "cancelBranchDemo"
    | "pruneBranchDemo"
    | "restoreBranchDemo"
    | "updateBranchDemo"
    | "peekBranchDemo"
    | "resetMainlineDemo"
    | "undoMainlineResetDemo"
  >;
}

interface LandBranchOptions {
  switchAdopted?: boolean;
  summaryText?: string;
  disposeUpstream?: boolean;
  landedBy?: BranchLandedBy;
  mergeGroupId?: string | null;
  skipSummarization?: boolean;
}

interface LandBranchesBatchOptions {
  switchAdopted?: boolean;
  summaryTexts?: Record<string, string>;
  disposeUpstream?: boolean;
  landedBy?: BranchLandedBy;
  mergeGroupId?: string | null;
  skipSummarization?: boolean;
}

function toBatchLandItem(
  res: BranchLandResult,
  fallbackGroupId?: string,
): BranchLandBatchResult["items"][number] {
  return {
    branchId: res.branchId,
    summaryEntryId: res.summaryEntryId,
    directInserted: res.directInserted,
    disposedUpstream: res.disposedUpstream,
    disposalDeferred: res.disposalDeferred,
    replacedExisting: res.replacedExisting,
    mergeGroupId: res.mergeGroupId ?? fallbackGroupId,
    summarized: res.summarized,
  };
}

function singleLandResultToBatch(single: BranchLandResult): BranchLandBatchResult {
  return {
    sessionId: single.sessionId,
    mainlineEpoch: single.mainlineEpoch,
    mergeGroupId: single.mergeGroupId,
    items: [toBatchLandItem(single)],
  };
}

function updateBranchIdSet(
  prev: Set<string>,
  ids: string[],
  mode: "add" | "delete",
): Set<string> {
  const next = new Set(prev);
  for (const id of ids) {
    if (mode === "add") next.add(id);
    else next.delete(id);
  }
  return next;
}

async function executeSequentialFallbackBatchLand(
  socket: HubSocket,
  ref: RemoteSessionRef,
  branchIds: string[],
  options?: LandBranchesBatchOptions,
): Promise<BranchLandBatchResult> {
  const items: BranchLandBatchResult["items"] = [];
  let lastEpoch: number | undefined;
  const fallbackGroupId = options?.mergeGroupId || `mg-${Date.now()}`;
  for (let i = 0; i < branchIds.length; i += 1) {
    const id = branchIds[i];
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
    items.push(toBatchLandItem(res, fallbackGroupId));
  }
  return {
    sessionId: ref.sessionId,
    ...(lastEpoch !== undefined ? { mainlineEpoch: lastEpoch } : {}),
    mergeGroupId: fallbackGroupId,
    items,
  };
}

async function executeBatchLandRpc(
  socket: HubSocket,
  ref: RemoteSessionRef,
  branchIds: string[],
  options?: LandBranchesBatchOptions,
): Promise<BranchLandBatchResult> {
  try {
    return await socket.landBranchesBatch({
      nodeId: ref.nodeId,
      sessionId: ref.sessionId,
      branchIds,
      switchAdopted: Boolean(options?.switchAdopted),
      summaryTexts: options?.summaryTexts,
      disposeUpstream: options?.disposeUpstream ?? true,
      landedBy: options?.landedBy ?? "user",
      mergeGroupId: options?.mergeGroupId,
      skipSummarization: options?.skipSummarization,
    });
  } catch (batchErr) {
    if (!isUnsupportedBatchLandError(batchErr)) throw batchErr;
    return await executeSequentialFallbackBatchLand(socket, ref, branchIds, options);
  }
}

export function useC2CBranchActions({
  connection,
  activeRemoteRefCurrent,
  hubSocketRef,
  onErrorRef,
  setNodes,
  setCreatingRemoteNodeId,
  selectRemoteSession,
  demoBranchEngine,
}: UseC2CBranchActionsOptions) {
  const [landingBranchIds, setLandingBranchIds] = useState<Set<string>>(() => new Set());

  const resetBranchActionState = useCallback(() => {
    setLandingBranchIds(new Set());
  }, []);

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
    [
      activeRemoteRefCurrent,
      connection?.demoMode,
      demoBranchEngine.broadcastBranchesDemo,
      hubSocketRef,
      onErrorRef,
    ],
  );

  const createSessionForBroadcast = useCallback(
    async (
      input: {
        nodeId: string;
        projectId?: string;
        workspacePath?: string;
        modelId?: string;
        thoughtLevel?: string;
        modeId?: string;
      },
      title: string,
      primaryAgent: string,
      isDemoMode: boolean,
    ): Promise<string> => {
      if (isDemoMode) {
        return demoBranchEngine.createDemoSessionForBroadcast(
          input,
          title,
          primaryAgent,
          selectRemoteSession,
        );
      }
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
      const baseHeader: RemoteSessionHeader = created.session ?? {
        id: created.sessionId,
        nodeId: input.nodeId,
        title,
        projectId: input.projectId,
        workspacePath: input.workspacePath,
        agentId: primaryAgent,
        status: "idle",
      };
      setNodes((prev) => upsertNodeSessionHeader(prev, input.nodeId, baseHeader));
      selectRemoteSession(input.nodeId, created.sessionId);
      return created.sessionId;
    },
    [demoBranchEngine.createDemoSessionForBroadcast, hubSocketRef, selectRemoteSession, setNodes],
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
        const sessionId = await createSessionForBroadcast(
          input,
          title,
          primaryAgent,
          Boolean(connection.demoMode),
        );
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
    [
      activeRemoteRefCurrent,
      broadcastBranches,
      connection,
      createSessionForBroadcast,
      onErrorRef,
      setCreatingRemoteNodeId,
    ],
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
    [
      activeRemoteRefCurrent,
      connection?.demoMode,
      demoBranchEngine.sendBranchPromptDemo,
      hubSocketRef,
      onErrorRef,
    ],
  );

  const landBranch = useCallback(
    async (branchId: string, options?: LandBranchOptions): Promise<BranchLandResult | null> => {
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
        onErrorRef.current(err instanceof Error ? err.message : "Failed to land side branch");
        return null;
      } finally {
        setLandingBranchIds((prev) => updateBranchIdSet(prev, [branchId], "delete"));
      }
    },
    [
      activeRemoteRefCurrent,
      connection?.demoMode,
      demoBranchEngine.landSingleBranchDemo,
      hubSocketRef,
      onErrorRef,
    ],
  );

  const landBranchesBatch = useCallback(
    async (
      branchIds: string[],
      options?: LandBranchesBatchOptions,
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
        return single ? singleLandResultToBatch(single) : null;
      }

      if (connection?.demoMode) {
        return demoBranchEngine.landBranchesBatchDemo(ref, deduped, options);
      }

      const socket = hubSocketRef.current;
      if (!socket) {
        onErrorRef.current("Hub WebSocket is not connected.");
        return null;
      }
      setLandingBranchIds((prev) => updateBranchIdSet(prev, deduped, "add"));
      try {
        return await executeBatchLandRpc(socket, ref, deduped, options);
      } catch (err) {
        onErrorRef.current(
          err instanceof Error ? err.message : "Failed to land selected side branches",
        );
        return null;
      } finally {
        setLandingBranchIds((prev) => updateBranchIdSet(prev, deduped, "delete"));
      }
    },
    [
      activeRemoteRefCurrent,
      connection?.demoMode,
      demoBranchEngine.landBranchesBatchDemo,
      hubSocketRef,
      landBranch,
      onErrorRef,
    ],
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
        await socket.cancelBranch({ nodeId: ref.nodeId, sessionId: ref.sessionId, branchId });
      } catch (err) {
        onErrorRef.current(
          err instanceof Error ? err.message : "Failed to cancel side branch turn",
        );
      }
    },
    [
      activeRemoteRefCurrent,
      connection?.demoMode,
      demoBranchEngine.cancelBranchDemo,
      hubSocketRef,
      onErrorRef,
    ],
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
        onErrorRef.current(err instanceof Error ? err.message : "Failed to prune side branch");
      }
    },
    [
      activeRemoteRefCurrent,
      connection?.demoMode,
      demoBranchEngine.pruneBranchDemo,
      hubSocketRef,
      onErrorRef,
    ],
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
        await socket.restoreBranch({ nodeId: ref.nodeId, sessionId: ref.sessionId, branchId });
      } catch (err) {
        onErrorRef.current(err instanceof Error ? err.message : "Failed to restore side branch");
      }
    },
    [
      activeRemoteRefCurrent,
      connection?.demoMode,
      demoBranchEngine.restoreBranchDemo,
      hubSocketRef,
      onErrorRef,
    ],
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
    [
      activeRemoteRefCurrent,
      connection?.demoMode,
      demoBranchEngine.updateBranchDemo,
      hubSocketRef,
      onErrorRef,
    ],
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
        onErrorRef.current(err instanceof Error ? err.message : "Failed to peek peer branches");
        return null;
      }
    },
    [
      activeRemoteRefCurrent,
      connection?.demoMode,
      demoBranchEngine.peekBranchDemo,
      hubSocketRef,
      onErrorRef,
    ],
  );

  const resetMainline = useCallback(
    async (
      anchorEntryId: string,
      reasonOrOptions: string | { reason?: string; includeAnchor?: boolean } = "user_reset",
    ): Promise<MainlineResetResult | null> => {
      const ref = activeRemoteRefCurrent.current;
      if (!ref || !anchorEntryId) return null;
      const reason =
        typeof reasonOrOptions === "string"
          ? reasonOrOptions
          : (reasonOrOptions.reason ?? "user_reset");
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
    [
      activeRemoteRefCurrent,
      connection?.demoMode,
      demoBranchEngine.resetMainlineDemo,
      hubSocketRef,
      onErrorRef,
    ],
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
      await socket.undoMainlineReset({ nodeId: ref.nodeId, sessionId: ref.sessionId });
    } catch (err) {
      onErrorRef.current(err instanceof Error ? err.message : "Failed to undo mainline reset");
    }
  }, [
    activeRemoteRefCurrent,
    connection?.demoMode,
    demoBranchEngine.undoMainlineResetDemo,
    hubSocketRef,
    onErrorRef,
  ]);

  return {
    landingBranchIds,
    resetBranchActionState,
    broadcastBranches,
    createAndBroadcastRemotePrompt,
    sendBranchPrompt,
    landBranch,
    landBranchesBatch,
    cancelBranch,
    pruneBranch,
    restoreBranch,
    updateBranch,
    peekBranch,
    resetMainline,
    undoMainlineReset,
  };
}
