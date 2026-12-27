import { afterEach, describe, expect, it, vi } from "vitest";

import { HubSocket } from "../../core/api/hubSocket";
import type { HubEnvelope } from "../../core/api/types";
import goldenBundle from "./__fixtures__/knowledge_v1_golden.json";
import { KnowledgeClient } from "./knowledgeClient";
import { createInitialKnowledgeState, knowledgeReducer } from "./knowledgeStore";
import {
  KNOWLEDGE_MESSAGE_TYPES,
  parseKnowledgeWireEnvelope,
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

  it("parses all 7 canonical golden wire envelopes and rejects malformed frames", () => {
    expect(goldenBundle.envelopes).toHaveLength(KNOWLEDGE_MESSAGE_TYPES.length);
    const seenTypes = new Set<string>();

    for (const raw of goldenBundle.envelopes) {
      const parsed = parseKnowledgeWireEnvelope(raw);
      expect(parsed).not.toBeNull();
      seenTypes.add(parsed!.type);
    }

    expect(Array.from(seenTypes).sort()).toEqual([...KNOWLEDGE_MESSAGE_TYPES].sort());

    expect(parseKnowledgeWireEnvelope(null)).toBeNull();
    expect(parseKnowledgeWireEnvelope({ version: 2, id: "x", type: "knowledge.changed" })).toBeNull();
    expect(
      parseKnowledgeWireEnvelope({
        version: 1,
        id: "bad-evt",
        type: "knowledge.changed",
        timestamp: "2026-12-27T04:42:00Z",
        payload: { authorityNodeId: "", rev: -1 },
      }),
    ).toBeNull();
  });

  it("correlates snapshot, patches, commit (with UUID clientOpId), and inbound knowledge.changed over HubSocket", async () => {
    const { sock, ws } = await openConnectedHubSocket();
    const kbClient = new KnowledgeClient(sock);

    // 1. fetchSnapshot -> knowledge.snapshot.req / knowledge.snapshot.res
    const snapPromise = kbClient.fetchSnapshot("dev_desktop_home");
    const snapReq = ws.parsedSent()[0];
    expect(snapReq.type).toBe("knowledge.snapshot.req");
    expect(snapReq.nodeId).toBe("dev_desktop_home");
    expect(snapReq.payload).toEqual({
      nodeId: "dev_desktop_home",
      includePruned: false,
      includeArchived: false,
    });

    ws.simulateMessage({
      type: "knowledge.snapshot.res",
      nodeId: "dev_desktop_home",
      correlationId: snapReq.id,
      payload: { ok: true, snapshot: goldenSnapshot },
    });
    const snapRes = await snapPromise;
    expect(snapRes.ok).toBe(true);
    expect(snapRes.snapshot.rev).toBe(7);
    expect(snapRes.snapshot.folders).toHaveLength(2);

    // 2. commitPatch -> auto-generates UUID clientOpId and preserves structured conflict response
    const commitPromise = kbClient.commitPatch("dev_desktop_home", {
      baseRev: 7,
      actor: "user",
      deviceId: "dev_web_browser",
      ops: [
        {
          op: "file_session",
          anchor: {
            nodeId: "dev_pda_android",
            sessionId: "sess_bca13bde1ae0e133",
            entryId: null,
          },
          folderId: "fld-sports-tt",
          tags: ["tag-table-tennis"],
          userPinned: true,
        },
      ],
    });
    const commitReq = ws.parsedSent()[1];
    expect(commitReq.type).toBe("knowledge.patch.commit.req");
    expect(commitReq.nodeId).toBe("dev_desktop_home");
    const sentPatch = (commitReq.payload as { patch: { clientOpId: string; patchId: string } }).patch;
    expect(sentPatch.clientOpId).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
    );
    expect(sentPatch.patchId.length).toBeGreaterThan(0);

    ws.simulateMessage({
      type: "knowledge.patch.commit.res",
      nodeId: "dev_desktop_home",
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

    // 3. Inbound knowledge.changed push triggers subscriber immediately (zero polling)
    const receivedEvents: KnowledgeChangedEvent[] = [];
    const unsubscribe = kbClient.subscribeChanged((evt) => receivedEvents.push(evt));

    const goldenChanged = goldenBundle.envelopes.find((e) => e.type === "knowledge.changed")!;
    ws.simulateMessage(goldenChanged as unknown as Partial<HubEnvelope>);
    expect(receivedEvents).toEqual([{ authorityNodeId: "dev_desktop_home", rev: 8 }]);

    unsubscribe();
    sock.close();
  });

  it("catches up incrementally on knowledge.changed and falls back to snapshot when requiresSnapshot is true", async () => {
    vi.useFakeTimers();
    const { sock, ws } = await openConnectedHubSocket();
    const kbClient = new KnowledgeClient(sock);

    // Cold start -> full snapshot
    let state = createInitialKnowledgeState();
    const coldSync = kbClient.syncFromAuthority("dev_desktop_home", state);
    const req1 = ws.parsedSent()[0];
    expect(req1.type).toBe("knowledge.snapshot.req");
    ws.simulateMessage({
      type: "knowledge.snapshot.res",
      nodeId: "dev_desktop_home",
      correlationId: req1.id,
      payload: { ok: true, snapshot: goldenSnapshot },
    });
    const out1 = await coldSync;
    expect(out1.mode).toBe("snapshot");
    if (out1.mode === "snapshot") {
      state = knowledgeReducer(state, { type: "APPLY_SNAPSHOT", snapshot: out1.snapshot });
    }
    expect(state.rev).toBe(7);

    // Reactive incremental catch-up after inbound knowledge.changed { rev: 8 }
    const catchUpPromise = kbClient.syncFromAuthority("dev_desktop_home", state);
    const req2 = ws.parsedSent()[1];
    expect(req2.type).toBe("knowledge.patches.req");
    expect(req2.payload).toEqual({ nodeId: "dev_desktop_home", afterRev: 7 });

    const commitFixturePatch = (
      goldenBundle.envelopes.find((e) => e.type === "knowledge.patch.commit.req")?.payload as {
        patch: Record<string, unknown>;
      }
    ).patch;
    ws.simulateMessage({
      type: "knowledge.patches.res",
      nodeId: "dev_desktop_home",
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
    expect(state.aliasesByNorm["tt"]?.canonicalTagId).toBe("tag-table-tennis");

    // Large gap -> authority responds requiresSnapshot: true -> automatic fallback to snapshot
    const fallbackPromise = kbClient.syncFromAuthority("dev_desktop_home", state);
    const req3 = ws.parsedSent()[2];
    expect(req3.type).toBe("knowledge.patches.req");
    ws.simulateMessage({
      type: "knowledge.patches.res",
      nodeId: "dev_desktop_home",
      correlationId: req3.id,
      payload: {
        ok: true,
        currentRev: 600,
        requiresSnapshot: true,
        patches: [],
      },
    });
    await vi.advanceTimersByTimeAsync(0);
    const req4 = ws.parsedSent()[3];
    expect(req4.type).toBe("knowledge.snapshot.req");
    ws.simulateMessage({
      type: "knowledge.snapshot.res",
      nodeId: "dev_desktop_home",
      correlationId: req4.id,
      payload: {
        ok: true,
        snapshot: { ...goldenSnapshot, rev: 600 },
      },
    });
    const out3 = await fallbackPromise;
    expect(out3.mode).toBe("snapshot");
    if (out3.mode === "snapshot") {
      expect(out3.snapshot.rev).toBe(600);
    }

    // Zero background polling proof: 10 minutes idle -> zero extra sent frames
    const frameCountBeforeIdle = ws.sent.length;
    await vi.advanceTimersByTimeAsync(10 * 60 * 1000);
    expect(ws.sent.length).toBe(frameCountBeforeIdle);

    sock.close();
  });
});
