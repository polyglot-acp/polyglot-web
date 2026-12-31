import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type KeyboardEvent,
  type MutableRefObject,
  type SetStateAction,
} from "react";

import type {
  ComposerAttachment,
  ComposerShellMode,
  ShellCompletionItem,
} from "../api/types";
import type { Locale } from "../i18n/messages";
import {
  buildSlashCommandCatalog,
  extractActiveMentionToken,
  workflowModeFromName,
  type SlashCommandEntry,
  type UniversalCommandActionId,
  type WorkflowModeMeta,
} from "./composerCatalog";
import type { SessionReferenceOption } from "./ComposerOverlays";
import type { ComposerRemoteContext } from "./composerTypes";

export interface UseComposerCompletionParams {
  value: string;
  cursorOffset: number;
  shellMode: ComposerShellMode | null;
  workflowMode: WorkflowModeMeta | null;
  setWorkflowMode: Dispatch<SetStateAction<WorkflowModeMeta | null>>;
  activeAgentName: string;
  locale: Locale;
  remoteContext: ComposerRemoteContext | null;
  availableSessions: SessionReferenceOption[];
  attCounterRef: MutableRefObject<number>;
  addAttachment: (next: ComposerAttachment) => void;
  setValueAndCursor: (nextText: string, nextCursor?: number) => void;
  onUniversalCommand?: (actionId: UniversalCommandActionId) => void;
}

export function useComposerCompletion({
  value,
  cursorOffset,
  shellMode,
  workflowMode,
  setWorkflowMode,
  activeAgentName,
  locale,
  remoteContext,
  availableSessions,
  attCounterRef,
  addAttachment,
  setValueAndCursor,
  onUniversalCommand,
}: UseComposerCompletionParams) {
  const [slashSelectedIdx, setSlashSelectedIdx] = useState(0);
  const [dismissedSlashToken, setDismissedSlashToken] = useState<string | null>(null);

  const [dismissedMentionKey, setDismissedMentionKey] = useState<string | null>(null);
  const [mentionFiles, setMentionFiles] = useState<ShellCompletionItem[]>([]);
  const [mentionScanning, setMentionScanning] = useState(false);
  const [mentionSelectedIdx, setMentionSelectedIdx] = useState(0);
  const mentionEpochRef = useRef(0);

  // `/` Slash command token detection
  const slashQuery = useMemo(() => {
    if (shellMode !== null || workflowMode !== null) return null;
    if (!value.startsWith("/")) return null;
    if (/\s/.test(value)) return null;
    const token = value.slice(1);
    if (dismissedSlashToken !== null && dismissedSlashToken === value) return null;
    return token;
  }, [dismissedSlashToken, shellMode, value, workflowMode]);

  const slashCatalog = useMemo(() => {
    if (slashQuery === null) return { entries: [], sections: [] };
    return buildSlashCommandCatalog({
      query: slashQuery,
      agentName: activeAgentName,
      commands: remoteContext?.commands ?? [],
      skills: remoteContext?.skills ?? [],
      isRemote: Boolean(remoteContext),
      locale,
    });
  }, [activeAgentName, locale, remoteContext, slashQuery]);

  const hasSlashPopover = slashQuery !== null && slashCatalog.entries.length > 0;

  useEffect(() => {
    setSlashSelectedIdx(0);
  }, [slashQuery, slashCatalog.entries.length]);

  // `@` Mention token detection & live remote file search
  const activeMention = useMemo(() => {
    if (shellMode !== null || hasSlashPopover) return null;
    const tok = extractActiveMentionToken(value, cursorOffset);
    if (!tok) return null;
    const key = `${tok.start}:${tok.query}`;
    if (dismissedMentionKey === key) return null;
    return tok;
  }, [cursorOffset, dismissedMentionKey, hasSlashPopover, shellMode, value]);

  const mentionSessions = useMemo(() => {
    if (!activeMention) return [];
    const q = activeMention.query.trim().toLowerCase();
    return availableSessions
      .filter((s) => {
        if (!q) return true;
        return (
          s.title.toLowerCase().includes(q) ||
          (s.projectName ?? "").toLowerCase().includes(q) ||
          (s.remoteNodeName ?? "").toLowerCase().includes(q) ||
          (s.worktreeBranch ?? "").toLowerCase().includes(q)
        );
      })
      .slice(0, 8);
  }, [activeMention, availableSessions]);

  const onSearchWorkspaceFiles = remoteContext?.onSearchWorkspaceFiles;

  useEffect(() => {
    if (!activeMention) {
      setMentionFiles([]);
      setMentionScanning(false);
      return;
    }
    setMentionSelectedIdx(0);
    if (!onSearchWorkspaceFiles) {
      setMentionFiles([]);
      setMentionScanning(false);
      return;
    }
    const epoch = ++mentionEpochRef.current;
    setMentionScanning(true);
    const timer = window.setTimeout(() => {
      void onSearchWorkspaceFiles(activeMention.query)
        .then((items) => {
          if (mentionEpochRef.current !== epoch) return;
          setMentionFiles(items);
          setMentionScanning(false);
        })
        .catch(() => {
          if (mentionEpochRef.current !== epoch) return;
          setMentionFiles([]);
          setMentionScanning(false);
        });
    }, 95);
    return () => {
      window.clearTimeout(timer);
    };
  }, [activeMention?.query, activeMention?.start, onSearchWorkspaceFiles]);

  const hasMentionPopover = activeMention !== null;
  const mentionTotalCount = mentionSessions.length + mentionFiles.length;

  const resetDismissedPopovers = useCallback(() => {
    setDismissedSlashToken(null);
    setDismissedMentionKey(null);
  }, []);

  const tryPromoteWorkflowPill = useCallback(
    (nextRaw: string): boolean => {
      if (shellMode !== null || workflowMode !== null || !nextRaw.startsWith("/")) {
        return false;
      }
      const wfMatch = nextRaw.match(/^\/([a-zA-Z0-9_-]+)\s+([\s\S]*)$/);
      if (!wfMatch) return false;
      const mode = workflowModeFromName(wfMatch[1]);
      if (!mode) return false;
      setWorkflowMode(mode);
      const remainder = wfMatch[2] ?? "";
      setValueAndCursor(remainder, remainder.length);
      return true;
    },
    [setValueAndCursor, setWorkflowMode, shellMode, workflowMode],
  );

  const handleSelectSlashEntry = useCallback(
    (entry: SlashCommandEntry) => {
      setDismissedSlashToken(null);
      if (entry.universalActionId) {
        setValueAndCursor("", 0);
        onUniversalCommand?.(entry.universalActionId);
        return;
      }
      if (entry.workflowMode) {
        setWorkflowMode(entry.workflowMode);
        setValueAndCursor("", 0);
        return;
      }
      setValueAndCursor(`/${entry.name} `);
    },
    [onUniversalCommand, setValueAndCursor, setWorkflowMode],
  );

  const stripMentionAndAdvance = useCallback(
    (replacement = "") => {
      if (!activeMention) return;
      const before = value.slice(0, activeMention.start);
      const after = value.slice(activeMention.end);
      const next = `${before}${replacement}${after}`;
      const pos = before.length + replacement.length;
      setValueAndCursor(next, pos);
    },
    [activeMention, setValueAndCursor, value],
  );

  const handleSelectMentionSession = useCallback(
    (sess: SessionReferenceOption) => {
      attCounterRef.current += 1;
      addAttachment({
        id: `att_sess_${attCounterRef.current}`,
        kind: "session",
        displayName: sess.title,
        sourceSessionId: sess.id,
        sourceNodeId: sess.remoteNodeId,
        sourceNodeName: sess.remoteNodeName,
        projectName: sess.projectName,
        workspacePath: sess.workspacePath,
      });
      stripMentionAndAdvance("");
    },
    [addAttachment, attCounterRef, stripMentionAndAdvance],
  );

  const handleSelectMentionFile = useCallback(
    (item: ShellCompletionItem, drillDirectory = false) => {
      const cleanPath = item.value.replace(/^["']|["']$/g, "");
      if (drillDirectory && item.kind === "directory") {
        const nextDir =
          cleanPath.endsWith("/") || cleanPath.endsWith("\\") ? cleanPath : `${cleanPath}/`;
        stripMentionAndAdvance(`@${nextDir}`);
        return;
      }
      const normalized = cleanPath.replaceAll("\\", "/");
      const trimmed = normalized.replace(/\/+$/, "");
      const base = trimmed.split("/").pop() || cleanPath;
      attCounterRef.current += 1;
      addAttachment({
        id: `att_file_${attCounterRef.current}`,
        kind: item.kind === "directory" ? "folder" : "file",
        displayName: item.kind === "directory" ? `${base}/` : base,
        path: cleanPath,
        relativePath: cleanPath,
      });
      stripMentionAndAdvance("");
    },
    [addAttachment, attCounterRef, stripMentionAndAdvance],
  );

  const handleSlashPopoverKeyDown = useCallback(
    (e: KeyboardEvent<HTMLTextAreaElement>): boolean => {
      if (!hasSlashPopover) return false;
      const total = slashCatalog.entries.length;
      if (e.key === "ArrowDown") {
        e.preventDefault();
        setSlashSelectedIdx((i) => (i + 1) % total);
        return true;
      }
      if (e.key === "ArrowUp") {
        e.preventDefault();
        setSlashSelectedIdx((i) => (i - 1 + total) % total);
        return true;
      }
      if (e.key === "Tab" || (e.key === "Enter" && !e.shiftKey)) {
        e.preventDefault();
        const entry = slashCatalog.entries[Math.min(slashSelectedIdx, total - 1)];
        if (entry) handleSelectSlashEntry(entry);
        return true;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        setDismissedSlashToken(value);
        return true;
      }
      return false;
    },
    [handleSelectSlashEntry, hasSlashPopover, slashCatalog.entries, slashSelectedIdx, value],
  );

  const handleMentionPopoverKeyDown = useCallback(
    (e: KeyboardEvent<HTMLTextAreaElement>): boolean => {
      if (!hasMentionPopover || !activeMention) return false;
      if (e.key === "Escape") {
        e.preventDefault();
        setDismissedMentionKey(`${activeMention.start}:${activeMention.query}`);
        return true;
      }
      if (mentionTotalCount === 0) return false;
      if (e.key === "ArrowDown") {
        e.preventDefault();
        setMentionSelectedIdx((i) => (i + 1) % mentionTotalCount);
        return true;
      }
      if (e.key === "ArrowUp") {
        e.preventDefault();
        setMentionSelectedIdx((i) => (i - 1 + mentionTotalCount) % mentionTotalCount);
        return true;
      }
      if (e.key === "Tab" || (e.key === "Enter" && !e.shiftKey)) {
        e.preventDefault();
        const idx = Math.min(mentionSelectedIdx, mentionTotalCount - 1);
        if (idx < mentionSessions.length) {
          handleSelectMentionSession(mentionSessions[idx]);
        } else {
          const fileItem = mentionFiles[idx - mentionSessions.length];
          if (fileItem) {
            handleSelectMentionFile(fileItem, e.key === "Tab" && fileItem.kind === "directory");
          }
        }
        return true;
      }
      return false;
    },
    [
      activeMention,
      handleSelectMentionFile,
      handleSelectMentionSession,
      hasMentionPopover,
      mentionFiles,
      mentionSelectedIdx,
      mentionSessions,
      mentionTotalCount,
    ],
  );

  return {
    slashCatalog,
    hasSlashPopover,
    slashSelectedIdx,
    setSlashSelectedIdx,
    activeMention,
    mentionSessions,
    mentionFiles,
    mentionScanning,
    mentionSelectedIdx,
    setMentionSelectedIdx,
    hasMentionPopover,
    resetDismissedPopovers,
    tryPromoteWorkflowPill,
    handleSelectSlashEntry,
    handleSelectMentionSession,
    handleSelectMentionFile,
    handleSlashPopoverKeyDown,
    handleMentionPopoverKeyDown,
  };
}
