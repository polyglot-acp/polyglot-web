import { useState } from "react";
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { PolyglotClient } from "../api/client";
import type {
  ConnectionConfig,
  HubEnvelope,
  HubNodeInfo,
  RemoteSessionSnapshot,
} from "../api/types";
import { utf8ByteLength } from "../api/catalogProtocol";
import { useC2CRemote } from "./useC2CRemote";

class FakeWebSocket {
  static instances: FakeWebSocket[] = [];
  readonly url: string;
  readyState = 0;
  sent: string[] = [];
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

  parsedSent(): HubEnvelope<Record<string, unknown>>[] {
    return this.sent.map((raw) => JSON.parse(raw) as HubEnvelope<Record<string, unknown>>);
  }

  lastSentOfType(type: string): HubEnvelope<Record<string, unknown>> | undefined {
    const list = this.parsedSent().filter((env) => env.type === type);
    return list[list.length - 1];
  }
}

function makeMockClient(): PolyglotClient {
  return {
    baseUrl: "https://hub.example.test",
    issueWSTicket: vi.fn(async () => ({
      ok: true,
      ticket: "pgtkt_stability_1",
      expiresAt: new Date(Date.now() + 30_000).toISOString(),
      ttlSeconds: 30,
    })),
    fetchNodeRawFile: vi.fn(),
  } as unknown as PolyglotClient;
}

function makeStreamingSnapshot(nodeId: string, sessionId: string): RemoteSessionSnapshot {
  const initialText = "Hello";
  const initialBytes = utf8ByteLength(initialText);
  return {
    header: {
      id: sessionId,
      nodeId,
      title: `Session ${sessionId}`,
      status: "running",
      workspacePath: "/workspace/demo-app",
      agentId: "codex",
      currentModelId: "gpt-5-codex",
      currentModelLabel: "gpt-5-codex",
      currentModeId: "default",
    },
    seq: 10,
    entries: [
      {
        type: "assistant_message",
        id: "asst_stream_1",
        seq: 10,
        timestamp: "2026-01-01T00:00:01.000Z",
        text: initialText,
        isStreaming: true,
        textSlice: {
          offsetBytes: 0,
          lengthBytes: initialBytes,
          totalBytes: initialBytes,
          isComplete: false,
        },
      },
    ],
    totalEntryCount: 1,
    hasMoreBefore: false,
    nextBeforeCursor: null,
    pendingApprovalIds: [],
    configOptions: [],
    queuedPrompts: [],
    isQueuePaused: false,
    steerPhase: "idle",
    steerBuffer: [],
    backgroundTasks: [],
    plan: [],
    sideBranches: [],
    branchHandles: [],
    mainlineEpoch: 0,
  };
}

const originalWebSocket = globalThis.WebSocket;

describe("useC2CRemote streaming callback reference stability", () => {
  beforeEach(() => {
    FakeWebSocket.instances = [];
    vi.stubGlobal("WebSocket", FakeWebSocket as unknown as typeof WebSocket);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    globalThis.WebSocket = originalWebSocket;
    vi.restoreAllMocks();
  });

  it("keeps sendRemotePrompt and forceInterruptSteer referentially identical across streaming text deltas", async () => {
    const client = makeMockClient();
    const connection: ConnectionConfig = {
      hubUrl: "https://hub.example.test",
      token: "tok_stability",
      demoMode: false,
    };
    const onError = vi.fn();
    const onRemoteSelected = vi.fn();

    const { result, unmount } = renderHook(() => {
      const [nodes, setNodes] = useState<HubNodeInfo[]>([
        {
          nodeId: "node-a",
          name: "Node Alpha",
          online: true,
          agents: [{ id: "codex", name: "Codex", installed: true }],
          sessions: [],
        },
      ]);
      return useC2CRemote({
        client,
        connection,
        nodes,
        setNodes,
        deviceName: "Test Web",
        locale: "en",
        onError,
        onRemoteSelected,
      });
    });

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    const ws = FakeWebSocket.instances[0];
    expect(ws).toBeDefined();

    act(() => {
      ws.simulateOpen();
    });

    act(() => {
      result.current.selectRemoteSession("node-a", "sess-stream");
    });

    const subReq = ws.lastSentOfType("session.subscribe");
    expect(subReq).toBeDefined();

    act(() => {
      ws.simulateMessage({
        type: "session.snapshot",
        nodeId: "node-a",
        correlationId: subReq?.id,
        payload: makeStreamingSnapshot("node-a", "sess-stream"),
      });
    });

    const initialSendRemotePrompt = result.current.sendRemotePrompt;
    const initialForceInterruptSteer = result.current.forceInterruptSteer;
    const initialSession = result.current.activeRemoteSession;
    expect(result.current.isRemoteBusy).toBe(true);

    // Emit multiple high-frequency streaming text deltas while steerPhase stays "idle".
    act(() => {
      ws.simulateMessage({
        type: "session.delta",
        nodeId: "node-a",
        payload: {
          nodeId: "node-a",
          sessionId: "sess-stream",
          seq: 11,
          ops: [{ op: "text_append", entryId: "asst_stream_1", field: "text", delta: ", world" }],
        },
      });
    });

    expect(result.current.activeRemoteSession).not.toBe(initialSession);
    expect(result.current.activeRemoteSession?.entries[0]).toMatchObject({
      type: "assistant_message",
      text: "Hello, world",
    });
    expect({
      sendRemotePromptStable: Object.is(result.current.sendRemotePrompt, initialSendRemotePrompt),
      forceInterruptSteerStable: Object.is(
        result.current.forceInterruptSteer,
        initialForceInterruptSteer,
      ),
    }).toEqual({
      sendRemotePromptStable: true,
      forceInterruptSteerStable: true,
    });

    act(() => {
      ws.simulateMessage({
        type: "session.delta",
        nodeId: "node-a",
        payload: {
          nodeId: "node-a",
          sessionId: "sess-stream",
          seq: 12,
          ops: [{ op: "text_append", entryId: "asst_stream_1", field: "text", delta: "!" }],
        },
      });
    });

    expect(result.current.activeRemoteSession?.entries[0]).toMatchObject({
      type: "assistant_message",
      text: "Hello, world!",
    });
    expect({
      sendRemotePromptStable: Object.is(result.current.sendRemotePrompt, initialSendRemotePrompt),
      forceInterruptSteerStable: Object.is(
        result.current.forceInterruptSteer,
        initialForceInterruptSteer,
      ),
    }).toEqual({
      sendRemotePromptStable: true,
      forceInterruptSteerStable: true,
    });

    // When steerPhase actually transitions to awaiting_tool_boundary, sendRemotePrompt reflects it.
    act(() => {
      ws.simulateMessage({
        type: "session.delta",
        nodeId: "node-a",
        payload: {
          nodeId: "node-a",
          sessionId: "sess-stream",
          seq: 13,
          ops: [{ op: "steer_state_update", phase: "awaiting_tool_boundary", bufferedPrompts: [] }],
        },
      });
    });

    expect(result.current.activeRemoteSession?.steerPhase).toBe("awaiting_tool_boundary");
    await act(async () => {
      const ok = await result.current.sendRemotePrompt("pivot now", { dispatchMode: "steer" });
      expect(ok).toBe(true);
    });
    const sentPrompt = ws.lastSentOfType("prompt.send");
    expect(sentPrompt?.payload).toMatchObject({
      dispatchMode: "steer",
      forceInterrupt: true,
    });

    unmount();
  });
});
