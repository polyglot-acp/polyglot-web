import { afterEach, describe, expect, it, vi } from "vitest";

import { ApiError } from "./client";
import {
  DEFAULT_RECONNECT_BACKOFF_MS,
  HubRpcError,
  HubSocket,
  deriveHubWebSocketUrl,
} from "./hubSocket";
import type { HubEnvelope } from "./types";

class FakeWebSocket {
  static instances: FakeWebSocket[] = [];
  readonly url: string;
  readyState = 0; // CONNECTING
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

  parsedSent(): HubEnvelope[] {
    return this.sent.map((raw) => JSON.parse(raw) as HubEnvelope);
  }
}

describe("HubSocket", () => {
  afterEach(() => {
    FakeWebSocket.instances = [];
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("derives ws:// and wss:// URLs from http(s) Hub base URLs", () => {
    expect(deriveHubWebSocketUrl("https://hub.example.com/", "pgtkt_abc")).toBe(
      "wss://hub.example.com/v1/ws?ticket=pgtkt_abc",
    );
    expect(deriveHubWebSocketUrl("http://localhost:8787", "pgtkt_123")).toBe(
      "ws://localhost:8787/v1/ws?ticket=pgtkt_123",
    );
  });

  it("mints a ticket, opens /v1/ws?ticket=..., reconnects with exponential backoff, and preserves fromSeq", async () => {
    vi.useFakeTimers();

    let ticketSeq = 0;
    const issueWSTicket = vi.fn(async () => {
      ticketSeq += 1;
      return {
        ok: true,
        ticket: `pgtkt_${ticketSeq}`,
        expiresAt: new Date(Date.now() + 30_000).toISOString(),
        ttlSeconds: 30,
      };
    });

    const snapshots: number[] = [];
    const deltas: number[] = [];
    const statuses: string[] = [];

    const sock = new HubSocket(
      { baseUrl: "https://hub.example.com", issueWSTicket },
      {
        onStatusChange: (s) => statuses.push(s),
        onSessionSnapshot: (_nodeId, snap) => snapshots.push(snap.seq),
        onSessionDelta: (_nodeId, delta) => deltas.push(delta.seq),
      },
      { WebSocketImpl: FakeWebSocket as unknown as typeof WebSocket },
    );

    sock.connect();
    await vi.advanceTimersByTimeAsync(0);

    expect(issueWSTicket).toHaveBeenCalledTimes(1);
    expect(FakeWebSocket.instances).toHaveLength(1);
    expect(FakeWebSocket.instances[0].url).toBe(
      "wss://hub.example.com/v1/ws?ticket=pgtkt_1",
    );

    // Subscribe before open -> automatically flushed on open
    sock.subscribeSession("node-1", "sess-1", "manual");
    FakeWebSocket.instances[0].simulateOpen();
    expect(sock.getStatus()).toBe("connected");

    const firstSub = FakeWebSocket.instances[0].parsedSent()[0];
    expect(firstSub.type).toBe("session.subscribe");
    expect(firstSub.nodeId).toBe("node-1");
    expect(firstSub.payload).toEqual({
      sessionId: "sess-1",
      trigger: "manual",
      includeThoughts: true,
    });

    // Deliver snapshot seq 3 and delta seq 5
    FakeWebSocket.instances[0].simulateMessage({
      type: "session.snapshot",
      nodeId: "node-1",
      payload: {
        header: { id: "sess-1", title: "Demo" },
        seq: 3,
        entries: [],
        totalEntryCount: 0,
        hasMoreBefore: false,
        nextBeforeCursor: null,
        pendingApprovalIds: [],
      },
    });
    FakeWebSocket.instances[0].simulateMessage({
      type: "session.delta",
      nodeId: "node-1",
      payload: {
        nodeId: "node-1",
        sessionId: "sess-1",
        seq: 5,
        ops: [],
      },
    });
    expect(snapshots).toEqual([3]);
    expect(deltas).toEqual([5]);

    // Drop connection -> verify exponential backoff: 2s, 4s, 8s, 16s, 30s
    FakeWebSocket.instances[0].simulateDrop();
    expect(sock.getStatus()).toBe("reconnecting");

    for (let i = 0; i < DEFAULT_RECONNECT_BACKOFF_MS.length; i += 1) {
      const delay = DEFAULT_RECONNECT_BACKOFF_MS[i];
      const beforeCount = FakeWebSocket.instances.length;

      // Just before delay -> not yet reconnected
      await vi.advanceTimersByTimeAsync(delay - 10);
      expect(FakeWebSocket.instances).toHaveLength(beforeCount);

      // At delay -> mints a fresh ticket and opens new WS
      await vi.advanceTimersByTimeAsync(10);
      expect(FakeWebSocket.instances).toHaveLength(beforeCount + 1);
      expect(FakeWebSocket.instances[beforeCount].url).toBe(
        `wss://hub.example.com/v1/ws?ticket=pgtkt_${beforeCount + 1}`,
      );

      // Keep failing until the last step so we traverse full 2s->4s->8s->16s->30s curve
      if (i < DEFAULT_RECONNECT_BACKOFF_MS.length - 1) {
        FakeWebSocket.instances[beforeCount].simulateDrop();
      }
    }

    // Reconnect succeeds -> re-subscribes with preserved fromSeq = 5
    const recoveredWs = FakeWebSocket.instances[FakeWebSocket.instances.length - 1];
    recoveredWs.simulateOpen();
    expect(sock.getStatus()).toBe("connected");

    const resub = recoveredWs.parsedSent()[0];
    expect(resub.type).toBe("session.subscribe");
    expect(resub.nodeId).toBe("node-1");
    expect(resub.payload).toEqual({
      sessionId: "sess-1",
      trigger: "auto",
      fromSeq: 5,
      includeThoughts: true,
    });

    // Clean close stops all reconnect timers permanently
    const totalTicketsBeforeClose = issueWSTicket.mock.calls.length;
    sock.close();
    expect(sock.getStatus()).toBe("closed");

    await vi.advanceTimersByTimeAsync(60_000);
    expect(issueWSTicket).toHaveBeenCalledTimes(totalTicketsBeforeClose);
    expect(statuses[statuses.length - 1]).toBe("closed");
  });

  it("correlates session.create RPC ack and stops retrying on 401 auth errors", async () => {
    const issueWSTicket = vi.fn(async () => ({
      ok: true,
      ticket: "pgtkt_rpc",
      expiresAt: new Date(Date.now() + 30_000).toISOString(),
      ttlSeconds: 30,
    }));

    const sock = new HubSocket(
      { baseUrl: "http://localhost:8787", issueWSTicket },
      {},
      { WebSocketImpl: FakeWebSocket as unknown as typeof WebSocket },
    );

    sock.connect();
    await Promise.resolve();
    const ws = FakeWebSocket.instances[0];
    ws.simulateOpen();

    const createPromise = sock.createSession({
      nodeId: "node-a",
      projectId: "proj-1",
      workspacePath: "/workspace/demo",
      agentId: "codex",
      title: "Fix bug",
    });

    const sent = ws.parsedSent();
    expect(sent).toHaveLength(1);
    expect(sent[0].type).toBe("session.create");
    expect(sent[0].payload).toMatchObject({
      nodeId: "node-a",
      projectId: "proj-1",
      workspacePath: "/workspace/demo",
      agentId: "codex",
      title: "Fix bug",
      select: false,
    });

    ws.simulateMessage({
      type: "ack",
      nodeId: "node-a",
      correlationId: sent[0].id,
      payload: {
        ok: true,
        session: {
          id: "sess_created_99",
          nodeId: "node-a",
          title: "Fix bug",
          agentId: "codex",
          status: "idle",
        },
      },
    });

    const created = await createPromise;
    expect(created.sessionId).toBe("sess_created_99");
    expect(created.session?.title).toBe("Fix bug");
    sock.close();

    // Verify 401 auth failure triggers onAuthError and does not retry
    vi.useFakeTimers();
    const onAuthError = vi.fn();
    const failingClient = {
      baseUrl: "http://localhost:8787",
      issueWSTicket: vi.fn(async () => {
        throw new ApiError(401, "Unauthorized");
      }),
    };
    const authSock = new HubSocket(
      failingClient,
      { onAuthError },
      { WebSocketImpl: FakeWebSocket as unknown as typeof WebSocket },
    );
    authSock.connect();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(onAuthError).toHaveBeenCalledTimes(1);
    expect(failingClient.issueWSTicket).toHaveBeenCalledTimes(1);
    authSock.close();
  });

  it("handles setSessionConfig, switchProvider, and readNodeFile correlated RPCs", async () => {
    const mockClient = {
      baseUrl: "http://localhost:8787",
      issueWSTicket: vi.fn(async () => ({
        ok: true,
        ticket: "pgtkt_rpc_parity",
        expiresAt: new Date(Date.now() + 30_000).toISOString(),
        ttlSeconds: 30,
      })),
    };

    const sock = new HubSocket(
      mockClient,
      {},
      { WebSocketImpl: FakeWebSocket as unknown as typeof WebSocket },
    );
    sock.connect();
    await Promise.resolve();
    const ws = FakeWebSocket.instances[0];
    ws.simulateOpen();

    // 1. session.config.set
    const cfgPromise = sock.setSessionConfig({
      nodeId: "node-a",
      sessionId: "sess-1",
      configId: "thought_level",
      value: "high",
    });
    const cfgEnv = ws.parsedSent()[0];
    expect(cfgEnv.type).toBe("session.config.set");
    expect(cfgEnv.payload).toMatchObject({
      nodeId: "node-a",
      sessionId: "sess-1",
      configId: "thought_level",
      value: "high",
    });
    ws.simulateMessage({
      type: "ack",
      nodeId: "node-a",
      correlationId: cfgEnv.id,
      payload: { ok: true },
    });
    await cfgPromise;

    // 2. session.switch_provider
    const switchPromise = sock.switchProvider({
      nodeId: "node-a",
      sessionId: "sess-1",
      targetAgentId: "antigravity",
    });
    const switchEnv = ws.parsedSent()[1];
    expect(switchEnv.type).toBe("session.switch_provider");
    expect(switchEnv.payload).toMatchObject({
      nodeId: "node-a",
      sessionId: "sess-1",
      targetAgentId: "antigravity",
    });
    ws.simulateMessage({
      type: "ack",
      nodeId: "node-a",
      correlationId: switchEnv.id,
      payload: {
        ok: true,
        session: {
          id: "sess-1",
          nodeId: "node-a",
          agentId: "antigravity",
          title: "Switched Thread",
        },
        configOptions: [
          {
            id: "model",
            name: "Model",
            category: "model",
            currentValue: "gemini-4-hydrogen",
            options: [{ value: "gemini-4-hydrogen", name: "Gemini 4 Hydrogen" }],
          },
        ],
      },
    });
    const switched = await switchPromise;
    expect(switched.session?.agentId).toBe("antigravity");
    expect(switched.configOptions).toHaveLength(1);

    // 3. node.file.read
    const filePromise = sock.readNodeFile({
      nodeId: "node-a",
      path: "src/App.tsx",
      workspacePath: "/workspace/demo",
    });
    const fileEnv = ws.parsedSent()[2];
    expect(fileEnv.type).toBe("node.file.read");
    expect(fileEnv.payload).toMatchObject({
      nodeId: "node-a",
      path: "src/App.tsx",
      workspacePath: "/workspace/demo",
    });
    ws.simulateMessage({
      type: "ack",
      nodeId: "node-a",
      correlationId: fileEnv.id,
      payload: {
        ok: true,
        file: {
          path: "src/App.tsx",
          resolvedPath: "/workspace/demo/src/App.tsx",
          exists: true,
          isBinary: false,
          mimeType: "text/typescript",
          text: "export function App() {}",
        },
      },
    });
    const fileRes = await filePromise;
    expect(fileRes.exists).toBe(true);
    expect(fileRes.text).toBe("export function App() {}");

    // 4. session.background_task.cancel
    const bgCancelPromise = sock.cancelBackgroundTask("node-a", "sess-1", "bg_42");
    const bgCancelEnv = ws.parsedSent()[3];
    expect(bgCancelEnv.type).toBe("session.background_task.cancel");
    expect(bgCancelEnv.nodeId).toBe("node-a");
    expect(bgCancelEnv.payload).toMatchObject({
      nodeId: "node-a",
      sessionId: "sess-1",
      taskId: "bg_42",
    });
    ws.simulateMessage({
      type: "ack",
      nodeId: "node-a",
      correlationId: bgCancelEnv.id,
      payload: { ok: true, detail: "background_task_cancelled" },
    });
    await bgCancelPromise;

    sock.close();
  });

  it("handles session.entries.page and node.sessions.list pagination RPCs", async () => {
    const mockClient = {
      baseUrl: "http://localhost:8787",
      issueWSTicket: vi.fn(async () => ({
        ok: true,
        ticket: "pgtkt_page",
        expiresAt: new Date(Date.now() + 30_000).toISOString(),
        ttlSeconds: 30,
      })),
    };

    const sock = new HubSocket(
      mockClient,
      {},
      { WebSocketImpl: FakeWebSocket as unknown as typeof WebSocket },
    );
    sock.connect();
    await Promise.resolve();
    const ws = FakeWebSocket.instances[0];
    ws.simulateOpen();

    // 1. session.entries.page
    const pagePromise = sock.fetchSessionEntriesPage({
      nodeId: "node-a",
      sessionId: "sess-1",
      beforeCursor: { entrySeq: 41, textEndByte: null },
      maxEntries: 25,
    });
    const pageEnv = ws.parsedSent()[0];
    expect(pageEnv.type).toBe("session.entries.page");
    expect(pageEnv.payload).toEqual({
      nodeId: "node-a",
      sessionId: "sess-1",
      beforeCursor: { entrySeq: 41, textEndByte: null },
      maxEntries: 25,
    });
    ws.simulateMessage({
      type: "session.entries.page.result",
      nodeId: "node-a",
      correlationId: pageEnv.id,
      payload: {
        sessionId: "sess-1",
        totalEntryCount: 100,
        hasMoreBefore: true,
        nextBeforeCursor: { entrySeq: 16, textEndByte: null },
        entries: [
          {
            type: "user_prompt",
            id: "e_16",
            seq: 16,
            timestamp: "2026-12-30T10:00:00Z",
            text: "older turn",
            textSlice: {
              offsetBytes: 0,
              lengthBytes: 10,
              totalBytes: 10,
              isComplete: true,
            },
          },
        ],
      },
    });
    const pageRes = await pagePromise;
    expect(pageRes.totalEntryCount).toBe(100);
    expect(pageRes.hasMoreBefore).toBe(true);
    expect(pageRes.nextBeforeCursor).toEqual({ entrySeq: 16, textEndByte: null });
    expect(pageRes.entries).toHaveLength(1);

    // 2. node.sessions.list
    const listPromise = sock.listNodeSessions({
      nodeId: "node-a",
      limit: 20,
      offset: 50,
    });
    const listEnv = ws.parsedSent()[1];
    expect(listEnv.type).toBe("node.sessions.list");
    expect(listEnv.payload).toEqual({
      nodeId: "node-a",
      limit: 20,
      offset: 50,
    });
    ws.simulateMessage({
      type: "ack",
      nodeId: "node-a",
      correlationId: listEnv.id,
      payload: {
        ok: true,
        totalCount: 90,
        limit: 20,
        offset: 50,
        hasMore: true,
        nextOffset: 70,
        sessions: [{ id: "sess_51", title: "Older Desktop Session" }],
      },
    });
    const listRes = await listPromise;
    expect(listRes.totalCount).toBe(90);
    expect(listRes.hasMore).toBe(true);
    expect(listRes.nextOffset).toBe(70);
    expect(listRes.sessions[0].nodeId).toBe("node-a");
    sock.close();
  });

  it("correlates ADR 0007 *.result frames (broadcast, land, land_batch, peek, reset, dispose) and emits unsolicited session.branch.disposed", async () => {
    const mockClient = {
      baseUrl: "http://localhost:8787",
      issueWSTicket: vi.fn(async () => ({
        ok: true,
        ticket: "pgtkt_adr7",
        expiresAt: new Date(Date.now() + 30_000).toISOString(),
        ttlSeconds: 30,
      })),
    };
    const disposedEvents: Array<{ nodeId: string; branchId: string }> = [];

    const sock = new HubSocket(
      mockClient,
      {
        onBranchDisposed: (nodeId, payload) =>
          disposedEvents.push({ nodeId, branchId: payload.branchId }),
      },
      { WebSocketImpl: FakeWebSocket as unknown as typeof WebSocket },
    );
    sock.connect();
    await Promise.resolve();
    const ws = FakeWebSocket.instances[0];
    ws.simulateOpen();

    // 1. session.branch.broadcast -> session.branch.broadcast.result
    const bcPromise = sock.broadcastBranches({
      nodeId: "node-a",
      sessionId: "sess-1",
      prompt: "Compare plans",
      targets: [{ agentProfileId: "codex" }, { agentProfileId: "agy" }],
      autoLand: false,
      returnPolicy: "manual",
    });
    const bcEnv = ws.parsedSent()[0];
    expect(bcEnv.type).toBe("session.branch.broadcast");
    ws.simulateMessage({
      type: "session.branch.broadcast.result",
      nodeId: "node-a",
      correlationId: bcEnv.id,
      payload: {
        sessionId: "sess-1",
        anchorEntryId: "u1",
        mainlineEpoch: 1,
        branches: [
          {
            branchId: "br-1",
            anchorEntryId: "u1",
            agentProfileId: "codex",
            status: "active",
            mainlineEpoch: 1,
            createdAt: "2026-12-16T12:00:00Z",
          },
        ],
      },
    });
    const bcRes = await bcPromise;
    expect(bcRes.anchorEntryId).toBe("u1");
    expect(bcRes.branches).toHaveLength(1);

    // 2. session.branch.land_batch -> session.branch.land_batch.result
    const batchPromise = sock.landBranchesBatch({
      nodeId: "node-a",
      sessionId: "sess-1",
      branchIds: ["br-1", "br-2"],
      switchAdopted: false,
      landedBy: "user",
    });
    const batchEnv = ws.parsedSent()[1];
    expect(batchEnv.type).toBe("session.branch.land_batch");
    expect(batchEnv.payload).toMatchObject({
      sessionId: "sess-1",
      branchIds: ["br-1", "br-2"],
      switchAdopted: false,
    });
    ws.simulateMessage({
      type: "session.branch.land_batch.result",
      nodeId: "node-a",
      correlationId: batchEnv.id,
      payload: {
        sessionId: "sess-1",
        mainlineEpoch: 1,
        items: [
          { branchId: "br-1", summaryEntryId: "land-1", directInserted: true, disposedUpstream: true },
          { branchId: "br-2", summaryEntryId: "land-2", directInserted: true, disposedUpstream: true },
        ],
      },
    });
    const batchRes = await batchPromise;
    expect(batchRes.items).toHaveLength(2);

    // 3. session.branch.peek -> session.branch.peek.result
    const peekPromise = sock.peekBranch({
      nodeId: "node-a",
      sessionId: "sess-1",
      branchId: "br-1",
      includeSiblingSummaries: true,
    });
    const peekEnv = ws.parsedSent()[2];
    expect(peekEnv.type).toBe("session.branch.peek");
    ws.simulateMessage({
      type: "session.branch.peek.result",
      nodeId: "node-a",
      correlationId: peekEnv.id,
      payload: {
        sessionId: "sess-1",
        mainlineEpoch: 1,
        mainlineDelta: [],
        siblingSummaries: [
          {
            branchId: "br-2",
            agentProfileId: "agy",
            status: "active",
            anchorEntryId: "u1",
            summaryPreview: "Hybrid approach",
          },
        ],
      },
    });
    const peekRes = await peekPromise;
    expect(peekRes.siblingSummaries[0]?.branchId).toBe("br-2");

    // 4. session.mainline.reset -> session.mainline.reset.result
    const resetPromise = sock.resetMainline({
      nodeId: "node-a",
      sessionId: "sess-1",
      anchorEntryId: "u1",
    });
    const resetEnv = ws.parsedSent()[3];
    expect(resetEnv.type).toBe("session.mainline.reset");
    ws.simulateMessage({
      type: "session.mainline.reset.result",
      nodeId: "node-a",
      correlationId: resetEnv.id,
      payload: {
        sessionId: "sess-1",
        anchorEntryId: "u1",
        previousEpoch: 1,
        mainlineEpoch: 2,
        detachedEntryIds: ["e-2"],
        detachedBranchIds: ["br-1"],
        invalidatedHandleKeys: [],
      },
    });
    const resetRes = await resetPromise;
    expect(resetRes.mainlineEpoch).toBe(2);

    // 5. Unsolicited session.branch.disposed fan-out fires onBranchDisposed
    ws.simulateMessage({
      type: "session.branch.disposed",
      nodeId: "node-a",
      payload: {
        sessionId: "sess-1",
        branchId: "br-agent-auto",
        agentProfileId: "codex",
        reason: "landed",
        closedUpstream: true,
      },
    });
    expect(disposedEvents).toEqual([{ nodeId: "node-a", branchId: "br-agent-auto" }]);
    sock.close();
  });

  it("forwards ADR 0007 v2 mergeGroupId, skipSummarization, summarized, includeAnchor, unlandedBranchIds, and noOp", async () => {
    const mockClient = {
      baseUrl: "http://localhost:8787",
      issueWSTicket: vi.fn(async () => ({
        ok: true,
        ticket: "pgtkt_v2",
        expiresAt: new Date(Date.now() + 30_000).toISOString(),
        ttlSeconds: 30,
      })),
    };
    const sock = new HubSocket(
      mockClient,
      {},
      { WebSocketImpl: FakeWebSocket as unknown as typeof WebSocket },
    );
    sock.connect();
    await Promise.resolve();
    const ws = FakeWebSocket.instances[0];
    ws.simulateOpen();

    // 1. session.branch.land with mergeGroupId + skipSummarization -> returns mergeGroupId + summarized
    const landPromise = sock.landBranch({
      nodeId: "node-a",
      sessionId: "sess-1",
      branchId: "br-1",
      mergeGroupId: "mg-42",
      skipSummarization: false,
    });
    const landEnv = ws.parsedSent()[0];
    expect(landEnv.payload).toMatchObject({
      branchId: "br-1",
      mergeGroupId: "mg-42",
      skipSummarization: false,
    });
    ws.simulateMessage({
      type: "session.branch.land.result",
      nodeId: "node-a",
      correlationId: landEnv.id,
      payload: {
        sessionId: "sess-1",
        branchId: "br-1",
        summaryEntryId: "sum-1",
        mergeGroupId: "mg-42",
        mainlineEpoch: 1,
        directInserted: false,
        summarized: true,
        disposedUpstream: true,
      },
    });
    const landRes = await landPromise;
    expect(landRes.mergeGroupId).toBe("mg-42");
    expect(landRes.summarized).toBe(true);

    // 2. session.branch.land_batch with mergeGroupId + skipSummarization
    const batchPromise = sock.landBranchesBatch({
      nodeId: "node-a",
      sessionId: "sess-1",
      branchIds: ["br-1", "br-2"],
      mergeGroupId: "mg-99",
      skipSummarization: true,
    });
    const batchEnv = ws.parsedSent()[1];
    expect(batchEnv.payload).toMatchObject({
      branchIds: ["br-1", "br-2"],
      mergeGroupId: "mg-99",
      skipSummarization: true,
    });
    ws.simulateMessage({
      type: "session.branch.land_batch.result",
      nodeId: "node-a",
      correlationId: batchEnv.id,
      payload: {
        sessionId: "sess-1",
        mainlineEpoch: 1,
        mergeGroupId: "mg-99",
        items: [
          {
            branchId: "br-1",
            summaryEntryId: "sum-1",
            mergeGroupId: "mg-99",
            directInserted: true,
            summarized: false,
            disposedUpstream: true,
          },
        ],
      },
    });
    const batchRes = await batchPromise;
    expect(batchRes.mergeGroupId).toBe("mg-99");
    expect(batchRes.items[0]?.summarized).toBe(false);

    // 3. session.mainline.reset with includeAnchor -> returns unlandedBranchIds + noOp
    const resetPromise = sock.resetMainline({
      nodeId: "node-a",
      sessionId: "sess-1",
      anchorEntryId: "u2",
      includeAnchor: true,
    });
    const resetEnv = ws.parsedSent()[2];
    expect(resetEnv.payload).toMatchObject({
      anchorEntryId: "u2",
      includeAnchor: true,
    });
    ws.simulateMessage({
      type: "session.mainline.reset.result",
      nodeId: "node-a",
      correlationId: resetEnv.id,
      payload: {
        sessionId: "sess-1",
        anchorEntryId: "u2",
        previousEpoch: 1,
        mainlineEpoch: 2,
        detachedEntryIds: ["u2", "land-1"],
        detachedBranchIds: [],
        unlandedBranchIds: ["br-early"],
        invalidatedHandleKeys: [],
        noOp: false,
      },
    });
    const resetRes = await resetPromise;
    expect(resetRes.unlandedBranchIds).toEqual(["br-early"]);
    expect(resetRes.noOp).toBe(false);
    sock.close();
  });

  it("preserves HubRpcError code on error/rejected ack and routes arbitrary correlated replies without consuming push frames", async () => {
    const onSessionSnapshot = vi.fn();
    const onBranchDisposed = vi.fn();
    const mockClient = {
      baseUrl: "http://localhost:8787",
      issueWSTicket: vi.fn(async () => ({
        ok: true,
        ticket: "pgtkt_rpc_errors",
        expiresAt: new Date(Date.now() + 30_000).toISOString(),
        ttlSeconds: 30,
      })),
    };

    const sock = new HubSocket(
      mockClient,
      { onSessionSnapshot, onBranchDisposed },
      { WebSocketImpl: FakeWebSocket as unknown as typeof WebSocket },
    );
    sock.connect();
    await Promise.resolve();
    const ws = FakeWebSocket.instances[0];
    ws.simulateOpen();

    // 1. Correlated `error` envelope rejects with HubRpcError preserving `code`, `retryable`, `details`
    const errPromise = sock.landBranchesBatch({
      nodeId: "node-a",
      sessionId: "sess-1",
      branchIds: ["br-1"],
    });
    const errEnv = ws.parsedSent()[0];
    ws.simulateMessage({
      type: "error",
      nodeId: "node-a",
      correlationId: errEnv.id,
      payload: {
        code: "unsupported_type",
        message: "Unknown message type",
        retryable: false,
        details: { messageType: "session.branch.land_batch" },
      },
    });
    await expect(errPromise).rejects.toSatisfy((err: unknown) => {
      expect(err).toBeInstanceOf(HubRpcError);
      const rpcErr = err as HubRpcError;
      expect(rpcErr.code).toBe("unsupported_type");
      expect(rpcErr.message).toBe("Unknown message type");
      expect(rpcErr.retryable).toBe(false);
      expect(rpcErr.details).toEqual({ messageType: "session.branch.land_batch" });
      return true;
    });

    // 2. Rejected `ack` with `ok: false` also throws HubRpcError preserving `code`
    const ackRejectPromise = sock.setSessionConfig({
      nodeId: "node-a",
      sessionId: "sess-1",
      configId: "model",
      value: "bad",
    });
    const ackRejectEnv = ws.parsedSent()[1];
    ws.simulateMessage({
      type: "ack",
      nodeId: "node-a",
      correlationId: ackRejectEnv.id,
      payload: {
        ok: false,
        code: "invalid_config",
        detail: "Unsupported model",
      },
    });
    await expect(ackRejectPromise).rejects.toMatchObject({
      name: "HubRpcError",
      code: "invalid_config",
      message: "Unsupported model",
    });

    // 3. Push/stream frame carrying matching correlationId MUST NOT consume pending RPC,
    //    while arbitrary non-push reply type resolves cleanly via generic correlationId routing
    const genericPromise = sock.sendRpc<{ ok: boolean; value: number }>(
      "custom.rpc.req",
      { probe: true },
      "node-a",
    );
    const genericEnv = ws.parsedSent()[2];

    ws.simulateMessage({
      type: "session.snapshot",
      nodeId: "node-a",
      correlationId: genericEnv.id,
      payload: {
        header: { id: "sess-1", nodeId: "node-a", status: "running" },
        seq: 1,
        entries: [],
        totalEntryCount: 0,
        hasMoreBefore: false,
        nextBeforeCursor: null,
        pendingApprovalIds: [],
      },
    });
    expect(onSessionSnapshot).toHaveBeenCalledTimes(1);

    ws.simulateMessage({
      type: "custom.rpc.reply",
      nodeId: "node-a",
      correlationId: genericEnv.id,
      payload: { ok: true, value: 42 },
    });
    await expect(genericPromise).resolves.toEqual({ ok: true, value: 42 });

    // 4. Correlated `session.branch.disposed` both resolves pending RPC and fires onBranchDisposed
    const disposePromise = sock.disposeBranch({
      nodeId: "node-a",
      sessionId: "sess-1",
      branchId: "br-9",
    });
    const disposeEnv = ws.parsedSent()[3];
    ws.simulateMessage({
      type: "session.branch.disposed",
      nodeId: "node-a",
      correlationId: disposeEnv.id,
      payload: {
        nodeId: "node-a",
        sessionId: "sess-1",
        branchId: "br-9",
      },
    });
    await disposePromise;
    expect(onBranchDisposed).toHaveBeenCalledWith(
      "node-a",
      expect.objectContaining({ sessionId: "sess-1", branchId: "br-9" }),
    );
    sock.close();
  });

  it("dispatches orchestration.child_completed push frames with childTitle without consuming pending RPCs", async () => {
    const onChildCompleted = vi.fn();
    const sock = new HubSocket(
      {
        baseUrl: "http://localhost:8787",
        issueWSTicket: vi.fn(async () => ({
          ok: true,
          ticket: "pgtkt_child_evt",
          expiresAt: new Date(Date.now() + 30_000).toISOString(),
          ttlSeconds: 30,
        })),
      },
      { onChildCompleted },
      { WebSocketImpl: FakeWebSocket as unknown as typeof WebSocket },
    );

    sock.connect();
    await Promise.resolve();
    const ws = FakeWebSocket.instances[0];
    ws.simulateOpen();

    const rpcPromise = sock.sendRpc<{ ok: boolean }>("custom.probe", {}, "node-desktop-1");
    const rpcEnv = ws.parsedSent()[0];

    ws.simulateMessage({
      type: "orchestration.child_completed",
      nodeId: "node-worker-2",
      correlationId: rpcEnv.id,
      timestamp: "2026-12-28T09:31:00Z",
      payload: {
        parentNodeId: "node-desktop-1",
        parentSessionId: "sess-parent-1",
        childSessionId: "sess-child-100",
        childTitle: "Acme Utils CI Audit",
        sourceNodeId: "node-worker-2",
        sourceSessionId: "sess-child-100",
        status: "failed",
        summary: "Build failed: missing lockfile entry.",
        completedAt: "2026-12-28T09:31:00Z",
        notifyParentOnComplete: true,
      },
    });

    expect(onChildCompleted).toHaveBeenCalledTimes(1);
    expect(onChildCompleted).toHaveBeenCalledWith(
      expect.objectContaining({
        parentNodeId: "node-desktop-1",
        parentSessionId: "sess-parent-1",
        childSessionId: "sess-child-100",
        childTitle: "Acme Utils CI Audit",
        sourceNodeId: "node-worker-2",
        status: "failed",
        summary: "Build failed: missing lockfile entry.",
      }),
    );

    // When payload.parentNodeId is omitted/null, HubSocket must NOT fall back to child worker env.nodeId
    ws.simulateMessage({
      type: "orchestration.child_completed",
      nodeId: "node-worker-2",
      timestamp: "2026-12-28T09:32:00Z",
      payload: {
        parentNodeId: null,
        parentSessionId: "sess-parent-1",
        childSessionId: "sess-child-101",
        sourceNodeId: "node-worker-2",
        status: "completed",
        summary: "Cross-node done",
        completedAt: "2026-12-28T09:32:00Z",
      },
    });
    expect(onChildCompleted).toHaveBeenCalledTimes(2);
    expect(onChildCompleted).toHaveBeenLastCalledWith(
      expect.objectContaining({
        parentNodeId: null,
        parentSessionId: "sess-parent-1",
        childSessionId: "sess-child-101",
        sourceNodeId: "node-worker-2",
      }),
    );

    ws.simulateMessage({
      type: "ack",
      correlationId: rpcEnv.id,
      payload: { ok: true },
    });
    await expect(rpcPromise).resolves.toEqual({ ok: true });
    sock.close();
  });

  it("does not reset reconnect backoff on open or presence/inventory without business progress, and exhausts auto-resubscribe on persistent fault", async () => {
    vi.useFakeTimers();

    let ticketSeq = 0;
    const issueWSTicket = vi.fn(async () => ({
      ok: true,
      ticket: `pgtkt_fault_${++ticketSeq}`,
      expiresAt: new Date(Date.now() + 30_000).toISOString(),
      ttlSeconds: 30,
    }));
    const errors: Array<{ code: string; message: string }> = [];

    const sock = new HubSocket(
      { baseUrl: "https://hub.example.com", issueWSTicket },
      { onError: (code, message) => errors.push({ code, message }) },
      { WebSocketImpl: FakeWebSocket as unknown as typeof WebSocket },
    );

    sock.connect();
    await vi.advanceTimersByTimeAsync(0);
    sock.subscribeSession("node-1", "sess-poison", "manual");
    FakeWebSocket.instances[0].simulateOpen();
    // Initial snapshot succeeds once, then persistent fault begins.
    FakeWebSocket.instances[0].simulateMessage({
      type: "session.snapshot",
      nodeId: "node-1",
      payload: {
        header: { id: "sess-poison", title: "Poison" },
        seq: 1,
        entries: [],
        totalEntryCount: 0,
        hasMoreBefore: false,
        nextBeforeCursor: null,
        pendingApprovalIds: [],
      },
    });
    FakeWebSocket.instances[0].simulateDrop(1006, "proxy drop");

    // Repeated open -> server presence/inventory -> proxy-masked 1006 drop with no business progress:
    // backoff MUST escalate across the entire curve instead of resetting to 2s on every onopen.
    const observedDelays: number[] = [];
    for (const expectedDelay of DEFAULT_RECONNECT_BACKOFF_MS) {
      const before = FakeWebSocket.instances.length;
      await vi.advanceTimersByTimeAsync(expectedDelay - 10);
      expect(FakeWebSocket.instances).toHaveLength(before);
      await vi.advanceTimersByTimeAsync(10);
      expect(FakeWebSocket.instances).toHaveLength(before + 1);
      observedDelays.push(expectedDelay);

      const ws = FakeWebSocket.instances[before];
      ws.simulateOpen();
      // Control-plane presence/inventory on connect must NOT count as a business refill.
      ws.simulateMessage({ type: "node.presence", payload: { nodes: [] } });
      ws.simulateMessage({
        type: "node.inventory",
        nodeId: "node-1",
        payload: { nodeId: "node-1", sessions: [] },
      });
      ws.simulateDrop(1006, "abnormal closure");
    }

    expect(observedDelays).toEqual([...DEFAULT_RECONNECT_BACKOFF_MS]);

    // Auto-resubscribe must spend its finite budget (1) and go quiet instead of re-sending on every turn.
    const totalAutoResubs = FakeWebSocket.instances
      .slice(1)
      .flatMap((ws) => ws.parsedSent())
      .filter((env) => env.type === "session.subscribe").length;
    expect(totalAutoResubs).toBe(1);
    expect(errors.some((e) => e.code === "resubscribe_exhausted")).toBe(true);

    // Explicit user resubscribe restores the budget once the connection recovers.
    await vi.advanceTimersByTimeAsync(30_000);
    const recovered = FakeWebSocket.instances[FakeWebSocket.instances.length - 1];
    recovered.simulateOpen();
    expect(recovered.parsedSent().filter((e) => e.type === "session.subscribe")).toHaveLength(0);
    sock.subscribeSession("node-1", "sess-poison", "manual");
    expect(recovered.parsedSent().filter((e) => e.type === "session.subscribe")).toHaveLength(1);
    sock.close();
  });

  it("never resets backoff on WebSocket 1009 close even after prior business traffic and stops auto-resubscribe immediately", async () => {
    vi.useFakeTimers();

    const issueWSTicket = vi.fn(async () => ({
      ok: true,
      ticket: "pgtkt_1009",
      expiresAt: new Date(Date.now() + 30_000).toISOString(),
      ttlSeconds: 30,
    }));
    const errors: Array<{ code: string; message: string }> = [];

    const sock = new HubSocket(
      { baseUrl: "https://hub.example.com", issueWSTicket },
      { onError: (code, message) => errors.push({ code, message }) },
      { WebSocketImpl: FakeWebSocket as unknown as typeof WebSocket },
    );

    sock.connect();
    await vi.advanceTimersByTimeAsync(0);
    sock.subscribeSession("node-1", "sess-big", "manual");
    FakeWebSocket.instances[0].simulateOpen();
    // Simulate a 33-second connection with business traffic that then closes with 1009.
    await vi.advanceTimersByTimeAsync(33_000);
    FakeWebSocket.instances[0].simulateMessage({
      type: "session.snapshot",
      nodeId: "node-1",
      payload: {
        header: { id: "sess-big", title: "Big" },
        seq: 1,
        entries: [],
        totalEntryCount: 0,
        hasMoreBefore: false,
        nextBeforeCursor: null,
        pendingApprovalIds: [],
      },
    });
    FakeWebSocket.instances[0].simulateDrop(1009, "message too big");

    // 1st reconnect at 2s, 2nd at 4s, 3rd at 8s — even when each stays open 33s before 1009.
    for (const expectedDelay of [2_000, 4_000, 8_000]) {
      const before = FakeWebSocket.instances.length;
      await vi.advanceTimersByTimeAsync(expectedDelay - 10);
      expect(FakeWebSocket.instances).toHaveLength(before);
      await vi.advanceTimersByTimeAsync(10);
      expect(FakeWebSocket.instances).toHaveLength(before + 1);

      const ws = FakeWebSocket.instances[before];
      ws.simulateOpen();
      // Must NOT automatically replay the triggering subscription after 1009.
      expect(ws.parsedSent().filter((e) => e.type === "session.subscribe")).toHaveLength(0);
      await vi.advanceTimersByTimeAsync(33_000);
      ws.simulateDrop(1009, "message too big");
    }

    expect(errors.some((e) => e.code === "payload_too_large")).toBe(true);
    sock.close();
  });

  it("blocks outbound frames exceeding UTF-8 byte budget before calling WebSocket.send", async () => {
    const issueWSTicket = vi.fn(async () => ({
      ok: true,
      ticket: "pgtkt_size",
      expiresAt: new Date(Date.now() + 30_000).toISOString(),
      ttlSeconds: 30,
    }));
    const errors: Array<{ code: string; message: string }> = [];

    const sock = new HubSocket(
      { baseUrl: "https://hub.example.com", issueWSTicket },
      { onError: (code, message) => errors.push({ code, message }) },
      {
        WebSocketImpl: FakeWebSocket as unknown as typeof WebSocket,
        maxOutboundFrameBytes: 1024,
      },
    );

    sock.connect();
    await Promise.resolve();
    const ws = FakeWebSocket.instances[0];
    ws.simulateOpen();

    // Multi-byte CJK string: 400 chars = 1,200 UTF-8 bytes (> 1,024 limit) even though string.length is 400.
    const cjkPayload = "测".repeat(400);
    expect(() =>
      sock.sendPrompt({
        nodeId: "node-1",
        sessionId: "sess-1",
        prompt: cjkPayload,
      }),
    ).toThrow(/payload_too_large|exceeds/i);
    expect(ws.sent).toHaveLength(0);
    expect(errors.some((e) => e.code === "payload_too_large")).toBe(true);

    // sendRpc must reject with payload_too_large without sending.
    await expect(
      sock.sendRpc("session.custom", { nodeId: "node-1", blob: cjkPayload }, "node-1"),
    ).rejects.toThrow(/payload_too_large|exceeds/i);
    expect(ws.sent).toHaveLength(0);

    sock.close();
  });

  it("refills per-session resubscribe budget on correlated subscribe ack (up_to_date) across 3 idle disconnects without resetting connection backoff", async () => {
    vi.useFakeTimers();

    const issueWSTicket = vi.fn(async () => ({
      ok: true,
      ticket: "pgtkt_idle",
      expiresAt: new Date(Date.now() + 30_000).toISOString(),
      ttlSeconds: 30,
    }));
    const errors: Array<{ code: string; message: string }> = [];

    const sock = new HubSocket(
      { baseUrl: "https://hub.example.com", issueWSTicket },
      { onError: (code, message) => errors.push({ code, message }) },
      { WebSocketImpl: FakeWebSocket as unknown as typeof WebSocket },
    );

    sock.connect();
    await vi.advanceTimersByTimeAsync(0);
    sock.subscribeSession("node-1", "sess-idle", "manual", 12);
    const ws0 = FakeWebSocket.instances[0];
    ws0.simulateOpen();
    const sub0 = ws0.parsedSent().find((e) => e.type === "session.subscribe");
    expect(sub0).toBeDefined();
    // Idle session gets up_to_date ack only (no snapshot/delta).
    ws0.simulateMessage({
      type: "ack",
      nodeId: "node-1",
      correlationId: sub0!.id,
      payload: { ok: true, detail: "up_to_date" },
    });
    await vi.advanceTimersByTimeAsync(65_000);
    ws0.simulateDrop(1006, "idle drop 1");

    // Disconnect & reconnect 3 consecutive times with only up_to_date acks:
    // 1. Every reconnect must re-subscribe with ZERO resubscribe_exhausted errors.
    // 2. Connection backoff must STILL escalate (2s -> 4s -> 8s) because subscribe ack
    //    alone must NOT refill connection reconnect backoff even if open >= 60s.
    for (const expectedDelay of [2_000, 4_000, 8_000]) {
      const before = FakeWebSocket.instances.length;
      await vi.advanceTimersByTimeAsync(expectedDelay - 10);
      expect(FakeWebSocket.instances).toHaveLength(before);
      await vi.advanceTimersByTimeAsync(10);
      expect(FakeWebSocket.instances).toHaveLength(before + 1);

      const ws = FakeWebSocket.instances[before];
      ws.simulateOpen();
      const resub = ws.parsedSent().find((e) => e.type === "session.subscribe");
      expect(resub).toBeDefined();
      ws.simulateMessage({
        type: "ack",
        nodeId: "node-1",
        correlationId: resub!.id,
        payload: { ok: true, detail: "up_to_date" },
      });
      await vi.advanceTimersByTimeAsync(65_000);
      ws.simulateDrop(1006, "idle drop");
    }

    expect(errors.filter((e) => e.code === "resubscribe_exhausted")).toHaveLength(0);
    sock.close();
  });

  it("keeps growing backoff when each turn auto-resubscribes, receives a reply, and disconnects before 60s stability window", async () => {
    vi.useFakeTimers();

    const issueWSTicket = vi.fn(async () => ({
      ok: true,
      ticket: "pgtkt_short",
      expiresAt: new Date(Date.now() + 30_000).toISOString(),
      ttlSeconds: 30,
    }));

    const sock = new HubSocket(
      { baseUrl: "https://hub.example.com", issueWSTicket },
      {},
      { WebSocketImpl: FakeWebSocket as unknown as typeof WebSocket },
    );

    sock.connect();
    await vi.advanceTimersByTimeAsync(0);
    sock.subscribeSession("node-1", "sess-short", "manual");
    const ws0 = FakeWebSocket.instances[0];
    ws0.simulateOpen();
    ws0.simulateMessage({
      type: "session.snapshot",
      nodeId: "node-1",
      payload: {
        header: { id: "sess-short", title: "Short" },
        seq: 1,
        entries: [],
        totalEntryCount: 0,
        hasMoreBefore: false,
        nextBeforeCursor: null,
        pendingApprovalIds: [],
      },
    });
    // Disconnect immediately (< 60s).
    ws0.simulateDrop(1006, "short drop");

    // Repeated short-lived turns (< 60s): auto-resubscribe -> snapshot reply -> immediate drop.
    // Backoff MUST grow monotonically across 2s -> 4s -> 8s -> 16s -> 30s.
    for (const expectedDelay of DEFAULT_RECONNECT_BACKOFF_MS) {
      const before = FakeWebSocket.instances.length;
      await vi.advanceTimersByTimeAsync(expectedDelay - 10);
      expect(FakeWebSocket.instances).toHaveLength(before);
      await vi.advanceTimersByTimeAsync(10);
      expect(FakeWebSocket.instances).toHaveLength(before + 1);

      const ws = FakeWebSocket.instances[before];
      ws.simulateOpen();
      ws.simulateMessage({
        type: "session.snapshot",
        nodeId: "node-1",
        payload: {
          header: { id: "sess-short", title: "Short" },
          seq: 2,
          entries: [],
          totalEntryCount: 0,
          hasMoreBefore: false,
          nextBeforeCursor: null,
          pendingApprovalIds: [],
        },
      });
      await vi.advanceTimersByTimeAsync(5_000);
      ws.simulateDrop(1006, "short drop");
    }

    // Once a connection stays stably open >= 60s WITH business progress and closes cleanly,
    // backoff refills back to 2s.
    await vi.advanceTimersByTimeAsync(30_000);
    const stableWs = FakeWebSocket.instances[FakeWebSocket.instances.length - 1];
    stableWs.simulateOpen();
    stableWs.simulateMessage({
      type: "session.snapshot",
      nodeId: "node-1",
      payload: {
        header: { id: "sess-short", title: "Short" },
        seq: 3,
        entries: [],
        totalEntryCount: 0,
        hasMoreBefore: false,
        nextBeforeCursor: null,
        pendingApprovalIds: [],
      },
    });
    await vi.advanceTimersByTimeAsync(60_000);
    stableWs.simulateDrop(1006, "transient drop after stability");

    const beforeRefill = FakeWebSocket.instances.length;
    await vi.advanceTimersByTimeAsync(1_990);
    expect(FakeWebSocket.instances).toHaveLength(beforeRefill);
    await vi.advanceTimersByTimeAsync(10);
    expect(FakeWebSocket.instances).toHaveLength(beforeRefill + 1);
    sock.close();
  });

  it("stamps manual vs auto trigger on session.subscribe and shares per-session auto budget", async () => {
    vi.useFakeTimers();
    const errors: Array<{ code: string; message: string }> = [];
    const issueWSTicket = vi.fn(async () => ({
      ok: true,
      ticket: "pgtkt_trig",
      expiresAt: new Date(Date.now() + 30_000).toISOString(),
      ttlSeconds: 30,
    }));
    const sock = new HubSocket(
      { baseUrl: "https://hub.example.com", issueWSTicket },
      {
        onError: (code, message) => errors.push({ code, message }),
      },
      { WebSocketImpl: FakeWebSocket as unknown as typeof WebSocket },
    );

    sock.connect();
    await vi.advanceTimersByTimeAsync(0);
    const ws0 = FakeWebSocket.instances[0];
    ws0.simulateOpen();

    // 1. Explicit manual subscribe sends trigger="manual".
    sock.subscribeSession("node-1", "sess-trig", "manual");
    const sub0 = ws0.parsedSent().find((e) => e.type === "session.subscribe");
    expect(sub0?.payload?.trigger).toBe("manual");
    // Complete the initial single-flight subscribe so the next subscribe can dispatch.
    ws0.simulateMessage({
      type: "session.snapshot",
      nodeId: "node-1",
      correlationId: sub0!.id,
      payload: {
        header: { id: "sess-trig", title: "Trig" },
        seq: 1,
        entries: [],
        totalEntryCount: 0,
        hasMoreBefore: false,
        nextBeforeCursor: null,
        pendingApprovalIds: [],
      },
    });

    // 2. Explicit auto resync spends the shared per-session budget (1 -> 0) with trigger="auto".
    sock.subscribeSession("node-1", "sess-trig", "auto", 0);
    const subsAfterFirstAuto = ws0.parsedSent().filter((e) => e.type === "session.subscribe");
    expect(subsAfterFirstAuto).toHaveLength(2);
    expect(subsAfterFirstAuto[1]?.payload?.trigger).toBe("auto");

    // 3. Second auto resync without snapshot/delta/up_to_date is suppressed by shared budget.
    sock.subscribeSession("node-1", "sess-trig", "auto", 0);
    expect(ws0.parsedSent().filter((e) => e.type === "session.subscribe")).toHaveLength(2);
    expect(errors.some((e) => e.code === "resubscribe_exhausted")).toBe(true);

    // 4. Subsequent WS reconnect also observes the exhausted shared budget (0 resubscribes).
    ws0.simulateDrop(1006, "drop");
    await vi.advanceTimersByTimeAsync(DEFAULT_RECONNECT_BACKOFF_MS[0]);
    const ws1 = FakeWebSocket.instances[1];
    ws1.simulateOpen();
    expect(ws1.parsedSent().filter((e) => e.type === "session.subscribe")).toHaveLength(0);

    // 5. Explicit manual subscribe sends trigger="manual" and refills budget so next reconnect sends trigger="auto".
    sock.subscribeSession("node-1", "sess-trig", "manual");
    const manualOnWs1 = ws1.parsedSent().filter((e) => e.type === "session.subscribe");
    expect(manualOnWs1).toHaveLength(1);
    expect(manualOnWs1[0]?.payload?.trigger).toBe("manual");

    ws1.simulateDrop(1006, "drop 2");
    await vi.advanceTimersByTimeAsync(DEFAULT_RECONNECT_BACKOFF_MS[1]);
    const ws2 = FakeWebSocket.instances[2];
    ws2.simulateOpen();
    const autoOnWs2 = ws2.parsedSent().filter((e) => e.type === "session.subscribe");
    expect(autoOnWs2).toHaveLength(1);
    expect(autoOnWs2[0]?.payload?.trigger).toBe("auto");
    sock.close();
  });

  it("releases single-flight subscribe slot immediately on ack detail='replayed' so queued detail dispatches", async () => {
    vi.useFakeTimers();
    const issueWSTicket = vi.fn(async () => ({
      ok: true,
      ticket: "pgtkt_replayed",
      expiresAt: new Date(Date.now() + 30_000).toISOString(),
      ttlSeconds: 30,
    }));
    const sock = new HubSocket(
      { baseUrl: "https://hub.example.com", issueWSTicket },
      {},
      { WebSocketImpl: FakeWebSocket as unknown as typeof WebSocket },
    );

    sock.connect();
    await vi.advanceTimersByTimeAsync(0);
    const ws = FakeWebSocket.instances[0];
    ws.simulateOpen();

    sock.subscribeSession("node-1", "sess-rep", "manual", 5);
    const detailPromise = sock.fetchEntryDetail({
      nodeId: "node-1",
      sessionId: "sess-rep",
      target: { kind: "entry", entryId: "e_1", traceEntryId: null },
      cursor: null,
    });

    // Only subscribe is in flight initially; entry detail waits behind single-flight slot.
    expect(ws.parsedSent().map((e) => e.type)).toEqual(["session.subscribe"]);
    const subId = ws.parsedSent()[0].id;

    // Host responds with ack { ok: true, detail: "replayed" } (no snapshot follows).
    ws.simulateMessage({
      type: "ack",
      nodeId: "node-1",
      correlationId: subId,
      payload: { ok: true, detail: "replayed" },
    });

    // Queued entry detail MUST dispatch immediately without waiting 15s timeout.
    expect(ws.parsedSent().map((e) => e.type)).toEqual([
      "session.subscribe",
      "session.entry.detail.get",
    ]);

    const detailEnv = ws.parsedSent()[1];
    ws.simulateMessage({
      type: "session.entry.detail.result",
      nodeId: "node-1",
      correlationId: detailEnv.id,
      payload: {
        sessionId: "sess-rep",
        target: { kind: "entry", entryId: "e_1", traceEntryId: null },
        detailTag: "done:e_1",
        notModified: false,
        resetToStart: false,
        items: [],
        hasMore: false,
        nextCursor: null,
      },
    });

    const detailRes = await detailPromise;
    expect(detailRes.detailTag).toBe("done:e_1");
    sock.close();
  });

  it("drops late session.snapshot without mutating state and rejects mismatched response kind without releasing active slot", async () => {
    vi.useFakeTimers();
    const snapshots: number[] = [];
    const errors: Array<{ code: string; message: string }> = [];
    const issueWSTicket = vi.fn(async () => ({
      ok: true,
      ticket: "pgtkt_late_drop",
      expiresAt: new Date(Date.now() + 30_000).toISOString(),
      ttlSeconds: 30,
    }));
    const sock = new HubSocket(
      { baseUrl: "https://hub.example.com", issueWSTicket },
      {
        onSessionSnapshot: (_nodeId, snap) => snapshots.push(snap.seq),
        onError: (code, message) => errors.push({ code, message }),
      },
      { WebSocketImpl: FakeWebSocket as unknown as typeof WebSocket },
    );

    sock.connect();
    await vi.advanceTimersByTimeAsync(0);
    const ws = FakeWebSocket.instances[0];
    ws.simulateOpen();

    // 1. Trigger a subscribe that times out after 15s.
    sock.subscribeSession("node-1", "sess-late", "manual");
    const timedOutSubId = ws.parsedSent()[0].id;
    await vi.advanceTimersByTimeAsync(15_000);
    expect(errors.some((e) => e.code === "page_timeout")).toBe(true);

    // 2. Now start an entry_detail request occupying the single-flight slot.
    const detailPromise = sock.fetchEntryDetail({
      nodeId: "node-1",
      sessionId: "sess-late",
      target: { kind: "entry", entryId: "e_9", traceEntryId: null },
      cursor: null,
    });
    const detailEnv = ws.parsedSent()[1];
    expect(detailEnv.type).toBe("session.entry.detail.get");

    // 3. Late snapshot for the timed-out subscribe arrives -> MUST be completely dropped
    // without calling onSessionSnapshot or mutating lastSeq/resubscribe state.
    ws.simulateMessage({
      type: "session.snapshot",
      nodeId: "node-1",
      correlationId: timedOutSubId,
      payload: {
        header: { id: "sess-late", title: "Late" },
        seq: 99,
        entries: [],
        totalEntryCount: 0,
        hasMoreBefore: false,
        nextBeforeCursor: null,
        pendingApprovalIds: [],
      },
    });
    expect(snapshots).toEqual([]);

    // 4. Mismatched frame kind (session.entries.page.result) carrying active detailEnv.id
    // MUST NOT resolve or release the active entry_detail slot.
    const queuedAfter = sock.fetchEntryDetail({
      nodeId: "node-1",
      sessionId: "sess-late",
      target: { kind: "entry", entryId: "e_10", traceEntryId: null },
      cursor: null,
    });
    ws.simulateMessage({
      type: "session.entries.page.result",
      nodeId: "node-1",
      correlationId: detailEnv.id,
      payload: {
        sessionId: "sess-late",
        entries: [],
        totalEntryCount: 0,
        hasMoreBefore: false,
        nextBeforeCursor: null,
      },
    });
    // Still only 2 messages sent (queuedAfter was NOT prematurely dispatched!).
    expect(ws.parsedSent()).toHaveLength(2);

    // 5. Real matching detail result resolves detailPromise and dispatches queuedAfter.
    ws.simulateMessage({
      type: "session.entry.detail.result",
      nodeId: "node-1",
      correlationId: detailEnv.id,
      payload: {
        sessionId: "sess-late",
        target: { kind: "entry", entryId: "e_9", traceEntryId: null },
        detailTag: "done:e_9",
        notModified: false,
        resetToStart: false,
        items: [],
        hasMore: false,
        nextCursor: null,
      },
    });
    expect((await detailPromise).detailTag).toBe("done:e_9");
    expect(ws.parsedSent()).toHaveLength(3);

    const detailEnv2 = ws.parsedSent()[2];
    ws.simulateMessage({
      type: "session.entry.detail.result",
      nodeId: "node-1",
      correlationId: detailEnv2.id,
      payload: {
        sessionId: "sess-late",
        target: { kind: "entry", entryId: "e_10", traceEntryId: null },
        detailTag: "done:e_10",
        notModified: false,
        resetToStart: false,
        items: [],
        hasMore: false,
        nextCursor: null,
      },
    });
    expect((await queuedAfter).detailTag).toBe("done:e_10");
    sock.close();
  });
});
