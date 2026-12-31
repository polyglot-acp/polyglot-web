import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type KeyboardEvent,
  type RefObject,
  type SetStateAction,
} from "react";

import type {
  ComposerShellMode,
  ShellCompletionItem,
  ShellCompletionResult,
  ShellHighlightSpan,
} from "../api/types";
import { buildShellHighlightedSegments } from "./composerCatalog";
import type { ComposerRemoteContext } from "./composerTypes";

export interface UseComposerShellParams {
  value: string;
  onChange: (value: string) => void;
  shellMode: ComposerShellMode | null;
  setShellMode: Dispatch<SetStateAction<ComposerShellMode | null>>;
  activeRef: RefObject<HTMLTextAreaElement | null>;
  setValueAndCursor: (nextText: string, nextCursor?: number) => void;
  remoteContext: ComposerRemoteContext | null;
}

export function useComposerShell({
  value,
  onChange,
  shellMode,
  setShellMode,
  activeRef,
  setValueAndCursor,
  remoteContext,
}: UseComposerShellParams) {
  const [shellSpans, setShellSpans] = useState<ShellHighlightSpan[]>([]);
  const [shellCompletion, setShellCompletion] = useState<ShellCompletionResult | null>(null);
  const [shellCompIdx, setShellCompIdx] = useState(0);
  const shellHighlightEpochRef = useRef(0);
  const shellCompEpochRef = useRef(0);
  const shellCompSelectionRef = useRef<{ start: number; end: number } | null>(null);
  const shellHistoryRef = useRef<Array<{ cmd: string; mode: ComposerShellMode }>>([]);
  const [shellHistoryIdx, setShellHistoryIdx] = useState(-1);
  const shellDraftBeforeHistoryRef = useRef("");

  const canUseShell = Boolean(remoteContext?.onRunShellCommand);

  const invalidateShellCompletionEpoch = useCallback(() => {
    shellCompEpochRef.current += 1;
    shellCompSelectionRef.current = null;
  }, []);

  const clearShellCompletion = useCallback(() => {
    invalidateShellCompletionEpoch();
    setShellCompletion(null);
  }, [invalidateShellCompletionEpoch]);

  const resetHistoryNavigation = useCallback(() => {
    setShellHistoryIdx(-1);
  }, []);

  // Invalidate any in-flight Tab completion when parent externally updates value or shellMode.
  const prevShellCompDepsRef = useRef<{
    value: string;
    shellMode: ComposerShellMode | null;
  }>({ value, shellMode });

  useEffect(() => {
    if (
      prevShellCompDepsRef.current.value !== value ||
      prevShellCompDepsRef.current.shellMode !== shellMode
    ) {
      prevShellCompDepsRef.current = { value, shellMode };
      invalidateShellCompletionEpoch();
    }
  }, [invalidateShellCompletionEpoch, shellMode, value]);

  // Exit shell mode cleanly if leaving a C2C remote session.
  useEffect(() => {
    if (!canUseShell && shellMode !== null) {
      setShellMode(null);
      setShellSpans([]);
      clearShellCompletion();
    }
  }, [canUseShell, clearShellCompletion, setShellMode, shellMode]);

  // Live host-side shell syntax highlighting (75ms debounce).
  const onHighlightShell = remoteContext?.onHighlightShell;

  useEffect(() => {
    if (shellMode === null || !value.trim() || !onHighlightShell) {
      setShellSpans([]);
      return;
    }
    const epoch = ++shellHighlightEpochRef.current;
    const timer = window.setTimeout(() => {
      void onHighlightShell(value)
        .then((res) => {
          if (shellHighlightEpochRef.current !== epoch) return;
          setShellSpans(res.spans ?? []);
        })
        .catch(() => {
          if (shellHighlightEpochRef.current !== epoch) return;
          setShellSpans([]);
        });
    }, 75);
    return () => {
      window.clearTimeout(timer);
    };
  }, [onHighlightShell, shellMode, value]);

  // Invalidate any in-flight shell completion on unmount.
  useEffect(() => {
    return () => {
      shellCompEpochRef.current += 1;
      shellCompSelectionRef.current = null;
    };
  }, []);

  const shellSegments = useMemo(
    () => (shellMode !== null ? buildShellHighlightedSegments(value, shellSpans) : []),
    [shellMode, shellSpans, value],
  );

  const hasShellCompletion = Boolean(
    shellMode !== null && shellCompletion && shellCompletion.items.length > 0,
  );

  const tryEnterOrEscalateShell = useCallback(
    (nextRaw: string, selectionStart: number, onEnterShell: () => void): boolean => {
      if (!canUseShell) return false;
      if (shellMode === null && nextRaw.startsWith("!")) {
        if (nextRaw.startsWith("!!")) {
          setShellMode("localOnly");
          onEnterShell();
          setValueAndCursor(nextRaw.slice(2), Math.max(0, selectionStart - 2));
          return true;
        }
        setShellMode("agentAware");
        onEnterShell();
        setValueAndCursor(nextRaw.slice(1), Math.max(0, selectionStart - 1));
        return true;
      }
      if (shellMode === "agentAware" && nextRaw.startsWith("!")) {
        setShellMode("localOnly");
        setValueAndCursor(nextRaw.slice(1), Math.max(0, selectionStart - 1));
        return true;
      }
      return false;
    },
    [canUseShell, setShellMode, setValueAndCursor, shellMode],
  );

  const handleSelectionChange = useCallback(
    (start: number, end: number) => {
      const pendingSel = shellCompSelectionRef.current;
      if (pendingSel && (start !== pendingSel.start || end !== pendingSel.end)) {
        clearShellCompletion();
      }
    },
    [clearShellCompletion],
  );

  const applyShellCompletionItem = useCallback(
    (comp: ShellCompletionResult, item: ShellCompletionItem) => {
      const before = value.slice(0, comp.replaceStart);
      const after = value.slice(comp.replaceEnd);
      const suffix = item.appendSpaceOnComplete === false ? "" : " ";
      const inserted = `${item.value}${suffix}`;
      const next = `${before}${inserted}${after}`;
      setShellCompletion(null);
      setShellCompIdx(0);
      setValueAndCursor(next, before.length + inserted.length);
    },
    [setValueAndCursor, value],
  );

  const triggerShellTabCompletion = useCallback(async () => {
    if (!remoteContext?.onCompleteShell) return;
    const el = activeRef.current;
    const pos = el?.selectionStart ?? value.length;
    const end = el?.selectionEnd ?? pos;
    const epoch = ++shellCompEpochRef.current;
    shellCompSelectionRef.current = { start: pos, end };
    let res: ShellCompletionResult | null | undefined;
    try {
      res = await remoteContext.onCompleteShell(value, pos);
    } catch {
      if (shellCompEpochRef.current === epoch) {
        shellCompSelectionRef.current = null;
      }
      return;
    }
    if (shellCompEpochRef.current !== epoch) return;
    shellCompSelectionRef.current = null;
    if (!res || res.items.length === 0) {
      setShellCompletion(null);
      return;
    }
    if (res.items.length === 1) {
      applyShellCompletionItem(res, res.items[0]);
      return;
    }
    if (res.commonPrefix.length > res.prefix.length) {
      const before = value.slice(0, res.replaceStart);
      const after = value.slice(res.replaceEnd);
      const next = `${before}${res.commonPrefix}${after}`;
      const nextPos = before.length + res.commonPrefix.length;
      setValueAndCursor(next, nextPos);
      setShellCompletion({
        ...res,
        replaceEnd: nextPos,
        prefix: res.commonPrefix,
      });
      setShellCompIdx(0);
      return;
    }
    setShellCompletion(res);
    setShellCompIdx(0);
  }, [activeRef, applyShellCompletionItem, remoteContext, setValueAndCursor, value]);

  const handleShellPopoverKeyDown = useCallback(
    (e: KeyboardEvent<HTMLTextAreaElement>): boolean => {
      if (!hasShellCompletion || !shellCompletion) return false;
      const total = shellCompletion.items.length;
      if (e.key === "ArrowDown") {
        e.preventDefault();
        setShellCompIdx((i) => (i + 1) % total);
        return true;
      }
      if (e.key === "ArrowUp") {
        e.preventDefault();
        setShellCompIdx((i) => (i - 1 + total) % total);
        return true;
      }
      if (e.key === "Tab" || (e.key === "Enter" && !e.shiftKey)) {
        e.preventDefault();
        const item = shellCompletion.items[Math.min(shellCompIdx, total - 1)];
        if (item) applyShellCompletionItem(shellCompletion, item);
        return true;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        clearShellCompletion();
        return true;
      }
      return false;
    },
    [applyShellCompletionItem, clearShellCompletion, hasShellCompletion, shellCompIdx, shellCompletion],
  );

  const navigateShellHistory = useCallback(
    (direction: "up" | "down"): boolean => {
      if (value.includes("\n")) return false;
      if (direction === "up") {
        if (shellHistoryRef.current.length === 0) return false;
        clearShellCompletion();
        if (shellHistoryIdx === -1) {
          shellDraftBeforeHistoryRef.current = value;
        }
        const nextIdx = Math.min(shellHistoryIdx + 1, shellHistoryRef.current.length - 1);
        setShellHistoryIdx(nextIdx);
        const item = shellHistoryRef.current[nextIdx];
        if (item) {
          setShellMode(item.mode);
          setValueAndCursor(item.cmd);
        }
        return true;
      }
      if (shellHistoryIdx < 0) return false;
      clearShellCompletion();
      const nextIdx = shellHistoryIdx - 1;
      setShellHistoryIdx(nextIdx);
      if (nextIdx < 0) {
        setValueAndCursor(shellDraftBeforeHistoryRef.current);
      } else {
        const item = shellHistoryRef.current[nextIdx];
        if (item) {
          setShellMode(item.mode);
          setValueAndCursor(item.cmd);
        }
      }
      return true;
    },
    [clearShellCompletion, setShellMode, setValueAndCursor, shellHistoryIdx, value],
  );

  const handleShellModeKeyDown = useCallback(
    (e: KeyboardEvent<HTMLTextAreaElement>): boolean => {
      if (shellMode === null) return false;
      if (e.key === "Tab") {
        e.preventDefault();
        void triggerShellTabCompletion();
        return true;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        setShellMode(null);
        setShellSpans([]);
        clearShellCompletion();
        setShellHistoryIdx(-1);
        return true;
      }
      if (
        e.key === "Backspace" &&
        value.length === 0 &&
        (activeRef.current?.selectionStart ?? 0) === 0
      ) {
        e.preventDefault();
        clearShellCompletion();
        if (shellMode === "localOnly") {
          setShellMode("agentAware");
        } else {
          setShellMode(null);
          setShellSpans([]);
        }
        return true;
      }
      if (e.key === "ArrowUp" && navigateShellHistory("up")) {
        e.preventDefault();
        return true;
      }
      if (e.key === "ArrowDown" && navigateShellHistory("down")) {
        e.preventDefault();
        return true;
      }
      return false;
    },
    [
      activeRef,
      clearShellCompletion,
      navigateShellHistory,
      setShellMode,
      shellMode,
      triggerShellTabCompletion,
      value.length,
    ],
  );

  const submitShellCommand = useCallback(() => {
    if (shellMode === null) return;
    const cmd = value.trim();
    if (
      !cmd ||
      !remoteContext?.onRunShellCommand ||
      remoteContext.offline ||
      remoteContext.runningShell
    ) {
      return;
    }
    const mode = shellMode;
    shellHistoryRef.current = [
      { cmd, mode },
      ...shellHistoryRef.current.filter((h) => h.cmd !== cmd),
    ].slice(0, 40);
    setShellHistoryIdx(-1);
    clearShellCompletion();
    setShellSpans([]);
    setShellMode(null);
    onChange("");
    void remoteContext.onRunShellCommand(cmd, mode === "agentAware");
  }, [clearShellCompletion, onChange, remoteContext, setShellMode, shellMode, value]);

  const toggleShellPrivacy = useCallback(() => {
    clearShellCompletion();
    setShellMode((m) => (m === "localOnly" ? "agentAware" : "localOnly"));
    activeRef.current?.focus();
  }, [activeRef, clearShellCompletion, setShellMode]);

  const exitShellMode = useCallback(() => {
    setShellMode(null);
    setShellSpans([]);
    clearShellCompletion();
    activeRef.current?.focus();
  }, [activeRef, clearShellCompletion, setShellMode]);

  return {
    canUseShell,
    shellSpans,
    shellSegments,
    shellCompletion,
    shellCompIdx,
    setShellCompIdx,
    hasShellCompletion,
    invalidateShellCompletionEpoch,
    clearShellCompletion,
    resetHistoryNavigation,
    tryEnterOrEscalateShell,
    handleSelectionChange,
    applyShellCompletionItem,
    handleShellPopoverKeyDown,
    handleShellModeKeyDown,
    submitShellCommand,
    toggleShellPrivacy,
    exitShellMode,
  };
}
