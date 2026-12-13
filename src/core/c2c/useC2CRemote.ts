import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Dispatch, SetStateAction } from "react";

import type { PolyglotClient } from "../api/client";
import { HubSocket, type HubSocketStatus } from "../api/hubSocket";
import type {
  ApprovalOutcome,
  ConnectionConfig,
  HubNodeInfo,
  RemoteApprovalRequest,
  RemoteSessionHeader,
  RemoteSessionRef,
  RemoteSessionState,
} from "../api/types";
import { buildDemoRemoteSessionState } from "../demo/fixtures";
import type { Locale } from "../i18n/messages";
import type { CreateRemoteSessionFormInput } from "../ui/Sidebar";
import {
  applyApprovalRequested,
  applyApprovalResolved,
  applyNodeInventory,
  applySessionDelta,
  applySessionSnapshot,
  createInitialRemoteSessionState,
  mergeNodePresence,
  remoteSessionKey,
  upsertNodeSessionHeader,
} from "./remoteSessionState";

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
  const [activeRemoteRef, setActiveRemoteRef] = useState<RemoteSessionRef | null>(null);
  const [remoteSessionsByKey, setRemoteSessionsByKey] = useState<
    Record<string, RemoteSessionState>
  >({});
  const [creatingRemoteNodeId, setCreatingRemoteNodeId] = useState<string | null>(null);
  const [decidingApprovalIds, setDecidingApprovalIds] = useState<Set<string>>(() => new Set());

  const demoRemoteAbortRef = useRef<AbortController | null>(null);
  const hubSocketRef = useRef<HubSocket | null>(null);
  const activeRemoteRefCurrent = useRef<RemoteSessionRef | null>(null);
  const remoteSessionsRef = useRef<Record<string, RemoteSessionState>>({});
  const nodesRef = useRef<HubNodeInfo[]>([]);
  const onErrorRef = useRef(onError);

  activeRemoteRefCurrent.current = activeRemoteRef;
  remoteSessionsRef.current = remoteSessionsByKey;
  nodesRef.current = nodes;
  onErrorRef.current = onError;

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
    const st = activeRemoteSession.header.status;
    if (st === "running" || st === "connecting") return true;
    return activeRemoteSession.entries.some(
      (e) => e.type === "assistant_message" && e.isStreaming,
    );
  }, [activeRemoteSession]);

  // Realtime Hub WebSocket lifecycle (presence, inventory, snapshots, deltas, approvals)
  useEffect(() => {
    if (!client || !connection || connection.demoMode) {
      hubSocketRef.current?.close();
      hubSocketRef.current = null;
      setWsStatus("disconnected");
      return;
    }

    const socket = new HubSocket(client, {
      onStatusChange: (status) => {
        setWsStatus(status);
      },
      onAuthError: () => {
        onErrorRef.current("Session token expired or revoked. Please reconnect.");
      },
      onError: (_code, message) => {
        onErrorRef.current(message);
      },
      onNodePresence: (incomingNodes) => {
        setNodes((prev) => mergeNodePresence(prev, incomingNodes));
      },
      onNodeInventory: (inventory) => {
        setNodes((prev) => applyNodeInventory(prev, inventory));
      },
      onSessionSnapshot: (nodeId, snapshot) => {
        const sessionId = snapshot.header?.id;
        if (!sessionId) return;
        const key = remoteSessionKey(nodeId, sessionId);
        setRemoteSessionsByKey((prev) => ({
          ...prev,
          [key]: applySessionSnapshot(prev[key], nodeId, snapshot),
        }));
        if (snapshot.header) {
          setNodes((prev) => upsertNodeSessionHeader(prev, nodeId, snapshot.header));
        }
      },
      onSessionDelta: (nodeId, delta) => {
        const key = remoteSessionKey(nodeId, delta.sessionId);
        setRemoteSessionsByKey((prev) => {
          const base =
            prev[key] ?? createInitialRemoteSessionState(nodeId, delta.sessionId);
          return {
            ...prev,
            [key]: applySessionDelta(base, delta),
          };
        });

        const statusOp = delta.ops?.find(
          (op) =>
            op.op === "status_update" ||
            op.op === "title_update" ||
            op.op === "session_meta_update",
        );
        if (statusOp) {
          setNodes((prev) =>
            upsertNodeSessionHeader(prev, nodeId, {
              id: delta.sessionId,
              nodeId,
              ...(statusOp.status ? { status: statusOp.status } : {}),
              ...(statusOp.activityState ? { activityState: statusOp.activityState } : {}),
              ...(typeof statusOp.title === "string" && statusOp.title.trim()
                ? { title: statusOp.title.trim() }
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
            [key]: applyApprovalRequested(base, normalized),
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
    });

    hubSocketRef.current = socket;
    socket.connect();

    const currentRef = activeRemoteRefCurrent.current;
    if (currentRef) {
      const existing =
        remoteSessionsRef.current[remoteSessionKey(currentRef.nodeId, currentRef.sessionId)];
      socket.subscribeSession(currentRef.nodeId, currentRef.sessionId, existing?.seq);
    }

    return () => {
      socket.close();
      if (hubSocketRef.current === socket) {
        hubSocketRef.current = null;
      }
      setWsStatus("disconnected");
    };
  }, [client, connection, setNodes]);

  const detachRemote = useCallback(() => {
    const prevRef = activeRemoteRefCurrent.current;
    if (prevRef) {
      hubSocketRef.current?.unsubscribeSession(prevRef.nodeId, prevRef.sessionId);
    }
    demoRemoteAbortRef.current?.abort();
    demoRemoteAbortRef.current = null;
    setActiveRemoteRef(null);
  }, []);

  const resetRemote = useCallback(() => {
    demoRemoteAbortRef.current?.abort();
    demoRemoteAbortRef.current = null;
    hubSocketRef.current?.close();
    hubSocketRef.current = null;
    setWsStatus("disconnected");
    setActiveRemoteRef(null);
    setRemoteSessionsByKey({});
    setDecidingApprovalIds(new Set());
  }, []);

  const selectRemoteSession = useCallback(
    (nodeId: string, sessionId: string) => {
      const prevRef = activeRemoteRefCurrent.current;
      if (prevRef && (prevRef.nodeId !== nodeId || prevRef.sessionId !== sessionId)) {
        hubSocketRef.current?.unsubscribeSession(prevRef.nodeId, prevRef.sessionId);
        demoRemoteAbortRef.current?.abort();
        demoRemoteAbortRef.current = null;
      }

      onRemoteSelected();
      setActiveRemoteRef({ nodeId, sessionId });
      onErrorRef.current(null);

      const key = remoteSessionKey(nodeId, sessionId);
      const seedHeader = nodesRef.current
        .find((n) => n.nodeId === nodeId)
        ?.sessions?.find((s) => s.id === sessionId);

      if (connection?.demoMode) {
        setRemoteSessionsByKey((prev) =>
          prev[key]
            ? prev
            : {
                ...prev,
                [key]: buildDemoRemoteSessionState(nodeId, sessionId, seedHeader),
              },
        );
        return;
      }

      const existing = remoteSessionsRef.current[key];
      if (!existing) {
        setRemoteSessionsByKey((prev) => ({
          ...prev,
          [key]: createInitialRemoteSessionState(nodeId, sessionId, seedHeader),
        }));
      }
      hubSocketRef.current?.subscribeSession(nodeId, sessionId, existing?.seq);
    },
    [connection?.demoMode, onRemoteSelected],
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
          setRemoteSessionsByKey((prev) => ({
            ...prev,
            [key]: buildDemoRemoteSessionState(nodeId, sessionId, createdHeader),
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
    async (nodeId: string, sessionId: string, prompt: string) => {
      const key = remoteSessionKey(nodeId, sessionId);
      const ts = new Date().toISOString();
      const turnTag = Date.now().toString(36);
      const userId = `demo_u_${turnTag}`;
      const thoughtId = `demo_th_${turnTag}`;
      const msgId = `demo_a_${turnTag}`;

      const applyDemoOps = (ops: Parameters<typeof applySessionDelta>[1]["ops"]) => {
        setRemoteSessionsByKey((prev) => {
          const cur = prev[key] ?? buildDemoRemoteSessionState(nodeId, sessionId);
          return {
            ...prev,
            [key]: applySessionDelta(cur, {
              nodeId,
              sessionId,
              seq: cur.seq + 1,
              ops,
            }),
          };
        });
      };

      applyDemoOps([
        {
          op: "entry_append",
          entry: { type: "user_prompt", id: userId, timestamp: ts, text: prompt },
        },
        { op: "status_update", status: "running", activityState: "thinking" },
        {
          op: "entry_append",
          entry: {
            type: "thought",
            id: thoughtId,
            timestamp: ts,
            startedAt: ts,
            text: "Routing prompt to local Desktop ACP runtime over C2C relay…",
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

  const sendRemotePrompt = useCallback(
    async (prompt: string): Promise<boolean> => {
      if (!prompt || !connection || !activeRemoteRef || isRemoteBusy) return false;
      onErrorRef.current(null);

      if (connection.demoMode) {
        await runDemoRemoteTurn(activeRemoteRef.nodeId, activeRemoteRef.sessionId, prompt);
        return true;
      }

      try {
        const socket = hubSocketRef.current;
        if (!socket) {
          throw new Error("Hub WebSocket is not connected.");
        }
        socket.sendPrompt({
          nodeId: activeRemoteRef.nodeId,
          sessionId: activeRemoteRef.sessionId,
          prompt,
          senderDeviceName: deviceName || "Polyglot Web",
        });
        return true;
      } catch (err) {
        onErrorRef.current(err instanceof Error ? err.message : "Failed to send remote prompt");
        return false;
      }
    },
    [activeRemoteRef, connection, deviceName, isRemoteBusy, runDemoRemoteTurn],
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
          const approved =
            outcome.kind === "permission_selected" && !outcome.optionId.startsWith("reject");
          next = applySessionDelta(next, {
            nodeId,
            sessionId: approval.sessionId,
            seq: next.seq + 1,
            ops: [
              ...(approved
                ? [
                    {
                      op: "entry_append",
                      entry: {
                        type: "local_shell" as const,
                        id: `demo_sh_appr_${Date.now()}`,
                        timestamp: new Date().toISOString(),
                        command: approval.permission?.commandPreview || "git status -sb",
                        workingDirectory: "/workspace/polyglot-server",
                        stdout: "## main...origin/main\n 0 files changed",
                        exitCode: 0,
                        isRunning: false,
                        durationMs: 42,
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

  return {
    wsStatus,
    activeRemoteRef,
    activeRemoteSession,
    activeRemoteNode,
    isRemoteBusy,
    creatingRemoteNodeId,
    decidingApprovalIds,
    selectRemoteSession,
    createRemoteSession,
    sendRemotePrompt,
    cancelRemoteTurn,
    decideApproval,
    detachRemote,
    resetRemote,
  };
}
