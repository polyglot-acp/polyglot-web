import { useState } from "react";
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { PolyglotClient } from "../api/client";
import { HUB_PAGE_PER_PAGE_DEADLINE_MS } from "../api/hubPageScheduler";
import type {
  ConnectionConfig,
  HubEnvelope,
  HubNodeInfo,
  RemoteApprovalRequest,
  RemoteConfigOption,
  RemoteFileReadResult,
  RemoteSessionSnapshot,
  SessionEntryDetailResult,
  TranscriptEntry,
} from "../api/types";
import { utf8ByteLength } from "../api/catalogProtocol";
import { buildDemoNodes } from "../demo/fixtures";
import { BYPASS_PERMISSIONS_MODE_ID } from "./remoteSessionState";
import { useC2CRemote } from "./useC2CRemote";

// ============================================================================
// Deterministic Test Harness (FakeWebSocket + Deferred + Fake Timers)
// ============================================================================

class FakeWebSocket {
  static instances: FakeWebSocket[] = [];
  readonly url: string;
  readyState = 0; // CONNECTING
  sent: string[] = [];
  closeCalls: Array<{ code?: number; reason?: string }> = [];
  onopen: ((ev: Event) => void) | null = null;
  onmessage: ((ev: MessageEvent) => void) | null = null;
  onerror: ((ev: Event) => void) | null = null;
  onclose: ((ev: CloseEvent) => void) | null = null;

  constructor(url: string) {
    this.url = url;
    FakeWebSocket.instances.push(this);
  }

  send(data: string): void {
    this.sent.push(data);
  }

  close(code?: number, reason?: string): void {
    this.closeCalls.push({ code, reason });
    this.readyState = 3;
    this.onclose?.({ code: code ?? 1000, reason: reason ?? "" } as CloseEvent);
  }

  simulateOpen(): void {
    this.readyState = 1;
    this.onopen?.(new Event("open"));
  }

  simulateMessage(envelope: Partial<HubEnvelope<unknown>>): void {
    const full = {
      version: 1,
      id: envelope.id ?? "srv_1",
      type: envelope.type ?? "ack",
      timestamp: envelope.timestamp ?? new Date().toISOString(),
      ...(envelope.nodeId ? { nodeId: envelope.nodeId } : {}),
      ...(envelope.correlationId ? { correlationId: envelope.correlationId } : {}),
      payload: envelope.payload ?? {},
    };
    this.onmessage?.({ data: JSON.stringify(full) } as MessageEvent);
  }

  simulateDrop(code = 1006, reason = ""): void {
    this.readyState = 3;
    this.onclose?.({ code, reason } as CloseEvent);
  }

  parsedSent(): HubEnvelope<Record<string, unknown>>[] {
    return this.sent.map((raw) => JSON.parse(raw) as HubEnvelope<Record<string, unknown>>);
  }

  sentOfType(type: string): HubEnvelope<Record<string, unknown>>[] {
    return this.parsedSent().filter((env) => env.type === type);
  }

  lastSentOfType(type: string): HubEnvelope<Record<string, unknown>> | undefined {
    const list = this.sentOfType(type);
    return list[list.length - 1];
  }
}

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (reason?: unknown) => void;
}

function createDeferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function makeMockClient(overrides?: {
  baseUrl?: string;
  issueWSTicket?: ReturnType<typeof vi.fn>;
  fetchNodeRawFile?: ReturnType<typeof vi.fn>;
}): {
  client: PolyglotClient;
  issueWSTicket: ReturnType<typeof vi.fn>;
  fetchNodeRawFile: ReturnType<typeof vi.fn>;
} {
  let ticketCounter = 0;
  const issueWSTicket =
    overrides?.issueWSTicket ??
    vi.fn(async () => {
      ticketCounter += 1;
      return {
        ok: true,
        ticket: `pgtkt_synth_${ticketCounter}`,
        expiresAt: new Date(Date.now() + 30_000).toISOString(),
        ttlSeconds: 30,
      };
    });

  const fetchNodeRawFile =
    overrides?.fetchNodeRawFile ??
    vi.fn(async () => ({
      blob: new Blob([new Uint8Array([137, 80, 78, 71])], { type: "image/png" }),
      contentType: "image/png",
      etag: '"etag_synth_1"',
    }));

  const client = {
    baseUrl: overrides?.baseUrl ?? "https://hub.example.test",
    issueWSTicket,
    fetchNodeRawFile,
  } as unknown as PolyglotClient;

  return { client, issueWSTicket, fetchNodeRawFile };
}

function makeConfigOptions(): RemoteConfigOption[] {
  return [
    {
      id: "model",
      name: "Model",
      category: "model",
      currentValue: "gpt-5-codex",
      options: [
        { value: "gpt-5-codex", name: "gpt-5-codex" },
        { value: "gpt-5-mini", name: "gpt-5-mini" },
      ],
    },
    {
      id: "mode",
      name: "Mode",
      category: "mode",
      currentValue: "default",
      options: [
        { value: "default", name: "Ask before edits" },
        { value: "auto_edit", name: "Accept edits" },
      ],
    },
  ];
}

function makeUserPromptEntry(
  id: string,
  seq: number,
  text: string,
): TranscriptEntry {
  const len = utf8ByteLength(text);
  return {
    type: "user_prompt",
    id,
    seq,
    timestamp: "2026-01-01T00:00:00.000Z",
    text,
    textSlice: { offsetBytes: 0, lengthBytes: len, totalBytes: len, isComplete: true },
  };
}

function makeCatalogSnapshot(
  nodeId: string,
  sessionId: string,
  overrides: Partial<RemoteSessionSnapshot> = {},
): RemoteSessionSnapshot {
  const {
    entries = [makeUserPromptEntry("u_1", 1, "Initial prompt")],
    seq = 1,
    totalEntryCount = entries.length,
    hasMoreBefore = false,
    nextBeforeCursor = null,
    pendingApprovalIds = [],
    configOptions = makeConfigOptions(),
    queuedPrompts = [],
    isQueuePaused = false,
    steerPhase = "idle",
    steerBuffer = [],
    backgroundTasks = [],
    plan = [],
    sideBranches = [],
    branchHandles = [],
    mainlineEpoch = 0,
    header,
  } = overrides;
  return {
    header: {
      id: sessionId,
      nodeId,
      title: `Session ${sessionId}`,
      status: "idle",
      workspacePath: "/workspace/demo-app",
      agentId: "codex",
      currentModelId: "gpt-5-codex",
      currentModelLabel: "gpt-5-codex",
      currentModeId: "default",
      ...header,
    },
    seq,
    entries,
    totalEntryCount,
    hasMoreBefore,
    nextBeforeCursor,
    pendingApprovalIds,
    configOptions,
    queuedPrompts,
    isQueuePaused,
    steerPhase,
    steerBuffer,
    backgroundTasks,
    plan,
    sideBranches,
    branchHandles,
    mainlineEpoch,
  };
}

function makeDetailEntries(): TranscriptEntry[] {
  return [
    {
      type: "thought",
      id: "th_1",
      seq: 1,
      timestamp: "2026-01-01T00:00:01.000Z",
      startedAt: "2026-01-01T00:00:01.000Z",
      completedAt: null,
      durationMs: null,
      details: [{ kind: "thought", byteSize: 32, count: 1 }],
      detailTag: "tag_th_1",
    },
    {
      type: "tool_call",
      id: "tc_1",
      seq: 2,
      timestamp: "2026-01-01T00:00:02.000Z",
      toolCallId: "call_1",
      title: "Run unit checks",
      kind: "execute",
      status: "in_progress",
      durationMs: null,
      changedFiles: [],
      details: [{ kind: "tool_output", byteSize: 32, count: 1 }],
      detailTag: "tag_tc_1",
    },
    {
      type: "local_shell",
      id: "sh_1",
      seq: 3,
      timestamp: "2026-01-01T00:00:03.000Z",
      command: "npm test",
      workingDirectory: "/workspace/demo-app",
      exitCode: null,
      isRunning: true,
      durationMs: null,
      sharedWithAgent: false,
      contextDelivered: false,
      details: [{ kind: "shell_stdout", byteSize: 32, count: 1 }],
      detailTag: "tag_sh_1",
    },
  ];
}

function makeTextDetailResult(
  sessionId: string,
  target: SessionEntryDetailResult["target"],
  detailTag: string,
  kind: "thought" | "tool_output" | "shell_stdout" | "tool_input",
  text: string,
  opts?: {
    partGeneration?: string;
    offsetBytes?: number;
    totalBytes?: number;
    isComplete?: boolean;
    hasMore?: boolean;
    nextCursor?: SessionEntryDetailResult["nextCursor"];
    resetToStart?: boolean;
  },
): SessionEntryDetailResult {
  const len = utf8ByteLength(text);
  const offsetBytes = opts?.offsetBytes ?? 0;
  const totalBytes = opts?.totalBytes ?? offsetBytes + len;
  const isComplete = opts?.isComplete ?? offsetBytes + len === totalBytes;
  const partGeneration = opts?.partGeneration ?? `gen_${detailTag}`;
  const slice = { offsetBytes, lengthBytes: len, totalBytes, isComplete };

  const item: SessionEntryDetailResult["items"][number] =
    kind === "thought"
      ? { kind: "thought", partIndex: 0, partGeneration, replaced: false, text, slice }
      : kind === "tool_output"
        ? {
            kind: "tool_output",
            partIndex: 0,
            partGeneration,
            replaced: false,
            origin: "content_text",
            encoding: "text",
            data: text,
            slice,
          }
        : kind === "tool_input"
          ? {
              kind: "tool_input",
              partIndex: 0,
              partGeneration,
              replaced: false,
              encoding: "text",
              data: text,
              slice,
            }
          : { kind: "shell_stdout", partIndex: 0, partGeneration, replaced: false, data: text, slice };

  return {
    sessionId,
    target,
    detailTag,
    notModified: false,
    resetToStart: opts?.resetToStart ?? false,
    items: [item],
    hasMore: opts?.hasMore ?? false,
    nextCursor: opts?.nextCursor ?? null,
  };
}

function makePermissionApproval(
  nodeId: string,
  sessionId: string,
  approvalId: string,
  opts?: {
    inlineText?: string;
    totalDetailBytes?: number;
    hasMoreDetail?: boolean;
    nextDetailCursor?: RemoteApprovalRequest["permission"] extends infer P
      ? P extends { nextDetailCursor: infer C }
        ? C
        : never
      : never;
  },
): RemoteApprovalRequest {
  const inlineText = opts?.inlineText ?? "";
  const inlineLen = utf8ByteLength(inlineText);
  const totalBytes = opts?.totalDetailBytes ?? inlineLen;
  const hasMoreDetail = opts?.hasMoreDetail ?? false;
  return {
    approvalId,
    nodeId,
    sessionId,
    kind: "permission",
    receivedAt: "2026-01-01T00:00:05.000Z",
    permission: {
      toolCallId: `tc_${approvalId}`,
      toolName: "apply_patch",
      title: `Approve ${approvalId}`,
      options: [
        { optionId: "opt_allow", name: "Allow", kind: "allow_once" },
        { optionId: "opt_reject", name: "Reject", kind: "reject_once" },
      ],
      changedFiles: [],
      details: totalBytes > 0 ? [{ kind: "tool_input", byteSize: totalBytes, count: 1 }] : [],
      inlineDetail:
        inlineText.length > 0
          ? [
              {
                kind: "tool_input",
                partIndex: 0,
                partGeneration: "g_perm_1",
                replaced: false,
                encoding: "text",
                data: inlineText,
                slice: {
                  offsetBytes: 0,
                  lengthBytes: inlineLen,
                  totalBytes,
                  isComplete: !hasMoreDetail && inlineLen === totalBytes,
                },
              },
            ]
          : [],
      hasMoreDetail,
      nextDetailCursor: opts?.nextDetailCursor ?? null,
      totalDetailBytes: totalBytes,
    },
  };
}

function makeDispatchApproval(
  nodeId: string,
  sessionId: string,
  approvalId: string,
  promptChunk: string,
  totalBytes: number,
): RemoteApprovalRequest {
  const len = utf8ByteLength(promptChunk);
  return {
    approvalId,
    nodeId,
    sessionId,
    kind: "cross_session_dispatch",
    receivedAt: "2026-01-01T00:00:06.000Z",
    crossSessionDispatch: {
      id: `disp_${approvalId}`,
      targetSessionId: "sess_child_1",
      targetSessionTitle: "Child Worker",
      prompt: promptChunk,
      promptSlice: {
        offsetBytes: 0,
        lengthBytes: len,
        totalBytes,
        isComplete: len === totalBytes,
      },
      delegationChain: [],
      delegationDepth: 1,
      maxDelegationDepth: 3,
      isSameProject: true,
      willCreateSession: false,
      hasMoreDetail: len < totalBytes,
      nextDetailCursor:
        len < totalBytes
          ? { partIndex: 0, partGeneration: "g_disp_1", byteOffset: len }
          : null,
      totalDetailBytes: totalBytes,
    },
  };
}

interface HarnessProps {
  client: PolyglotClient | null;
  connection: ConnectionConfig | null;
  initialNodes?: HubNodeInfo[];
}

function renderUseC2CRemoteHarness(initialProps: HarnessProps) {
  const onError = vi.fn<(message: string | null) => void>();
  const onRemoteSelected = vi.fn();

  const rendered = renderHook(
    ({ client, connection }: { client: PolyglotClient | null; connection: ConnectionConfig | null }) => {
      const [nodes, setNodes] = useState<HubNodeInfo[]>(
        () =>
          initialProps.initialNodes ?? [
            {
              nodeId: "node-a",
              name: "Node Alpha",
              online: true,
              agents: [{ id: "codex", name: "Codex", installed: true }],
              sessions: [],
            },
          ],
      );
      const remote = useC2CRemote({
        client,
        connection,
        nodes,
        setNodes,
        deviceName: "Test Web",
        locale: "en",
        onError,
        onRemoteSelected,
      });
      return { ...remote, nodes, setNodes };
    },
    {
      initialProps: {
        client: initialProps.client,
        connection: initialProps.connection,
      },
    },
  );

  return { ...rendered, onError, onRemoteSelected };
}

async function flushTimers(ms = 0): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

async function connectInitialWs(): Promise<FakeWebSocket> {
  await flushTimers(0);
  const ws = FakeWebSocket.instances[FakeWebSocket.instances.length - 1];
  expect(ws).toBeDefined();
  act(() => {
    ws.simulateOpen();
  });
  return ws;
}

// ============================================================================
// Suite Setup / Teardown
// ============================================================================

const originalCreateObjectURL = URL.createObjectURL;
const originalRevokeObjectURL = URL.revokeObjectURL;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-01-01T00:00:00.000Z"));
  FakeWebSocket.instances = [];
  localStorage.clear();
  vi.stubGlobal("WebSocket", FakeWebSocket as unknown as typeof WebSocket);
});

afterEach(() => {
  FakeWebSocket.instances = [];
  localStorage.clear();
  Object.defineProperty(URL, "createObjectURL", {
    configurable: true,
    writable: true,
    value: originalCreateObjectURL,
  });
  Object.defineProperty(URL, "revokeObjectURL", {
    configurable: true,
    writable: true,
    value: originalRevokeObjectURL,
  });
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

// ============================================================================
// Suite 1: WS lifecycle, subscription routing, and resync cooldown (6 cases)
// ============================================================================

describe("Suite 1: WS lifecycle, subscription routing, and resync cooldown", () => {
  it("1.1 connects on mount, auto-subscribes activeRemoteRef on reconnect scope change, switches subscriptions, and retries timed-out/failed subscribe", async () => {
    const { client, issueWSTicket } = makeMockClient();
    const conn1: ConnectionConfig = {
      hubUrl: "https://hub.example.test",
      token: "pgt_synth_1",
      demoMode: false,
    };
    const { result, rerender, onRemoteSelected } = renderUseC2CRemoteHarness({
      client,
      connection: conn1,
    });

    const ws1 = await connectInitialWs();
    expect(issueWSTicket).toHaveBeenCalledTimes(1);
    expect(result.current.wsStatus).toBe("connected");

    // Select sess-1 -> sends manual subscribe
    act(() => {
      result.current.selectRemoteSession("node-a", "sess-1");
    });
    expect(onRemoteSelected).toHaveBeenCalledTimes(1);
    const sub1 = ws1.lastSentOfType("session.subscribe");
    expect(sub1?.nodeId).toBe("node-a");
    expect(sub1?.payload).toMatchObject({ sessionId: "sess-1", trigger: "manual" });

    // Deliver snapshot so sess-1 has seq = 5
    act(() => {
      ws1.simulateMessage({
        type: "session.snapshot",
        nodeId: "node-a",
        correlationId: sub1?.id,
        payload: makeCatalogSnapshot("node-a", "sess-1", { seq: 5 }),
      });
    });

    // Switch to sess-2 -> unsubscribes sess-1 and sends manual subscribe for sess-2
    act(() => {
      result.current.selectRemoteSession("node-a", "sess-2");
    });
    const unsub1 = ws1.lastSentOfType("session.unsubscribe");
    expect(unsub1?.nodeId).toBe("node-a");
    expect(unsub1?.payload).toEqual({ sessionId: "sess-1" });
    const sub2 = ws1.lastSentOfType("session.subscribe");
    expect(sub2?.payload).toMatchObject({ sessionId: "sess-2", trigger: "manual" });

    // Deliver snapshot seq = 8 for sess-2
    act(() => {
      ws1.simulateMessage({
        type: "session.snapshot",
        nodeId: "node-a",
        correlationId: sub2?.id,
        payload: makeCatalogSnapshot("node-a", "sess-2", { seq: 8 }),
      });
    });

    // Rebuild WS effect while activeRemoteRef is already set -> auto-subscribes activeRemoteRef with existing seq
    const conn2: ConnectionConfig = {
      hubUrl: "https://hub.example.test",
      token: "pgt_synth_2",
      demoMode: false,
    };
    rerender({ client, connection: conn2 });
    const ws2 = await connectInitialWs();
    const autoSub = ws2.lastSentOfType("session.subscribe");
    expect(autoSub?.nodeId).toBe("node-a");
    expect(autoSub?.payload).toMatchObject({
      sessionId: "sess-2",
      trigger: "auto",
      fromSeq: 8,
    });

    // Switch to an unloaded sess-3, trigger page_timeout and subscribe_failed, then retrySubscribeActiveSession
    act(() => {
      result.current.selectRemoteSession("node-a", "sess-3");
    });
    const sub3 = ws2.lastSentOfType("session.subscribe");
    act(() => {
      ws2.simulateMessage({
        type: "error",
        correlationId: sub3?.id,
        payload: { code: "subscribe_failed", message: "node busy" },
      });
    });
    expect(result.current.activeRemoteSession?.loading).toBe(false);
    expect(result.current.activeRemoteSession?.error?.message).toBe("node busy");

    act(() => {
      result.current.retrySubscribeActiveSession();
    });
    expect(result.current.activeRemoteSession?.loading).toBe(true);
    expect(result.current.activeRemoteSession?.subscribeTimedOut).toBe(false);
    expect(result.current.activeRemoteSession?.error).toBeNull();

    const retrySub = ws2.lastSentOfType("session.subscribe");
    expect(retrySub?.payload).toMatchObject({
      sessionId: "sess-3",
      trigger: "manual",
    });
    expect(retrySub?.payload.fromSeq).toBeUndefined();
  });

  it("1.2 routes onError codes (page_timeout, subscribe_failed, node_offline, approval_already_resolved)", async () => {
    const { client } = makeMockClient();
    const { result, onError } = renderUseC2CRemoteHarness({
      client,
      connection: { hubUrl: "https://hub.example.test", token: "pgt_synth", demoMode: false },
    });
    const ws = await connectInitialWs();

    // page_timeout on loading empty session sets subscribeTimedOut=true
    act(() => {
      result.current.selectRemoteSession("node-a", "sess-err");
    });
    const subEmpty = ws.lastSentOfType("session.subscribe");
    act(() => {
      ws.simulateMessage({
        type: "error",
        payload: { code: "page_timeout", message: "initial page timed out" },
      });
    });
    expect(onError).toHaveBeenLastCalledWith("initial page timed out");
    expect(result.current.activeRemoteSession?.subscribeTimedOut).toBe(true);
    expect(result.current.activeRemoteSession?.loading).toBe(true);

    // subscribe_failed clears loading/subscribeTimedOut and records error
    act(() => {
      ws.simulateMessage({
        type: "error",
        correlationId: subEmpty?.id,
        payload: { code: "subscribe_failed", message: "subscribe failed" },
      });
    });
    expect(result.current.activeRemoteSession?.loading).toBe(false);
    expect(result.current.activeRemoteSession?.subscribeTimedOut).toBe(false);
    expect(result.current.activeRemoteSession?.error?.message).toBe("subscribe failed");

    // node_offline during retry sets loading=false and error
    act(() => {
      result.current.retrySubscribeActiveSession();
    });
    const subRetry = ws.lastSentOfType("session.subscribe");
    act(() => {
      ws.simulateMessage({
        type: "error",
        correlationId: subRetry?.id,
        payload: { code: "node_offline", message: "desktop is offline" },
      });
    });
    expect(result.current.activeRemoteSession?.loading).toBe(false);
    expect(result.current.activeRemoteSession?.error?.message).toBe("desktop is offline");

    // Deliver snapshot + approval, start decidingApproval, then receive approval_already_resolved
    act(() => {
      result.current.retrySubscribeActiveSession();
    });
    const subOk = ws.lastSentOfType("session.subscribe");
    act(() => {
      ws.simulateMessage({
        type: "session.snapshot",
        nodeId: "node-a",
        correlationId: subOk?.id,
        payload: makeCatalogSnapshot("node-a", "sess-err", { seq: 3 }),
      });
    });
    const appr = makePermissionApproval("node-a", "sess-err", "appr_stale_1");
    act(() => {
      ws.simulateMessage({
        type: "approval.requested",
        nodeId: "node-a",
        payload: appr,
      });
    });
    act(() => {
      result.current.decideApproval(appr, { kind: "permission_selected", optionId: "opt_allow" });
    });
    expect(result.current.decidingApprovalIds.has("appr_stale_1")).toBe(true);

    const subCountBefore = ws.sentOfType("session.subscribe").length;
    act(() => {
      ws.simulateMessage({
        type: "error",
        payload: { code: "approval_already_resolved", message: "already decided elsewhere" },
      });
    });
    expect(result.current.decidingApprovalIds.size).toBe(0);
    const subsAfter = ws.sentOfType("session.subscribe");
    expect(subsAfter.length).toBe(subCountBefore + 1);
    expect(subsAfter[subsAfter.length - 1].payload).toMatchObject({
      sessionId: "sess-err",
      trigger: "auto",
    });
    expect(subsAfter[subsAfter.length - 1].payload.fromSeq).toBeUndefined();
  });

  it("1.3 triggers auto fromSeq=0 resync on node offline->online presence transition with 1500ms cooldown", async () => {
    const { client } = makeMockClient();
    const { result } = renderUseC2CRemoteHarness({
      client,
      connection: { hubUrl: "https://hub.example.test", token: "pgt_synth", demoMode: false },
      initialNodes: [{ nodeId: "node-a", name: "Node Alpha", online: false, sessions: [] }],
    });
    const ws = await connectInitialWs();

    act(() => {
      result.current.selectRemoteSession("node-a", "sess-1");
    });
    const initSub = ws.lastSentOfType("session.subscribe");
    act(() => {
      ws.simulateMessage({
        type: "session.snapshot",
        nodeId: "node-a",
        correlationId: initSub?.id,
        payload: makeCatalogSnapshot("node-a", "sess-1", { seq: 4 }),
      });
    });

    const subsBefore = ws.sentOfType("session.subscribe").length;

    // Offline -> online triggers auto resync fromSeq=0 (omitted)
    act(() => {
      ws.simulateMessage({
        type: "node.presence",
        payload: { nodes: [{ nodeId: "node-a", name: "Node Alpha", online: true }] },
      });
    });
    const subsAfterFirst = ws.sentOfType("session.subscribe");
    expect(subsAfterFirst.length).toBe(subsBefore + 1);
    const resync1 = subsAfterFirst[subsAfterFirst.length - 1];
    expect(resync1.payload).toMatchObject({ sessionId: "sess-1", trigger: "auto" });
    expect(resync1.payload.fromSeq).toBeUndefined();

    // Complete first resync ack so HubSocket auto-resubscribe budget refills cleanly
    act(() => {
      ws.simulateMessage({
        type: "ack",
        correlationId: resync1.id,
        payload: { ok: true, detail: "up_to_date" },
      });
    });

    // Drop offline and come back online within 1500ms -> throttled by cooldown
    await flushTimers(500);
    act(() => {
      ws.simulateMessage({ type: "node.presence", payload: { nodes: [] } });
    });
    act(() => {
      ws.simulateMessage({
        type: "node.presence",
        payload: { nodes: [{ nodeId: "node-a", name: "Node Alpha", online: true }] },
      });
    });
    expect(ws.sentOfType("session.subscribe").length).toBe(subsBefore + 1);

    // Advance past 1500ms cooldown -> offline->online triggers resync again
    await flushTimers(1100);
    act(() => {
      ws.simulateMessage({ type: "node.presence", payload: { nodes: [] } });
    });
    act(() => {
      ws.simulateMessage({
        type: "node.presence",
        payload: { nodes: [{ nodeId: "node-a", name: "Node Alpha", online: true }] },
      });
    });
    expect(ws.sentOfType("session.subscribe").length).toBe(subsBefore + 2);
  });

  it("1.4 resyncs when onNodeInventory detects lagged session, updates agents, and clears only that node's skillsCache", async () => {
    const { client } = makeMockClient();
    const { result } = renderUseC2CRemoteHarness({
      client,
      connection: { hubUrl: "https://hub.example.test", token: "pgt_synth", demoMode: false },
      initialNodes: [
        { nodeId: "node-a", name: "Node Alpha", online: true, agents: [], sessions: [] },
        { nodeId: "node-b", name: "Node Beta", online: true, agents: [], sessions: [] },
      ],
    });
    const ws = await connectInitialWs();

    act(() => {
      result.current.selectRemoteSession("node-a", "sess-1");
    });
    const initSub = ws.lastSentOfType("session.subscribe");
    act(() => {
      ws.simulateMessage({
        type: "session.snapshot",
        nodeId: "node-a",
        correlationId: initSub?.id,
        payload: makeCatalogSnapshot("node-a", "sess-1", {
          seq: 2,
          entries: [makeUserPromptEntry("u_1", 1, "Hi")],
          totalEntryCount: 1,
        }),
      });
    });

    // Populate skillsCache for both node-a and node-b
    const pSkillsA = result.current.fetchNodeSkills("node-a", "/workspace/demo-app", "codex");
    const reqA = ws.lastSentOfType("node.skills.list");
    act(() => {
      ws.simulateMessage({
        type: "ack",
        correlationId: reqA?.id,
        payload: { ok: true, skills: [{ slug: "sk-a", name: "Skill A" }], commands: [] },
      });
    });
    expect((await pSkillsA).skills[0]?.slug).toBe("sk-a");

    const pSkillsB = result.current.fetchNodeSkills("node-b", "/workspace/other", "codex");
    const reqB = ws.lastSentOfType("node.skills.list");
    act(() => {
      ws.simulateMessage({
        type: "ack",
        correlationId: reqB?.id,
        payload: { ok: true, skills: [{ slug: "sk-b", name: "Skill B" }], commands: [] },
      });
    });
    expect((await pSkillsB).skills[0]?.slug).toBe("sk-b");

    // Verify cache hits before inventory push
    const skillsReqBeforeInv = ws.sentOfType("node.skills.list").length;
    await result.current.fetchNodeSkills("node-a", "/workspace/demo-app", "codex");
    await result.current.fetchNodeSkills("node-b", "/workspace/other", "codex");
    expect(ws.sentOfType("node.skills.list").length).toBe(skillsReqBeforeInv);

    // Push node.inventory with updated agents AND lagged entryCount (5 > 1)
    const subsBeforeInv = ws.sentOfType("session.subscribe").length;
    act(() => {
      ws.simulateMessage({
        type: "node.inventory",
        nodeId: "node-a",
        payload: {
          nodeId: "node-a",
          agents: [
            { id: "codex", name: "Codex v2", installed: true },
            { id: "antigravity", name: "Antigravity", installed: true },
          ],
          sessions: [
            {
              id: "sess-1",
              nodeId: "node-a",
              title: "Updated From Inventory",
              status: "idle",
              entryCount: 5,
            },
          ],
        },
      });
    });

    // Agents refreshed on node-a
    const nodeA = result.current.nodes.find((n) => n.nodeId === "node-a");
    expect(nodeA?.agents?.map((a) => a.id)).toEqual(["codex", "antigravity"]);

    // Lagged session triggered auto resync
    const subsAfterInv = ws.sentOfType("session.subscribe");
    expect(subsAfterInv.length).toBe(subsBeforeInv + 1);
    expect(subsAfterInv[subsAfterInv.length - 1].payload).toMatchObject({
      sessionId: "sess-1",
      trigger: "auto",
    });

    // node-b skillsCache stays cached, while node-a skillsCache was cleared
    const countAfterInv = ws.sentOfType("node.skills.list").length;
    await result.current.fetchNodeSkills("node-b", "/workspace/other", "codex");
    expect(ws.sentOfType("node.skills.list").length).toBe(countAfterInv);

    const pSkillsA2 = result.current.fetchNodeSkills("node-a", "/workspace/demo-app", "codex");
    expect(ws.sentOfType("node.skills.list").length).toBe(countAfterInv + 1);
    const reqA2 = ws.lastSentOfType("node.skills.list");
    act(() => {
      ws.simulateMessage({
        type: "ack",
        correlationId: reqA2?.id,
        payload: { ok: true, skills: [{ slug: "sk-a2", name: "Skill A2" }], commands: [] },
      });
    });
    expect((await pSkillsA2).skills[0]?.slug).toBe("sk-a2");
  });

  it("1.5 triggers cooldown-throttled resync on onSessionDelta seqGap and syncs header changes to setNodes", async () => {
    const { client } = makeMockClient();
    const { result } = renderUseC2CRemoteHarness({
      client,
      connection: { hubUrl: "https://hub.example.test", token: "pgt_synth", demoMode: false },
    });
    const ws = await connectInitialWs();

    act(() => {
      result.current.selectRemoteSession("node-a", "sess-1");
    });
    const initSub = ws.lastSentOfType("session.subscribe");
    act(() => {
      ws.simulateMessage({
        type: "session.snapshot",
        nodeId: "node-a",
        correlationId: initSub?.id,
        payload: makeCatalogSnapshot("node-a", "sess-1", { seq: 2 }),
      });
    });

    const subsBefore = ws.sentOfType("session.subscribe").length;

    // Delta with seq gap (5 > 2 + 1) plus header-mutating ops
    act(() => {
      ws.simulateMessage({
        type: "session.delta",
        nodeId: "node-a",
        payload: {
          nodeId: "node-a",
          sessionId: "sess-1",
          seq: 5,
          ops: [
            { op: "title_update", title: "Refactored Delta Title" },
            { op: "status_update", status: "running", activityState: "working" },
          ],
        },
      });
    });

    // Header synced to Sidebar node list
    const nodeSess = result.current.nodes
      .find((n) => n.nodeId === "node-a")
      ?.sessions?.find((s) => s.id === "sess-1");
    expect(nodeSess?.title).toBe("Refactored Delta Title");
    expect(nodeSess?.status).toBe("running");

    // Seq gap triggered auto resync
    const subsAfterGap1 = ws.sentOfType("session.subscribe");
    expect(subsAfterGap1.length).toBe(subsBefore + 1);
    const gapSub1 = subsAfterGap1[subsAfterGap1.length - 1];
    expect(gapSub1.payload).toMatchObject({ sessionId: "sess-1", trigger: "auto" });

    // Refill HubSocket auto-resubscribe budget via ack so cooldown alone governs next gap
    act(() => {
      ws.simulateMessage({
        type: "ack",
        correlationId: gapSub1.id,
        payload: { ok: true, detail: "up_to_date" },
      });
    });

    // Second seq gap within 1500ms is throttled
    await flushTimers(400);
    act(() => {
      ws.simulateMessage({
        type: "session.delta",
        nodeId: "node-a",
        payload: { nodeId: "node-a", sessionId: "sess-1", seq: 9, ops: [] },
      });
    });
    expect(ws.sentOfType("session.subscribe").length).toBe(subsBefore + 1);

    // After cooldown expires, a subsequent gap triggers resync again
    await flushTimers(1200);
    act(() => {
      ws.simulateMessage({
        type: "session.delta",
        nodeId: "node-a",
        payload: { nodeId: "node-a", sessionId: "sess-1", seq: 15, ops: [] },
      });
    });
    expect(ws.sentOfType("session.subscribe").length).toBe(subsBefore + 2);
  });

  it("1.6 cleans up subscriptions, sockets, wsStatus, and Blob URLs across detachRemote, resetRemote, and unmount", async () => {
    let urlCounter = 0;
    const createObjectURL = vi.fn(() => `blob:synth/${++urlCounter}`);
    const revokeObjectURL = vi.fn();
    Object.defineProperty(URL, "createObjectURL", {
      configurable: true,
      writable: true,
      value: createObjectURL,
    });
    Object.defineProperty(URL, "revokeObjectURL", {
      configurable: true,
      writable: true,
      value: revokeObjectURL,
    });

    const { client } = makeMockClient();
    const conn: ConnectionConfig = {
      hubUrl: "https://hub.example.test",
      token: "pgt_synth",
      demoMode: false,
    };
    const { result, unmount, rerender } = renderUseC2CRemoteHarness({
      client,
      connection: conn,
    });
    const ws1 = await connectInitialWs();

    act(() => {
      result.current.selectRemoteSession("node-a", "sess-1");
    });

    // Load a remote image to allocate Blob URL #1
    const img1 = await result.current.loadRemoteImage("diagram.png");
    expect(img1?.src).toBe("blob:synth/1");

    // detachRemote -> unsubscribes, clears activeRemoteRef, revokes Blob URL #1
    act(() => {
      result.current.detachRemote();
    });
    expect(ws1.lastSentOfType("session.unsubscribe")?.payload).toEqual({ sessionId: "sess-1" });
    expect(result.current.activeRemoteRef).toBeNull();
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:synth/1");

    // Select again, allocate Blob URL #2, then resetRemote -> closes socket & disconnects
    act(() => {
      result.current.selectRemoteSession("node-a", "sess-2");
    });
    const img2 = await result.current.loadRemoteImage("diagram2.png");
    expect(img2?.src).toBe("blob:synth/2");

    act(() => {
      result.current.resetRemote();
    });
    expect(ws1.closeCalls.length).toBeGreaterThanOrEqual(1);
    expect(result.current.wsStatus).toBe("disconnected");
    expect(result.current.activeRemoteRef).toBeNull();
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:synth/2");

    // Re-establish connection on a fresh scope, allocate Blob URL #3, then unmount
    rerender({ client, connection: { ...conn, token: "pgt_synth_2" } });
    const ws2 = await connectInitialWs();
    act(() => {
      result.current.selectRemoteSession("node-a", "sess-3");
    });
    const img3 = await result.current.loadRemoteImage("diagram3.png");
    expect(img3?.src).toBe("blob:synth/3");

    unmount();
    expect(ws2.closeCalls.length).toBeGreaterThanOrEqual(1);
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:synth/3");
  });
});

// ============================================================================
// Suite 2: ADR 0007 DetailController and ApprovalDetail assembly (5 cases)
// ============================================================================

describe("Suite 2: ADR 0007 DetailController, ApprovalDetail, and event projections", () => {
  it("2.1 sends 0 detail pulls while collapsed, triggers RunningCardRefresh when expanded card tag changes, and aborts/releases single-flight slot on collapse or session switch", async () => {
    const { client } = makeMockClient();
    const { result } = renderUseC2CRemoteHarness({
      client,
      connection: { hubUrl: "https://hub.example.test", token: "pgt_synth", demoMode: false },
    });
    const ws = await connectInitialWs();

    act(() => {
      result.current.selectRemoteSession("node-a", "sess-1");
    });
    const initSub = ws.lastSentOfType("session.subscribe");
    act(() => {
      ws.simulateMessage({
        type: "session.snapshot",
        nodeId: "node-a",
        correlationId: initSub?.id,
        payload: makeCatalogSnapshot("node-a", "sess-1", {
          seq: 1,
          entries: makeDetailEntries(),
        }),
      });
    });

    // While collapsed, patches for thought / tool_call / local_shell send 0 detail requests
    act(() => {
      ws.simulateMessage({
        type: "session.delta",
        nodeId: "node-a",
        payload: {
          nodeId: "node-a",
          sessionId: "sess-1",
          seq: 2,
          ops: [
            {
              op: "thought_patch",
              entryId: "th_1",
              details: [{ kind: "thought", byteSize: 48, count: 1 }],
              detailTag: "tag_th_2",
            },
            {
              op: "tool_call_patch",
              entryId: "tc_1",
              toolCallId: "call_1",
              details: [{ kind: "tool_output", byteSize: 48, count: 1 }],
              detailTag: "tag_tc_2",
            },
            {
              op: "local_shell_patch",
              entryId: "sh_1",
              details: [{ kind: "shell_stdout", byteSize: 48, count: 1 }],
              detailTag: "tag_sh_2",
            },
          ],
        },
      });
    });
    expect(ws.sentOfType("session.entry.detail.get")).toHaveLength(0);

    // Expand tc_1 -> fetches initial detail
    act(() => {
      result.current.detailController?.expandEntryDetail("tc_1", "tag_tc_2");
    });
    const req1 = ws.lastSentOfType("session.entry.detail.get");
    expect(req1?.payload.target).toEqual({ kind: "entry", entryId: "tc_1", traceEntryId: null });
    act(() => {
      ws.simulateMessage({
        type: "session.entry.detail.result",
        nodeId: "node-a",
        correlationId: req1?.id,
        payload: makeTextDetailResult(
          "sess-1",
          { kind: "entry", entryId: "tc_1", traceEntryId: null },
          "tag_tc_2",
          "tool_output",
          "output-v2",
        ),
      });
    });
    await flushTimers(0);
    expect(result.current.detailController?.getEntryDetailState("tc_1")?.parts[0]?.text).toBe(
      "output-v2",
    );

    // Occupy the single-flight slot with sh_1 (UserDetailOrHistory=2), then enqueue BOTH
    // a running refresh on tc_1 (RunningCardRefresh=3) and an explicit expand on th_1 (priority 2)
    // to prove tc_1's delta refresh runs at RunningCardRefresh priority (after th_1).
    act(() => {
      result.current.detailController?.expandEntryDetail("sh_1", "tag_sh_2");
    });
    const reqSh1 = ws.lastSentOfType("session.entry.detail.get");
    expect(reqSh1?.payload.target).toEqual({ kind: "entry", entryId: "sh_1", traceEntryId: null });
    expect(result.current.hubSocket?.pageSchedulerStats.activeCount).toBe(1);

    act(() => {
      ws.simulateMessage({
        type: "session.delta",
        nodeId: "node-a",
        payload: {
          nodeId: "node-a",
          sessionId: "sess-1",
          seq: 3,
          ops: [
            {
              op: "tool_call_patch",
              entryId: "tc_1",
              toolCallId: "call_1",
              details: [{ kind: "tool_output", byteSize: 64, count: 1 }],
              detailTag: "tag_tc_3",
            },
          ],
        },
      });
      result.current.detailController?.expandEntryDetail("th_1", "tag_th_2");
    });
    // Still single-flight: only sh_1 is dispatched; th_1 and tc_1 are queued
    expect(ws.sentOfType("session.entry.detail.get")).toHaveLength(2);
    expect(result.current.hubSocket?.pageSchedulerStats.queuedCount).toBe(2);

    // Collapse sh_1 -> immediately aborts active request & releases single-flight slot so th_1 (priority 2) dispatches ahead of tc_1 (RunningCardRefresh = 3)
    act(() => {
      result.current.detailController?.collapseEntryDetail("sh_1");
    });
    const afterCollapse = ws.sentOfType("session.entry.detail.get");
    expect(afterCollapse).toHaveLength(3);
    const reqTh1 = afterCollapse[2];
    expect(reqTh1.payload.target).toEqual({ kind: "entry", entryId: "th_1", traceEntryId: null });

    // Complete th_1 -> queued tc_1 RunningCardRefresh dispatches next
    act(() => {
      ws.simulateMessage({
        type: "session.entry.detail.result",
        nodeId: "node-a",
        correlationId: reqTh1.id,
        payload: makeTextDetailResult(
          "sess-1",
          { kind: "entry", entryId: "th_1", traceEntryId: null },
          "tag_th_2",
          "thought",
          "thinking-v2",
        ),
      });
    });
    const afterTh1 = ws.sentOfType("session.entry.detail.get");
    expect(afterTh1).toHaveLength(4);
    expect(afterTh1[3].payload.target).toEqual({
      kind: "entry",
      entryId: "tc_1",
      traceEntryId: null,
    });

    // Switch session while tc_1 refresh is in-flight -> aborts & frees single-flight slot immediately for sess-2 subscribe
    act(() => {
      result.current.selectRemoteSession("node-a", "sess-2");
    });
    const sub2 = ws.lastSentOfType("session.subscribe");
    expect(sub2?.payload).toMatchObject({ sessionId: "sess-2", trigger: "manual" });
    expect(result.current.hubSocket?.pageSchedulerStats.activeRequestId).toBe(sub2?.id);
  });

  it("2.2 links WS disconnect to detailController.onDisconnected() and loading approvalDetails error, and resync snapshot triggers 0 auto detail pulls", async () => {
    const { client } = makeMockClient();
    const { result } = renderUseC2CRemoteHarness({
      client,
      connection: { hubUrl: "https://hub.example.test", token: "pgt_synth", demoMode: false },
    });
    const ws1 = await connectInitialWs();

    act(() => {
      result.current.selectRemoteSession("node-a", "sess-1");
    });
    const initSub = ws1.lastSentOfType("session.subscribe");
    act(() => {
      ws1.simulateMessage({
        type: "session.snapshot",
        nodeId: "node-a",
        correlationId: initSub?.id,
        payload: makeCatalogSnapshot("node-a", "sess-1", {
          seq: 1,
          entries: makeDetailEntries(),
          pendingApprovalIds: ["appr_big_1"],
        }),
      });
    });

    // Expand sh_1 and load initial body
    act(() => {
      result.current.detailController?.expandEntryDetail("sh_1", "tag_sh_1");
    });
    const reqSh = ws1.lastSentOfType("session.entry.detail.get");
    act(() => {
      ws1.simulateMessage({
        type: "session.entry.detail.result",
        nodeId: "node-a",
        correlationId: reqSh?.id,
        payload: makeTextDetailResult(
          "sess-1",
          { kind: "entry", entryId: "sh_1", traceEntryId: null },
          "tag_sh_1",
          "shell_stdout",
          "initial-stdout-body",
        ),
      });
    });
    await flushTimers(0);
    expect(result.current.detailController?.getEntryDetailState("sh_1")?.parts[0]?.text).toBe(
      "initial-stdout-body",
    );

    // Push oversized approval and start loadMoreApprovalDetail (leave in-flight)
    const bigAppr = makePermissionApproval("node-a", "sess-1", "appr_big_1", {
      inlineText: "chunk1",
      totalDetailBytes: 20,
      hasMoreDetail: true,
      nextDetailCursor: { partIndex: 0, partGeneration: "g_perm_1", byteOffset: 6 },
    });
    act(() => {
      ws1.simulateMessage({ type: "approval.requested", nodeId: "node-a", payload: bigAppr });
    });
    let loadMorePromise!: Promise<void>;
    act(() => {
      loadMorePromise = result.current.loadMoreApprovalDetail(bigAppr);
    });
    expect(result.current.approvalDetailsById.get("appr_big_1")?.isLoading).toBe(true);

    // Simulate WS disconnect -> loading approvalDetail gets error, detailController disarmed
    act(() => {
      ws1.simulateDrop();
    });
    await act(async () => {
      await loadMorePromise;
    });
    const apprSnap = result.current.approvalDetailsById.get("appr_big_1");
    expect(apprSnap?.isLoading).toBe(false);
    expect(apprSnap?.error).toBeTruthy();
    expect(apprSnap?.isTimedOut).toBe(false);

    // Reconnect after 2s backoff and receive snapshot with updated sh_1 detailTag
    await flushTimers(2000);
    const ws2 = FakeWebSocket.instances[FakeWebSocket.instances.length - 1];
    act(() => {
      ws2.simulateOpen();
    });
    const resub = ws2.lastSentOfType("session.subscribe");
    const updatedEntries = makeDetailEntries().map((e) =>
      e.id === "sh_1" && e.type === "local_shell" ? { ...e, detailTag: "tag_sh_resynced" } : e,
    );
    act(() => {
      ws2.simulateMessage({
        type: "session.snapshot",
        nodeId: "node-a",
        correlationId: resub?.id,
        payload: makeCatalogSnapshot("node-a", "sess-1", {
          seq: 5,
          entries: updatedEntries,
          pendingApprovalIds: ["appr_big_1"],
        }),
      });
    });

    // Preserved old body, marked stale/incomplete, and issued 0 automatic detail fetches on reconnect
    const shAfterResync = result.current.detailController?.getEntryDetailState("sh_1");
    expect(shAfterResync?.parts[0]?.text).toBe("initial-stdout-body");
    expect(shAfterResync?.isStale).toBe(true);
    expect(shAfterResync?.isIncomplete).toBe(true);
    expect(ws2.sentOfType("session.entry.detail.get")).toHaveLength(0);
  });

  it("2.3 handles loadMoreApprovalDetail pagination for permission & cross_session_dispatch, !hasMore && isIncomplete cursor=null fallback, and page_timeout", async () => {
    const { client } = makeMockClient();
    const { result } = renderUseC2CRemoteHarness({
      client,
      connection: { hubUrl: "https://hub.example.test", token: "pgt_synth", demoMode: false },
    });
    const ws = await connectInitialWs();

    act(() => {
      result.current.selectRemoteSession("node-a", "sess-1");
    });
    const initSub = ws.lastSentOfType("session.subscribe");
    act(() => {
      ws.simulateMessage({
        type: "session.snapshot",
        nodeId: "node-a",
        correlationId: initSub?.id,
        payload: makeCatalogSnapshot("node-a", "sess-1", { seq: 1 }),
      });
    });

    // Case A: Permission approval continuation page
    const permAppr = makePermissionApproval("node-a", "sess-1", "appr_perm_1", {
      inlineText: "hello ",
      totalDetailBytes: 11,
      hasMoreDetail: true,
      nextDetailCursor: { partIndex: 0, partGeneration: "g_perm_1", byteOffset: 6 },
    });
    const permPromise = act(async () => {
      await result.current.loadMoreApprovalDetail(permAppr);
    });
    const permReq = ws.lastSentOfType("session.entry.detail.get");
    expect(permReq?.payload.target).toEqual({ kind: "approval", approvalId: "appr_perm_1" });
    expect(permReq?.payload.cursor).toEqual({
      partIndex: 0,
      partGeneration: "g_perm_1",
      byteOffset: 6,
    });
    act(() => {
      ws.simulateMessage({
        type: "session.entry.detail.result",
        nodeId: "node-a",
        correlationId: permReq?.id,
        payload: makeTextDetailResult(
          "sess-1",
          { kind: "approval", approvalId: "appr_perm_1" },
          "tag_perm_1",
          "tool_input",
          "world",
          {
            partGeneration: "g_perm_1",
            offsetBytes: 6,
            totalBytes: 11,
            isComplete: true,
            hasMore: false,
            nextCursor: null,
          },
        ),
      });
    });
    await permPromise;
    const permState = result.current.approvalDetailsById.get("appr_perm_1");
    expect(permState?.parts[0]?.text).toBe("hello world");
    expect(permState?.hasMore).toBe(false);
    expect(permState?.isIncomplete).toBe(false);

    // Case B: cross_session_dispatch continuation + !hasMore && isIncomplete fallback to cursor=null
    const dispAppr = makeDispatchApproval("node-a", "sess-1", "appr_disp_1", "alpha-", 10);
    let dispP1!: Promise<void>;
    act(() => {
      dispP1 = result.current.loadMoreApprovalDetail(dispAppr);
    });
    const dispReq1 = ws.lastSentOfType("session.entry.detail.get");
    expect(dispReq1?.payload.cursor).toEqual({
      partIndex: 0,
      partGeneration: "g_disp_1",
      byteOffset: 6,
    });
    // Return a gapped/truncated tail with hasMore=false so tracker enters !hasMore && isIncomplete
    act(() => {
      ws.simulateMessage({
        type: "session.entry.detail.result",
        nodeId: "node-a",
        correlationId: dispReq1?.id,
        payload: makeTextDetailResult(
          "sess-1",
          { kind: "approval", approvalId: "appr_disp_1" },
          "tag_disp_1",
          "tool_input",
          "be",
          {
            partGeneration: "g_disp_1",
            offsetBytes: 6,
            totalBytes: 10,
            isComplete: false,
            hasMore: false,
            nextCursor: null,
          },
        ),
      });
    });
    await act(async () => {
      await dispP1;
    });
    const midDisp = result.current.approvalDetailsById.get("appr_disp_1");
    expect(midDisp?.hasMore).toBe(false);
    expect(midDisp?.isIncomplete).toBe(true);

    // Second call must fall back to cursor=null and reload cleanly
    let dispP2!: Promise<void>;
    act(() => {
      dispP2 = result.current.loadMoreApprovalDetail(dispAppr);
    });
    const dispReq2 = ws.lastSentOfType("session.entry.detail.get");
    expect(dispReq2?.payload.cursor).toBeNull();
    act(() => {
      ws.simulateMessage({
        type: "session.entry.detail.result",
        nodeId: "node-a",
        correlationId: dispReq2?.id,
        payload: makeTextDetailResult(
          "sess-1",
          { kind: "approval", approvalId: "appr_disp_1" },
          "tag_disp_2",
          "tool_input",
          "alpha-beta",
          {
            partGeneration: "g_disp_2",
            offsetBytes: 0,
            totalBytes: 10,
            isComplete: true,
            hasMore: false,
            nextCursor: null,
            resetToStart: true,
          },
        ),
      });
    });
    await act(async () => {
      await dispP2;
    });
    const finalDisp = result.current.approvalDetailsById.get("appr_disp_1");
    expect(finalDisp?.promptText).toBe("alpha-beta");
    expect(finalDisp?.isIncomplete).toBe(false);

    // Case C: Timeout sets isTimedOut=true
    const timeoutAppr = makePermissionApproval("node-a", "sess-1", "appr_timeout_1", {
      inlineText: "part",
      totalDetailBytes: 20,
      hasMoreDetail: true,
      nextDetailCursor: { partIndex: 0, partGeneration: "g_perm_1", byteOffset: 4 },
    });
    let timeoutP!: Promise<void>;
    act(() => {
      timeoutP = result.current.loadMoreApprovalDetail(timeoutAppr);
    });
    await flushTimers(HUB_PAGE_PER_PAGE_DEADLINE_MS);
    await act(async () => {
      await timeoutP;
    });
    const timeoutState = result.current.approvalDetailsById.get("appr_timeout_1");
    expect(timeoutState?.isLoading).toBe(false);
    expect(timeoutState?.isTimedOut).toBe(true);
    expect(timeoutState?.error).toContain("timed out");
  });

  it("2.4 tracks multi-approval lifecycle, only resumes running after last approval resolves, and releases decidingApprovalIds on send failure", async () => {
    const { client } = makeMockClient();
    const { result, onError } = renderUseC2CRemoteHarness({
      client,
      connection: { hubUrl: "https://hub.example.test", token: "pgt_synth", demoMode: false },
    });
    const ws = await connectInitialWs();

    act(() => {
      result.current.selectRemoteSession("node-a", "sess-1");
    });
    const initSub = ws.lastSentOfType("session.subscribe");
    act(() => {
      ws.simulateMessage({
        type: "session.snapshot",
        nodeId: "node-a",
        correlationId: initSub?.id,
        payload: makeCatalogSnapshot("node-a", "sess-1", { seq: 1 }),
      });
    });

    const appr1 = makePermissionApproval("node-a", "sess-1", "appr_1");
    const appr2 = makePermissionApproval("node-a", "sess-1", "appr_2");
    act(() => {
      ws.simulateMessage({ type: "approval.requested", nodeId: "node-a", payload: appr1 });
      ws.simulateMessage({ type: "approval.requested", nodeId: "node-a", payload: appr2 });
    });
    expect(result.current.activeRemoteSession?.pendingApprovals).toHaveLength(2);
    expect(result.current.activeRemoteSession?.header.status).toBe("needs_permission");

    // Decide appr_1 -> tracked in decidingApprovalIds and sent over wire
    act(() => {
      result.current.decideApproval(appr1, { kind: "permission_selected", optionId: "opt_allow" });
    });
    expect(result.current.decidingApprovalIds.has("appr_1")).toBe(true);
    expect(ws.lastSentOfType("approval.decide")?.payload).toMatchObject({
      approvalId: "appr_1",
      sessionId: "sess-1",
    });

    // Resolve appr_1 while appr_2 is still pending -> stays needs_permission
    act(() => {
      ws.simulateMessage({
        type: "approval.resolved",
        nodeId: "node-a",
        payload: { approvalId: "appr_1", nodeId: "node-a", sessionId: "sess-1" },
      });
    });
    expect(result.current.decidingApprovalIds.has("appr_1")).toBe(false);
    expect(result.current.activeRemoteSession?.pendingApprovals).toHaveLength(1);
    expect(result.current.activeRemoteSession?.header.status).toBe("needs_permission");
    expect(
      result.current.nodes.find((n) => n.nodeId === "node-a")?.sessions?.find((s) => s.id === "sess-1")
        ?.status,
    ).toBe("needs_permission");

    // Resolve appr_2 (last pending) -> transitions session & node header back to running
    act(() => {
      ws.simulateMessage({
        type: "approval.resolved",
        nodeId: "node-a",
        payload: { approvalId: "appr_2", nodeId: "node-a", sessionId: "sess-1" },
      });
    });
    expect(result.current.activeRemoteSession?.pendingApprovals).toHaveLength(0);
    expect(result.current.activeRemoteSession?.header.status).toBe("running");
    expect(
      result.current.nodes.find((n) => n.nodeId === "node-a")?.sessions?.find((s) => s.id === "sess-1")
        ?.status,
    ).toBe("running");

    // Disconnected send exception reclaims decidingApprovalIds and surfaces onError
    const appr3 = makePermissionApproval("node-a", "sess-1", "appr_3");
    act(() => {
      ws.simulateMessage({ type: "approval.requested", nodeId: "node-a", payload: appr3 });
      ws.simulateDrop();
    });
    act(() => {
      result.current.decideApproval(appr3, { kind: "permission_selected", optionId: "opt_allow" });
    });
    expect(result.current.decidingApprovalIds.has("appr_3")).toBe(false);
    expect(onError).toHaveBeenCalledWith("WebSocket is not connected");
  });

  it("2.5 resolves onChildCompleted across all 4 target-resolution tiers and projects onBranchDisposed", async () => {
    const { client } = makeMockClient();
    const { result } = renderUseC2CRemoteHarness({
      client,
      connection: { hubUrl: "https://hub.example.test", token: "pgt_synth", demoMode: false },
      initialNodes: [
        { nodeId: "node-a", name: "Node A", online: true, sessions: [] },
        { nodeId: "node-b", name: "Node B", online: true, sessions: [] },
        { nodeId: "node-c", name: "Node C", online: true, sessions: [] },
      ],
    });
    const ws = await connectInitialWs();

    // Seed 4 cached sessions across nodes via snapshots
    act(() => {
      ws.simulateMessage({
        type: "session.snapshot",
        nodeId: "node-a",
        payload: makeCatalogSnapshot("node-a", "sess-parent", {
          seq: 1,
          sideBranches: [
            {
              branchId: "br-live",
              anchorEntryId: "u_1",
              agentProfileId: "codex",
              status: "active",
              mainlineEpoch: 0,
              createdAt: "2026-01-01T00:00:00.000Z",
              turnStatus: "running",
            },
          ],
          branchHandles: [
            {
              branchId: "br-live",
              agentProfileId: "codex",
              mainlineEpoch: 0,
              acpSessionId: "acp_br_live",
              syncedEntryCount: 1,
              status: "active",
            },
          ],
        }),
      });
      ws.simulateMessage({
        type: "session.snapshot",
        nodeId: "node-b",
        payload: makeCatalogSnapshot("node-b", "sess-parent", { seq: 1 }),
      });
      ws.simulateMessage({
        type: "session.snapshot",
        nodeId: "node-c",
        payload: makeCatalogSnapshot("node-c", "sess-only-c", { seq: 1 }),
      });
      ws.simulateMessage({
        type: "session.snapshot",
        nodeId: "node-a",
        payload: makeCatalogSnapshot("node-a", "sess-other", { seq: 1 }),
      });
    });
    act(() => {
      result.current.selectRemoteSession("node-a", "sess-parent");
    });

    // Tier 1: explicit parentNodeId overrides active session with same sessionId
    act(() => {
      ws.simulateMessage({
        type: "orchestration.child_completed",
        nodeId: "node-a",
        payload: {
          parentNodeId: "node-b",
          parentSessionId: "sess-parent",
          childSessionId: "child_tier1",
          sourceNodeId: "node-a",
          status: "completed",
          summary: "tier 1 explicit node",
          completedAt: "2026-01-01T00:01:00.000Z",
        },
      });
    });

    // Tier 2: no parentNodeId, matches active session (node-a::sess-parent) even when sourceNodeId is node-b
    act(() => {
      ws.simulateMessage({
        type: "orchestration.child_completed",
        nodeId: "node-b",
        payload: {
          parentSessionId: "sess-parent",
          childSessionId: "child_tier2",
          sourceNodeId: "node-b",
          status: "completed",
          summary: "tier 2 active match",
          completedAt: "2026-01-01T00:02:00.000Z",
        },
      });
    });

    // Switch active to sess-other so Tier 3 & Tier 4 fire cleanly
    act(() => {
      result.current.selectRemoteSession("node-a", "sess-other");
    });

    // Tier 3: no parentNodeId, not active -> matches sourceNodeId (node-b::sess-parent)
    act(() => {
      ws.simulateMessage({
        type: "orchestration.child_completed",
        nodeId: "node-b",
        payload: {
          parentSessionId: "sess-parent",
          childSessionId: "child_tier3",
          sourceNodeId: "node-b",
          status: "completed",
          summary: "tier 3 sourceNodeId match",
          completedAt: "2026-01-01T00:03:00.000Z",
        },
      });
    });

    // Tier 4: no parentNodeId, not active, sourceNodeId miss -> fallback scan by sessionId (node-c::sess-only-c)
    act(() => {
      ws.simulateMessage({
        type: "orchestration.child_completed",
        nodeId: "node-z",
        payload: {
          parentSessionId: "sess-only-c",
          childSessionId: "child_tier4",
          sourceNodeId: "node-z",
          status: "failed",
          summary: "tier 4 fallback scan",
          completedAt: "2026-01-01T00:04:00.000Z",
        },
      });
    });

    // Project onBranchDisposed onto node-a::sess-parent
    act(() => {
      ws.simulateMessage({
        type: "session.branch.disposed",
        nodeId: "node-a",
        payload: {
          nodeId: "node-a",
          sessionId: "sess-parent",
          branchId: "br-live",
          agentProfileId: "codex",
          reason: "user_disposed",
          closedUpstream: true,
        },
      });
    });

    // Verify projections by selecting each target session
    act(() => {
      result.current.selectRemoteSession("node-a", "sess-parent");
    });
    expect(
      result.current.activeRemoteSession?.transientChildCompletions?.map((e) => e.childSessionId),
    ).toEqual(["child_tier2"]);
    expect(result.current.activeRemoteSession?.branchHandles?.[0]?.status).toBe("disposed");
    expect(result.current.activeRemoteSession?.sideBranches?.[0]?.turnStatus).toBe("idle");

    act(() => {
      result.current.selectRemoteSession("node-b", "sess-parent");
    });
    expect(
      result.current.activeRemoteSession?.transientChildCompletions?.map((e) => e.childSessionId),
    ).toEqual(["child_tier1", "child_tier3"]);

    act(() => {
      result.current.selectRemoteSession("node-c", "sess-only-c");
    });
    expect(
      result.current.activeRemoteSession?.transientChildCompletions?.map((e) => e.childSessionId),
    ).toEqual(["child_tier4"]);
  });
});

// ============================================================================
// Suite 3: Caching, file preview races, pagination, and optimistic rollback (6 cases)
// ============================================================================

describe("Suite 3: Caching, file preview races, pagination, and optimistic rollback", () => {
  it("3.1 drops stale slow-A openRemoteFile response after fast-B, blocks in-flight response on closeRemoteFile, and clears both caches on refreshRemoteFile", async () => {
    let urlSeq = 0;
    Object.defineProperty(URL, "createObjectURL", {
      configurable: true,
      writable: true,
      value: vi.fn(() => `blob:synth/file_${++urlSeq}`),
    });
    Object.defineProperty(URL, "revokeObjectURL", {
      configurable: true,
      writable: true,
      value: vi.fn(),
    });

    const { client, fetchNodeRawFile } = makeMockClient();
    const { result } = renderUseC2CRemoteHarness({
      client,
      connection: { hubUrl: "https://hub.example.test", token: "pgt_synth", demoMode: false },
    });
    const ws = await connectInitialWs();

    act(() => {
      result.current.selectRemoteSession("node-a", "sess-1");
    });
    const initSub = ws.lastSentOfType("session.subscribe");
    act(() => {
      ws.simulateMessage({
        type: "session.snapshot",
        nodeId: "node-a",
        correlationId: initSub?.id,
        payload: makeCatalogSnapshot("node-a", "sess-1", { seq: 1 }),
      });
    });

    // Fire slow-A then fast-B
    let pA!: Promise<void>;
    let pB!: Promise<void>;
    act(() => {
      pA = result.current.openRemoteFile("slow-a.ts");
      pB = result.current.openRemoteFile("fast-b.ts");
    });
    const readReqs = ws.sentOfType("node.file.read");
    expect(readReqs).toHaveLength(2);
    const reqA = readReqs[0];
    const reqB = readReqs[1];

    // Resolve fast-B first
    const fileB: RemoteFileReadResult = {
      path: "fast-b.ts",
      resolvedPath: "/workspace/demo-app/fast-b.ts",
      exists: true,
      isBinary: false,
      text: "export const b = 2;",
    };
    act(() => {
      ws.simulateMessage({ type: "ack", correlationId: reqB.id, payload: { ok: true, file: fileB } });
    });
    await act(async () => {
      await pB;
    });
    expect(result.current.previewFile?.path).toBe("fast-b.ts");
    expect(result.current.previewLoading).toBe(false);

    // Late slow-A arrives -> dropped by previewReqSeq
    const fileA: RemoteFileReadResult = {
      path: "slow-a.ts",
      resolvedPath: "/workspace/demo-app/slow-a.ts",
      exists: true,
      isBinary: false,
      text: "export const a = 1;",
    };
    act(() => {
      ws.simulateMessage({ type: "ack", correlationId: reqA.id, payload: { ok: true, file: fileA } });
    });
    await act(async () => {
      await pA;
    });
    expect(result.current.previewFile?.path).toBe("fast-b.ts");

    // In-flight openRemoteFile intercepted by closeRemoteFile
    let pC!: Promise<void>;
    act(() => {
      pC = result.current.openRemoteFile("in-flight.ts");
    });
    const reqC = ws.lastSentOfType("node.file.read")!;
    act(() => {
      result.current.closeRemoteFile();
    });
    expect(result.current.previewRequest).toBeNull();
    expect(result.current.previewFile).toBeNull();
    expect(result.current.previewLoading).toBe(false);
    act(() => {
      ws.simulateMessage({
        type: "ack",
        correlationId: reqC.id,
        payload: {
          ok: true,
          file: {
            path: "in-flight.ts",
            resolvedPath: "/workspace/demo-app/in-flight.ts",
            exists: true,
            isBinary: false,
            text: "late body",
          },
        },
      });
    });
    await act(async () => {
      await pC;
    });
    expect(result.current.previewFile).toBeNull();

    // Populate BOTH blob cache (via deferred loadRemoteImage) and asset cache (via openRemoteFile image)
    const imgDeferred = createDeferred<{
      blob: Blob;
      contentType: string;
      etag: string;
    }>();
    fetchNodeRawFile.mockImplementationOnce(() => imgDeferred.promise);
    const pBlobImg = result.current.loadRemoteImage("plot.png");
    const pBlobImgDedup = result.current.loadRemoteImage("plot.png");
    expect(fetchNodeRawFile).toHaveBeenCalledTimes(1);
    imgDeferred.resolve({
      blob: new Blob([new Uint8Array([137, 80, 78, 71])], { type: "image/png" }),
      contentType: "image/png",
      etag: '"etag_plot_1"',
    });
    const [blobImg, blobImg2] = await Promise.all([pBlobImg, pBlobImgDedup]);
    expect(blobImg?.src).toBe("blob:synth/file_1");
    expect(blobImg2?.src).toBe("blob:synth/file_1");

    let pImgOpen!: Promise<void>;
    act(() => {
      pImgOpen = result.current.openRemoteFile("plot.png");
    });
    const reqImg1 = ws.lastSentOfType("node.file.read")!;
    act(() => {
      ws.simulateMessage({
        type: "ack",
        correlationId: reqImg1.id,
        payload: {
          ok: true,
          file: {
            path: "plot.png",
            resolvedPath: "/workspace/demo-app/plot.png",
            exists: true,
            isBinary: true,
            mimeType: "image/png",
            base64Bytes: "iVBORw0KGgo=",
          },
        },
      });
    });
    await act(async () => {
      await pImgOpen;
    });

    // refreshRemoteFile clears both blobImageCacheRef and assetCacheRef, and re-issues node.file.read
    const readCountBeforeRefresh = ws.sentOfType("node.file.read").length;
    let pRefresh!: Promise<void>;
    act(() => {
      pRefresh = result.current.refreshRemoteFile();
    });
    expect(result.current.getCachedRemoteImage("plot.png")).toBeUndefined();
    expect(ws.sentOfType("node.file.read").length).toBe(readCountBeforeRefresh + 1);
    const reqRefresh = ws.lastSentOfType("node.file.read")!;
    act(() => {
      ws.simulateMessage({
        type: "ack",
        correlationId: reqRefresh.id,
        payload: {
          ok: true,
          file: {
            path: "plot.png",
            resolvedPath: "/workspace/demo-app/plot.png",
            exists: true,
            isBinary: true,
            mimeType: "image/png",
            base64Bytes: "AAAA",
          },
        },
      });
    });
    await act(async () => {
      await pRefresh;
    });
    expect(result.current.getCachedRemoteImage("plot.png")?.src).toBe("data:image/png;base64,AAAA");
  });

  it("3.2 backfills assetCacheRef from uploaded user_prompt delta and clears negative/skills caches while preserving positive cache on WS reconnect", async () => {
    const { client } = makeMockClient();
    const { result } = renderUseC2CRemoteHarness({
      client,
      connection: { hubUrl: "https://hub.example.test", token: "pgt_synth", demoMode: false },
    });
    const ws1 = await connectInitialWs();

    act(() => {
      result.current.selectRemoteSession("node-a", "sess-1");
    });
    const initSub = ws1.lastSentOfType("session.subscribe");
    act(() => {
      ws1.simulateMessage({
        type: "session.snapshot",
        nodeId: "node-a",
        correlationId: initSub?.id,
        payload: makeCatalogSnapshot("node-a", "sess-1", { seq: 1 }),
      });
    });

    // Send prompt with uploaded image preview (without path yet) so pendingSentImagesRef records it
    await act(async () => {
      await result.current.sendRemotePrompt("Check screenshot", {
        attachments: [
          {
            id: "att_img_1",
            kind: "image",
            displayName: "capture.png",
            previewUrl: "data:image/png;base64,UPLOAD_PREVIEW",
            byteSize: 128,
          },
        ],
      });
    });

    // Echo user_prompt delta containing staged remote path -> backfills assetCacheRef
    const promptText = "Check screenshot";
    act(() => {
      ws1.simulateMessage({
        type: "session.delta",
        nodeId: "node-a",
        payload: {
          nodeId: "node-a",
          sessionId: "sess-1",
          seq: 2,
          ops: [
            {
              op: "entry_append",
              entry: {
                type: "user_prompt",
                id: "u_img_1",
                seq: 2,
                timestamp: "2026-01-01T00:00:05.000Z",
                text: promptText,
                textSlice: {
                  offsetBytes: 0,
                  lengthBytes: utf8ByteLength(promptText),
                  totalBytes: utf8ByteLength(promptText),
                  isComplete: true,
                },
                attachments: [
                  {
                    kind: "image",
                    displayName: "capture.png",
                    path: "/tmp/staged/capture.png",
                  },
                ],
              },
            },
          ],
        },
      });
    });
    expect(result.current.getCachedRemoteImage("/tmp/staged/capture.png")).toMatchObject({
      exists: true,
      src: "data:image/png;base64,UPLOAD_PREVIEW",
    });

    // Seed a negative image cache entry via openRemoteFile(missing.png)
    let pMiss!: Promise<void>;
    act(() => {
      pMiss = result.current.openRemoteFile("missing.png");
    });
    const reqMiss = ws1.lastSentOfType("node.file.read")!;
    act(() => {
      ws1.simulateMessage({
        type: "ack",
        correlationId: reqMiss.id,
        payload: {
          ok: true,
          file: {
            path: "missing.png",
            resolvedPath: "/workspace/demo-app/missing.png",
            exists: false,
            isBinary: true,
            error: "not found",
          },
        },
      });
    });
    await act(async () => {
      await pMiss;
    });
    expect(result.current.getCachedRemoteImage("missing.png")?.exists).toBe(false);

    // Populate skillsCache for node-a
    const pSkills = result.current.fetchNodeSkills("node-a", "/workspace/demo-app", "codex");
    const reqSkills = ws1.lastSentOfType("node.skills.list")!;
    act(() => {
      ws1.simulateMessage({
        type: "ack",
        correlationId: reqSkills.id,
        payload: { ok: true, skills: [{ slug: "sk-1", name: "Skill 1" }], commands: [] },
      });
    });
    await act(async () => {
      await pSkills;
    });

    // Drop & reconnect WS -> clears negative image cache & skillsCache, preserves positive cache
    act(() => {
      ws1.simulateDrop();
    });
    await flushTimers(2000);
    const ws2 = FakeWebSocket.instances[FakeWebSocket.instances.length - 1];
    act(() => {
      ws2.simulateOpen();
    });

    expect(result.current.getCachedRemoteImage("missing.png")).toBeUndefined();
    expect(result.current.getCachedRemoteImage("/tmp/staged/capture.png")?.exists).toBe(true);
    // skillsCache cleared -> automatic effect or explicit fetchNodeSkills issues fresh node.skills.list on ws2
    expect(ws2.sentOfType("node.skills.list").length).toBeGreaterThanOrEqual(1);
  });

  it("3.3 enforces loadOlderRemoteEntries re-entry lock, prepends older pages, recovers from errors, and deduplicates loadMoreNodeSessions while reclaiming loadingMoreNodeIds", async () => {
    const { client } = makeMockClient();
    const { result, onError } = renderUseC2CRemoteHarness({
      client,
      connection: { hubUrl: "https://hub.example.test", token: "pgt_synth", demoMode: false },
      initialNodes: [
        {
          nodeId: "node-a",
          name: "Node Alpha",
          online: true,
          hasMoreSessions: true,
          sessions: [{ id: "sess-1", nodeId: "node-a", title: "Session 1", status: "idle" }],
        },
      ],
    });
    const ws = await connectInitialWs();

    act(() => {
      result.current.selectRemoteSession("node-a", "sess-1");
    });
    const initSub = ws.lastSentOfType("session.subscribe");
    act(() => {
      ws.simulateMessage({
        type: "session.snapshot",
        nodeId: "node-a",
        correlationId: initSub?.id,
        payload: makeCatalogSnapshot("node-a", "sess-1", {
          seq: 11,
          entries: [
            makeUserPromptEntry("u_10", 10, "msg 10"),
            makeUserPromptEntry("u_11", 11, "msg 11"),
          ],
          totalEntryCount: 4,
          hasMoreBefore: true,
          nextBeforeCursor: { entrySeq: 10, textEndByte: null },
        }),
      });
    });

    // Trigger loadOlderRemoteEntries twice concurrently -> single RPC due to re-entry lock
    let pOlder1!: Promise<void>;
    let pOlderDup!: Promise<void>;
    act(() => {
      pOlder1 = result.current.loadOlderRemoteEntries();
    });
    act(() => {
      pOlderDup = result.current.loadOlderRemoteEntries();
    });
    expect(ws.sentOfType("session.entries.page")).toHaveLength(1);
    const pageReq1 = ws.lastSentOfType("session.entries.page")!;

    act(() => {
      ws.simulateMessage({
        type: "session.entries.page.result",
        nodeId: "node-a",
        correlationId: pageReq1.id,
        payload: {
          sessionId: "sess-1",
          entries: [
            makeUserPromptEntry("u_8", 8, "msg 8"),
            makeUserPromptEntry("u_9", 9, "msg 9"),
          ],
          totalEntryCount: 4,
          hasMoreBefore: true,
          nextBeforeCursor: { entrySeq: 8, textEndByte: null },
        },
      });
    });
    await act(async () => {
      await Promise.all([pOlder1, pOlderDup]);
    });
    expect(result.current.activeRemoteSession?.entries.map((e) => e.id)).toEqual([
      "u_8",
      "u_9",
      "u_10",
      "u_11",
    ]);
    expect(result.current.activeRemoteSession?.loadingMoreBefore).toBe(false);

    // Next older page fails -> recovers loadingMoreBefore=false, records loadMoreError, allows retry
    let pOlderErr!: Promise<void>;
    act(() => {
      pOlderErr = result.current.loadOlderRemoteEntries();
    });
    const pageReq2 = ws.lastSentOfType("session.entries.page")!;
    act(() => {
      ws.simulateMessage({
        type: "error",
        correlationId: pageReq2.id,
        payload: { code: "page_failed", message: "history unavailable" },
      });
    });
    await act(async () => {
      await pOlderErr;
    });
    expect(result.current.activeRemoteSession?.loadingMoreBefore).toBe(false);
    expect(result.current.activeRemoteSession?.loadMoreError).toBe("history unavailable");
    expect(onError).toHaveBeenCalledWith("history unavailable");

    // Retry after error succeeds
    let pOlderRetry!: Promise<void>;
    act(() => {
      pOlderRetry = result.current.loadOlderRemoteEntries();
    });
    const pageReq3 = ws.lastSentOfType("session.entries.page")!;
    act(() => {
      ws.simulateMessage({
        type: "session.entries.page.result",
        nodeId: "node-a",
        correlationId: pageReq3.id,
        payload: {
          sessionId: "sess-1",
          entries: [makeUserPromptEntry("u_7", 7, "msg 7")],
          totalEntryCount: 5,
          hasMoreBefore: false,
          nextBeforeCursor: null,
        },
      });
    });
    await act(async () => {
      await pOlderRetry;
    });
    expect(result.current.activeRemoteSession?.entries[0]?.id).toBe("u_7");
    expect(result.current.activeRemoteSession?.loadMoreError).toBeNull();

    // loadMoreNodeSessions deduplicates existing sessions and reclaims loadingMoreNodeIds
    let pMoreSess!: Promise<void>;
    act(() => {
      pMoreSess = result.current.loadMoreNodeSessions("node-a");
    });
    expect(result.current.loadingMoreNodeIds.has("node-a")).toBe(true);
    const listReq = ws.lastSentOfType("node.sessions.list")!;
    act(() => {
      ws.simulateMessage({
        type: "ack",
        correlationId: listReq.id,
        payload: {
          ok: true,
          sessions: [
            { id: "sess-1", nodeId: "node-a", title: "Duplicate Session 1", status: "idle" },
            { id: "sess-2", nodeId: "node-a", title: "Session 2", status: "idle" },
          ],
          totalCount: 3,
          offset: 1,
          limit: 40,
          hasMore: true,
        },
      });
    });
    await act(async () => {
      await pMoreSess;
    });
    expect(result.current.loadingMoreNodeIds.has("node-a")).toBe(false);
    const nodeA = result.current.nodes.find((n) => n.nodeId === "node-a");
    expect(nodeA?.sessions?.map((s) => s.id)).toEqual(["sess-1", "sess-2"]);

    // Error on subsequent loadMoreNodeSessions still reclaims loadingMoreNodeIds
    let pMoreErr!: Promise<void>;
    act(() => {
      pMoreErr = result.current.loadMoreNodeSessions("node-a");
    });
    expect(result.current.loadingMoreNodeIds.has("node-a")).toBe(true);
    const listReq2 = ws.lastSentOfType("node.sessions.list")!;
    act(() => {
      ws.simulateMessage({
        type: "error",
        correlationId: listReq2.id,
        payload: { code: "list_failed", message: "cannot list sessions" },
      });
    });
    await act(async () => {
      await pMoreErr;
    });
    expect(result.current.loadingMoreNodeIds.has("node-a")).toBe(false);
    expect(onError).toHaveBeenCalledWith("cannot list sessions");
  });

  it("3.4 maps BYPASS_PERMISSIONS_MODE_ID to mode in setRemoteConfig, guards busy switchRemoteProvider, and restores the optimistically changed field on failure", async () => {
    const { client } = makeMockClient();
    const { result, onError } = renderUseC2CRemoteHarness({
      client,
      connection: { hubUrl: "https://hub.example.test", token: "pgt_synth", demoMode: false },
      initialNodes: [
        {
          nodeId: "node-a",
          name: "Node Alpha",
          online: true,
          agents: [
            { id: "codex", name: "Codex", installed: true },
            { id: "antigravity", name: "Antigravity", installed: true },
          ],
          sessions: [],
        },
      ],
    });
    const ws = await connectInitialWs();

    act(() => {
      result.current.selectRemoteSession("node-a", "sess-1");
    });
    const initSub = ws.lastSentOfType("session.subscribe");
    act(() => {
      ws.simulateMessage({
        type: "session.snapshot",
        nodeId: "node-a",
        correlationId: initSub?.id,
        payload: makeCatalogSnapshot("node-a", "sess-1", { seq: 1 }),
      });
    });

    // setRemoteConfig with BYPASS_PERMISSIONS_MODE_ID maps wire configId -> "mode" and restores the optimistically changed field on failure
    let pBypass!: Promise<void>;
    act(() => {
      pBypass = result.current.setRemoteConfig("approval_policy", BYPASS_PERMISSIONS_MODE_ID);
    });
    expect(result.current.activeRemoteSession?.header.currentModeId).toBe(
      BYPASS_PERMISSIONS_MODE_ID,
    );
    const cfgReq1 = ws.lastSentOfType("session.config.set")!;
    expect(cfgReq1.payload).toMatchObject({
      configId: "mode",
      value: BYPASS_PERMISSIONS_MODE_ID,
    });
    act(() => {
      ws.simulateMessage({
        type: "ack",
        correlationId: cfgReq1.id,
        payload: { ok: false, code: "forbidden", detail: "bypass denied" },
      });
    });
    await act(async () => {
      await pBypass;
    });
    // Verify the optimistically changed field is restored without locking full-object snapshot equality
    expect(result.current.activeRemoteSession?.header.currentModeId).toBe("default");
    expect(result.current.updatingConfigId).toBeNull();
    expect(onError).toHaveBeenCalledWith("bypass denied");

    // Busy state blocks switchRemoteProvider completely (0 RPCs)
    act(() => {
      ws.simulateMessage({
        type: "session.delta",
        nodeId: "node-a",
        payload: {
          nodeId: "node-a",
          sessionId: "sess-1",
          seq: 2,
          ops: [{ op: "status_update", status: "running", activityState: "working" }],
        },
      });
    });
    expect(result.current.isRemoteBusy).toBe(true);
    await act(async () => {
      await result.current.switchRemoteProvider("antigravity");
    });
    expect(ws.sentOfType("session.switch_provider")).toHaveLength(0);

    // Return to idle -> switchRemoteProvider optimistically updates agentId and restores the optimistically changed field on failure
    act(() => {
      ws.simulateMessage({
        type: "session.delta",
        nodeId: "node-a",
        payload: {
          nodeId: "node-a",
          sessionId: "sess-1",
          seq: 3,
          ops: [{ op: "status_update", status: "idle", activityState: "idle" }],
        },
      });
    });
    let pSwitch!: Promise<void>;
    act(() => {
      pSwitch = result.current.switchRemoteProvider("antigravity");
    });
    expect(result.current.switchingProvider).toBe(true);
    expect(result.current.activeRemoteSession?.header.agentId).toBe("antigravity");
    const swReq = ws.lastSentOfType("session.switch_provider")!;
    act(() => {
      ws.simulateMessage({
        type: "error",
        correlationId: swReq.id,
        payload: { code: "switch_failed", message: "provider unavailable" },
      });
    });
    await act(async () => {
      await pSwitch;
    });
    // Verify the optimistically changed agentId field is restored without locking full-object snapshot equality
    expect(result.current.activeRemoteSession?.header.agentId).toBe("codex");
    expect(result.current.switchingProvider).toBe(false);
    expect(onError).toHaveBeenCalledWith("provider unavailable");
  });

  it("3.5 defaults busy sendRemotePrompt to enqueue, promotes awaiting_tool_boundary steer to forceInterrupt, and guards node.skills.list cache across session switches", async () => {
    const { client } = makeMockClient();
    const { result } = renderUseC2CRemoteHarness({
      client,
      connection: { hubUrl: "https://hub.example.test", token: "pgt_synth", demoMode: false },
    });
    const ws = await connectInitialWs();

    // Select sess-1 (workspace /ws-1, agent codex) -> starts automatic node.skills.list #1
    act(() => {
      result.current.selectRemoteSession("node-a", "sess-1");
    });
    const sub1 = ws.lastSentOfType("session.subscribe");
    act(() => {
      ws.simulateMessage({
        type: "session.snapshot",
        nodeId: "node-a",
        correlationId: sub1?.id,
        payload: makeCatalogSnapshot("node-a", "sess-1", {
          seq: 1,
          header: {
            id: "sess-1",
            nodeId: "node-a",
            title: "S1",
            status: "running",
            workspacePath: "/ws-1",
            agentId: "codex",
          },
        }),
      });
    });
    const skillsReq1 = ws.lastSentOfType("node.skills.list")!;
    expect(skillsReq1.payload).toMatchObject({ workspacePath: "/ws-1", agentId: "codex" });

    // Busy session sendRemotePrompt defaults to dispatchMode: "enqueue"
    await act(async () => {
      await result.current.sendRemotePrompt("Queued follow-up");
    });
    const prompt1 = ws.lastSentOfType("prompt.send")!;
    expect(prompt1.payload.dispatchMode).toBe("enqueue");
    expect(prompt1.payload.forceInterrupt).toBeUndefined();

    // Transition steerPhase -> awaiting_tool_boundary; steer dispatch upgrades to forceInterrupt: true
    act(() => {
      ws.simulateMessage({
        type: "session.delta",
        nodeId: "node-a",
        payload: {
          nodeId: "node-a",
          sessionId: "sess-1",
          seq: 2,
          ops: [{ op: "steer_state_update", phase: "awaiting_tool_boundary", bufferedPrompts: [] }],
        },
      });
    });
    await act(async () => {
      await result.current.sendRemotePrompt("Interrupt now", { dispatchMode: "steer" });
    });
    const prompt2 = ws.lastSentOfType("prompt.send")!;
    expect(prompt2.payload.dispatchMode).toBe("steer");
    expect(prompt2.payload.forceInterrupt).toBe(true);

    // Switch to sess-2 (/ws-2, antigravity) while skillsReq1 is still in-flight -> cancellation guard drops late skillsReq1
    act(() => {
      result.current.selectRemoteSession("node-a", "sess-2");
    });
    const sub2 = ws.lastSentOfType("session.subscribe");
    act(() => {
      ws.simulateMessage({
        type: "session.snapshot",
        nodeId: "node-a",
        correlationId: sub2?.id,
        payload: makeCatalogSnapshot("node-a", "sess-2", {
          seq: 1,
          header: {
            id: "sess-2",
            nodeId: "node-a",
            title: "S2",
            status: "idle",
            workspacePath: "/ws-2",
            agentId: "antigravity",
          },
        }),
      });
    });
    const skillsReq2 = ws.lastSentOfType("node.skills.list")!;
    expect(skillsReq2.payload).toMatchObject({ workspacePath: "/ws-2", agentId: "antigravity" });

    // Resolve req2 first, then stale req1 -> remoteSkillsCatalog remains req2's result
    act(() => {
      ws.simulateMessage({
        type: "ack",
        correlationId: skillsReq2.id,
        payload: { ok: true, skills: [{ slug: "ws2-skill", name: "WS2 Skill" }], commands: [] },
      });
    });
    await flushTimers(0);
    expect(result.current.remoteSkillsCatalog.skills.map((s) => s.slug)).toEqual(["ws2-skill"]);

    act(() => {
      ws.simulateMessage({
        type: "ack",
        correlationId: skillsReq1.id,
        payload: { ok: true, skills: [{ slug: "ws1-stale", name: "Stale" }], commands: [] },
      });
    });
    await flushTimers(0);
    expect(result.current.remoteSkillsCatalog.skills.map((s) => s.slug)).toEqual(["ws2-skill"]);

    // Subsequent fetchNodeSkills for /ws-2 + antigravity hits skillsCache without sending new RPC
    const reqCountBefore = ws.sentOfType("node.skills.list").length;
    const cached = await result.current.fetchNodeSkills("node-a", "/ws-2", "antigravity");
    expect(cached.skills.map((s) => s.slug)).toEqual(["ws2-skill"]);
    expect(ws.sentOfType("node.skills.list").length).toBe(reqCountBefore);
  });

  it("3.6 routes 1-item landBranchesBatch to landBranch, falls back sequentially on UNSUPPORTED_RPC_ERROR_CODES, and never falls back on normal errors while reclaiming landingBranchIds", async () => {
    const { client } = makeMockClient();
    const { result, onError } = renderUseC2CRemoteHarness({
      client,
      connection: { hubUrl: "https://hub.example.test", token: "pgt_synth", demoMode: false },
    });
    const ws = await connectInitialWs();

    act(() => {
      result.current.selectRemoteSession("node-a", "sess-1");
    });

    // 1 unique branch (deduped) -> calls session.branch.land directly (0 batch RPCs)
    let pSingle!: ReturnType<typeof result.current.landBranchesBatch>;
    act(() => {
      pSingle = result.current.landBranchesBatch(["br-1", "br-1"], { switchAdopted: true });
    });
    expect(ws.sentOfType("session.branch.land_batch")).toHaveLength(0);
    const landSingleReq = ws.lastSentOfType("session.branch.land")!;
    expect(result.current.landingBranchIds.has("br-1")).toBe(true);
    act(() => {
      ws.simulateMessage({
        type: "ack",
        correlationId: landSingleReq.id,
        payload: {
          ok: true,
          sessionId: "sess-1",
          branchId: "br-1",
          summaryEntryId: "sum_1",
          directInserted: true,
          disposedUpstream: true,
          mainlineEpoch: 2,
        },
      });
    });
    const singleRes = await act(async () => pSingle);
    expect(singleRes?.items).toHaveLength(1);
    expect(result.current.landingBranchIds.size).toBe(0);

    // Multi-item batch meeting UNSUPPORTED_RPC_ERROR_CODES -> sequential fallback via session.branch.land
    let pFallback!: ReturnType<typeof result.current.landBranchesBatch>;
    act(() => {
      pFallback = result.current.landBranchesBatch(["br-2", "br-3"], { switchAdopted: true });
    });
    expect(result.current.landingBranchIds.has("br-2")).toBe(true);
    expect(result.current.landingBranchIds.has("br-3")).toBe(true);
    const batchReq1 = ws.lastSentOfType("session.branch.land_batch")!;
    act(() => {
      ws.simulateMessage({
        type: "error",
        correlationId: batchReq1.id,
        payload: { code: "unsupported_type", message: "land_batch not supported" },
      });
    });
    await flushTimers(0);

    // Sequential fallback #1: br-2 with switchAdopted=true
    const landReq2 = ws.lastSentOfType("session.branch.land")!;
    expect(landReq2.payload).toMatchObject({ branchId: "br-2", switchAdopted: true });
    const sharedGroupId = landReq2.payload.mergeGroupId as string;
    expect(sharedGroupId).toBeTruthy();
    act(() => {
      ws.simulateMessage({
        type: "ack",
        correlationId: landReq2.id,
        payload: {
          ok: true,
          sessionId: "sess-1",
          branchId: "br-2",
          summaryEntryId: "sum_2",
          directInserted: true,
          disposedUpstream: true,
          mainlineEpoch: 3,
          mergeGroupId: sharedGroupId,
        },
      });
    });
    await flushTimers(0);

    // Sequential fallback #2: br-3 with switchAdopted=false and same mergeGroupId
    const landReq3 = ws.lastSentOfType("session.branch.land")!;
    expect(landReq3.payload).toMatchObject({
      branchId: "br-3",
      switchAdopted: false,
      mergeGroupId: sharedGroupId,
    });
    act(() => {
      ws.simulateMessage({
        type: "ack",
        correlationId: landReq3.id,
        payload: {
          ok: true,
          sessionId: "sess-1",
          branchId: "br-3",
          summaryEntryId: "sum_3",
          directInserted: true,
          disposedUpstream: true,
          mainlineEpoch: 3,
          mergeGroupId: sharedGroupId,
        },
      });
    });
    const fallbackRes = await act(async () => pFallback);
    expect(fallbackRes?.items.map((i) => i.branchId)).toEqual(["br-2", "br-3"]);
    expect(fallbackRes?.mergeGroupId).toBe(sharedGroupId);
    expect(result.current.landingBranchIds.size).toBe(0);

    // Normal error (e.g. branch_not_found) MUST NOT fall back to sequential landBranch, and MUST reclaim landingBranchIds
    const landCountBeforeErr = ws.sentOfType("session.branch.land").length;
    let pNormalErr!: ReturnType<typeof result.current.landBranchesBatch>;
    act(() => {
      pNormalErr = result.current.landBranchesBatch(["br-4", "br-5"]);
    });
    expect(result.current.landingBranchIds.has("br-4")).toBe(true);
    expect(result.current.landingBranchIds.has("br-5")).toBe(true);
    const batchReq2 = ws.lastSentOfType("session.branch.land_batch")!;
    act(() => {
      ws.simulateMessage({
        type: "error",
        correlationId: batchReq2.id,
        payload: { code: "branch_not_found", message: "Branch br-4 not found" },
      });
    });
    const normalErrRes = await act(async () => pNormalErr);
    expect(normalErrRes).toBeNull();
    expect(ws.sentOfType("session.branch.land").length).toBe(landCountBeforeErr);
    expect(result.current.landingBranchIds.size).toBe(0);
    expect(onError).toHaveBeenCalledWith("Branch br-4 not found");
  });
});

// ============================================================================
// Suite 4: Demo Mode workflows (2 cases)
// ============================================================================

describe("Suite 4: Demo Mode workflows", () => {
  it("4.1 executes Demo broadcastBranches, landBranch convergence, resetMainline (#14/#15/#16), and undoMainlineReset", async () => {
    const demoNodes = buildDemoNodes();
    const { result } = renderUseC2CRemoteHarness({
      client: null,
      connection: { hubUrl: "", token: "", demoMode: true },
      initialNodes: demoNodes,
    });

    act(() => {
      result.current.selectRemoteSession("desktop-workstation", "sess_local_1");
    });
    const getSession = () => result.current.activeRemoteSession!;
    const getBranch = (branchId: string) =>
      getSession().sideBranches!.find((b) => b.branchId === branchId)!;

    expect(getSession().sessionId).toBe("sess_local_1");
    const initialEpoch = getSession().mainlineEpoch!;

    // #16 guard: closed-interval reset on the very first mainline turn must never empty the session
    await act(async () => {
      await result.current.resetMainline("demo_u1", { includeAnchor: true });
    });
    expect(getSession().mainlineEpoch).toBe(initialEpoch);
    expect(getSession().entries.find((e) => e.id === "demo_u1")?.detached).toBeFalsy();

    // Broadcast 2 manual side branches anchored at a fresh prompt
    const broadcastRes = await act(async () =>
      result.current.broadcastBranches({
        prompt: "Compare caching strategies",
        autoLand: false,
        targets: [
          { agentProfileId: "codex", title: "Peer Codex" },
          { agentProfileId: "antigravity", title: "Peer Antigravity" },
        ],
      }),
    );
    expect(broadcastRes?.branches).toHaveLength(2);
    const anchorId = broadcastRes!.anchorEntryId;
    const [brA, brB] = broadcastRes!.branches.map((b) => b.branchId);

    // Land both sibling branches -> converged mergeGroupId invariant
    await act(async () => {
      await result.current.landBranch(brA);
    });
    await act(async () => {
      await result.current.landBranch(brB);
    });

    const landedA = getBranch(brA);
    const landedB = getBranch(brB);
    expect(landedA.status).toBe("landed");
    expect(landedB.status).toBe("landed");
    expect(landedA.summaryEntryId).toBeTruthy();
    expect(landedB.summaryEntryId).toBeTruthy();
    expect(landedA.mergeGroupId).toBeTruthy();
    expect(landedA.mergeGroupId).toBe(landedB.mergeGroupId);

    const summaryIdA = landedA.summaryEntryId!;
    const sharedGroupId = landedB.mergeGroupId!;
    const epochBeforeReset = getSession().mainlineEpoch!;

    // #14 invariant: resetting to anchorId detaches the 2 landed summaries and reverts brA & brB back to active
    await act(async () => {
      await result.current.resetMainline(anchorId);
    });
    expect(getSession().mainlineEpoch).toBe(epochBeforeReset + 1);
    expect(getSession().entries.find((e) => e.id === summaryIdA)?.detached).toBe(true);
    expect(getBranch(brA).status).toBe("active");
    expect(getBranch(brA).summaryEntryId).toBeNull();
    expect(getBranch(brB).status).toBe("active");
    expect(getBranch(brB).summaryEntryId).toBeNull();

    // #15 invariant: repeating reset at the exact same anchor is a no-op and preserves undo snapshot
    await act(async () => {
      await result.current.resetMainline(anchorId);
    });
    expect(getSession().mainlineEpoch).toBe(epochBeforeReset + 1);

    // undoMainlineReset restores epoch, re-attaches summary entries, and re-links brA & brB as landed
    await act(async () => {
      await result.current.undoMainlineReset();
    });
    expect(getSession().mainlineEpoch).toBe(epochBeforeReset);
    expect(getSession().entries.find((e) => e.id === summaryIdA)?.detached).toBe(false);
    expect(getBranch(brA).status).toBe("landed");
    expect(getBranch(brA).summaryEntryId).toBe(summaryIdA);
    expect(getBranch(brB).status).toBe("landed");
    expect(getBranch(brB).mergeGroupId).toBe(sharedGroupId);
  });

  it("4.2 exercises Demo controlRemoteQueue lifecycle and searchRemoteWorkspaceFiles deduplication", async () => {
    const demoNodes = buildDemoNodes();
    const { result } = renderUseC2CRemoteHarness({
      client: null,
      connection: { hubUrl: "", token: "", demoMode: true },
      initialNodes: demoNodes,
    });

    act(() => {
      result.current.selectRemoteSession("desktop-workstation", "sess_local_1");
    });

    // Kick off a demo turn so the session enters running/busy state under fake timers
    let turnPromise!: Promise<boolean>;
    act(() => {
      turnPromise = result.current.sendRemotePrompt("Start demo turn");
    });
    expect(result.current.isRemoteBusy).toBe(true);

    // Enqueue two prompts while busy
    await act(async () => {
      await result.current.sendRemotePrompt("Queued task one");
      await result.current.sendRemotePrompt("Queued task two");
    });
    const initialQueue = result.current.activeRemoteSession?.queuedPrompts ?? [];
    expect(initialQueue.map((q) => q.text)).toEqual(["Queued task one", "Queued task two"]);
    const [q1, q2] = initialQueue;

    // pause -> update -> remove -> resume -> clear
    await act(async () => {
      await result.current.controlRemoteQueue("pause", { pauseReason: "reviewing" });
    });
    expect(result.current.activeRemoteSession?.isQueuePaused).toBe(true);
    expect(result.current.activeRemoteSession?.queuePauseReason).toBe("reviewing");

    await act(async () => {
      await result.current.controlRemoteQueue("update", { itemId: q1.id, text: "Edited task one" });
    });
    expect(result.current.activeRemoteSession?.queuedPrompts[0]?.text).toBe("Edited task one");

    await act(async () => {
      await result.current.controlRemoteQueue("remove", { itemId: q2.id });
    });
    expect(result.current.activeRemoteSession?.queuedPrompts.map((q) => q.id)).toEqual([q1.id]);

    await act(async () => {
      await result.current.controlRemoteQueue("resume");
    });
    expect(result.current.activeRemoteSession?.isQueuePaused).toBe(false);
    expect(result.current.activeRemoteSession?.queuePauseReason).toBeNull();

    await act(async () => {
      await result.current.controlRemoteQueue("clear");
    });
    expect(result.current.activeRemoteSession?.queuedPrompts).toHaveLength(0);

    // Cleanly settle the in-flight demo turn
    act(() => {
      result.current.cancelRemoteTurn();
    });
    await flushTimers(100);
    await act(async () => {
      await turnPromise;
    });

    // searchRemoteWorkspaceFiles merges transcript-modified files with shell.complete without duplicates
    const filtered = await result.current.searchRemoteWorkspaceFiles("ws_tickets");
    expect(filtered.length).toBe(1);
    expect(filtered[0]).toMatchObject({
      value: "internal/auth/ws_tickets.go",
      detail: "Modified in thread",
    });

    const allFiles = await result.current.searchRemoteWorkspaceFiles("");
    const values = allFiles.map((item) => item.value);
    expect(values).toContain("internal/auth/ws_tickets.go");
    expect(values).toContain("README.md");
    expect(new Set(values.map((v) => v.toLowerCase())).size).toBe(values.length);
  });
});

// ============================================================================
// Suite 5: State updater purity, targeted rollback, and cleanup races (6 cases)
// ============================================================================

describe("Suite 5: State updater purity, targeted rollback, and cleanup races", () => {
  it("5.1 preserves active approval details and decidingApprovalIds when onSessionSnapshot runs in a batched React update", async () => {
    const { client } = makeMockClient();
    const { result } = renderUseC2CRemoteHarness({
      client,
      connection: { hubUrl: "https://hub.example.test", token: "pgt_synth", demoMode: false },
    });
    const ws = await connectInitialWs();

    act(() => {
      result.current.selectRemoteSession("node-a", "sess-1");
    });
    const sub = ws.lastSentOfType("session.subscribe");
    act(() => {
      ws.simulateMessage({
        type: "session.snapshot",
        nodeId: "node-a",
        correlationId: sub?.id,
        payload: makeCatalogSnapshot("node-a", "sess-1", {
          seq: 1,
          header: { id: "sess-1", nodeId: "node-a", title: "Original Title" },
        }),
      });
    });

    const apprKeep = makePermissionApproval("node-a", "sess-1", "appr_keep", {
      inlineText: "chunk-keep-",
      totalDetailBytes: 24,
      hasMoreDetail: true,
      nextDetailCursor: { partIndex: 0, partGeneration: "g_perm_1", byteOffset: 11 },
    });
    const apprDrop = makePermissionApproval("node-a", "sess-1", "appr_drop", {
      inlineText: "chunk-drop-",
      totalDetailBytes: 24,
      hasMoreDetail: true,
      nextDetailCursor: { partIndex: 0, partGeneration: "g_perm_1", byteOffset: 11 },
    });
    act(() => {
      ws.simulateMessage({ type: "approval.requested", nodeId: "node-a", payload: apprKeep });
      ws.simulateMessage({ type: "approval.requested", nodeId: "node-a", payload: apprDrop });
    });

    // Populate approvalDetailsRef for both approvals sequentially (HubPageScheduler is single-flight)
    let loadKeep!: Promise<void>;
    act(() => {
      loadKeep = result.current.loadMoreApprovalDetail(apprKeep);
    });
    const reqKeep = ws.lastSentOfType("session.entry.detail.get");
    expect(reqKeep).toBeDefined();
    act(() => {
      ws.simulateMessage({
        type: "session.entry.detail.result",
        nodeId: "node-a",
        correlationId: reqKeep!.id,
        payload: makeTextDetailResult(
          "sess-1",
          { kind: "approval", approvalId: "appr_keep" },
          "tag_keep",
          "tool_input",
          "rest-of-keep!",
          { partGeneration: "g_perm_1", offsetBytes: 11, totalBytes: 24, isComplete: true },
        ),
      });
    });
    await act(async () => {
      await loadKeep;
    });

    let loadDrop!: Promise<void>;
    act(() => {
      loadDrop = result.current.loadMoreApprovalDetail(apprDrop);
    });
    const reqDrop = ws.lastSentOfType("session.entry.detail.get");
    expect(reqDrop).toBeDefined();
    act(() => {
      ws.simulateMessage({
        type: "session.entry.detail.result",
        nodeId: "node-a",
        correlationId: reqDrop!.id,
        payload: makeTextDetailResult(
          "sess-1",
          { kind: "approval", approvalId: "appr_drop" },
          "tag_drop",
          "tool_input",
          "rest-of-drop!",
          { partGeneration: "g_perm_1", offsetBytes: 11, totalBytes: 24, isComplete: true },
        ),
      });
    });
    await act(async () => {
      await loadDrop;
    });

    // Mark both approvals as deciding
    act(() => {
      result.current.decideApproval(apprKeep, { kind: "permission_selected", optionId: "opt_allow" });
      result.current.decideApproval(apprDrop, { kind: "permission_selected", optionId: "opt_allow" });
    });
    expect(result.current.approvalDetailsById.has("appr_keep")).toBe(true);
    expect(result.current.approvalDetailsById.has("appr_drop")).toBe(true);
    expect(result.current.decidingApprovalIds.has("appr_keep")).toBe(true);
    expect(result.current.decidingApprovalIds.has("appr_drop")).toBe(true);

    // Queue a prior state update on the same fiber batch before onSessionSnapshot arrives
    // so React defers setRemoteSessionsByKey's updater until render.
    act(() => {
      ws.simulateMessage({
        type: "session.delta",
        nodeId: "node-a",
        payload: {
          nodeId: "node-a",
          sessionId: "sess-1",
          seq: 2,
          ops: [{ op: "status_update", status: "needs_permission" }],
        },
      });
      ws.simulateMessage({
        type: "session.snapshot",
        nodeId: "node-a",
        payload: makeCatalogSnapshot("node-a", "sess-1", {
          seq: 2,
          pendingApprovalIds: ["appr_keep"],
          header: { id: "sess-1", nodeId: "node-a", title: "Original Title" },
        }),
      });
    });

    expect(result.current.approvalDetailsById.has("appr_keep")).toBe(true);
    expect(result.current.decidingApprovalIds.has("appr_keep")).toBe(true);
    expect(result.current.approvalDetailsById.has("appr_drop")).toBe(false);
    expect(result.current.decidingApprovalIds.has("appr_drop")).toBe(false);
  });

  it("5.2 returns non-null results and syncs nodes in Demo landBranch, landBranchesBatch, and resetMainline under queued React updates", async () => {
    const demoNodes = buildDemoNodes();
    const { result, onError } = renderUseC2CRemoteHarness({
      client: null,
      connection: { hubUrl: "", token: "", demoMode: true },
      initialNodes: demoNodes,
    });

    act(() => {
      result.current.selectRemoteSession("desktop-workstation", "sess_local_1");
    });

    const initialEpoch = result.current.activeRemoteSession!.mainlineEpoch!;
    const broadcastRes = await act(async () =>
      result.current.broadcastBranches({
        prompt: "Evaluate sync strategies",
        autoLand: false,
        targets: [
          { agentProfileId: "codex", title: "Branch A" },
          { agentProfileId: "antigravity", title: "Branch B" },
          { agentProfileId: "claude", title: "Branch C" },
        ],
      }),
    );
    expect(broadcastRes?.branches).toHaveLength(3);
    const anchorId = broadcastRes!.anchorEntryId;
    const [brA, brB, brC] = broadcastRes!.branches.map((b) => b.branchId);

    // Queue a pending update on the fiber in the same act() before calling Demo actions
    let landSingleRes: Awaited<ReturnType<typeof result.current.landBranch>> = null;
    let landBatchRes: Awaited<ReturnType<typeof result.current.landBranchesBatch>> = null;
    let resetRes: Awaited<ReturnType<typeof result.current.resetMainline>> = null;
    let firstTurnRes: Awaited<ReturnType<typeof result.current.resetMainline>> = null;

    await act(async () => {
      result.current.setNodes((prev) => [...prev]);
      landSingleRes = await result.current.landBranch(brA);
      landBatchRes = await result.current.landBranchesBatch([brB, brC]);
      resetRes = await result.current.resetMainline(anchorId);
      firstTurnRes = await result.current.resetMainline("demo_u1", { includeAnchor: true });
    });

    expect(landSingleRes).not.toBeNull();
    expect(landSingleRes!.branchId).toBe(brA);
    expect(landBatchRes).not.toBeNull();
    expect(landBatchRes!.items.map((item) => item.branchId)).toEqual([brB, brC]);
    expect(resetRes).not.toBeNull();
    expect(resetRes!.noOp).toBe(false);
    expect(resetRes!.mainlineEpoch).toBe(initialEpoch + 1);
    expect(firstTurnRes).toBeNull();
    expect(onError).toHaveBeenCalledWith("cannot_reset_first_turn");

    const syncedHeader = result.current.nodes
      .find((n) => n.nodeId === "desktop-workstation")
      ?.sessions?.find((s) => s.id === "sess_local_1");
    expect(syncedHeader?.mainlineEpoch).toBe(initialEpoch + 1);
    expect(syncedHeader?.activeBranchCount).toBe(
      result.current.activeRemoteSession?.header.activeBranchCount,
    );
  });

  it("5.3 rolls back only the optimistically changed fields (and nodes summary) on setRemoteConfig / switchRemoteProvider errors without clobbering in-flight deltas or approvals", async () => {
    const { client } = makeMockClient();
    const { result } = renderUseC2CRemoteHarness({
      client,
      connection: { hubUrl: "https://hub.example.test", token: "pgt_synth", demoMode: false },
    });
    const ws = await connectInitialWs();

    act(() => {
      result.current.selectRemoteSession("node-a", "sess-1");
    });
    const sub = ws.lastSentOfType("session.subscribe");
    act(() => {
      ws.simulateMessage({
        type: "session.snapshot",
        nodeId: "node-a",
        correlationId: sub?.id,
        payload: makeCatalogSnapshot("node-a", "sess-1", { seq: 1 }),
      });
    });

    // 1) setRemoteConfig optimistic change + concurrent delta & approval before rejection
    let cfgPromise!: Promise<void>;
    act(() => {
      cfgPromise = result.current.setRemoteConfig("model", "gpt-5-mini");
    });
    const cfgReq = ws.lastSentOfType("session.config.set");
    expect(result.current.activeRemoteSession?.header.currentModelId).toBe("gpt-5-mini");
    expect(
      result.current.nodes
        .find((n) => n.nodeId === "node-a")
        ?.sessions?.find((s) => s.id === "sess-1")?.currentModelId,
    ).toBe("gpt-5-mini");

    const inflightAppr = makePermissionApproval("node-a", "sess-1", "appr_inflight_cfg");
    act(() => {
      ws.simulateMessage({
        type: "session.delta",
        nodeId: "node-a",
        payload: {
          nodeId: "node-a",
          sessionId: "sess-1",
          seq: 2,
          ops: [
            {
              op: "entry_append",
              entry: makeUserPromptEntry("u_inflight_cfg", 2, "Arrived while config RPC in-flight"),
            },
          ],
        },
      });
      ws.simulateMessage({
        type: "approval.requested",
        nodeId: "node-a",
        payload: inflightAppr,
      });
    });

    await act(async () => {
      ws.simulateMessage({
        type: "error",
        correlationId: cfgReq?.id,
        payload: { code: "config_rejected", message: "Model quota exceeded" },
      });
      await cfgPromise;
    });

    expect(result.current.activeRemoteSession?.header.currentModelId).toBe("gpt-5-codex");
    expect(
      result.current.activeRemoteSession?.configOptions.find((o) => o.id === "model")?.currentValue,
    ).toBe("gpt-5-codex");
    expect(
      result.current.nodes
        .find((n) => n.nodeId === "node-a")
        ?.sessions?.find((s) => s.id === "sess-1")?.currentModelId,
    ).toBe("gpt-5-codex");
    expect(
      result.current.activeRemoteSession?.entries.some((e) => e.id === "u_inflight_cfg"),
    ).toBe(true);
    expect(
      result.current.activeRemoteSession?.pendingApprovals.some(
        (a) => a.approvalId === "appr_inflight_cfg",
      ),
    ).toBe(true);

    // 2) switchRemoteProvider optimistic change + concurrent delta & approval before rejection
    let switchPromise!: Promise<void>;
    act(() => {
      switchPromise = result.current.switchRemoteProvider("claude");
    });
    const switchReq = ws.lastSentOfType("session.switch_provider");
    expect(result.current.activeRemoteSession?.header.agentId).toBe("claude");

    const inflightSwitchAppr = makePermissionApproval("node-a", "sess-1", "appr_inflight_sw");
    act(() => {
      ws.simulateMessage({
        type: "session.delta",
        nodeId: "node-a",
        payload: {
          nodeId: "node-a",
          sessionId: "sess-1",
          seq: 3,
          ops: [
            {
              op: "entry_append",
              entry: makeUserPromptEntry("u_inflight_sw", 3, "Arrived while switch RPC in-flight"),
            },
          ],
        },
      });
      ws.simulateMessage({
        type: "approval.requested",
        nodeId: "node-a",
        payload: inflightSwitchAppr,
      });
    });

    await act(async () => {
      ws.simulateMessage({
        type: "error",
        correlationId: switchReq?.id,
        payload: { code: "switch_failed", message: "Provider unavailable" },
      });
      await switchPromise;
    });

    expect(result.current.activeRemoteSession?.header.agentId).toBe("codex");
    expect(
      result.current.activeRemoteSession?.entries.some((e) => e.id === "u_inflight_sw"),
    ).toBe(true);
    expect(
      result.current.activeRemoteSession?.pendingApprovals.some(
        (a) => a.approvalId === "appr_inflight_sw",
      ),
    ).toBe(true);
  });

  it("5.4 never resurrects cleared sessions when resetRemote aborts in-flight setRemoteConfig or switchRemoteProvider", async () => {
    const { client } = makeMockClient();
    const { result } = renderUseC2CRemoteHarness({
      client,
      connection: { hubUrl: "https://hub.example.test", token: "pgt_synth", demoMode: false },
    });
    const ws = await connectInitialWs();

    // Case A: in-flight setRemoteConfig rejected by resetRemote()
    act(() => {
      result.current.selectRemoteSession("node-a", "sess-zombie-cfg");
    });
    const sub1 = ws.lastSentOfType("session.subscribe");
    act(() => {
      ws.simulateMessage({
        type: "session.snapshot",
        nodeId: "node-a",
        correlationId: sub1?.id,
        payload: makeCatalogSnapshot("node-a", "sess-zombie-cfg", { seq: 4 }),
      });
    });
    expect(result.current.activeRemoteSession?.loading).toBe(false);
    expect(result.current.activeRemoteSession?.entries).toHaveLength(1);

    let cfgPromise!: Promise<void>;
    act(() => {
      cfgPromise = result.current.setRemoteConfig("model", "gpt-5-mini");
    });
    await act(async () => {
      result.current.resetRemote();
      await cfgPromise;
    });

    // Re-selecting the same key must create a fresh loading state instead of exposing the zombie snapshot
    act(() => {
      result.current.selectRemoteSession("node-a", "sess-zombie-cfg");
    });
    expect(result.current.activeRemoteSession?.loading).toBe(true);
    expect(result.current.activeRemoteSession?.entries).toHaveLength(0);

    // Case B: in-flight switchRemoteProvider rejected by resetRemote()
    const harnessB = renderUseC2CRemoteHarness({
      client,
      connection: { hubUrl: "https://hub.example.test", token: "pgt_synth_b", demoMode: false },
    });
    const wsB = await connectInitialWs();
    act(() => {
      harnessB.result.current.selectRemoteSession("node-a", "sess-zombie-sw");
    });
    const sub2 = wsB.lastSentOfType("session.subscribe");
    act(() => {
      wsB.simulateMessage({
        type: "session.snapshot",
        nodeId: "node-a",
        correlationId: sub2?.id,
        payload: makeCatalogSnapshot("node-a", "sess-zombie-sw", { seq: 6 }),
      });
    });

    let swPromise!: Promise<void>;
    act(() => {
      swPromise = harnessB.result.current.switchRemoteProvider("claude");
    });
    await act(async () => {
      harnessB.result.current.resetRemote();
      await swPromise;
    });

    act(() => {
      harnessB.result.current.selectRemoteSession("node-a", "sess-zombie-sw");
    });
    expect(harnessB.result.current.activeRemoteSession?.loading).toBe(true);
    expect(harnessB.result.current.activeRemoteSession?.entries).toHaveLength(0);
    harnessB.unmount();
  });

  it("5.5 blocks late loadRemoteFile responses after detachRemote and clears all residual state on resetRemote", async () => {
    const { client } = makeMockClient();
    const { result, rerender } = renderUseC2CRemoteHarness({
      client,
      connection: { hubUrl: "https://hub.example.test", token: "pgt_synth", demoMode: false },
      initialNodes: [
        {
          nodeId: "node-a",
          name: "Node Alpha",
          online: false,
          hasMoreSessions: true,
          sessions: [],
        },
      ],
    });
    const ws1 = await connectInitialWs();

    act(() => {
      result.current.selectRemoteSession("node-a", "sess-1");
    });
    const sub1 = ws1.lastSentOfType("session.subscribe");
    act(() => {
      ws1.simulateMessage({
        type: "session.snapshot",
        nodeId: "node-a",
        correlationId: sub1?.id,
        payload: makeCatalogSnapshot("node-a", "sess-1", { seq: 1 }),
      });
    });

    // 1) detachRemote must clear previewLoading and ignore late loadRemoteFile response
    let detachPreviewPromise!: Promise<void>;
    act(() => {
      detachPreviewPromise = result.current.openRemoteFile("src/stale-after-detach.ts");
    });
    const lateReadReq = ws1.lastSentOfType("node.file.read");
    expect(result.current.previewLoading).toBe(true);

    act(() => {
      result.current.detachRemote();
    });
    expect(result.current.previewLoading).toBe(false);

    const lateFile: RemoteFileReadResult = {
      path: "src/stale-after-detach.ts",
      resolvedPath: "/workspace/demo-app/src/stale-after-detach.ts",
      exists: true,
      isBinary: false,
      text: "export const stale = true;",
    };
    await act(async () => {
      ws1.simulateMessage({
        type: "ack",
        correlationId: lateReadReq?.id,
        payload: { ok: true, file: lateFile },
      });
      await detachPreviewPromise;
    });
    expect(result.current.previewFile).toBeNull();
    expect(result.current.previewError).toBeNull();
    expect(result.current.previewLoading).toBe(false);

    // 2) resetRemote must clear resyncCooldownRef, landingBranchIds, loadingMoreNodeIds, and previewLoading
    act(() => {
      result.current.selectRemoteSession("node-a", "sess-1");
    });
    // Populate resyncCooldownRef via offline -> online transition
    act(() => {
      ws1.simulateMessage({
        type: "node.presence",
        payload: { nodes: [{ nodeId: "node-a", name: "Node Alpha", online: true }] },
      });
    });
    // Populate landingBranchIds, loadingMoreNodeIds, previewLoading with in-flight RPCs
    let landPromise!: Promise<unknown>;
    let moreSessionsPromise!: Promise<void>;
    let resetPreviewPromise!: Promise<void>;
    act(() => {
      landPromise = result.current.landBranch("br-inflight");
      moreSessionsPromise = result.current.loadMoreNodeSessions("node-a");
      resetPreviewPromise = result.current.openRemoteFile("src/stale-after-reset.ts");
    });
    expect(result.current.landingBranchIds.has("br-inflight")).toBe(true);
    expect(result.current.loadingMoreNodeIds.has("node-a")).toBe(true);
    expect(result.current.previewLoading).toBe(true);

    // Reset synchronously clears all in-flight loading flags before rejecting RPCs settle
    act(() => {
      result.current.resetRemote();
    });
    expect(result.current.landingBranchIds.size).toBe(0);
    expect(result.current.loadingMoreNodeIds.size).toBe(0);
    expect(result.current.previewLoading).toBe(false);
    expect(result.current.previewFile).toBeNull();
    expect(result.current.previewError).toBeNull();

    await act(async () => {
      await Promise.all([landPromise, moreSessionsPromise, resetPreviewPromise]);
    });
    expect(result.current.previewFile).toBeNull();
    expect(result.current.previewError).toBeNull();

    // Reconnect within < 1500ms; cleared resyncCooldownRef must allow immediate offline -> online resync
    rerender({
      client,
      connection: { hubUrl: "https://hub.example.test", token: "pgt_synth_2", demoMode: false },
    });
    const ws2 = await connectInitialWs();
    act(() => {
      result.current.setNodes((prev) =>
        prev.map((n) => (n.nodeId === "node-a" ? { ...n, online: false } : n)),
      );
      result.current.selectRemoteSession("node-a", "sess-1");
    });
    // Settle the initial manual subscribe so HubSocket single-flight slot is free for presence resync
    const sub2 = ws2.lastSentOfType("session.subscribe");
    act(() => {
      ws2.simulateMessage({
        type: "session.snapshot",
        nodeId: "node-a",
        correlationId: sub2?.id,
        payload: makeCatalogSnapshot("node-a", "sess-1", { seq: 1 }),
      });
    });
    const subsBeforePresence = ws2.sentOfType("session.subscribe").length;
    act(() => {
      ws2.simulateMessage({
        type: "node.presence",
        payload: { nodes: [{ nodeId: "node-a", name: "Node Alpha", online: true }] },
      });
    });
    expect(ws2.sentOfType("session.subscribe").length).toBe(subsBeforePresence + 1);

    // 3) resetRemote must also clear demoResetUndoRef so stale previousEpoch cannot leak across resets
    const demoHarness = renderUseC2CRemoteHarness({
      client: null,
      connection: { hubUrl: "", token: "", demoMode: true },
      initialNodes: buildDemoNodes(),
    });
    act(() => {
      demoHarness.result.current.selectRemoteSession("desktop-workstation", "sess_local_1");
    });
    const demoInitEpoch = demoHarness.result.current.activeRemoteSession!.mainlineEpoch!;
    const b1 = await act(async () =>
      demoHarness.result.current.broadcastBranches({
        prompt: "First run",
        autoLand: false,
        targets: [{ agentProfileId: "codex", title: "Run 1" }],
      }),
    );
    await act(async () => {
      await demoHarness.result.current.landBranch(b1!.branches[0].branchId);
      await demoHarness.result.current.resetMainline(b1!.anchorEntryId);
    });
    expect(demoHarness.result.current.activeRemoteSession?.mainlineEpoch).toBe(demoInitEpoch + 1);

    // Reset clears demoResetUndoRef; re-select fresh session and advance epoch by +2 via switchAdopted
    act(() => {
      demoHarness.result.current.resetRemote();
    });
    act(() => {
      demoHarness.result.current.selectRemoteSession("desktop-workstation", "sess_local_1");
    });
    const b2 = await act(async () =>
      demoHarness.result.current.broadcastBranches({
        prompt: "Second run",
        autoLand: false,
        targets: [
          { agentProfileId: "codex", title: "B1" },
          { agentProfileId: "antigravity", title: "B2" },
          { agentProfileId: "claude", title: "B3" },
        ],
      }),
    );
    const [x1, x2, x3] = b2!.branches.map((b) => b.branchId);
    await act(async () => {
      await demoHarness.result.current.landBranch(x1);
      await demoHarness.result.current.landBranch(x2, { switchAdopted: true }); // epoch -> demoInitEpoch + 1
      await demoHarness.result.current.landBranch(x3, { switchAdopted: true }); // epoch -> demoInitEpoch + 2
    });
    expect(demoHarness.result.current.activeRemoteSession?.mainlineEpoch).toBe(demoInitEpoch + 2);

    // Undo without a fresh reset snapshot must decrement by 1 (not jump back to stale demoInitEpoch)
    await act(async () => {
      await demoHarness.result.current.undoMainlineReset();
    });
    expect(demoHarness.result.current.activeRemoteSession?.mainlineEpoch).toBe(demoInitEpoch + 1);
    demoHarness.unmount();
  });

  it("5.6 aborts an in-flight Demo simulated turn on hook unmount without scheduling further streaming timers", async () => {
    const demoNodes = buildDemoNodes();
    const { result, unmount } = renderUseC2CRemoteHarness({
      client: null,
      connection: { hubUrl: "", token: "", demoMode: true },
      initialNodes: demoNodes,
    });

    act(() => {
      result.current.selectRemoteSession("desktop-workstation", "sess_local_1");
    });

    const setTimeoutSpy = vi.spyOn(window, "setTimeout");
    let turnPromise!: Promise<boolean>;
    act(() => {
      turnPromise = result.current.sendRemotePrompt("Abort me on unmount");
    });
    expect(result.current.isRemoteBusy).toBe(true);

    unmount();
    const timersScheduledBeforeUnmount = setTimeoutSpy.mock.calls.length;

    await flushTimers(500);
    await act(async () => {
      await turnPromise;
    });

    expect(setTimeoutSpy.mock.calls.length).toBe(timersScheduledBeforeUnmount);
  });

  it("5.7 cancelRemoteBackgroundTask deduplicates in-flight clicks and treats not_found as benign without flashing error", async () => {
    const { client } = makeMockClient();
    const { result, onError } = renderUseC2CRemoteHarness({
      client,
      connection: { hubUrl: "https://hub.example.test", token: "pgt_synth", demoMode: false },
    });
    const ws = await connectInitialWs();

    act(() => {
      result.current.selectRemoteSession("node-a", "sess-1");
    });
    const initSub = ws.lastSentOfType("session.subscribe");
    act(() => {
      ws.simulateMessage({
        type: "session.snapshot",
        nodeId: "node-a",
        correlationId: initSub?.id,
        payload: makeCatalogSnapshot("node-a", "sess-1", { seq: 1 }),
      });
    });

    // Rapid double-click on the same taskId only dispatches one RPC while in-flight
    let p1!: Promise<boolean>;
    let p2!: Promise<boolean>;
    act(() => {
      p1 = result.current.cancelRemoteBackgroundTask("bg_dup_1");
      p2 = result.current.cancelRemoteBackgroundTask("bg_dup_1");
    });
    const sent = ws.sentOfType("session.background_task.cancel");
    expect(sent).toHaveLength(1);
    expect(sent[0].payload).toMatchObject({
      nodeId: "node-a",
      sessionId: "sess-1",
      taskId: "bg_dup_1",
    });

    // Server returns `not_found` because task completed mid-RTT -> treated as benign no-op
    act(() => {
      ws.simulateMessage({
        type: "error",
        nodeId: "node-a",
        correlationId: sent[0].id,
        payload: { code: "not_found", message: "Background task already finished" },
      });
    });
    const [ok1, ok2] = await Promise.all([p1, p2]);
    expect(ok1).toBe(true);
    expect(ok2).toBe(true);
    expect(onError.mock.calls.filter(([msg]) => msg !== null)).toHaveLength(0);
  });
});
