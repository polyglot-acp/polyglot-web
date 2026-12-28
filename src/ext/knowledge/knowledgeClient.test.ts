import { afterEach, describe, expect, it, vi } from "vitest";

import { HubSocket } from "../../core/api/hubSocket";
import type { HubEnvelope } from "../../core/api/types";
import goldenBundle from "./__fixtures__/knowledge_v1_golden.json";
import { KnowledgeClient } from "./knowledgeClient";
import { createInitialKnowledgeState, knowledgeReducer } from "./knowledgeStore";
import {
  KNOWLEDGE_MESSAGE_TYPES,
  type KnowledgeChangedEvent,
  type KnowledgeSnapshot,
} from "./types";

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

  close(): void {
    this.readyState = 3;
    this.onclose?.({} as CloseEvent);
  }

  simulateOpen(): void {
    this.readyState = 1;
    this.onopen?.(new Event("open"));
  }

  simulateMessage(envelope: Partial<HubEnvelope>): void {
    const full = {
      version: 1,
      id: envelope.id ?? "srv_kb_1",
      type: envelope.type ?? "ack",
      timestamp: envelope.timestamp ?? new Date().toISOString(),
      ...(envelope.nodeId ? { nodeId: envelope.nodeId } : {}),
      ...(envelope.correlationId ? { correlationId: envelope.correlationId } : {}),
      payload: envelope.payload ?? {},
    };
    this.onmessage?.({ data: JSON.stringify(full) } as MessageEvent);
  }

  parsedSent(): HubEnvelope[] {
    return this.sent.map((raw) => JSON.parse(raw) as HubEnvelope);
  }
}

async function openConnectedHubSocket(): Promise<{ sock: HubSocket; ws: FakeWebSocket }> {
  const sock = new HubSocket(
    {
      baseUrl: "https://hub.example.com",
      issueWSTicket: vi.fn(async () => ({
        ok: true,
        ticket: "pgtkt_kb",
        expiresAt: new Date(Date.now() + 60_000).toISOString(),
        ttlSeconds: 60,
      })),
    },
    {},
    { WebSocketImpl: FakeWebSocket as unknown as typeof WebSocket },
  );
  sock.connect();
  await Promise.resolve();
  const ws = FakeWebSocket.instances[FakeWebSocket.instances.length - 1];
  ws.simulateOpen();
  return { sock, ws };
}

const goldenSnapshot = (
  goldenBundle.envelopes.find((e) => e.type === "knowledge.snapshot.res")?.payload as {
    snapshot: KnowledgeSnapshot;
  }
).snapshot;

describe("ADR 0016 Knowledge wire fixtures & KnowledgeClient", () => {
  afterEach(() => {
    FakeWebSocket.instances = [];
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("aligns golden fixture message types and correlates snapshot, commit, and knowledge.changed over HubSocket", async () => {
    const uniqueGoldenTypes = Array.from(new Set(goldenBundle.envelopes.map((e) => e.type))).sort();
    expect(uniqueGoldenTypes).toEqual([...KNOWLEDGE_MESSAGE_TYPES].sort());

    const { sock, ws } = await openConnectedHubSocket();
    const kbClient = new KnowledgeClient(sock);

    // 1. fetchSnapshot -> knowledge.snapshot.req / knowledge.snapshot.res
    const snapPromise = kbClient.fetchSnapshot("node_desktop_example0001");
    const snapReq = ws.parsedSent()[0];
    expect(snapReq.type).toBe("knowledge.snapshot.req");
    expect(snapReq.nodeId).toBe("node_desktop_example0001");
    expect(snapReq.payload).toEqual({
      nodeId: "node_desktop_example0001",
      includePruned: false,
      includeArchived: false,
    });

    ws.simulateMessage({
      type: "knowledge.snapshot.res",
      nodeId: "node_desktop_example0001",
      correlationId: snapReq.id,
      payload: { ok: true, snapshot: goldenSnapshot },
    });
    const snapRes = await snapPromise;
    expect(snapRes.ok).toBe(true);
    expect(snapRes.snapshot.rev).toBe(7);
    expect(snapRes.snapshot.folders).toHaveLength(2);

    // 2. commitPatch -> auto-generates UUID clientOpId and preserves response
    const commitPromise = kbClient.commitPatch("node_desktop_example0001", {
      baseRev: 7,
      actor: "user",
      deviceId: "dev_web_browser",
      ops: [
        {
          op: "file_session",
          anchor: {
            nodeId: "node_mobile_example0002",
            sessionId: "sess_example0001",
            entryId: null,
          },
          folderId: "fld-docs-example",
          tags: ["tag-docs"],
          userPinned: true,
        },
      ],
    });
    const commitReq = ws.parsedSent()[1];
    expect(commitReq.type).toBe("knowledge.patch.commit.req");
    expect(commitReq.nodeId).toBe("node_desktop_example0001");
    const sentPatch = (commitReq.payload as { patch: { clientOpId: string; patchId: string } })
      .patch;
    expect(sentPatch.clientOpId).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
    );
    expect(sentPatch.patchId.length).toBeGreaterThan(0);

    ws.simulateMessage({
      type: "knowledge.patch.commit.res",
      nodeId: "node_desktop_example0001",
      correlationId: commitReq.id,
      payload: {
        ok: true,
        rev: 8,
        duplicate: false,
        appliedOpCount: 1,
        skippedOpCount: 0,
        conflictCode: null,
        error: null,
      },
    });
    const commitRes = await commitPromise;
    expect(commitRes.response.ok).toBe(true);
    expect(commitRes.response.rev).toBe(8);

    // 3. Inbound knowledge.changed push triggers subscriber immediately and ignores malformed payloads
    const receivedEvents: KnowledgeChangedEvent[] = [];
    const unsubscribe = kbClient.subscribeChanged((evt) => receivedEvents.push(evt));

    const goldenChanged = goldenBundle.envelopes.find((e) => e.type === "knowledge.changed")!;
    ws.simulateMessage(goldenChanged as unknown as Partial<HubEnvelope>);
    ws.simulateMessage({
      type: "knowledge.changed",
      payload: { authorityNodeId: "", rev: -1 },
    });
    expect(receivedEvents).toEqual([{ authorityNodeId: "node_desktop_example0001", rev: 8 }]);

    unsubscribe();
    sock.close();
  });

  it("catches up incrementally, falls back to snapshot on requiresSnapshot or truncated pages, and performs zero idle polling", async () => {
    vi.useFakeTimers();
    const { sock, ws } = await openConnectedHubSocket();
    const kbClient = new KnowledgeClient(sock);

    // Cold start -> full snapshot
    let state = createInitialKnowledgeState();
    const coldSync = kbClient.syncFromAuthority("node_desktop_example0001", state);
    const req1 = ws.parsedSent()[0];
    expect(req1.type).toBe("knowledge.snapshot.req");
    ws.simulateMessage({
      type: "knowledge.snapshot.res",
      nodeId: "node_desktop_example0001",
      correlationId: req1.id,
      payload: { ok: true, snapshot: goldenSnapshot },
    });
    const out1 = await coldSync;
    expect(out1.mode).toBe("snapshot");
    if (out1.mode === "snapshot") {
      state = knowledgeReducer(state, { type: "APPLY_SNAPSHOT", snapshot: out1.snapshot });
    }
    expect(state.rev).toBe(7);

    // Incremental catch-up
    const catchUpPromise = kbClient.syncFromAuthority("node_desktop_example0001", state);
    const req2 = ws.parsedSent()[1];
    expect(req2.type).toBe("knowledge.patches.req");
    expect(req2.payload).toEqual({ nodeId: "node_desktop_example0001", afterRev: 7 });

    const commitFixturePatch = (
      goldenBundle.envelopes.find((e) => e.type === "knowledge.patch.commit.req")?.payload as {
        patch: Record<string, unknown>;
      }
    ).patch;
    ws.simulateMessage({
      type: "knowledge.patches.res",
      nodeId: "node_desktop_example0001",
      correlationId: req2.id,
      payload: {
        ok: true,
        currentRev: 8,
        requiresSnapshot: false,
        patches: [{ ...commitFixturePatch, rev: 8 }],
      },
    });
    const out2 = await catchUpPromise;
    expect(out2.mode).toBe("patches");
    if (out2.mode === "patches") {
      state = knowledgeReducer(state, {
        type: "APPLY_PATCHES",
        patches: out2.patches,
        currentRev: out2.currentRev,
      });
    }
    expect(state.rev).toBe(8);
    expect(state.aliasesByNorm["specs"]?.canonicalTagId).toBe("tag-docs");

    // Truncated page (maxPatchRev 9 < currentRev 25) -> automatic snapshot fallback (never skip rev 10..25)
    const truncatedPromise = kbClient.syncFromAuthority("node_desktop_example0001", state);
    const req3 = ws.parsedSent()[2];
    expect(req3.type).toBe("knowledge.patches.req");
    ws.simulateMessage({
      type: "knowledge.patches.res",
      nodeId: "node_desktop_example0001",
      correlationId: req3.id,
      payload: {
        ok: true,
        currentRev: 25,
        requiresSnapshot: false,
        patches: [{ ...commitFixturePatch, rev: 9 }],
      },
    });
    await vi.advanceTimersByTimeAsync(0);
    const req4 = ws.parsedSent()[3];
    expect(req4.type).toBe("knowledge.snapshot.req");
    ws.simulateMessage({
      type: "knowledge.snapshot.res",
      nodeId: "node_desktop_example0001",
      correlationId: req4.id,
      payload: {
        ok: true,
        snapshot: { ...goldenSnapshot, rev: 25 },
      },
    });
    const out3 = await truncatedPromise;
    expect(out3.mode).toBe("snapshot");
    if (out3.mode === "snapshot") {
      expect(out3.snapshot.rev).toBe(25);
    }

    // Zero background polling proof: 10 minutes idle -> zero extra sent frames
    const frameCountBeforeIdle = ws.sent.length;
    await vi.advanceTimersByTimeAsync(10 * 60 * 1000);
    expect(ws.sent.length).toBe(frameCountBeforeIdle);

    sock.close();
  });
});
