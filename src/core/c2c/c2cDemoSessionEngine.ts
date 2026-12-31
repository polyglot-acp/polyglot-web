import { useCallback, useEffect, useMemo, useRef } from "react";
import type { Dispatch, MutableRefObject, SetStateAction } from "react";

import { utf8ByteLength } from "../api/catalogProtocol";
import type {
  ApprovalOutcome,
  ComposerAttachment,
  DeltaOp,
  EntryAssetSource,
  HubNodeInfo,
  NodeFileTransferResultFile,
  NodeSkillsListResult,
  PromptDispatchMode,
  PromptQueueControlAction,
  QueuedPromptItem,
  RemoteApprovalRequest,
  RemoteFileReadResult,
  RemoteSessionHeader,
  RemoteSessionRef,
  RemoteSessionState,
  SessionEntryDetailResult,
  ShellCompletionResult,
  ShellHighlightResult,
} from "../api/types";
import {
  buildDemoConfigOptions,
  buildDemoNodeSkillsList,
  buildDemoRemoteFileReadResult,
  buildDemoRemoteSessionState,
  buildDemoShellComplete,
  buildDemoShellHighlight,
} from "../demo/fixtures";
import type { Locale } from "../i18n/messages";
import { generateTransferId } from "./fileTransfer";
import {
  BYPASS_PERMISSIONS_MODE_ID,
  applyApprovalResolved,
  applySessionDelta,
  extractHeaderConfigSummary,
  projectAgentConfigOptions,
  remoteSessionKey,
  upsertNodeSessionHeader,
} from "./remoteSessionState";
import type {
  C2CMediaDemoHandlers,
  UploadFileToNodeOptions,
} from "./c2cMediaCache";
import {
  isPermissionOutcomeApproved,
  toInlineImageResult,
  type InlineImageResult,
} from "./c2cTypes";

export interface DemoTurnOptions {
  attachments?: ComposerAttachment[];
  workflowModeName?: string;
}

export interface DemoCreateAndSendInput {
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
}

export interface DemoCreateAndRunShellInput {
  nodeId: string;
  projectId?: string;
  workspacePath?: string;
  agentId?: string;
  modelId?: string;
  thoughtLevel?: string;
  modeId?: string;
  command: string;
  sharedWithAgent: boolean;
}

export interface UseC2CDemoSessionEngineOptions {
  locale: Locale;
  deviceName?: string;
  nodesRef: MutableRefObject<HubNodeInfo[]>;
  setNodes: Dispatch<SetStateAction<HubNodeInfo[]>>;
  remoteSessionsRef: MutableRefObject<Record<string, RemoteSessionState>>;
  setRemoteSessionsByKey: Dispatch<
    SetStateAction<Record<string, RemoteSessionState>>
  >;
  demoDynamicDetailsRef: MutableRefObject<Map<string, SessionEntryDetailResult>>;
}

export interface C2CDemoSessionEngine {
  mediaDemoHandlers: C2CMediaDemoHandlers;
  abortDemoTurn: () => void;
  selectDemoSession: (
    nodeId: string,
    sessionId: string,
    seedHeader?: RemoteSessionHeader,
  ) => void;
  runDemoRemoteTurn: (
    nodeId: string,
    sessionId: string,
    prompt: string,
    opts?: DemoTurnOptions,
  ) => Promise<void>;
  sendDemoPrompt: (
    target: RemoteSessionRef,
    prompt: string,
    opts: {
      targetRef?: RemoteSessionRef;
      attachments?: ComposerAttachment[];
      workflowModeName?: string;
    } | undefined,
    isRemoteBusy: boolean,
    effectiveDispatchMode: PromptDispatchMode,
    effectiveForceInterrupt: boolean,
  ) => Promise<boolean>;
  controlDemoQueue: (
    target: RemoteSessionRef,
    action: PromptQueueControlAction,
    opts?: { itemId?: string; text?: string; pauseReason?: string },
  ) => void;
  runDemoShell: (
    target: RemoteSessionRef,
    command: string,
    sharedWithAgent: boolean,
    workspacePath?: string,
  ) => void;
  highlightDemoShell: (command: string) => ShellHighlightResult;
  completeDemoShell: (
    command: string,
    cursorOffset: number,
  ) => ShellCompletionResult;
  cancelDemoTurn: (target: RemoteSessionRef) => void;
  decideDemoApproval: (
    nodeId: string,
    approval: RemoteApprovalRequest,
    outcome: ApprovalOutcome,
  ) => void;
  switchDemoProvider: (
    target: RemoteSessionRef,
    fromAgentId: string,
    targetAgentId: string,
    targetAgentName: string,
  ) => void;
  createAndSendDemoPrompt: (
    input: DemoCreateAndSendInput,
    title: string | undefined,
    onSelectSession: (nodeId: string, sessionId: string) => void,
  ) => Promise<boolean>;
  createAndRunDemoShell: (
    input: DemoCreateAndRunShellInput,
    title: string,
    onSelectSession: (nodeId: string, sessionId: string) => void,
  ) => boolean;
}

function buildDemoThoughtDetail(
  sessionId: string,
  entryId: string,
  text: string,
): { detail: SessionEntryDetailResult; byteSize: number } {
  const byteSize = utf8ByteLength(text);
  return {
    byteSize,
    detail: {
      sessionId,
      target: { kind: "entry", entryId, traceEntryId: null },
      detailTag: `sha256:${entryId}`,
      notModified: false,
      resetToStart: false,
      items: [
        {
          kind: "thought",
          partIndex: 0,
          partGeneration: `sha256:${entryId}`,
          replaced: false,
          text,
          slice: {
            offsetBytes: 0,
            lengthBytes: byteSize,
            totalBytes: byteSize,
            isComplete: true,
          },
        },
      ],
      hasMore: false,
      nextCursor: null,
    },
  };
}

function buildDemoShellStdoutDetail(
  sessionId: string,
  shellId: string,
  stdout: string,
): { detail: SessionEntryDetailResult; byteSize: number } {
  const byteSize = utf8ByteLength(stdout);
  return {
    byteSize,
    detail: {
      sessionId,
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
            lengthBytes: byteSize,
            totalBytes: byteSize,
            isComplete: true,
          },
        },
      ],
      hasMore: false,
      nextCursor: null,
    },
  };
}

function computeNextDemoQueue(
  cur: RemoteSessionState,
  action: PromptQueueControlAction,
  opts?: { itemId?: string; text?: string; pauseReason?: string },
): {
  queuedPrompts: QueuedPromptItem[];
  isPaused: boolean;
  pauseReason: string | null;
} {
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
    const updatedText = opts.text;
    nextQueue = nextQueue.map((q) =>
      q.id === opts.itemId ? { ...q, text: updatedText } : q,
    );
  }

  return { queuedPrompts: nextQueue, isPaused: nextPaused, pauseReason: nextReason };
}

function buildDemoShellOutput(command: string, sharedWithAgent: boolean): string {
  if (command.startsWith("git status")) {
    return "## main...origin/main\n M internal/auth/ws_tickets.go\n";
  }
  return `[demo ${sharedWithAgent ? "! shared" : "!! private"}] executed: ${command}\n`;
}

async function simulateDemoFileUpload(
  file: File,
  opts?: UploadFileToNodeOptions,
): Promise<NodeFileTransferResultFile> {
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
  const safeName = (file.name || "attachment.bin").replace(
    /[^a-zA-Z0-9._-]/g,
    "_",
  );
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

function buildDemoLocalShellEntry(params: {
  shellId: string;
  seq: number;
  timestamp: string;
  command: string;
  workingDirectory: string;
  sharedWithAgent: boolean;
  byteSize: number;
}) {
  return {
    type: "local_shell" as const,
    id: params.shellId,
    seq: params.seq,
    timestamp: params.timestamp,
    command: params.command,
    workingDirectory: params.workingDirectory,
    sharedWithAgent: params.sharedWithAgent,
    contextDelivered: params.sharedWithAgent,
    exitCode: 0,
    isRunning: false,
    durationMs: 42,
    detailTag: `sha256:${params.shellId}`,
    details: [
      {
        kind: "shell_stdout" as const,
        byteSize: params.byteSize,
        count: 1,
      },
    ],
  };
}

export function useC2CDemoSessionEngine({
  locale,
  deviceName,
  nodesRef,
  setNodes,
  remoteSessionsRef,
  setRemoteSessionsByKey,
  demoDynamicDetailsRef,
}: UseC2CDemoSessionEngineOptions): C2CDemoSessionEngine {
  const demoRemoteAbortRef = useRef<AbortController | null>(null);

  const abortDemoTurn = useCallback(() => {
    demoRemoteAbortRef.current?.abort();
    demoRemoteAbortRef.current = null;
  }, []);

  // Abort any in-flight Demo simulated turn on hook unmount.
  useEffect(() => {
    return () => {
      demoRemoteAbortRef.current?.abort();
      demoRemoteAbortRef.current = null;
    };
  }, []);

  const mediaDemoHandlers = useMemo<C2CMediaDemoHandlers>(
    () => ({
      uploadDemoFile: simulateDemoFileUpload,
      readDemoFile: (path: string, workspacePath?: string): RemoteFileReadResult =>
        buildDemoRemoteFileReadResult(path, workspacePath),
      loadDemoImage: (path: string, workspacePath?: string): InlineImageResult =>
        toInlineImageResult(buildDemoRemoteFileReadResult(path, workspacePath)),
      loadDemoEntryAssetImage: (source: EntryAssetSource) => {
        const demoFile = buildDemoRemoteFileReadResult(`${source.assetId}.svg`);
        const res = toInlineImageResult(demoFile);
        return res.exists && res.src
          ? { ok: true, src: res.src }
          : { ok: false, error: res.error ?? "Demo image unavailable" };
      },
      listDemoSkills: (): NodeSkillsListResult => buildDemoNodeSkillsList(),
    }),
    [],
  );

  const selectDemoSession = useCallback(
    (nodeId: string, sessionId: string, seedHeader?: RemoteSessionHeader) => {
      const key = remoteSessionKey(nodeId, sessionId);
      if (remoteSessionsRef.current[key]) return;
      const demoState = buildDemoRemoteSessionState(nodeId, sessionId, seedHeader);
      remoteSessionsRef.current = {
        ...remoteSessionsRef.current,
        [key]: demoState,
      };
      setRemoteSessionsByKey((prev) =>
        prev[key] ? prev : { ...prev, [key]: demoState },
      );
    },
    [remoteSessionsRef, setRemoteSessionsByKey],
  );

  const runDemoRemoteTurn = useCallback(
    async (
      nodeId: string,
      sessionId: string,
      prompt: string,
      opts?: DemoTurnOptions,
    ) => {
      const key = remoteSessionKey(nodeId, sessionId);
      const ts = new Date().toISOString();
      const turnTag = Date.now().toString(36);
      const userId = `demo_u_${turnTag}`;
      const thoughtId = `demo_th_${turnTag}`;
      const msgId = `demo_a_${turnTag}`;

      const applyDemoOps = (ops: DeltaOp[]) => {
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

      const thoughtText =
        "Routing prompt to local Desktop ACP runtime over C2C relay…";
      const { detail: thoughtDetail, byteSize: thoughtBytes } =
        buildDemoThoughtDetail(sessionId, thoughtId, thoughtText);
      demoDynamicDetailsRef.current.set(thoughtId, thoughtDetail);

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
            ...(opts?.workflowModeName
              ? { invokedSkillLabel: opts.workflowModeName }
              : {}),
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
        {
          op: "entry_finalize",
          entryId: thoughtId,
          completedAt: new Date().toISOString(),
        },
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
        {
          op: "entry_finalize",
          entryId: msgId,
          isStreaming: false,
          turnDurationMs: 420,
        },
        { op: "status_update", status: "idle", activityState: "idle" },
      ]);
      demoRemoteAbortRef.current = null;
    },
    [demoDynamicDetailsRef, locale, setRemoteSessionsByKey],
  );

  const sendDemoPrompt = useCallback(
    async (
      target: RemoteSessionRef,
      prompt: string,
      opts:
        | {
            targetRef?: RemoteSessionRef;
            attachments?: ComposerAttachment[];
            workflowModeName?: string;
          }
        | undefined,
      isRemoteBusy: boolean,
      effectiveDispatchMode: PromptDispatchMode,
      effectiveForceInterrupt: boolean,
    ): Promise<boolean> => {
      const key = remoteSessionKey(target.nodeId, target.sessionId);
      if (!opts?.targetRef && isRemoteBusy && effectiveDispatchMode === "enqueue") {
        const newItem: QueuedPromptItem = {
          id: `demo_q_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
          text: prompt,
          ...(opts?.workflowModeName
            ? { workflowModeName: opts.workflowModeName }
            : {}),
          senderDeviceName: deviceName || "Polyglot Web",
          createdAt: new Date().toISOString(),
        };
        setRemoteSessionsByKey((prev) => {
          const cur =
            prev[key] ??
            buildDemoRemoteSessionState(target.nodeId, target.sessionId);
          return {
            ...prev,
            [key]: applySessionDelta(cur, {
              nodeId: target.nodeId,
              sessionId: target.sessionId,
              seq: cur.seq + 1,
              ops: [
                {
                  op: "queue_replace",
                  queuedPrompts: [...cur.queuedPrompts, newItem],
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
        abortDemoTurn();
        if (!prompt.trim() && effectiveForceInterrupt) {
          return true;
        }
      }
      await runDemoRemoteTurn(target.nodeId, target.sessionId, prompt, opts);
      return true;
    },
    [abortDemoTurn, deviceName, runDemoRemoteTurn, setRemoteSessionsByKey],
  );

  const controlDemoQueue = useCallback(
    (
      target: RemoteSessionRef,
      action: PromptQueueControlAction,
      opts?: { itemId?: string; text?: string; pauseReason?: string },
    ) => {
      const key = remoteSessionKey(target.nodeId, target.sessionId);
      setRemoteSessionsByKey((prev) => {
        const cur = prev[key];
        if (!cur) return prev;
        const nextQueue = computeNextDemoQueue(cur, action, opts);
        return {
          ...prev,
          [key]: applySessionDelta(cur, {
            nodeId: target.nodeId,
            sessionId: target.sessionId,
            seq: cur.seq + 1,
            ops: [{ op: "queue_replace", ...nextQueue }],
          }),
        };
      });
    },
    [setRemoteSessionsByKey],
  );

  const runDemoShell = useCallback(
    (
      target: RemoteSessionRef,
      command: string,
      sharedWithAgent: boolean,
      workspacePath?: string,
    ) => {
      const key = remoteSessionKey(target.nodeId, target.sessionId);
      const ts = new Date().toISOString();
      const shellId = `demo_sh_${Date.now().toString(36)}`;
      const stdout = buildDemoShellOutput(command, sharedWithAgent);
      const { detail, byteSize } = buildDemoShellStdoutDetail(
        target.sessionId,
        shellId,
        stdout,
      );
      demoDynamicDetailsRef.current.set(shellId, detail);

      setRemoteSessionsByKey((prev) => {
        const cur =
          prev[key] ??
          buildDemoRemoteSessionState(target.nodeId, target.sessionId);
        const nextEntrySeq =
          cur.entries.reduce(
            (max, e) => Math.max(max, e.seq ?? 0),
            cur.entries.length,
          ) + 1;
        return {
          ...prev,
          [key]: applySessionDelta(cur, {
            nodeId: target.nodeId,
            sessionId: target.sessionId,
            seq: cur.seq + 1,
            ops: [
              {
                op: "entry_append",
                entry: buildDemoLocalShellEntry({
                  shellId,
                  seq: nextEntrySeq,
                  timestamp: ts,
                  command,
                  workingDirectory: workspacePath || "/workspace/polyglot-server",
                  sharedWithAgent,
                  byteSize,
                }),
              },
            ],
          }),
        };
      });
    },
    [demoDynamicDetailsRef, setRemoteSessionsByKey],
  );

  const highlightDemoShell = useCallback(
    (command: string): ShellHighlightResult => buildDemoShellHighlight(command),
    [],
  );

  const completeDemoShell = useCallback(
    (command: string, cursorOffset: number): ShellCompletionResult =>
      buildDemoShellComplete(command, cursorOffset),
    [],
  );

  const cancelDemoTurn = useCallback(
    (target: RemoteSessionRef) => {
      abortDemoTurn();
      const key = remoteSessionKey(target.nodeId, target.sessionId);
      setRemoteSessionsByKey((prev) => {
        const cur = prev[key];
        if (!cur) return prev;
        return {
          ...prev,
          [key]: applySessionDelta(cur, {
            nodeId: target.nodeId,
            sessionId: target.sessionId,
            seq: cur.seq + 1,
            ops: [{ op: "status_update", status: "idle", activityState: "idle" }],
          }),
        };
      });
    },
    [abortDemoTurn, setRemoteSessionsByKey],
  );

  const decideDemoApproval = useCallback(
    (
      nodeId: string,
      approval: RemoteApprovalRequest,
      outcome: ApprovalOutcome,
    ) => {
      const key = remoteSessionKey(nodeId, approval.sessionId);
      const approved = isPermissionOutcomeApproved(approval, outcome);
      const demoShellId = `demo_sh_appr_${Date.now()}`;
      if (approved) {
        const { detail } = buildDemoShellStdoutDetail(
          approval.sessionId,
          demoShellId,
          "## main...origin/main\n 0 files changed",
        );
        demoDynamicDetailsRef.current.set(demoShellId, detail);
      }

      setRemoteSessionsByKey((prev) => {
        const cur = prev[key];
        if (!cur) return prev;
        const resolvedState = applyApprovalResolved(cur, approval.approvalId);
        const nextEntrySeq =
          resolvedState.entries.reduce(
            (max, e) => Math.max(max, e.seq ?? 0),
            resolvedState.entries.length,
          ) + 1;
        const ops: DeltaOp[] = [
          ...(approved
            ? [
                {
                  op: "entry_append" as const,
                  entry: buildDemoLocalShellEntry({
                    shellId: demoShellId,
                    seq: nextEntrySeq,
                    timestamp: new Date().toISOString(),
                    command:
                      approval.permission?.commandPreview || "git status -sb",
                    workingDirectory: "/workspace/polyglot-server",
                    sharedWithAgent: true,
                    byteSize: 38,
                  }),
                },
              ]
            : []),
          { op: "status_update", status: "idle", activityState: "idle" },
        ];
        return {
          ...prev,
          [key]: applySessionDelta(resolvedState, {
            nodeId,
            sessionId: approval.sessionId,
            seq: resolvedState.seq + 1,
            ops,
          }),
        };
      });
      setNodes((prev) =>
        prev.map((n) =>
          n.nodeId === nodeId
            ? {
                ...n,
                pendingApprovalCount: Math.max(
                  0,
                  (n.pendingApprovalCount ?? 1) - 1,
                ),
                sessions: (n.sessions ?? []).map((s) =>
                  s.id === approval.sessionId
                    ? { ...s, status: "idle", hasPendingPermission: false }
                    : s,
                ),
              }
            : n,
        ),
      );
    },
    [demoDynamicDetailsRef, setNodes, setRemoteSessionsByKey],
  );

  const switchDemoProvider = useCallback(
    (
      target: RemoteSessionRef,
      fromAgentId: string,
      targetAgentId: string,
      targetAgentName: string,
    ) => {
      const key = remoteSessionKey(target.nodeId, target.sessionId);
      const nextConfigOptions = buildDemoConfigOptions(targetAgentId);
      const summary = extractHeaderConfigSummary(nextConfigOptions);
      setRemoteSessionsByKey((prev) => {
        const cur = prev[key];
        if (!cur) return prev;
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
          }),
        };
      });
      setNodes((prev) =>
        upsertNodeSessionHeader(prev, target.nodeId, {
          id: target.sessionId,
          nodeId: target.nodeId,
          agentId: targetAgentId,
          ...summary,
        }),
      );
    },
    [setNodes, setRemoteSessionsByKey],
  );

  const createAndSendDemoPrompt = useCallback(
    async (
      input: DemoCreateAndSendInput,
      title: string | undefined,
      onSelectSession: (nodeId: string, sessionId: string) => void,
    ): Promise<boolean> => {
      const sessionId = `sess_demo_${Date.now()}`;
      const agentId = input.agentId || "codex";
      const demoNode = nodesRef.current.find((n) => n.nodeId === input.nodeId);
      const demoAgent = demoNode?.agents?.find((a) => a.id === agentId);
      const projectedOpts = demoAgent?.configOptions?.length
        ? projectAgentConfigOptions(demoAgent, {
            modelId: input.modelId,
            thoughtLevel: input.thoughtLevel,
            modeId: input.modeId,
          })
        : buildDemoConfigOptions(agentId);
      const summary = extractHeaderConfigSummary(projectedOpts);
      const createdHeader: RemoteSessionHeader = {
        id: sessionId,
        nodeId: input.nodeId,
        title: title || "New Desktop Session",
        projectId: input.projectId,
        workspacePath: input.workspacePath || "/workspace/polyglot-server",
        worktreeBranch: "main",
        agentId,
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
      onSelectSession(input.nodeId, sessionId);
      await runDemoRemoteTurn(input.nodeId, sessionId, input.prompt, {
        attachments: input.attachments,
        workflowModeName: input.workflowModeName,
      });
      return true;
    },
    [nodesRef, runDemoRemoteTurn, setNodes, setRemoteSessionsByKey],
  );

  const createAndRunDemoShell = useCallback(
    (
      input: DemoCreateAndRunShellInput,
      title: string,
      onSelectSession: (nodeId: string, sessionId: string) => void,
    ): boolean => {
      const trimmed = input.command.trim();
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
      const base = buildDemoRemoteSessionState(
        input.nodeId,
        sessionId,
        createdHeader,
      );
      const demoShellId = `demo_sh_${Date.now().toString(36)}`;
      const stdout = buildDemoShellOutput(trimmed, input.sharedWithAgent);
      const { detail, byteSize } = buildDemoShellStdoutDetail(
        sessionId,
        demoShellId,
        stdout,
      );
      demoDynamicDetailsRef.current.set(demoShellId, detail);

      setRemoteSessionsByKey((prev) => ({
        ...prev,
        [key]: applySessionDelta(base, {
          nodeId: input.nodeId,
          sessionId,
          seq: base.seq + 1,
          ops: [
            {
              op: "entry_append",
              entry: buildDemoLocalShellEntry({
                shellId: demoShellId,
                seq:
                  base.entries.reduce(
                    (max, e) => Math.max(max, e.seq ?? 0),
                    base.entries.length,
                  ) + 1,
                timestamp: new Date().toISOString(),
                command: trimmed,
                workingDirectory:
                  createdHeader.workspacePath || "/workspace/polyglot-server",
                sharedWithAgent: input.sharedWithAgent,
                byteSize,
              }),
            },
          ],
        }),
      }));
      onSelectSession(input.nodeId, sessionId);
      return true;
    },
    [demoDynamicDetailsRef, setNodes, setRemoteSessionsByKey],
  );

  return {
    mediaDemoHandlers,
    abortDemoTurn,
    selectDemoSession,
    runDemoRemoteTurn,
    sendDemoPrompt,
    controlDemoQueue,
    runDemoShell,
    highlightDemoShell,
    completeDemoShell,
    cancelDemoTurn,
    decideDemoApproval,
    switchDemoProvider,
    createAndSendDemoPrompt,
    createAndRunDemoShell,
  };
}
