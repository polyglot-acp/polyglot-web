import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from "react";

import {
  MAX_BROADCAST_TARGETS,
  type BroadcastTargetSlot,
  type ComposerShellMode,
  type UiBranchReturnPolicy,
} from "../api/types";
import { isAgentAvailable } from "./branchHelpers";
import { sanitizeBroadcastSlots, slotToBranchTargetSpec } from "./BroadcastSlotPicker";
import type { ComposerBroadcastSpec, ComposerRemoteContext } from "./composerTypes";

export interface UseComposerBroadcastParams {
  shellMode: ComposerShellMode | null;
  activeRef: RefObject<HTMLTextAreaElement | null>;
  remoteContext: ComposerRemoteContext | null;
}

export function useComposerBroadcast({
  shellMode,
  activeRef,
  remoteContext,
}: UseComposerBroadcastParams) {
  const availableBroadcastAgents = useMemo(() => {
    const raw = remoteContext?.agents ?? [];
    return raw.filter(isAgentAvailable);
  }, [remoteContext?.agents]);
  const forkContext = remoteContext?.forkContext ?? null;
  const canBroadcast = Boolean(
    remoteContext &&
      remoteContext.broadcastSupported !== false &&
      availableBroadcastAgents.length > 0 &&
      shellMode === null,
  );
  const defaultReturnPolicy: UiBranchReturnPolicy =
    remoteContext?.defaultBranchReturnPolicy === "manual" ||
    remoteContext?.defaultBranchReturnPolicy === "agent_decided"
      ? "manual"
      : "direct";

  const [broadcastEnabled, setBroadcastEnabled] = useState(false);
  const [broadcastSlots, setBroadcastSlots] = useState<BroadcastTargetSlot[]>([]);
  const [broadcastReturnPolicy, setBroadcastReturnPolicy] =
    useState<UiBranchReturnPolicy>(defaultReturnPolicy);
  const broadcastPolicyTouchedRef = useRef(false);
  const lastBroadcastToggleSeqRef = useRef(remoteContext?.broadcastToggleSeq ?? 0);
  const lastForkAnchorIdRef = useRef<string | null>(null);

  const isMultiTargetPanelOpen = Boolean(
    shellMode === null && canBroadcast && (broadcastEnabled || forkContext !== null),
  );

  useEffect(() => {
    if (!broadcastPolicyTouchedRef.current && !forkContext) {
      setBroadcastReturnPolicy(defaultReturnPolicy);
    }
  }, [defaultReturnPolicy, forkContext]);

  useEffect(() => {
    if (!canBroadcast && broadcastEnabled) {
      setBroadcastEnabled(false);
    }
  }, [broadcastEnabled, canBroadcast]);

  const restoreBroadcastSlots = useCallback(() => {
    const next = sanitizeBroadcastSlots(
      remoteContext?.savedBroadcastTargets,
      availableBroadcastAgents,
      remoteContext?.agentId,
    );
    setBroadcastSlots(next);
  }, [
    availableBroadcastAgents,
    remoteContext?.agentId,
    remoteContext?.savedBroadcastTargets,
  ]);

  // Restore persisted slots whenever Fork Context opens on a turn.
  useEffect(() => {
    const anchorId = forkContext?.anchorEntryId ?? null;
    if (anchorId && anchorId !== lastForkAnchorIdRef.current) {
      lastForkAnchorIdRef.current = anchorId;
      restoreBroadcastSlots();
      broadcastPolicyTouchedRef.current = false;
      // Forking from a historical turn defaults naturally to interactive side branches.
      setBroadcastReturnPolicy("manual");
      window.setTimeout(() => activeRef.current?.focus(), 0);
    } else if (!anchorId) {
      lastForkAnchorIdRef.current = null;
    }
  }, [activeRef, forkContext?.anchorEntryId, restoreBroadcastSlots]);

  // Keep open slots valid if node inventory updates available agents.
  useEffect(() => {
    if (!isMultiTargetPanelOpen) return;
    setBroadcastSlots((prev) => {
      if (prev.length === 0) {
        return sanitizeBroadcastSlots(
          remoteContext?.savedBroadcastTargets,
          availableBroadcastAgents,
          remoteContext?.agentId,
        );
      }
      const validIds = new Set(availableBroadcastAgents.map((a) => a.id));
      const filtered = prev.filter((s) => validIds.has(s.agentId));
      return filtered.length === prev.length
        ? prev
        : sanitizeBroadcastSlots(
            filtered,
            availableBroadcastAgents,
            remoteContext?.agentId,
          );
    });
  }, [
    availableBroadcastAgents,
    isMultiTargetPanelOpen,
    remoteContext?.agentId,
    remoteContext?.savedBroadcastTargets,
  ]);

  const handleChangeBroadcastSlots = useCallback(
    (next: BroadcastTargetSlot[]) => {
      const capped = next.slice(0, MAX_BROADCAST_TARGETS);
      setBroadcastSlots(capped);
      remoteContext?.onChangeSavedBroadcastTargets?.(capped);
    },
    [remoteContext],
  );

  const toggleBroadcastMode = useCallback(() => {
    if (!canBroadcast) return;
    if (forkContext) {
      remoteContext?.onDismissForkContext?.();
      return;
    }
    setBroadcastEnabled((prev) => {
      const next = !prev;
      if (next) {
        restoreBroadcastSlots();
        broadcastPolicyTouchedRef.current = false;
        setBroadcastReturnPolicy(defaultReturnPolicy);
      }
      return next;
    });
  }, [
    canBroadcast,
    defaultReturnPolicy,
    forkContext,
    remoteContext,
    restoreBroadcastSlots,
  ]);

  useEffect(() => {
    const seq = remoteContext?.broadcastToggleSeq ?? 0;
    if (seq > lastBroadcastToggleSeqRef.current) {
      lastBroadcastToggleSeqRef.current = seq;
      toggleBroadcastMode();
    }
  }, [remoteContext?.broadcastToggleSeq, toggleBroadcastMode]);

  const selectBroadcastReturnPolicy = useCallback((policy: UiBranchReturnPolicy) => {
    broadcastPolicyTouchedRef.current = true;
    setBroadcastReturnPolicy(policy);
  }, []);

  const dismissBroadcastPanel = useCallback(() => {
    setBroadcastEnabled(false);
  }, []);

  const buildBroadcastSpec = useCallback((): ComposerBroadcastSpec | undefined => {
    const effectiveBroadcastSlots = isMultiTargetPanelOpen
      ? broadcastSlots
          .filter((slot) => availableBroadcastAgents.some((a) => a.id === slot.agentId))
          .slice(0, MAX_BROADCAST_TARGETS)
      : [];
    if (effectiveBroadcastSlots.length === 0) return undefined;
    return {
      targets: effectiveBroadcastSlots.map((slot) =>
        slotToBranchTargetSpec(slot, availableBroadcastAgents),
      ),
      ...(forkContext ? { anchorEntryId: forkContext.anchorEntryId } : {}),
      autoLand: broadcastReturnPolicy === "direct",
      returnPolicy: broadcastReturnPolicy,
      ...(broadcastReturnPolicy === "direct" ? { maxRounds: 1 } : {}),
    };
  }, [
    availableBroadcastAgents,
    broadcastReturnPolicy,
    broadcastSlots,
    forkContext,
    isMultiTargetPanelOpen,
  ]);

  const clearAfterSubmit = useCallback(
    (hadActiveBroadcast: boolean) => {
      if (forkContext) {
        remoteContext?.onDismissForkContext?.();
      } else if (hadActiveBroadcast) {
        setBroadcastEnabled(false);
      }
    },
    [forkContext, remoteContext],
  );

  return {
    availableBroadcastAgents,
    forkContext,
    canBroadcast,
    broadcastEnabled,
    broadcastSlots,
    broadcastReturnPolicy,
    isMultiTargetPanelOpen,
    handleChangeBroadcastSlots,
    toggleBroadcastMode,
    selectBroadcastReturnPolicy,
    dismissBroadcastPanel,
    buildBroadcastSpec,
    clearAfterSubmit,
  };
}
