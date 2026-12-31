import { afterEach, describe, expect, it, vi } from "vitest";

import {
  HUB_PAGE_PER_PAGE_DEADLINE_MS,
  HubPageCancelledError,
  HubPagePriority,
  HubPageScheduler,
  HubPageTimeoutError,
} from "./hubPageScheduler";
import { HubSocket } from "./hubSocket";
import type { HubEnvelope } from "./types";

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
      id: envelope.id ?? "srv_1",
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

describe("HubPageScheduler (Behavior 3: connection-wide single-flight & ADR §4.3 priority)", () => {
  afterEach(() => {
    FakeWebSocket.instances = [];
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("enforces max 1 in-flight request and drains queued work in strict ADR §4.3 priority + FIFO order", async () => {
    const scheduler = new HubPageScheduler();
    const dispatchOrder: string[] = [];
    let currentConcurrent = 0;
    let maxConcurrent = 0;

    const enqueueManaged = (
      requestId: string,
      priority:
        | typeof HubPagePriority.ActiveSubscribeOrApproval
        | typeof HubPagePriority.UserDetailOrHistory
        | typeof HubPagePriority.RunningCardRefresh
        | typeof HubPagePriority.BackgroundReconnect,
      kind: "subscribe" | "entries_page" | "entry_detail" = "entry_detail",
    ) =>
      scheduler.enqueue<string>({
        requestId,
        kind,
        priority,
        nodeId: "node-1",
        sessionId: "sess-1",
        execute: () => {
          currentConcurrent += 1;
          maxConcurrent = Math.max(maxConcurrent, currentConcurrent);
          dispatchOrder.push(requestId);
        },
      });

    // First task immediately occupies the single-flight slot.
    const pFirst = enqueueManaged("req-active", HubPagePriority.BackgroundReconnect, "subscribe");
    expect(dispatchOrder).toEqual(["req-active"]);
    expect(scheduler.stats.activeCount).toBe(1);

    // Queue 5 tasks out of priority order while slot is occupied.
    const pBg = enqueueManaged("req-p4-bg", HubPagePriority.BackgroundReconnect, "subscribe");
    const pRun = enqueueManaged("req-p3-run", HubPagePriority.RunningCardRefresh, "entry_detail");
    const pUser1 = enqueueManaged("req-p2-user-1", HubPagePriority.UserDetailOrHistory, "entries_page");
    const pAppr = enqueueManaged("req-p1-appr", HubPagePriority.ActiveSubscribeOrApproval, "entry_detail");
    const pUser2 = enqueueManaged("req-p2-user-2", HubPagePriority.UserDetailOrHistory, "entry_detail");

    expect(scheduler.stats.queuedCount).toBe(5);
    expect(dispatchOrder).toEqual(["req-active"]);

    // Resolve each active request in turn and confirm strict single-flight + lane priority.
    const expectedSequence = [
      "req-active",
      "req-p1-appr",
      "req-p2-user-1",
      "req-p2-user-2",
      "req-p3-run",
      "req-p4-bg",
    ];
    for (const expectedId of expectedSequence) {
      expect(scheduler.activeRequestId).toBe(expectedId);
      currentConcurrent -= 1;
      expect(scheduler.resolveById(expectedId, `ok:${expectedId}`)).toBe(true);
    }

    const results = await Promise.all([pFirst, pAppr, pUser1, pUser2, pRun, pBg]);
    expect(results).toEqual(expectedSequence.map((id) => `ok:${id}`));
    expect(dispatchOrder).toEqual(expectedSequence);
    expect(maxConcurrent).toBe(1);
    expect(scheduler.stats.maxObservedConcurrent).toBe(1);
    expect(scheduler.stats.activeCount).toBe(0);
    expect(scheduler.stats.queuedCount).toBe(0);
  });

  it("enforces 15s per-page deadline without auto-retry, releases slot once, and drops late responses by requestId", async () => {
    vi.useFakeTimers();
    const scheduler = new HubPageScheduler();
    const dispatched: string[] = [];
    const resolveHandles = new Map<string, (v: string) => void>();

    const p1 = scheduler.enqueue<string>({
      requestId: "req-timeout-1",
      kind: "entry_detail",
      priority: HubPagePriority.UserDetailOrHistory,
      nodeId: "node-1",
      sessionId: "sess-1",
      execute: ({ resolve }) => {
        dispatched.push("req-timeout-1");
        resolveHandles.set("req-timeout-1", resolve);
      },
    });
    const p2 = scheduler.enqueue<string>({
      requestId: "req-next-2",
      kind: "entry_detail",
      priority: HubPagePriority.UserDetailOrHistory,
      nodeId: "node-1",
      sessionId: "sess-1",
      execute: ({ resolve }) => {
        dispatched.push("req-next-2");
        resolveHandles.set("req-next-2", resolve);
      },
    });

    // Attach rejection handler before advancing fake timers to avoid unhandled rejection noise.
    const p1Settled = p1.catch((err) => err as unknown);

    // Just before 15s deadline -> still active, second task still queued.
    await vi.advanceTimersByTimeAsync(HUB_PAGE_PER_PAGE_DEADLINE_MS - 1);
    expect(scheduler.activeRequestId).toBe("req-timeout-1");
    expect(dispatched).toEqual(["req-timeout-1"]);

    // At 15s -> req-timeout-1 times out, does NOT auto-retry, and releases slot once to req-next-2.
    await vi.advanceTimersByTimeAsync(1);
    const err1 = await p1Settled;
    expect(err1).toBeInstanceOf(HubPageTimeoutError);
    expect((err1 as HubPageTimeoutError).code).toBe("page_timeout");
    expect(dispatched).toEqual(["req-timeout-1", "req-next-2"]);
    expect(scheduler.activeRequestId).toBe("req-next-2");
    expect(scheduler.stats.totalTimedOut).toBe(1);

    // Late response for timed-out req-timeout-1 (via both resolveById and execute handle) MUST be ignored
    // without mutating req-next-2 or releasing req-next-2's slot!
    expect(scheduler.resolveById("req-timeout-1", "STALE_LATE_DATA")).toBe(false);
    resolveHandles.get("req-timeout-1")?.("STALE_HANDLE_DATA");
    expect(scheduler.activeRequestId).toBe("req-next-2");
    expect(scheduler.stats.totalLateDropped).toBe(2);

    // Legitimate response for req-next-2 resolves cleanly.
    expect(scheduler.resolveById("req-next-2", "FRESH_DATA")).toBe(true);
    await expect(p2).resolves.toBe("FRESH_DATA");
    // Duplicate resolution on req-next-2 is a no-op (slot released at most once).
    expect(scheduler.resolveById("req-next-2", "DUPLICATE")).toBe(false);
    expect(scheduler.stats.totalDispatched).toBe(2);
    expect(scheduler.stats.totalCompleted).toBe(1);
  });

  it("releases slot cleanly on error, session unsubscribe (cancelForSession), and disconnect (cancelAll)", async () => {
    const scheduler = new HubPageScheduler();
    const dispatched: string[] = [];

    // 1. Error path releases slot to next item
    const pErr = scheduler
      .enqueue<string>({
        requestId: "req-err",
        kind: "entry_detail",
        priority: HubPagePriority.UserDetailOrHistory,
        nodeId: "node-1",
        sessionId: "sess-a",
        execute: () => {
          dispatched.push("req-err");
        },
      })
      .catch((e) => e as Error);

    const pSessAQueued = scheduler
      .enqueue<string>({
        requestId: "req-a-2",
        kind: "entry_detail",
        priority: HubPagePriority.UserDetailOrHistory,
        nodeId: "node-1",
        sessionId: "sess-a",
        execute: () => {
          dispatched.push("req-a-2");
        },
      })
      .catch((e) => e as Error);

    const pSessB = scheduler
      .enqueue<string>({
        requestId: "req-b-1",
        kind: "entries_page",
        priority: HubPagePriority.RunningCardRefresh,
        nodeId: "node-1",
        sessionId: "sess-b",
        execute: () => {
          dispatched.push("req-b-1");
        },
      })
      .catch((e) => e as Error);

    expect(scheduler.rejectById("req-err", new Error("boom"))).toBe(true);
    const errResult = await pErr;
    expect(errResult).toBeInstanceOf(Error);
    expect((errResult as Error).message).toBe("boom");
    expect(scheduler.activeRequestId).toBe("req-a-2");

    // 2. Session unsubscribe cancels active + queued for sess-a only and immediately advances to sess-b.
    expect(scheduler.cancelForSession("node-1", "sess-a")).toBe(1);
    expect(await pSessAQueued).toBeInstanceOf(HubPageCancelledError);
    expect(scheduler.activeRequestId).toBe("req-b-1");
    // Late response for cancelled req-a-2 must NOT disturb req-b-1.
    expect(scheduler.resolveById("req-a-2", "late")).toBe(false);
    expect(scheduler.activeRequestId).toBe("req-b-1");

    // 3. Disconnect cancels all remaining requests cleanly.
    expect(scheduler.cancelAll("ws_closed")).toBe(1);
    expect(await pSessB).toBeInstanceOf(HubPageCancelledError);
    expect(scheduler.activeRequestId).toBeNull();
    expect(scheduler.stats.activeCount).toBe(0);
    expect(dispatched).toEqual(["req-err", "req-a-2", "req-b-1"]);
  });

  it("serializes HubSocket page RPCs over WebSocket and drops late responses after 15s timeout", async () => {
    vi.useFakeTimers();
    const sock = new HubSocket(
      {
        baseUrl: "https://hub.example.com",
        issueWSTicket: vi.fn(async () => ({
          ok: true,
          ticket: "pgtkt_sched",
          expiresAt: new Date(Date.now() + 30_000).toISOString(),
          ttlSeconds: 30,
        })),
      },
      {},
      { WebSocketImpl: FakeWebSocket as unknown as typeof WebSocket },
    );

    sock.connect();
    await vi.advanceTimersByTimeAsync(0);
    const ws = FakeWebSocket.instances[0];
    ws.simulateOpen();

    // Dispatch a detail request (lane 2) and a history page (lane 2) + an approval detail (lane 1) simultaneously.
    const detail1 = sock
      .fetchEntryDetail({
        nodeId: "node-1",
        sessionId: "sess-1",
        target: { kind: "entry", entryId: "ent-1", traceEntryId: null },
        cursor: null,
        priority: HubPagePriority.UserDetailOrHistory,
      })
      .catch((err) => err as unknown);

    const historyPage = sock.fetchSessionEntriesPage({
      nodeId: "node-1",
      sessionId: "sess-1",
      beforeCursor: { entrySeq: 10, textEndByte: null },
      priority: HubPagePriority.UserDetailOrHistory,
    });

    const approvalDetail = sock.fetchEntryDetail({
      nodeId: "node-1",
      sessionId: "sess-1",
      target: { kind: "approval", approvalId: "appr-1" },
      cursor: null,
      priority: HubPagePriority.ActiveSubscribeOrApproval,
    });

    // Only the first request is on the wire (max 1 in-flight across connection).
    expect(ws.parsedSent()).toHaveLength(1);
    const firstFrame = ws.parsedSent()[0];
    expect(firstFrame.type).toBe("session.entry.detail.get");

    // Advance 15s -> first detail times out (no auto-retry) and lane-1 approval detail dispatches BEFORE lane-2 history page!
    await vi.advanceTimersByTimeAsync(HUB_PAGE_PER_PAGE_DEADLINE_MS);
    expect(await detail1).toBeInstanceOf(HubPageTimeoutError);
    expect(ws.parsedSent()).toHaveLength(2);
    const secondFrame = ws.parsedSent()[1];
    expect(secondFrame.type).toBe("session.entry.detail.get");
    expect((secondFrame.payload as { target: { kind: string } }).target.kind).toBe("approval");

    // Late response for timed-out firstFrame MUST be discarded without completing approvalDetail or releasing its slot!
    ws.simulateMessage({
      type: "session.entry.detail.result",
      nodeId: "node-1",
      correlationId: firstFrame.id,
      payload: {
        sessionId: "sess-1",
        target: { kind: "entry", entryId: "ent-1", traceEntryId: null },
        detailTag: "done:stale",
        notModified: false,
        resetToStart: false,
        items: [],
        hasMore: false,
        nextCursor: null,
      },
    });
    expect(ws.parsedSent()).toHaveLength(2);
    expect(sock.pageSchedulerStats.activeRequestId).toBe(secondFrame.id);

    // Reply to approvalDetail -> now historyPage dispatches as frame #3.
    ws.simulateMessage({
      type: "session.entry.detail.result",
      nodeId: "node-1",
      correlationId: secondFrame.id,
      payload: {
        sessionId: "sess-1",
        target: { kind: "approval", approvalId: "appr-1" },
        detailTag: "appr:1",
        notModified: false,
        resetToStart: false,
        items: [],
        hasMore: false,
        nextCursor: null,
      },
    });
    await expect(approvalDetail).resolves.toMatchObject({ detailTag: "appr:1" });
    expect(ws.parsedSent()).toHaveLength(3);
    const thirdFrame = ws.parsedSent()[2];
    expect(thirdFrame.type).toBe("session.entries.page");

    ws.simulateMessage({
      type: "session.entries.page.result",
      nodeId: "node-1",
      correlationId: thirdFrame.id,
      payload: {
        sessionId: "sess-1",
        entries: [],
        totalEntryCount: 10,
        hasMoreBefore: false,
        nextBeforeCursor: null,
      },
    });
    await expect(historyPage).resolves.toMatchObject({ hasMoreBefore: false });
    expect(sock.pageSchedulerStats.maxObservedConcurrent).toBe(1);
    sock.close();
  });
});
