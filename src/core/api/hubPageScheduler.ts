/**
 * Connection-wide single-flight page scheduler for ADR 0007 §4.3.
 *
 * Guarantees at most 1 in-flight page request across the entire Hub WebSocket
 * connection (`session.subscribe` expecting a snapshot, `session.entries.page`,
 * and `session.entry.detail.get`), ordered by 4 explicit priority lanes:
 *   1: active subscribe / pending approval detail
 *   2: explicit user detail / active history page
 *   3: running-card `detailTag` refresh
 *   4: background reconnect subscribe
 *
 * Every dispatched request enforces a `15_000 ms` per-page deadline, releases
 * the single-flight slot at most once across success, error, timeout, cancel,
 * unsubscribe, or disconnect, never auto-retries on timeout, and isolates late
 * responses by request ID so an expired or cancelled request can neither mutate
 * another request nor release another request's slot.
 */

export const HUB_PAGE_PER_PAGE_DEADLINE_MS = 15_000;

export const HubPagePriority = {
  /** Active foreground subscribe snapshot or pending approval detail page. */
  ActiveSubscribeOrApproval: 1,
  /** Explicit user detail open / "Load more" or active history page. */
  UserDetailOrHistory: 2,
  /** Running expanded card `detailTag` pull refresh. */
  RunningCardRefresh: 3,
  /** Background reconnect subscribe. */
  BackgroundReconnect: 4,
} as const;

export type HubPagePriorityLevel =
  (typeof HubPagePriority)[keyof typeof HubPagePriority];

export type HubPageRequestKind =
  | "subscribe"
  | "entries_page"
  | "entry_detail";

export class HubPageTimeoutError extends Error {
  readonly code = "page_timeout";
  readonly requestId: string;

  constructor(requestId: string, deadlineMs: number) {
    super(`Hub page request ${requestId} timed out after ${deadlineMs}ms`);
    this.name = "HubPageTimeoutError";
    this.requestId = requestId;
  }
}

export class HubPageCancelledError extends Error {
  readonly code = "page_cancelled";
  readonly requestId: string;

  constructor(requestId: string, reason: string) {
    super(`Hub page request ${requestId} cancelled: ${reason}`);
    this.name = "HubPageCancelledError";
    this.requestId = requestId;
  }
}

export interface HubPageTask<T> {
  readonly requestId: string;
  readonly kind: HubPageRequestKind;
  readonly priority: HubPagePriorityLevel;
  readonly nodeId: string;
  readonly sessionId: string;
  readonly deadlineMs?: number;
  /**
   * Invoked when the task acquires the connection-wide single-flight slot.
   * Must start the underlying wire RPC and resolve or reject via the provided
   * settlement handles (or by returning a Promise). If `send` throws
   * synchronously, the slot is released immediately and the task rejects.
   */
  readonly execute: (context: {
    readonly requestId: string;
    readonly signal: AbortSignal;
    readonly resolve: (value: T) => void;
    readonly reject: (err: unknown) => void;
  }) => void;
}

interface InternalTask<T> {
  readonly task: HubPageTask<T>;
  readonly enqueueOrder: number;
  readonly abortController: AbortController;
  readonly resolvePromise: (value: T) => void;
  readonly rejectPromise: (err: unknown) => void;
  settled: boolean;
  timer: ReturnType<typeof setTimeout> | null;
}

export interface HubPageSchedulerStats {
  readonly activeRequestId: string | null;
  readonly activeCount: number;
  readonly queuedCount: number;
  readonly maxObservedConcurrent: number;
  readonly totalDispatched: number;
  readonly totalCompleted: number;
  readonly totalTimedOut: number;
  readonly totalCancelled: number;
  readonly totalLateDropped: number;
}

export class HubPageScheduler {
  private readonly defaultDeadlineMs: number;
  private readonly queue: Array<InternalTask<unknown>> = [];
  private active: InternalTask<unknown> | null = null;
  private enqueueSeq = 0;

  private maxObservedConcurrent = 0;
  private totalDispatched = 0;
  private totalCompleted = 0;
  private totalTimedOut = 0;
  private totalCancelled = 0;
  private totalLateDropped = 0;

  constructor(options?: { defaultDeadlineMs?: number }) {
    this.defaultDeadlineMs =
      options?.defaultDeadlineMs ?? HUB_PAGE_PER_PAGE_DEADLINE_MS;
  }

  get activeRequestId(): string | null {
    return this.active?.task.requestId ?? null;
  }

  get isBusy(): boolean {
    return this.active !== null;
  }

  get stats(): HubPageSchedulerStats {
    return {
      activeRequestId: this.active?.task.requestId ?? null,
      activeCount: this.active ? 1 : 0,
      queuedCount: this.queue.length,
      maxObservedConcurrent: this.maxObservedConcurrent,
      totalDispatched: this.totalDispatched,
      totalCompleted: this.totalCompleted,
      totalTimedOut: this.totalTimedOut,
      totalCancelled: this.totalCancelled,
      totalLateDropped: this.totalLateDropped,
    };
  }

  /**
   * Enqueue a page request onto the connection-wide single-flight queue.
   * Requests run strictly one at a time in `(priority ASC, FIFO)` order.
   */
  enqueue<T>(task: HubPageTask<T>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const internal: InternalTask<T> = {
        task,
        enqueueOrder: ++this.enqueueSeq,
        abortController: new AbortController(),
        resolvePromise: resolve,
        rejectPromise: reject,
        settled: false,
        timer: null,
      };
      this.insertSorted(internal as InternalTask<unknown>);
      this.pump();
    });
  }

  /**
   * Resolve the currently active request ONLY if `requestId` matches.
   * Late or mismatched responses are silently dropped and counted without
   * releasing any other active request's slot.
   */
  resolveById<T>(requestId: string, value: T): boolean {
    const active = this.active;
    if (!active || active.task.requestId !== requestId || active.settled) {
      this.totalLateDropped += 1;
      return false;
    }
    this.settleActive(active, "completed", value);
    return true;
  }

  /**
   * Reject the currently active request ONLY if `requestId` matches.
   * Late or mismatched errors are silently dropped without touching other slots.
   */
  rejectById(requestId: string, err: unknown): boolean {
    const active = this.active;
    if (!active || active.task.requestId !== requestId || active.settled) {
      this.totalLateDropped += 1;
      return false;
    }
    this.settleActive(active, "error", err);
    return true;
  }

  /**
   * Idempotently cancel a single queued or active page request by `requestId`.
   * Guarantees the connection-wide single-flight slot is released at most once
   * and immediately pumps the next queued request if the active request was
   * cancelled.
   */
  cancelRequest(requestId: string, reason = "request_cancelled"): boolean {
    if (this.active && this.active.task.requestId === requestId) {
      if (this.active.settled) {
        return false;
      }
      this.settleActive(
        this.active,
        "cancelled",
        new HubPageCancelledError(requestId, reason),
      );
      return true;
    }
    const idx = this.queue.findIndex(
      (item) => item.task.requestId === requestId,
    );
    if (idx >= 0) {
      const [item] = this.queue.splice(idx, 1);
      this.cancelQueued(item, reason);
      return true;
    }
    return false;
  }

  /**
   * Cancel all queued and active requests targeting a given `(nodeId, sessionId)`.
   * Used on session unsubscribe or session leave.
   */
  cancelForSession(
    nodeId: string,
    sessionId: string,
    reason = "session_unsubscribed",
  ): number {
    let count = 0;
    for (let i = this.queue.length - 1; i >= 0; i -= 1) {
      const item = this.queue[i];
      if (item.task.nodeId === nodeId && item.task.sessionId === sessionId) {
        this.queue.splice(i, 1);
        this.cancelQueued(item, reason);
        count += 1;
      }
    }
    if (
      this.active &&
      this.active.task.nodeId === nodeId &&
      this.active.task.sessionId === sessionId
    ) {
      this.settleActive(
        this.active,
        "cancelled",
        new HubPageCancelledError(this.active.task.requestId, reason),
      );
      count += 1;
    }
    return count;
  }

  /**
   * Cancel all queued and active requests across the entire connection.
   * Used on WebSocket disconnect or manual socket close.
   */
  cancelAll(reason = "connection_closed"): number {
    let count = 0;
    const pending = this.queue.splice(0, this.queue.length);
    for (const item of pending) {
      this.cancelQueued(item, reason);
      count += 1;
    }
    if (this.active) {
      this.settleActive(
        this.active,
        "cancelled",
        new HubPageCancelledError(this.active.task.requestId, reason),
      );
      count += 1;
    }
    return count;
  }

  private insertSorted(item: InternalTask<unknown>): void {
    let idx = this.queue.length;
    while (idx > 0) {
      const prev = this.queue[idx - 1];
      if (
        prev.task.priority < item.task.priority ||
        (prev.task.priority === item.task.priority &&
          prev.enqueueOrder < item.enqueueOrder)
      ) {
        break;
      }
      idx -= 1;
    }
    this.queue.splice(idx, 0, item);
  }

  private cancelQueued(item: InternalTask<unknown>, reason: string): void {
    if (item.settled) return;
    item.settled = true;
    this.totalCancelled += 1;
    item.abortController.abort(reason);
    item.rejectPromise(new HubPageCancelledError(item.task.requestId, reason));
  }

  private settleActive(
    target: InternalTask<unknown>,
    outcome: "completed" | "error" | "timeout" | "cancelled",
    payload: unknown,
  ): void {
    // Idempotent slot release: guarantee this task can settle and release
    // the connection-wide slot at most once.
    if (target.settled) {
      return;
    }
    target.settled = true;
    if (target.timer !== null) {
      clearTimeout(target.timer);
      target.timer = null;
    }
    if (this.active === target) {
      this.active = null;
    }

    if (outcome === "completed") {
      this.totalCompleted += 1;
      target.resolvePromise(payload);
    } else if (outcome === "timeout") {
      this.totalTimedOut += 1;
      target.abortController.abort("timeout");
      target.rejectPromise(payload);
    } else if (outcome === "cancelled") {
      this.totalCancelled += 1;
      target.abortController.abort("cancelled");
      target.rejectPromise(payload);
    } else {
      target.rejectPromise(payload);
    }

    this.pump();
  }

  private pump(): void {
    if (this.active !== null || this.queue.length === 0) {
      return;
    }
    const next = this.queue.shift()!;
    if (next.settled) {
      this.pump();
      return;
    }

    this.active = next;
    this.totalDispatched += 1;
    if (this.maxObservedConcurrent < 1) {
      this.maxObservedConcurrent = 1;
    }

    const deadlineMs = next.task.deadlineMs ?? this.defaultDeadlineMs;
    next.timer = setTimeout(() => {
      if (this.active !== next || next.settled) return;
      this.settleActive(
        next,
        "timeout",
        new HubPageTimeoutError(next.task.requestId, deadlineMs),
      );
    }, deadlineMs);

    try {
      next.task.execute({
        requestId: next.task.requestId,
        signal: next.abortController.signal,
        resolve: (value) => {
          if (this.active !== next || next.settled) {
            this.totalLateDropped += 1;
            return;
          }
          this.settleActive(next, "completed", value);
        },
        reject: (err) => {
          if (this.active !== next || next.settled) {
            this.totalLateDropped += 1;
            return;
          }
          this.settleActive(next, "error", err);
        },
      });
    } catch (err) {
      this.settleActive(next, "error", err);
    }
  }
}
