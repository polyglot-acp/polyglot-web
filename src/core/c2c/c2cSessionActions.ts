import { useCallback, useRef, useState } from "react";
import type { Dispatch, MutableRefObject, SetStateAction } from "react";

import { HubRpcError, type HubSocket } from "../api/hubSocket";
import type {
  ApprovalOutcome,
  ComposerAttachment,
  ConnectionConfig,
  HubNodeInfo,
  PromptDispatchMode,
  PromptQueueControlAction,
  RemoteApprovalRequest,
  RemoteConfigOption,
  RemoteSessionHeader,
  RemoteSessionRef,
  RemoteSessionState,
  ShellCompletionItem,
  ShellCompletionResult,
  ShellHighlightResult,
  SteerPhase,
} from "../api/types";
import { stripClientAttachmentFields } from "./fileTransfer";
import {
  BYPASS_PERMISSIONS_MODE_ID,
  backfillNodeAgentCapabilities,
  extractHeaderConfigSummary,
  isPlaceholderTitle,
  normalizeConfigOptions,
  prependRemoteEntriesPage,
  remoteSessionKey,
  upsertNodeSessionHeader,
} from "./remoteSessionState";
import type { C2CDemoSessionEngine } from "./c2cDemoSessionEngine";

interface RemoteShellInfo {
  platform?: string;
  shellName?: string;
}

interface UseC2CSessionActionsOptions {
  connection: ConnectionConfig | null;
  deviceName?: string;
  activeRemoteRef: RemoteSessionRef | null;
  activeRemoteRefCurrent: MutableRefObject<RemoteSessionRef | null>;
  activeRemoteSteerPhase: SteerPhase | undefined;
  isRemoteBusy: boolean;
  remoteSessionsRef: MutableRefObject<Record<string, RemoteSessionState>>;
  nodesRef: MutableRefObject<HubNodeInfo[]>;
  hubSocketRef: MutableRefObject<HubSocket | null>;
  onErrorRef: MutableRefObject<(message: string | null) => void>;
  setRemoteSessionsByKey: Dispatch<SetStateAction<Record<string, RemoteSessionState>>>;
  setNodes: Dispatch<SetStateAction<HubNodeInfo[]>>;
  setCreatingRemoteNodeId: Dispatch<SetStateAction<string | null>>;
  setDecidingApprovalIds: Dispatch<SetStateAction<Set<string>>>;
  selectRemoteSession: (nodeId: string, sessionId: string) => void;
  recordPendingSentImages: (
    nodeId: string,
    sessionId: string,
    attachments: ComposerAttachment[] | undefined,
  ) => void;
  demoSessionEngine: Pick<
    C2CDemoSessionEngine,
    | "sendDemoPrompt"
    | "controlDemoQueue"
    | "runDemoShell"
    | "highlightDemoShell"
    | "completeDemoShell"
    | "cancelDemoTurn"
    | "cancelDemoBackgroundTask"
    | "decideDemoApproval"
    | "switchDemoProvider"
    | "createAndSendDemoPrompt"
    | "createAndRunDemoShell"
  >;
}

interface SendRemotePromptOptions {
  targetRef?: RemoteSessionRef;
  attachments?: ComposerAttachment[];
  workflowModeName?: string;
  dispatchMode?: PromptDispatchMode;
  configOverrides?: Record<string, string>;
  restoreConfigAfterTurn?: Record<string, string>;
  forceInterrupt?: boolean;
}

function resolvePromptDispatch(
  prompt: string,
  opts: SendRemotePromptOptions | undefined,
  activeRemoteSteerPhase: SteerPhase | undefined,
  isRemoteBusy: boolean,
) {
  const isAwaitingBoundary =
    !opts?.targetRef && activeRemoteSteerPhase === "awaiting_tool_boundary";
  const effectiveDispatchMode: PromptDispatchMode =
    opts?.dispatchMode ?? (!opts?.targetRef && isRemoteBusy ? "enqueue" : "normal");
  const effectiveForceInterrupt = Boolean(
    opts?.forceInterrupt || (effectiveDispatchMode === "steer" && isAwaitingBoundary),
  );
  const hasContent =
    prompt.trim().length > 0 ||
    Boolean(opts?.attachments && opts.attachments.length > 0) ||
    Boolean(opts?.workflowModeName) ||
    effectiveForceInterrupt;
  return { effectiveDispatchMode, effectiveForceInterrupt, hasContent };
}

function emptyShellCompletion(cursorOffset: number): ShellCompletionResult {
  return {
    replaceStart: cursorOffset,
    replaceEnd: cursorOffset,
    prefix: "",
    commonPrefix: "",
    items: [],
  };
}

function collectSessionReferencedFiles(
  session: RemoteSessionState,
  lowerQ: string,
  addItem: (item: ShellCompletionItem) => void,
): void {
  for (const touched of session.touchedFiles ?? []) {
    const p = touched.path.trim();
    if (!p) continue;
    if (!lowerQ || p.toLowerCase().includes(lowerQ)) {
      addItem({ value: p, label: p, kind: "file", detail: "Touched in thread" });
    }
  }
  for (const entry of session.entries) {
    if (entry.detached || entry.type !== "tool_call") continue;
    for (const f of entry.changedFiles ?? []) {
      const p = f.path.trim();
      if (!p) continue;
      if (!lowerQ || p.toLowerCase().includes(lowerQ)) {
        addItem({ value: p, label: p, kind: "file", detail: "Modified in thread" });
      }
    }
  }
}

function buildHeaderRollbackPatch(
  header: RemoteSessionHeader,
  summaryPatch: Partial<RemoteSessionHeader>,
  prevSummaryPatch: Partial<RemoteSessionHeader>,
): Partial<RemoteSessionHeader> | null {
  const patch: Partial<RemoteSessionHeader> = {};
  let changed = false;
  for (const field of Object.keys(summaryPatch) as Array<keyof RemoteSessionHeader>) {
    if (header[field] === summaryPatch[field]) {
      Object.assign(patch, { [field]: prevSummaryPatch[field] });
      changed = true;
    }
  }
  return changed ? patch : null;
}

function rollbackSessionConfigEntry(
  cur: RemoteSessionState,
  value: string,
  prevOptionValues: ReadonlyMap<string, string>,
  summaryPatch: Partial<RemoteSessionHeader>,
  prevSummaryPatch: Partial<RemoteSessionHeader>,
): RemoteSessionState {
  const rolledBackOptions = cur.configOptions.map((opt) => {
    const prevVal = prevOptionValues.get(opt.id);
    return prevVal === undefined || opt.currentValue !== value
      ? opt
      : { ...opt, currentValue: prevVal };
  });
  const headerPatch = buildHeaderRollbackPatch(cur.header, summaryPatch, prevSummaryPatch);
  return {
    ...cur,
    configOptions: rolledBackOptions,
    header: headerPatch ? { ...cur.header, ...headerPatch } : cur.header,
  };
}

function rollbackNodeSessionHeader(
  nodes: HubNodeInfo[],
  nodeId: string,
  sessionId: string,
  summaryPatch: Partial<RemoteSessionHeader>,
  prevSummaryPatch: Partial<RemoteSessionHeader>,
): HubNodeInfo[] {
  return nodes.map((node) => {
    if (node.nodeId !== nodeId || !node.sessions) return node;
    let changed = false;
    const nextSessions = node.sessions.map((sess) => {
      if (sess.id !== sessionId) return sess;
      const headerPatch = buildHeaderRollbackPatch(sess, summaryPatch, prevSummaryPatch);
      if (!headerPatch) return sess;
      changed = true;
      return { ...sess, ...headerPatch };
    });
    return changed ? { ...node, sessions: nextSessions } : node;
  });
}

function buildConfigOptimisticDiff(
  prevState: RemoteSessionState,
  configId: string,
  value: string,
) {
  const isBypassMode = value === BYPASS_PERMISSIONS_MODE_ID;
  const matchesTargetOption = (opt: RemoteSessionState["configOptions"][number]) =>
    opt.id === configId || (isBypassMode && opt.id === "mode");
  const prevOptionValues = new Map<string, string>();
  for (const opt of prevState.configOptions) {
    if (matchesTargetOption(opt)) prevOptionValues.set(opt.id, opt.currentValue);
  }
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
  return {
    wireConfigId: isBypassMode ? "mode" : configId,
    matchesTargetOption,
    prevOptionValues,
    summaryPatch,
    prevSummaryPatch,
  };
}

function applyProviderSwitchResult(params: {
  setRemoteSessionsByKey: Dispatch<SetStateAction<Record<string, RemoteSessionState>>>;
  setNodes: Dispatch<SetStateAction<HubNodeInfo[]>>;
  target: RemoteSessionRef;
  key: string;
  targetAgentId: string;
  res: { session?: RemoteSessionHeader; configOptions?: RemoteConfigOption[] };
}): void {
  const { setRemoteSessionsByKey, setNodes, target, key, targetAgentId, res } = params;
  const nextConfigOptions = res.configOptions ? normalizeConfigOptions(res.configOptions) : null;
  const summary = nextConfigOptions ? extractHeaderConfigSummary(nextConfigOptions) : {};
  const resolvedAgentId = res.session?.agentId || targetAgentId;

  setRemoteSessionsByKey((prev) => {
    const cur = prev[key];
    if (!cur) return prev;
    return {
      ...prev,
      [key]: {
        ...cur,
        configOptions: nextConfigOptions ?? cur.configOptions,
        header: { ...cur.header, ...(res.session ?? {}), agentId: resolvedAgentId, ...summary },
      },
    };
  });
  setNodes((prev) => {
    let next = upsertNodeSessionHeader(prev, target.nodeId, {
      ...(res.session ?? { id: target.sessionId }),
      id: target.sessionId,
      nodeId: target.nodeId,
      agentId: resolvedAgentId,
      ...summary,
    });
    if (nextConfigOptions && nextConfigOptions.length > 0) {
      next = backfillNodeAgentCapabilities(next, target.nodeId, resolvedAgentId, nextConfigOptions);
    }
    return next;
  });
}

function rollbackProviderSwitchAgent(
  setRemoteSessionsByKey: Dispatch<SetStateAction<Record<string, RemoteSessionState>>>,
  key: string,
  curState: RemoteSessionState | undefined,
  targetAgentId: string,
): void {
  if (!curState) return;
  const prevAgentId = curState.header.agentId;
  setRemoteSessionsByKey((prev) => {
    const cur = prev[key];
    if (!cur || cur.header.agentId !== targetAgentId) return prev;
    return { ...prev, [key]: { ...cur, header: { ...cur.header, agentId: prevAgentId } } };
  });
}

function mergeCreatedSessionHeader(
  created: { sessionId: string; session?: RemoteSessionHeader },
  input: { nodeId: string; projectId?: string; workspacePath?: string; agentId?: string },
  title: string | undefined,
  replacePlaceholderTitle: boolean,
): RemoteSessionHeader {
  const baseHeader: RemoteSessionHeader = created.session ?? {
    id: created.sessionId,
    nodeId: input.nodeId,
    title: title || created.sessionId,
    projectId: input.projectId,
    workspacePath: input.workspacePath,
    agentId: input.agentId,
    status: "idle",
  };
  if (replacePlaceholderTitle && title && isPlaceholderTitle(baseHeader.title, created.sessionId)) {
    return { ...baseHeader, title };
  }
  return baseHeader;
}

export function useC2CSessionActions({
  connection,
  deviceName,
  activeRemoteRef,
  activeRemoteRefCurrent,
  activeRemoteSteerPhase,
  isRemoteBusy,
  remoteSessionsRef,
  nodesRef,
  hubSocketRef,
  onErrorRef,
  setRemoteSessionsByKey,
  setNodes,
  setCreatingRemoteNodeId,
  setDecidingApprovalIds,
  selectRemoteSession,
  recordPendingSentImages,
  demoSessionEngine,
}: UseC2CSessionActionsOptions) {
  const [updatingConfigId, setUpdatingConfigId] = useState<string | null>(null);
  const [switchingProvider, setSwitchingProvider] = useState(false);
  const [loadingMoreNodeIds, setLoadingMoreNodeIds] = useState<Set<string>>(() => new Set());
  const [runningRemoteShell, setRunningRemoteShell] = useState(false);
  const [remoteShellInfo, setRemoteShellInfo] = useState<RemoteShellInfo | null>(null);
  const cancellingBgTasksRef = useRef<Set<string>>(new Set());

  const clearShellInfoOnDetach = useCallback(() => {
    setRemoteShellInfo(null);
  }, []);

  const resetSessionActionState = useCallback(() => {
    setLoadingMoreNodeIds(new Set());
    setUpdatingConfigId(null);
    setSwitchingProvider(false);
    setRemoteShellInfo(null);
    cancellingBgTasksRef.current.clear();
  }, []);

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
        return { ...prev, [key]: prependRemoteEntriesPage(latest, page, { preValidated: true }) };
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to load earlier messages";
      setRemoteSessionsByKey((prev) => {
        const latest = prev[key];
        if (!latest) return prev;
        return { ...prev, [key]: { ...latest, loadingMoreBefore: false, loadMoreError: msg } };
      });
      onErrorRef.current(msg);
    }
  }, [activeRemoteRefCurrent, connection, hubSocketRef, onErrorRef, remoteSessionsRef, setRemoteSessionsByKey]);

  const loadMoreNodeSessions = useCallback(
    async (nodeId: string) => {
      if (!connection || connection.demoMode) return;
      const node = nodesRef.current.find((n) => n.nodeId === nodeId);
      if (!node || !node.hasMoreSessions) return;
      const socket = hubSocketRef.current;
      if (!socket) return;

      setLoadingMoreNodeIds((prev) => new Set(prev).add(nodeId));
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
        onErrorRef.current(err instanceof Error ? err.message : "Failed to load more node sessions");
      } finally {
        setLoadingMoreNodeIds((prev) => {
          const next = new Set(prev);
          next.delete(nodeId);
          return next;
        });
      }
    },
    [connection, hubSocketRef, nodesRef, onErrorRef, setNodes],
  );

  const sendRemotePrompt = useCallback(
    async (prompt: string, opts?: SendRemotePromptOptions): Promise<boolean> => {
      const target = opts?.targetRef ?? activeRemoteRef;
      if (!connection || !target) return false;
      const { effectiveDispatchMode, effectiveForceInterrupt, hasContent } =
        resolvePromptDispatch(prompt, opts, activeRemoteSteerPhase, isRemoteBusy);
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
        if (!socket) throw new Error("Hub WebSocket is not connected.");
        recordPendingSentImages(target.nodeId, target.sessionId, opts?.attachments);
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
      activeRemoteRef, activeRemoteSteerPhase, connection, demoSessionEngine.sendDemoPrompt,
      deviceName, hubSocketRef, isRemoteBusy, onErrorRef, recordPendingSentImages,
    ],
  );

  const forceInterruptSteer = useCallback(async (): Promise<boolean> => {
    return sendRemotePrompt("", { dispatchMode: "steer", forceInterrupt: true });
  }, [sendRemotePrompt]);

  const controlRemoteQueue = useCallback(
    async (
      action: PromptQueueControlAction,
      opts?: { itemId?: string; text?: string; pauseReason?: string },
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
        if (!socket) throw new Error("Hub WebSocket is not connected.");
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
        onErrorRef.current(err instanceof Error ? err.message : "Failed to update remote prompt queue");
        return false;
      }
    },
    [activeRemoteRefCurrent, connection, demoSessionEngine.controlDemoQueue, hubSocketRef, onErrorRef],
  );

  const runRemoteShell = useCallback(
    async (command: string, sharedWithAgent: boolean): Promise<boolean> => {
      const target = activeRemoteRefCurrent.current;
      const trimmed = command.trim();
      if (!target || !trimmed || !connection) return false;
      onErrorRef.current(null);
      const workspacePath =
        remoteSessionsRef.current[remoteSessionKey(target.nodeId, target.sessionId)]?.header.workspacePath;

      if (connection.demoMode) {
        demoSessionEngine.runDemoShell(target, trimmed, sharedWithAgent, workspacePath);
        return true;
      }
      setRunningRemoteShell(true);
      try {
        const socket = hubSocketRef.current;
        if (!socket) throw new Error("Hub WebSocket is not connected.");
        await socket.runSessionShell({
          nodeId: target.nodeId,
          sessionId: target.sessionId,
          command: trimmed,
          sharedWithAgent,
          workspacePath,
        });
        return true;
      } catch (err) {
        onErrorRef.current(err instanceof Error ? err.message : "Failed to run remote shell command");
        return false;
      } finally {
        setRunningRemoteShell(false);
      }
    },
    [activeRemoteRefCurrent, connection, demoSessionEngine.runDemoShell, hubSocketRef, onErrorRef, remoteSessionsRef],
  );

  const highlightNodeShell = useCallback(
    async (nodeId: string, command: string, workspacePath?: string): Promise<ShellHighlightResult> => {
      if (!nodeId || !connection) return { spans: [] };
      if (connection.demoMode) {
        const res = demoSessionEngine.highlightDemoShell(command);
        setRemoteShellInfo({ platform: res.platform, shellName: res.shellName });
        return res;
      }
      const socket = hubSocketRef.current;
      if (!socket || socket.getStatus() !== "connected") return { spans: [] };
      try {
        const res = await socket.highlightShell({ nodeId, command, workspacePath });
        if (res.platform || res.shellName) {
          setRemoteShellInfo({ platform: res.platform, shellName: res.shellName });
        }
        return res;
      } catch {
        return { spans: [] };
      }
    },
    [connection, demoSessionEngine.highlightDemoShell, hubSocketRef],
  );

  const highlightRemoteShell = useCallback(
    async (command: string): Promise<ShellHighlightResult> => {
      const target = activeRemoteRefCurrent.current;
      if (!target) return { spans: [] };
      const workspacePath =
        remoteSessionsRef.current[remoteSessionKey(target.nodeId, target.sessionId)]?.header.workspacePath;
      return highlightNodeShell(target.nodeId, command, workspacePath);
    },
    [activeRemoteRefCurrent, highlightNodeShell, remoteSessionsRef],
  );

  const completeNodeShell = useCallback(
    async (
      nodeId: string,
      command: string,
      cursorOffset: number,
      workspacePath?: string,
    ): Promise<ShellCompletionResult> => {
      const empty = emptyShellCompletion(cursorOffset);
      if (!nodeId || !connection) return empty;
      if (connection.demoMode) return demoSessionEngine.completeDemoShell(command, cursorOffset);
      const socket = hubSocketRef.current;
      if (!socket || socket.getStatus() !== "connected") return empty;
      try {
        return await socket.completeShell({ nodeId, command, cursorOffset, workspacePath });
      } catch {
        return empty;
      }
    },
    [connection, demoSessionEngine.completeDemoShell, hubSocketRef],
  );

  const completeRemoteShell = useCallback(
    async (command: string, cursorOffset: number): Promise<ShellCompletionResult> => {
      const target = activeRemoteRefCurrent.current;
      if (!target) return emptyShellCompletion(cursorOffset);
      const workspacePath =
        remoteSessionsRef.current[remoteSessionKey(target.nodeId, target.sessionId)]?.header.workspacePath;
      return completeNodeShell(target.nodeId, command, cursorOffset, workspacePath);
    },
    [activeRemoteRefCurrent, completeNodeShell, remoteSessionsRef],
  );

  const searchNodeWorkspaceFiles = useCallback(
    async (nodeId: string, query: string, workspacePath?: string): Promise<ShellCompletionItem[]> => {
      const trimmed = query.trim();
      if (!nodeId || !connection) return [];
      const seen = new Set<string>();
      const out: ShellCompletionItem[] = [];
      const syntheticCmd = `cat ${trimmed}`;
      const res = await completeNodeShell(nodeId, syntheticCmd, syntheticCmd.length, workspacePath);
      for (const item of res.items) {
        if (item.kind !== "file" && item.kind !== "directory") continue;
        const cleanVal = item.value.replace(/^["']|["']$/g, "");
        const normKey = cleanVal.replaceAll("\\", "/").toLowerCase();
        if (!normKey || seen.has(normKey)) continue;
        seen.add(normKey);
        out.push({ ...item, value: cleanVal, label: item.label || cleanVal });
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
      const session = remoteSessionsRef.current[remoteSessionKey(target.nodeId, target.sessionId)];
      const seen = new Set<string>();
      const out: ShellCompletionItem[] = [];
      const addItem = (item: ShellCompletionItem) => {
        const normKey = item.value.replaceAll("\\", "/").toLowerCase();
        if (!normKey || seen.has(normKey)) return;
        seen.add(normKey);
        out.push(item);
      };
      if (session) collectSessionReferencedFiles(session, trimmed.toLowerCase(), addItem);

      const syntheticCmd = `cat ${trimmed}`;
      const res = await completeRemoteShell(syntheticCmd, syntheticCmd.length);
      for (const item of res.items) {
        if (item.kind !== "file" && item.kind !== "directory") continue;
        const cleanVal = item.value.replace(/^["']|["']$/g, "");
        addItem({ ...item, value: cleanVal, label: item.label || cleanVal });
      }
      return out.slice(0, 40);
    },
    [activeRemoteRefCurrent, completeRemoteShell, connection, remoteSessionsRef],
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
  }, [activeRemoteRef, connection?.demoMode, demoSessionEngine.cancelDemoTurn, hubSocketRef, onErrorRef]);

  const cancelRemoteBackgroundTask = useCallback(
    async (taskId: string): Promise<boolean> => {
      const target = activeRemoteRefCurrent.current;
      const trimmed = taskId.trim();
      if (!target || !trimmed || !connection) return false;
      const inflightKey = `${target.nodeId}::${target.sessionId}::${trimmed}`;
      if (cancellingBgTasksRef.current.has(inflightKey)) return true;
      onErrorRef.current(null);

      if (connection.demoMode) {
        demoSessionEngine.cancelDemoBackgroundTask(target, trimmed);
        return true;
      }
      cancellingBgTasksRef.current.add(inflightKey);
      try {
        const socket = hubSocketRef.current;
        if (!socket) throw new Error("Hub WebSocket is not connected.");
        await socket.cancelBackgroundTask(target.nodeId, target.sessionId, trimmed);
        return true;
      } catch (err) {
        if (err instanceof HubRpcError && err.code === "not_found") {
          return true;
        }
        onErrorRef.current(
          err instanceof Error ? err.message : "Failed to cancel remote background task",
        );
        return false;
      } finally {
        cancellingBgTasksRef.current.delete(inflightKey);
      }
    },
    [
      activeRemoteRefCurrent,
      connection,
      demoSessionEngine.cancelDemoBackgroundTask,
      hubSocketRef,
      onErrorRef,
    ],
  );

  const decideApproval = useCallback(
    (approval: RemoteApprovalRequest, outcome: ApprovalOutcome) => {
      const nodeId = approval.nodeId || activeRemoteRef?.nodeId;
      if (!nodeId || !connection) return;
      onErrorRef.current(null);

      if (connection.demoMode) {
        demoSessionEngine.decideDemoApproval(nodeId, approval, outcome);
        return;
      }
      setDecidingApprovalIds((prev) => new Set(prev).add(approval.approvalId));
      try {
        const socket = hubSocketRef.current;
        if (!socket) throw new Error("Hub WebSocket is not connected.");
        socket.decideApproval({ approvalId: approval.approvalId, nodeId, sessionId: approval.sessionId, outcome });
      } catch (err) {
        setDecidingApprovalIds((prev) => {
          const next = new Set(prev);
          next.delete(approval.approvalId);
          return next;
        });
        onErrorRef.current(err instanceof Error ? err.message : "Failed to submit approval decision");
      }
    },
    [activeRemoteRef?.nodeId, connection, demoSessionEngine.decideDemoApproval, hubSocketRef, onErrorRef, setDecidingApprovalIds],
  );

  const setRemoteConfig = useCallback(
    async (configId: string, value: string) => {
      const target = activeRemoteRefCurrent.current;
      if (!target || !connection || !configId) return;
      onErrorRef.current(null);
      const key = remoteSessionKey(target.nodeId, target.sessionId);
      const prevState = remoteSessionsRef.current[key];
      if (!prevState) return;

      const diff = buildConfigOptimisticDiff(prevState, configId, value);
      setRemoteSessionsByKey((prev) => {
        const cur = prev[key];
        if (!cur) return prev;
        return {
          ...prev,
          [key]: {
            ...cur,
            configOptions: cur.configOptions.map((opt) =>
              diff.matchesTargetOption(opt) ? { ...opt, currentValue: value } : opt,
            ),
            header: { ...cur.header, ...diff.summaryPatch },
          },
        };
      });
      setNodes((prev) =>
        upsertNodeSessionHeader(prev, target.nodeId, { id: target.sessionId, nodeId: target.nodeId, ...diff.summaryPatch }),
      );
      if (connection.demoMode) return;

      setUpdatingConfigId(configId);
      try {
        const socket = hubSocketRef.current;
        if (!socket) throw new Error("Hub WebSocket is not connected.");
        await socket.setSessionConfig({
          nodeId: target.nodeId,
          sessionId: target.sessionId,
          configId: diff.wireConfigId,
          value,
        });
      } catch (err) {
        setRemoteSessionsByKey((prev) => {
          const cur = prev[key];
          if (!cur) return prev;
          return {
            ...prev,
            [key]: rollbackSessionConfigEntry(cur, value, diff.prevOptionValues, diff.summaryPatch, diff.prevSummaryPatch),
          };
        });
        if (remoteSessionsRef.current[key]) {
          setNodes((prev) =>
            rollbackNodeSessionHeader(prev, target.nodeId, target.sessionId, diff.summaryPatch, diff.prevSummaryPatch),
          );
        }
        onErrorRef.current(err instanceof Error ? err.message : "Failed to update remote session config");
      } finally {
        setUpdatingConfigId(null);
      }
    },
    [activeRemoteRefCurrent, connection, hubSocketRef, onErrorRef, remoteSessionsRef, setNodes, setRemoteSessionsByKey],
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
      const targetAgentName = node?.agents?.find((a) => a.id === targetAgentId)?.name || targetAgentId;
      if (connection.demoMode) {
        demoSessionEngine.switchDemoProvider(target, fromAgentId, targetAgentId, targetAgentName);
        return;
      }

      if (curState) {
        setRemoteSessionsByKey((prev) => {
          const cur = prev[key];
          if (!cur) return prev;
          return { ...prev, [key]: { ...cur, header: { ...cur.header, agentId: targetAgentId } } };
        });
      }

      setSwitchingProvider(true);
      try {
        const socket = hubSocketRef.current;
        if (!socket) throw new Error("Hub WebSocket is not connected.");
        const res = await socket.switchProvider({
          nodeId: target.nodeId,
          sessionId: target.sessionId,
          targetAgentId,
          targetModelId: opts?.targetModelId,
        });
        applyProviderSwitchResult({ setRemoteSessionsByKey, setNodes, target, key, targetAgentId, res });
      } catch (err) {
        rollbackProviderSwitchAgent(setRemoteSessionsByKey, key, curState, targetAgentId);
        onErrorRef.current(err instanceof Error ? err.message : "Failed to switch remote agent");
      } finally {
        setSwitchingProvider(false);
      }
    },
    [
      activeRemoteRefCurrent, connection, demoSessionEngine.switchDemoProvider, hubSocketRef,
      isRemoteBusy, nodesRef, onErrorRef, remoteSessionsRef, setNodes, setRemoteSessionsByKey,
    ],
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
          return await demoSessionEngine.createAndSendDemoPrompt(input, title, selectRemoteSession);
        }
        const socket = hubSocketRef.current;
        if (!socket) throw new Error("Hub WebSocket is not connected.");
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
        const header = mergeCreatedSessionHeader(created, input, title, true);
        setNodes((prev) => upsertNodeSessionHeader(prev, input.nodeId, header));
        selectRemoteSession(input.nodeId, created.sessionId);
        recordPendingSentImages(input.nodeId, created.sessionId, input.attachments);
        socket.sendPrompt({
          nodeId: input.nodeId,
          sessionId: created.sessionId,
          prompt: input.prompt,
          attachments: input.attachments?.map(stripClientAttachmentFields),
          workflowModeName: input.workflowModeName,
          senderDeviceName: deviceName || "Polyglot Web",
        });
        return true;
      } catch (err) {
        onErrorRef.current(err instanceof Error ? err.message : "Failed to start remote session");
        return false;
      } finally {
        setCreatingRemoteNodeId(null);
      }
    },
    [
      connection, demoSessionEngine.createAndSendDemoPrompt, deviceName, hubSocketRef,
      onErrorRef, recordPendingSentImages, selectRemoteSession, setCreatingRemoteNodeId, setNodes,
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
          return demoSessionEngine.createAndRunDemoShell(input, title, selectRemoteSession);
        }
        const socket = hubSocketRef.current;
        if (!socket) throw new Error("Hub WebSocket is not connected.");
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
        const header = mergeCreatedSessionHeader(created, input, title, false);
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
        onErrorRef.current(err instanceof Error ? err.message : "Failed to run remote shell command");
        return false;
      } finally {
        setRunningRemoteShell(false);
        setCreatingRemoteNodeId(null);
      }
    },
    [connection, demoSessionEngine.createAndRunDemoShell, hubSocketRef, onErrorRef, selectRemoteSession, setCreatingRemoteNodeId, setNodes],
  );

  return {
    updatingConfigId,
    switchingProvider,
    loadingMoreNodeIds,
    runningRemoteShell,
    remoteShellInfo,
    clearShellInfoOnDetach,
    resetSessionActionState,
    loadOlderRemoteEntries,
    loadMoreNodeSessions,
    sendRemotePrompt,
    forceInterruptSteer,
    controlRemoteQueue,
    runRemoteShell,
    highlightNodeShell,
    highlightRemoteShell,
    completeNodeShell,
    completeRemoteShell,
    searchNodeWorkspaceFiles,
    searchRemoteWorkspaceFiles,
    cancelRemoteTurn,
    cancelRemoteBackgroundTask,
    decideApproval,
    setRemoteConfig,
    switchRemoteProvider,
    createAndSendRemotePrompt,
    createAndRunRemoteShell,
  };
}
