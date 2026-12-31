import { ApiError, type PolyglotClient } from "./client";
import {
  HUB_PAGE_PER_PAGE_DEADLINE_MS,
  HubPageCancelledError,
  HubPagePriority,
  HubPageScheduler,
  HubPageTimeoutError,
  type HubPagePriorityLevel,
  type HubPageRequestKind,
  type HubPageSchedulerStats,
} from "./hubPageScheduler";
import {
  validateApprovalRequested,
  validateCatalogDelta,
  validateCatalogEntriesPage,
  validateCatalogSnapshot,
  validateDetailResult,
} from "./catalogProtocol";
import { remoteSessionKey } from "../c2c/remoteSessionState";
import type {
  ApprovalOutcome,
  ApprovalResolvedPayload,
  BranchBroadcastRequest,
  BranchBroadcastResult,
  BranchCancelRequest,
  BranchDisposeRequest,
  BranchDisposedPayload,
  BranchForkRequest,
  BranchLandBatchRequest,
  BranchLandBatchResult,
  BranchLandRequest,
  BranchLandResult,
  BranchPeekRequest,
  BranchPeekResult,
  BranchPruneRequest,
  BranchRestoreRequest,
  BranchSendRequest,
  BranchUpdateRequest,
  CatalogPageCursor,
  ComposerAttachment,
  HubEnvelope,
  HubNodeInfo,
  MainlineResetRequest,
  MainlineResetResult,
  MainlineUndoResetRequest,
  NodeFileTransferCommitResult,
  NodeFileTransferInitResult,
  NodeFileTransferResultFile,
  NodeInventoryPayload,
  NodePresencePayload,
  NodeSkillsListResult,
  OrchestrationChildCompletedEvent,
  PromptDispatchMode,
  PromptQueueControlAction,
  RemoteApprovalRequest,
  RemoteCommandSummary,
  RemoteConfigOption,
  RemoteEntriesPageResult,
  RemoteFileReadResult,
  RemoteNodeSessionsPageResult,
  RemoteSessionHeader,
  RemoteSessionSnapshot,
  RemoteSkillSummary,
  SessionDeltaPayload,
  SessionEntryDetailGetRequest,
  SessionEntryDetailResult,
  ShellCompletionItem,
  ShellCompletionResult,
  ShellHighlightResult,
  ShellHighlightSpan,
} from "./types";

export type HubSocketStatus =
  | "disconnected"
  | "connecting"
  | "connected"
  | "reconnecting"
  | "closed";

/**
 * Structured error returned by the Hub or remote node for a correlated RPC
 * (`error` envelope or rejected `ack`), preserving the wire `code` so callers
 * never inspect localized/free-form error prose.
 */
export class HubRpcError extends Error {
  readonly code: string;
  readonly retryable?: boolean;
  readonly details?: Record<string, unknown>;

  constructor(
    code: string,
    message: string,
    options?: { retryable?: boolean; details?: Record<string, unknown> },
  ) {
    super(message);
    this.name = "HubRpcError";
    this.code = code;
    if (options?.retryable !== undefined) {
      this.retryable = options.retryable;
    }
    if (options?.details !== undefined) {
      this.details = options.details;
    }
  }
}

/**
 * Unsolicited push/stream/server-initiated frame types that may optionally echo
 * a `correlationId` (e.g. `session.snapshot` carrying the subscribe ID) and
 * MUST NEVER consume a pending RPC entry.
 */
const PUSH_STREAM_EVENT_TYPES = new Set<string>([
  "node.presence",
  "node.inventory",
  "session.snapshot",
  "session.delta",
  "approval.requested",
  "approval.request",
  "approval.resolved",
  "engine.lagged",
  "session.evicted",
  "provider.auth.stderr",
  "orchestration.child_completed",
  "host.hook.invoke",
  "host.hook.result",
  "knowledge.changed",
]);

export const DEFAULT_RECONNECT_BACKOFF_MS = [2_000, 4_000, 8_000, 16_000, 30_000] as const;
/**
 * Default outbound WebSocket frame budget (12 MiB UTF-8), strictly below the Hub's
 * 16 MiB `defaultMaxMessageSize` (`polyglot-server/internal/hub/conn.go`).
 */
export const DEFAULT_MAX_OUTBOUND_FRAME_BYTES = 12 * 1024 * 1024;
/**
 * Default per-subscription automatic resubscribe budget after disconnect without
 * receiving confirmed session content (`session.snapshot` / `session.delta`) or
 * a successful subscribe `ack` (including `up_to_date`).
 */
export const DEFAULT_AUTO_RESUBSCRIBE_BUDGET = 1;
/**
 * Minimum time a WebSocket connection must stay stably open (in addition to
 * confirmed business progress and non-1009 close) before refilling reconnect
 * backoff, matching `polyglot_core`'s `defaultReconnectBackoffResetDelay`.
 */
export const DEFAULT_RECONNECT_BACKOFF_RESET_MS = 60_000;
const WS_CLOSE_MESSAGE_TOO_BIG = 1009;
const DEFAULT_RPC_TIMEOUT_MS = 15_000;

const sharedTextEncoder =
  typeof TextEncoder !== "undefined" ? new TextEncoder() : null;

function utf8ByteLength(text: string): number {
  if (sharedTextEncoder) {
    return sharedTextEncoder.encode(text).byteLength;
  }
  let bytes = 0;
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code < 0x80) {
      bytes += 1;
    } else if (code < 0x800) {
      bytes += 2;
    } else if (code >= 0xd800 && code <= 0xdbff && i + 1 < text.length) {
      bytes += 4;
      i += 1;
    } else {
      bytes += 3;
    }
  }
  return bytes;
}

export interface HubSocketCallbacks {
  onStatusChange?: (status: HubSocketStatus) => void;
  onNodePresence?: (nodes: HubNodeInfo[]) => void;
  onNodeInventory?: (inventory: NodeInventoryPayload) => void;
  onSessionSnapshot?: (nodeId: string, snapshot: RemoteSessionSnapshot) => void;
  onSessionDelta?: (nodeId: string, delta: SessionDeltaPayload) => void;
  onApprovalRequested?: (approval: RemoteApprovalRequest) => void;
  onApprovalResolved?: (resolved: ApprovalResolvedPayload) => void;
  onBranchDisposed?: (nodeId: string, disposed: BranchDisposedPayload) => void;
  onChildCompleted?: (event: OrchestrationChildCompletedEvent) => void;
  onError?: (code: string, message: string) => void;
  onAuthError?: (message: string) => void;
}

export interface HubSocketOptions {
  WebSocketImpl?: typeof WebSocket;
  backoffMs?: readonly number[];
  rpcTimeoutMs?: number;
  pageDeadlineMs?: number;
  maxOutboundFrameBytes?: number;
  autoResubscribeBudget?: number;
  reconnectBackoffResetMs?: number;
  now?: () => number;
}

export interface CreateRemoteSessionInput {
  nodeId: string;
  projectId?: string;
  workspacePath?: string;
  agentId?: string;
  title?: string;
  modelId?: string;
  thoughtLevel?: string;
  modeId?: string;
  select?: boolean;
}

export interface CreateRemoteSessionResult {
  sessionId: string;
  session?: RemoteSessionHeader;
}

export interface SendRemotePromptInput {
  nodeId: string;
  sessionId: string;
  prompt: string;
  attachments?: ComposerAttachment[];
  workflowModeName?: string;
  dispatchMode?: PromptDispatchMode;
  configOverrides?: Record<string, string>;
  restoreConfigAfterTurn?: Record<string, string>;
  forceInterrupt?: boolean;
  clientMessageId?: string;
  senderDeviceName?: string;
}

export interface ControlPromptQueueInput {
  nodeId: string;
  sessionId: string;
  action: PromptQueueControlAction;
  itemId?: string;
  text?: string;
  pauseReason?: string;
}

export interface RunRemoteShellInput {
  nodeId: string;
  sessionId: string;
  command: string;
  sharedWithAgent: boolean;
  workspacePath?: string;
}

export interface RunRemoteShellResult {
  exitCode?: number;
}

export interface HighlightRemoteShellInput {
  nodeId: string;
  command: string;
  workspacePath?: string;
}

export interface CompleteRemoteShellInput {
  nodeId: string;
  command: string;
  cursorOffset: number;
  workspacePath?: string;
}

export interface ListNodeSkillsInput {
  nodeId: string;
  workspacePath?: string;
  agentId?: string;
}

export interface DecideApprovalInput {
  approvalId: string;
  nodeId: string;
  sessionId: string;
  outcome: ApprovalOutcome;
}

export interface SetRemoteSessionConfigInput {
  nodeId: string;
  sessionId: string;
  configId: string;
  value: string;
}

export interface SwitchRemoteProviderInput {
  nodeId: string;
  sessionId: string;
  targetAgentId: string;
  targetModelId?: string;
  targetThoughtLevel?: string;
  targetModeId?: string;
  summaryNote?: string;
}

export interface SwitchRemoteProviderResult {
  session?: RemoteSessionHeader;
  configOptions?: RemoteConfigOption[];
}

export interface ReadNodeFileInput {
  nodeId: string;
  path: string;
  workspacePath?: string;
  maxBytes?: number;
}

export type SubscribeTrigger = "manual" | "auto";

interface ActiveSubscription {
  nodeId: string;
  sessionId: string;
  lastSeq: number;
  pendingInitialSend: boolean;
  pendingTrigger: SubscribeTrigger;
  autoResubscribeRemaining: number;
  resubscribeExhausted: boolean;
}

interface PendingRpc {
  resolve: (payload: Record<string, unknown>) => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

/**
 * Converts an HTTP(S) Hub base URL into a WebSocket `/v1/ws?ticket=...` URL.
 */
export function deriveHubWebSocketUrl(baseUrl: string, ticket: string): string {
  const trimmed = baseUrl.trim().replace(/\/+$/, "");
  let wsBase: string;
  if (trimmed.startsWith("https://")) {
    wsBase = `wss://${trimmed.slice("https://".length)}`;
  } else if (trimmed.startsWith("http://")) {
    wsBase = `ws://${trimmed.slice("http://".length)}`;
  } else if (trimmed.startsWith("wss://") || trimmed.startsWith("ws://")) {
    wsBase = trimmed;
  } else if (typeof window !== "undefined" && window.location?.host) {
    const scheme = window.location.protocol === "https:" ? "wss://" : "ws://";
    wsBase = `${scheme}${window.location.host}${trimmed}`;
  } else {
    wsBase = `ws://localhost${trimmed}`;
  }
  return `${wsBase}/v1/ws?ticket=${encodeURIComponent(ticket)}`;
}

function generateId(prefix: string, seq: number): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `${prefix}_${crypto.randomUUID().replaceAll("-", "").slice(0, 16)}`;
  }
  return `${prefix}_${Date.now().toString(36)}_${seq}`;
}

export class HubSocket {
  private readonly client: Pick<PolyglotClient, "baseUrl" | "issueWSTicket">;
  private readonly callbacks: HubSocketCallbacks;
  private readonly WebSocketImpl: typeof WebSocket | undefined;
  private readonly backoffMs: readonly number[];
  private readonly rpcTimeoutMs: number;
  private readonly maxOutboundFrameBytes: number;
  private readonly autoResubscribeBudget: number;
  private readonly reconnectBackoffResetMs: number;
  private readonly now: () => number;

  private ws: WebSocket | null = null;
  private status: HubSocketStatus = "disconnected";
  private closed = false;
  private connecting = false;
  // Long-lived browser WebSocket reconnects remain unbounded so tabs recover after
  // Hub restarts or sleep, but backoff is strictly monotonic and only refills on
  // confirmed business progress after staying stably open >= 60s (never on socket
  // open, presence/inventory, subscribe ack alone, or WS 1009).
  private backoffIndex = 0;
  private connectionHadBusinessProgress = false;
  private connectionOpenedAt: number | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private msgCounter = 0;

  private readonly activeSubscriptions = new Map<string, ActiveSubscription>();
  private readonly pendingSubscribeKeys = new Map<string, string>();
  private readonly pendingRpcs = new Map<string, PendingRpc>();
  private readonly pageScheduler: HubPageScheduler;
  private readonly pendingPageRequests = new Map<
    string,
    { kind: HubPageRequestKind; nodeId: string; sessionId: string }
  >();
  private readonly envelopeListeners = new Set<
    (envelope: HubEnvelope<Record<string, unknown>>) => void
  >();

  constructor(
    client: Pick<PolyglotClient, "baseUrl" | "issueWSTicket">,
    callbacks: HubSocketCallbacks = {},
    options: HubSocketOptions = {},
  ) {
    this.client = client;
    this.callbacks = callbacks;
    this.WebSocketImpl =
      options.WebSocketImpl ??
      (typeof globalThis.WebSocket !== "undefined" ? globalThis.WebSocket : undefined);
    this.backoffMs =
      options.backoffMs && options.backoffMs.length > 0
        ? options.backoffMs
        : DEFAULT_RECONNECT_BACKOFF_MS;
    this.rpcTimeoutMs = options.rpcTimeoutMs ?? DEFAULT_RPC_TIMEOUT_MS;
    this.pageScheduler = new HubPageScheduler({
      defaultDeadlineMs: options.pageDeadlineMs ?? HUB_PAGE_PER_PAGE_DEADLINE_MS,
    });
    this.maxOutboundFrameBytes =
      typeof options.maxOutboundFrameBytes === "number" &&
      options.maxOutboundFrameBytes > 0
        ? options.maxOutboundFrameBytes
        : DEFAULT_MAX_OUTBOUND_FRAME_BYTES;
    this.autoResubscribeBudget =
      typeof options.autoResubscribeBudget === "number" &&
      options.autoResubscribeBudget >= 0
        ? options.autoResubscribeBudget
        : DEFAULT_AUTO_RESUBSCRIBE_BUDGET;
    this.reconnectBackoffResetMs =
      typeof options.reconnectBackoffResetMs === "number" &&
      options.reconnectBackoffResetMs >= 0
        ? options.reconnectBackoffResetMs
        : DEFAULT_RECONNECT_BACKOFF_RESET_MS;
    this.now = options.now ?? (() => Date.now());
  }

  get pageSchedulerStats(): HubPageSchedulerStats {
    return this.pageScheduler.stats;
  }

  getStatus(): HubSocketStatus {
    return this.status;
  }

  addEnvelopeListener(
    listener: (envelope: HubEnvelope<Record<string, unknown>>) => void,
  ): () => void {
    this.envelopeListeners.add(listener);
    return () => {
      this.envelopeListeners.delete(listener);
    };
  }

  connect(): void {
    if (this.closed) return;
    if (this.connecting || (this.ws && this.ws.readyState === 1)) {
      return;
    }
    this.clearReconnectTimer();
    void this.openConnection();
  }

  close(): void {
    this.closed = true;
    this.connecting = false;
    this.clearReconnectTimer();
    this.activeSubscriptions.clear();
    this.pendingSubscribeKeys.clear();
    this.pendingPageRequests.clear();
    this.pageScheduler.cancelAll("connection_closed");
    this.connectionOpenedAt = null;
    this.rejectAllRpcs(new Error("WebSocket closed"));

    const socket = this.ws;
    this.ws = null;
    if (socket) {
      socket.onopen = null;
      socket.onmessage = null;
      socket.onerror = null;
      socket.onclose = null;
      try {
        socket.close(1000, "client closing");
      } catch {
        // ignore close errors on already-closing sockets
      }
    }
    this.setStatus("closed");
  }

  sendEnvelope(
    type: string,
    payload: Record<string, unknown>,
    nodeId?: string,
    explicitId?: string,
  ): string {
    const socket = this.ws;
    if (!socket || socket.readyState !== 1) {
      throw new Error("WebSocket is not connected");
    }
    this.msgCounter += 1;
    const id = explicitId ?? generateId("msg", this.msgCounter);
    const envelope: HubEnvelope<Record<string, unknown>> = {
      version: 1,
      id,
      type,
      timestamp: new Date().toISOString(),
      ...(nodeId ? { nodeId } : {}),
      payload,
    };
    const serialized = JSON.stringify(envelope);
    const byteLength = utf8ByteLength(serialized);
    if (byteLength > this.maxOutboundFrameBytes) {
      const sessionId =
        typeof payload.sessionId === "string" && payload.sessionId
          ? payload.sessionId
          : undefined;
      const detail =
        `Outbound ${type} frame (${byteLength} UTF-8 bytes` +
        (sessionId ? `, sessionId=${sessionId}` : "") +
        `) exceeds maximum allowed size (${this.maxOutboundFrameBytes} bytes)`;
      this.callbacks.onError?.("payload_too_large", detail);
      throw new HubRpcError("payload_too_large", detail, {
        retryable: false,
        details: {
          type,
          ...(sessionId ? { sessionId } : {}),
          byteLength,
          maxBytes: this.maxOutboundFrameBytes,
        },
      });
    }
    socket.send(serialized);
    return id;
  }

  sendRpc<T extends Record<string, unknown> = Record<string, unknown>>(
    type: string,
    payload: Record<string, unknown>,
    nodeId?: string,
    timeoutMs?: number,
  ): Promise<T> {
    let correlationId: string;
    try {
      correlationId = this.sendEnvelope(type, payload, nodeId);
    } catch (err) {
      return Promise.reject(err instanceof Error ? err : new Error(String(err)));
    }

    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pendingRpcs.delete(correlationId);
        reject(new Error(`Timed out waiting for ${type} response`));
      }, timeoutMs ?? this.rpcTimeoutMs);

      this.pendingRpcs.set(correlationId, {
        resolve: (res) => resolve(res as T),
        reject,
        timer,
      });
    });
  }

  async createSession(input: CreateRemoteSessionInput): Promise<CreateRemoteSessionResult> {
    const payload: Record<string, unknown> = {
      nodeId: input.nodeId,
      select: input.select ?? false,
    };
    if (input.projectId) payload.projectId = input.projectId;
    if (input.workspacePath) payload.workspacePath = input.workspacePath;
    if (input.agentId) payload.agentId = input.agentId;
    if (input.title) payload.title = input.title;
    if (input.modelId) payload.modelId = input.modelId;
    if (input.thoughtLevel) payload.thoughtLevel = input.thoughtLevel;
    if (input.modeId) payload.modeId = input.modeId;

    const ack = await this.sendRpc<{
      ok?: boolean;
      sessionId?: string;
      session?: RemoteSessionHeader;
    }>("session.create", payload, input.nodeId);

    const session = ack.session;
    const sessionId = session?.id || ack.sessionId;
    if (!sessionId) {
      throw new Error("Remote node did not return a created sessionId");
    }
    return { sessionId, session };
  }

  subscribeSession(
    nodeId: string,
    sessionId: string,
    trigger: SubscribeTrigger,
    fromSeq?: number,
  ): void {
    const key = remoteSessionKey(nodeId, sessionId);
    const existing = this.activeSubscriptions.get(key);
    const seq = fromSeq !== undefined ? fromSeq : existing?.lastSeq ?? 0;
    const isConnected = Boolean(this.ws && this.ws.readyState === 1);

    if (trigger === "auto") {
      const remaining = existing
        ? existing.autoResubscribeRemaining
        : this.autoResubscribeBudget;
      if (existing?.resubscribeExhausted || remaining <= 0) {
        if (existing && !existing.resubscribeExhausted) {
          existing.resubscribeExhausted = true;
          this.callbacks.onError?.(
            "resubscribe_exhausted",
            `Automatic resubscribe paused for session ${sessionId} after repeated attempts without session progress; re-select the session to retry.`,
          );
        }
        return;
      }
      this.activeSubscriptions.set(key, {
        nodeId,
        sessionId,
        lastSeq: seq,
        pendingInitialSend: !isConnected,
        pendingTrigger: "auto",
        autoResubscribeRemaining: remaining - 1,
        resubscribeExhausted: false,
      });
      if (isConnected) {
        this.sendSubscribeFrame(nodeId, sessionId, "auto", seq);
      }
      return;
    }

    // Explicit manual user subscribe refills the per-session auto-resubscribe budget.
    this.activeSubscriptions.set(key, {
      nodeId,
      sessionId,
      lastSeq: seq,
      pendingInitialSend: !isConnected,
      pendingTrigger: "manual",
      autoResubscribeRemaining: this.autoResubscribeBudget,
      resubscribeExhausted: false,
    });

    if (isConnected) {
      this.sendSubscribeFrame(nodeId, sessionId, "manual", seq);
    }
  }

  async fetchSessionEntriesPage(input: {
    nodeId: string;
    sessionId: string;
    beforeCursor: CatalogPageCursor | null;
    maxEntries?: number;
    priority?: HubPagePriorityLevel;
  }): Promise<RemoteEntriesPageResult> {
    this.msgCounter += 1;
    const requestId = generateId("page", this.msgCounter);
    const payload: Record<string, unknown> = {
      nodeId: input.nodeId,
      sessionId: input.sessionId,
      beforeCursor: input.beforeCursor,
    };
    if (typeof input.maxEntries === "number" && input.maxEntries > 0) {
      payload.maxEntries = input.maxEntries;
    }

    return this.pageScheduler.enqueue<RemoteEntriesPageResult>({
      requestId,
      kind: "entries_page",
      priority: input.priority ?? HubPagePriority.UserDetailOrHistory,
      nodeId: input.nodeId,
      sessionId: input.sessionId,
      execute: ({ signal, reject }) => {
        if (!this.ws || this.ws.readyState !== 1) {
          reject(new Error("WebSocket is not connected"));
          return;
        }
        this.pendingPageRequests.set(requestId, {
          kind: "entries_page",
          nodeId: input.nodeId,
          sessionId: input.sessionId,
        });
        signal.addEventListener(
          "abort",
          () => {
            this.pendingPageRequests.delete(requestId);
          },
          { once: true },
        );
        this.sendEnvelope("session.entries.page", payload, input.nodeId, requestId);
      },
    });
  }

  async fetchEntryDetail(
    input: SessionEntryDetailGetRequest & {
      priority?: HubPagePriorityLevel;
      signal?: AbortSignal;
    },
  ): Promise<SessionEntryDetailResult> {
    this.msgCounter += 1;
    const requestId = generateId("detail", this.msgCounter);
    if (input.signal?.aborted) {
      throw new HubPageCancelledError(requestId, "detail_collapsed");
    }

    const payload: Record<string, unknown> = {
      nodeId: input.nodeId,
      sessionId: input.sessionId,
      target: input.target,
      cursor: input.cursor,
    };
    if (input.kinds !== undefined) {
      payload.kinds = input.kinds;
    }
    if (input.ifNoneMatchTag !== undefined) {
      payload.ifNoneMatchTag = input.ifNoneMatchTag;
    }

    const defaultPriority =
      input.target.kind === "approval"
        ? HubPagePriority.ActiveSubscribeOrApproval
        : HubPagePriority.UserDetailOrHistory;

    const callerSignal = input.signal;
    const onCallerAbort = () => {
      this.pendingPageRequests.delete(requestId);
      this.pageScheduler.cancelRequest(requestId, "detail_collapsed");
    };
    if (callerSignal) {
      callerSignal.addEventListener("abort", onCallerAbort, { once: true });
    }

    try {
      return await this.pageScheduler.enqueue<SessionEntryDetailResult>({
        requestId,
        kind: "entry_detail",
        priority: input.priority ?? defaultPriority,
        nodeId: input.nodeId,
        sessionId: input.sessionId,
        execute: ({ signal, reject }) => {
          if (callerSignal?.aborted) {
            reject(new HubPageCancelledError(requestId, "detail_collapsed"));
            return;
          }
          if (!this.ws || this.ws.readyState !== 1) {
            reject(new Error("WebSocket is not connected"));
            return;
          }
          this.pendingPageRequests.set(requestId, {
            kind: "entry_detail",
            nodeId: input.nodeId,
            sessionId: input.sessionId,
          });
          signal.addEventListener(
            "abort",
            () => {
              this.pendingPageRequests.delete(requestId);
            },
            { once: true },
          );
          this.sendEnvelope(
            "session.entry.detail.get",
            payload,
            input.nodeId,
            requestId,
          );
        },
      });
    } finally {
      if (callerSignal) {
        callerSignal.removeEventListener("abort", onCallerAbort);
      }
    }
  }

  async listNodeSessions(input: {
    nodeId: string;
    limit?: number;
    offset?: number;
    projectId?: string;
    query?: string;
  }): Promise<RemoteNodeSessionsPageResult> {
    const payload: Record<string, unknown> = {
      nodeId: input.nodeId,
      limit: input.limit ?? 40,
      offset: input.offset ?? 0,
    };
    if (input.projectId) payload.projectId = input.projectId;
    if (input.query) payload.query = input.query;

    const ack = await this.sendRpc<{
      ok?: boolean;
      sessions?: RemoteSessionHeader[];
      totalCount?: number;
      limit?: number;
      offset?: number;
      hasMore?: boolean;
      nextOffset?: number;
    }>("node.sessions.list", payload, input.nodeId);

    const sessions = Array.isArray(ack.sessions)
      ? ack.sessions.map((s) => ({ ...s, nodeId: s.nodeId || input.nodeId }))
      : [];
    const offset = typeof ack.offset === "number" ? ack.offset : input.offset ?? 0;
    const totalCount =
      typeof ack.totalCount === "number" ? ack.totalCount : offset + sessions.length;
    return {
      sessions,
      totalCount,
      limit: typeof ack.limit === "number" ? ack.limit : input.limit ?? 40,
      offset,
      hasMore: Boolean(ack.hasMore),
      nextOffset:
        typeof ack.nextOffset === "number" ? ack.nextOffset : offset + sessions.length,
    };
  }

  unsubscribeSession(nodeId: string, sessionId: string): void {
    const key = remoteSessionKey(nodeId, sessionId);
    this.activeSubscriptions.delete(key);
    this.pageScheduler.cancelForSession(
      nodeId,
      sessionId,
      "session_unsubscribed",
    );

    if (this.ws && this.ws.readyState === 1) {
      this.sendEnvelope("session.unsubscribe", { sessionId }, nodeId);
    }
  }

  sendPrompt(input: SendRemotePromptInput): string {
    this.msgCounter += 1;
    const clientMessageId =
      input.clientMessageId || generateId("cmsg", this.msgCounter);
    const payload: Record<string, unknown> = {
      nodeId: input.nodeId,
      sessionId: input.sessionId,
      prompt: input.prompt,
      clientMessageId,
    };
    if (input.attachments && input.attachments.length > 0) {
      payload.attachments = input.attachments;
    }
    if (input.workflowModeName) {
      payload.workflowModeName = input.workflowModeName;
    }
    if (input.dispatchMode && input.dispatchMode !== "normal") {
      payload.dispatchMode = input.dispatchMode;
    }
    if (input.configOverrides && Object.keys(input.configOverrides).length > 0) {
      payload.configOverrides = input.configOverrides;
    }
    if (
      input.restoreConfigAfterTurn &&
      Object.keys(input.restoreConfigAfterTurn).length > 0
    ) {
      payload.restoreConfigAfterTurn = input.restoreConfigAfterTurn;
    }
    if (input.forceInterrupt) {
      payload.forceInterrupt = true;
    }
    if (input.senderDeviceName) {
      payload.senderDeviceName = input.senderDeviceName;
    }
    this.sendEnvelope("prompt.send", payload, input.nodeId);
    return clientMessageId;
  }

  async controlPromptQueue(input: ControlPromptQueueInput): Promise<void> {
    const payload: Record<string, unknown> = {
      nodeId: input.nodeId,
      sessionId: input.sessionId,
      action: input.action,
    };
    if (input.itemId) payload.itemId = input.itemId;
    if (input.text !== undefined) payload.text = input.text;
    if (input.pauseReason !== undefined) payload.pauseReason = input.pauseReason;
    await this.sendRpc("prompt.queue.control", payload, input.nodeId);
  }

  async runSessionShell(input: RunRemoteShellInput): Promise<RunRemoteShellResult> {
    const payload: Record<string, unknown> = {
      nodeId: input.nodeId,
      sessionId: input.sessionId,
      command: input.command,
      sharedWithAgent: input.sharedWithAgent,
    };
    if (input.workspacePath) payload.workspacePath = input.workspacePath;

    const ack = await this.sendRpc<{ ok?: boolean; exitCode?: number }>(
      "session.shell",
      payload,
      input.nodeId,
    );
    return {
      exitCode: typeof ack.exitCode === "number" ? ack.exitCode : undefined,
    };
  }

  async highlightShell(input: HighlightRemoteShellInput): Promise<ShellHighlightResult> {
    const payload: Record<string, unknown> = {
      nodeId: input.nodeId,
      command: input.command,
    };
    if (input.workspacePath) payload.workspacePath = input.workspacePath;

    const ack = await this.sendRpc<{
      ok?: boolean;
      platform?: string;
      shellName?: string;
      spans?: ShellHighlightSpan[];
    }>("shell.highlight", payload, input.nodeId);

    return {
      platform: typeof ack.platform === "string" ? ack.platform : undefined,
      shellName: typeof ack.shellName === "string" ? ack.shellName : undefined,
      spans: Array.isArray(ack.spans) ? ack.spans : [],
    };
  }

  async completeShell(input: CompleteRemoteShellInput): Promise<ShellCompletionResult> {
    const payload: Record<string, unknown> = {
      nodeId: input.nodeId,
      command: input.command,
      cursorOffset: input.cursorOffset,
    };
    if (input.workspacePath) payload.workspacePath = input.workspacePath;

    const ack = await this.sendRpc<{
      ok?: boolean;
      replaceStart?: number;
      replaceEnd?: number;
      prefix?: string;
      commonPrefix?: string;
      items?: ShellCompletionItem[];
    }>("shell.complete", payload, input.nodeId);

    return {
      replaceStart: typeof ack.replaceStart === "number" ? ack.replaceStart : 0,
      replaceEnd: typeof ack.replaceEnd === "number" ? ack.replaceEnd : input.cursorOffset,
      prefix: typeof ack.prefix === "string" ? ack.prefix : "",
      commonPrefix: typeof ack.commonPrefix === "string" ? ack.commonPrefix : "",
      items: Array.isArray(ack.items) ? ack.items : [],
    };
  }

  async listNodeSkills(input: ListNodeSkillsInput): Promise<NodeSkillsListResult> {
    const payload: Record<string, unknown> = {
      nodeId: input.nodeId,
    };
    if (input.workspacePath) payload.workspacePath = input.workspacePath;
    if (input.agentId) payload.agentId = input.agentId;

    const ack = await this.sendRpc<{
      ok?: boolean;
      skills?: RemoteSkillSummary[];
      commands?: RemoteCommandSummary[];
    }>("node.skills.list", payload, input.nodeId);

    return {
      skills: Array.isArray(ack.skills) ? ack.skills : [],
      commands: Array.isArray(ack.commands) ? ack.commands : [],
    };
  }

  cancelPrompt(nodeId: string, sessionId: string): void {
    this.sendEnvelope("prompt.cancel", { nodeId, sessionId }, nodeId);
  }

  async cancelBackgroundTask(
    nodeId: string,
    sessionId: string,
    taskId: string,
  ): Promise<void> {
    await this.sendRpc(
      "session.background_task.cancel",
      { nodeId, sessionId, taskId },
      nodeId,
    );
  }

  decideApproval(input: DecideApprovalInput): void {
    this.sendEnvelope(
      "approval.decide",
      {
        approvalId: input.approvalId,
        nodeId: input.nodeId,
        sessionId: input.sessionId,
        outcome: input.outcome,
      },
      input.nodeId,
    );
  }

  async setSessionConfig(input: SetRemoteSessionConfigInput): Promise<void> {
    await this.sendRpc<{ ok?: boolean }>(
      "session.config.set",
      {
        nodeId: input.nodeId,
        sessionId: input.sessionId,
        configId: input.configId,
        value: input.value,
      },
      input.nodeId,
    );
  }

  async switchProvider(
    input: SwitchRemoteProviderInput,
  ): Promise<SwitchRemoteProviderResult> {
    const payload: Record<string, unknown> = {
      nodeId: input.nodeId,
      sessionId: input.sessionId,
      targetAgentId: input.targetAgentId,
    };
    if (input.targetModelId) payload.targetModelId = input.targetModelId;
    if (input.targetThoughtLevel) payload.targetThoughtLevel = input.targetThoughtLevel;
    if (input.targetModeId) payload.targetModeId = input.targetModeId;
    if (input.summaryNote) payload.summaryNote = input.summaryNote;

    const ack = await this.sendRpc<{
      ok?: boolean;
      session?: RemoteSessionHeader;
      configOptions?: RemoteConfigOption[];
    }>("session.switch_provider", payload, input.nodeId);

    return {
      session: ack.session,
      configOptions: Array.isArray(ack.configOptions) ? ack.configOptions : undefined,
    };
  }

  async readNodeFile(input: ReadNodeFileInput): Promise<RemoteFileReadResult> {
    const payload: Record<string, unknown> = {
      nodeId: input.nodeId,
      path: input.path,
    };
    if (input.workspacePath) payload.workspacePath = input.workspacePath;
    if (typeof input.maxBytes === "number" && input.maxBytes > 0) {
      payload.maxBytes = input.maxBytes;
    }

    const ack = await this.sendRpc<{
      ok?: boolean;
      file?: RemoteFileReadResult;
    }>("node.file.read", payload, input.nodeId);

    if (!ack.file) {
      throw new Error("Remote node did not return a file payload");
    }
    return ack.file;
  }

  async initFileTransfer(input: {
    nodeId: string;
    transferId: string;
    filename: string;
    byteSize: number;
    mimeType?: string;
    sha256?: string;
    sessionId?: string;
    workspacePath?: string;
    targetScope?: "staging" | "workspace";
    preferredTransport?: "relay_chunked";
  }): Promise<NodeFileTransferInitResult> {
    const payload: Record<string, unknown> = {
      nodeId: input.nodeId,
      transferId: input.transferId,
      direction: "upload",
      filename: input.filename,
      byteSize: input.byteSize,
      targetScope: input.targetScope ?? "staging",
      preferredTransport: input.preferredTransport ?? "relay_chunked",
    };
    if (input.mimeType) payload.mimeType = input.mimeType;
    if (input.sha256) payload.sha256 = input.sha256;
    if (input.sessionId) payload.sessionId = input.sessionId;
    if (input.workspacePath) payload.workspacePath = input.workspacePath;

    const ack = await this.sendRpc<{
      ok?: boolean;
      transferId?: string;
      transport?: string;
      chunkSize?: number;
      maxBytes?: number;
      resumeOffset?: number;
      alreadyCommitted?: boolean;
      file?: NodeFileTransferResultFile;
    }>("node.file.transfer.init", payload, input.nodeId);

    return {
      transferId: typeof ack.transferId === "string" ? ack.transferId : input.transferId,
      transport: typeof ack.transport === "string" ? ack.transport : "relay_chunked",
      chunkSize: typeof ack.chunkSize === "number" && ack.chunkSize > 0 ? ack.chunkSize : 512 * 1024,
      maxBytes:
        typeof ack.maxBytes === "number" && ack.maxBytes > 0 ? ack.maxBytes : 50 * 1024 * 1024,
      resumeOffset: typeof ack.resumeOffset === "number" && ack.resumeOffset >= 0 ? ack.resumeOffset : 0,
      alreadyCommitted: Boolean(ack.alreadyCommitted),
      file: ack.file,
    };
  }

  async commitFileTransfer(input: {
    nodeId: string;
    transferId: string;
    sha256?: string;
  }): Promise<NodeFileTransferCommitResult> {
    const payload: Record<string, unknown> = {
      nodeId: input.nodeId,
      transferId: input.transferId,
    };
    if (input.sha256) payload.sha256 = input.sha256;

    const ack = await this.sendRpc<{
      ok?: boolean;
      transferId?: string;
      file?: NodeFileTransferResultFile;
    }>("node.file.transfer.commit", payload, input.nodeId);

    if (!ack.file) {
      throw new Error("Remote node did not return a staged file descriptor on commit");
    }
    return {
      transferId: typeof ack.transferId === "string" ? ack.transferId : input.transferId,
      file: ack.file,
    };
  }

  async abortFileTransfer(input: {
    nodeId: string;
    transferId: string;
    reason?: string;
  }): Promise<void> {
    const payload: Record<string, unknown> = {
      nodeId: input.nodeId,
      transferId: input.transferId,
    };
    if (input.reason) payload.reason = input.reason;
    await this.sendRpc("node.file.transfer.abort", payload, input.nodeId);
  }

  // ============================================================================
  // ADR 0007 — Side Branches & Mainline Epoch RPCs
  // ============================================================================

  async broadcastBranches(
    input: BranchBroadcastRequest & { nodeId: string },
  ): Promise<BranchBroadcastResult> {
    const payload: Record<string, unknown> = {
      nodeId: input.nodeId,
      sessionId: input.sessionId,
      prompt: input.prompt,
      targets: input.targets,
    };
    if (input.anchorEntryId) payload.anchorEntryId = input.anchorEntryId;
    if (typeof input.autoLand === "boolean") payload.autoLand = input.autoLand;
    if (input.returnPolicy) payload.returnPolicy = input.returnPolicy;
    if (typeof input.maxRounds === "number") payload.maxRounds = input.maxRounds;
    if (typeof input.fanoutDepth === "number") payload.fanoutDepth = input.fanoutDepth;
    if (input.blocks?.length) payload.blocks = input.blocks;
    if (input.attachments?.length) payload.attachments = input.attachments;

    const res = await this.sendRpc<Partial<BranchBroadcastResult>>(
      "session.branch.broadcast",
      payload,
      input.nodeId,
      30_000,
    );
    return {
      sessionId: res.sessionId ?? input.sessionId,
      anchorEntryId: res.anchorEntryId ?? input.anchorEntryId ?? "",
      mainlineEpoch: typeof res.mainlineEpoch === "number" ? res.mainlineEpoch : 0,
      branches: Array.isArray(res.branches) ? res.branches : [],
    };
  }

  async forkBranch(
    input: BranchForkRequest & { nodeId: string },
  ): Promise<BranchBroadcastResult | Record<string, unknown>> {
    const payload: Record<string, unknown> = {
      nodeId: input.nodeId,
      sessionId: input.sessionId,
      anchorEntryId: input.anchorEntryId,
      agentProfileId: input.agentProfileId,
    };
    if (input.prompt !== undefined && input.prompt !== null) payload.prompt = input.prompt;
    if (input.title !== undefined && input.title !== null) payload.title = input.title;
    if (input.worktreePath !== undefined && input.worktreePath !== null) {
      payload.worktreePath = input.worktreePath;
    }
    if (typeof input.bypassPermissions === "boolean") {
      payload.bypassPermissions = input.bypassPermissions;
    }
    if (typeof input.autoLand === "boolean") payload.autoLand = input.autoLand;
    if (input.returnPolicy) payload.returnPolicy = input.returnPolicy;
    if (input.configOverrides && Object.keys(input.configOverrides).length > 0) {
      payload.configOverrides = input.configOverrides;
    }
    if (input.systemPrompt) payload.systemPrompt = input.systemPrompt;

    return this.sendRpc<Record<string, unknown>>(
      "session.branch.fork",
      payload,
      input.nodeId,
      20_000,
    ) as Promise<BranchBroadcastResult | Record<string, unknown>>;
  }

  async sendBranchPrompt(input: BranchSendRequest & { nodeId: string }): Promise<void> {
    const payload: Record<string, unknown> = {
      nodeId: input.nodeId,
      sessionId: input.sessionId,
      branchId: input.branchId,
      prompt: input.prompt,
    };
    if (input.blocks?.length) payload.blocks = input.blocks;
    if (input.attachments?.length) payload.attachments = input.attachments;
    await this.sendRpc("session.branch.send", payload, input.nodeId, 20_000);
  }

  async landBranch(
    input: BranchLandRequest & { nodeId: string },
  ): Promise<BranchLandResult> {
    const payload: Record<string, unknown> = {
      nodeId: input.nodeId,
      sessionId: input.sessionId,
      branchId: input.branchId,
      switchAdopted: Boolean(input.switchAdopted),
    };
    if (input.summaryText !== undefined && input.summaryText !== null) {
      payload.summaryText = input.summaryText;
    }
    if (typeof input.directInsertMaxChars === "number") {
      payload.directInsertMaxChars = input.directInsertMaxChars;
    }
    if (typeof input.disposeUpstream === "boolean") {
      payload.disposeUpstream = input.disposeUpstream;
    }
    if (input.landedBy) payload.landedBy = input.landedBy;
    if (input.mergeGroupId) payload.mergeGroupId = input.mergeGroupId;
    if (typeof input.skipSummarization === "boolean") {
      payload.skipSummarization = input.skipSummarization;
    }

    const res = await this.sendRpc<Partial<BranchLandResult>>(
      "session.branch.land",
      payload,
      input.nodeId,
      45_000,
    );
    return {
      sessionId: res.sessionId ?? input.sessionId,
      branchId: res.branchId ?? input.branchId,
      summaryEntryId: res.summaryEntryId ?? "",
      directInserted: Boolean(res.directInserted),
      disposedUpstream: Boolean(res.disposedUpstream),
      ...(typeof res.disposalDeferred === "boolean"
        ? { disposalDeferred: res.disposalDeferred }
        : {}),
      ...(typeof res.mainlineEpoch === "number"
        ? { mainlineEpoch: res.mainlineEpoch }
        : {}),
      ...(typeof res.replacedExisting === "boolean"
        ? { replacedExisting: res.replacedExisting }
        : {}),
      ...(typeof res.mergeGroupId === "string" && res.mergeGroupId
        ? { mergeGroupId: res.mergeGroupId }
        : {}),
      ...(typeof res.summarized === "boolean"
        ? { summarized: res.summarized }
        : {}),
    };
  }

  async landBranchesBatch(
    input: BranchLandBatchRequest & { nodeId: string },
  ): Promise<BranchLandBatchResult> {
    const payload: Record<string, unknown> = {
      nodeId: input.nodeId,
      sessionId: input.sessionId,
      branchIds: input.branchIds,
      switchAdopted: Boolean(input.switchAdopted),
    };
    if (input.summaryTexts && Object.keys(input.summaryTexts).length > 0) {
      payload.summaryTexts = input.summaryTexts;
    }
    if (typeof input.directInsertMaxChars === "number") {
      payload.directInsertMaxChars = input.directInsertMaxChars;
    }
    if (typeof input.disposeUpstream === "boolean") {
      payload.disposeUpstream = input.disposeUpstream;
    }
    if (input.landedBy) payload.landedBy = input.landedBy;
    if (input.mergeGroupId) payload.mergeGroupId = input.mergeGroupId;
    if (typeof input.skipSummarization === "boolean") {
      payload.skipSummarization = input.skipSummarization;
    }

    const res = await this.sendRpc<Partial<BranchLandBatchResult>>(
      "session.branch.land_batch",
      payload,
      input.nodeId,
      60_000,
    );
    return {
      sessionId: res.sessionId ?? input.sessionId,
      ...(typeof res.mainlineEpoch === "number"
        ? { mainlineEpoch: res.mainlineEpoch }
        : {}),
      ...(typeof res.mergeGroupId === "string" && res.mergeGroupId
        ? { mergeGroupId: res.mergeGroupId }
        : {}),
      items: Array.isArray(res.items) ? res.items : [],
    };
  }

  async cancelBranch(input: BranchCancelRequest & { nodeId: string }): Promise<void> {
    await this.sendRpc(
      "session.branch.cancel",
      {
        nodeId: input.nodeId,
        sessionId: input.sessionId,
        branchId: input.branchId,
      },
      input.nodeId,
    );
  }

  async pruneBranch(input: BranchPruneRequest & { nodeId: string }): Promise<void> {
    const payload: Record<string, unknown> = {
      nodeId: input.nodeId,
      sessionId: input.sessionId,
      branchId: input.branchId,
    };
    if (input.reason) payload.reason = input.reason;
    await this.sendRpc("session.branch.prune", payload, input.nodeId);
  }

  async restoreBranch(input: BranchRestoreRequest & { nodeId: string }): Promise<void> {
    await this.sendRpc(
      "session.branch.restore",
      {
        nodeId: input.nodeId,
        sessionId: input.sessionId,
        branchId: input.branchId,
      },
      input.nodeId,
    );
  }

  async updateBranch(input: BranchUpdateRequest & { nodeId: string }): Promise<void> {
    const payload: Record<string, unknown> = {
      nodeId: input.nodeId,
      sessionId: input.sessionId,
      branchId: input.branchId,
    };
    if (input.title !== undefined) payload.title = input.title;
    if (input.pinned !== undefined) payload.pinned = input.pinned;
    if (input.tags !== undefined) payload.tags = input.tags;
    await this.sendRpc("session.branch.update", payload, input.nodeId);
  }

  async peekBranch(
    input: BranchPeekRequest & { nodeId: string },
  ): Promise<BranchPeekResult> {
    const payload: Record<string, unknown> = {
      nodeId: input.nodeId,
      sessionId: input.sessionId,
    };
    if (input.branchId) payload.branchId = input.branchId;
    if (typeof input.includeSiblingSummaries === "boolean") {
      payload.includeSiblingSummaries = input.includeSiblingSummaries;
    }
    if (input.sinceEntryId) payload.sinceEntryId = input.sinceEntryId;
    if (typeof input.maxEntries === "number") payload.maxEntries = input.maxEntries;

    const res = await this.sendRpc<Partial<BranchPeekResult>>(
      "session.branch.peek",
      payload,
      input.nodeId,
    );
    return {
      sessionId: res.sessionId ?? input.sessionId,
      mainlineEpoch: typeof res.mainlineEpoch === "number" ? res.mainlineEpoch : 0,
      mainlineDelta: Array.isArray(res.mainlineDelta) ? res.mainlineDelta : [],
      siblingSummaries: Array.isArray(res.siblingSummaries) ? res.siblingSummaries : [],
    };
  }

  async disposeBranch(
    input: BranchDisposeRequest & { nodeId: string },
  ): Promise<BranchDisposedPayload> {
    const payload: Record<string, unknown> = {
      nodeId: input.nodeId,
      sessionId: input.sessionId,
      branchId: input.branchId,
    };
    if (input.agentProfileId) payload.agentProfileId = input.agentProfileId;
    if (input.reason) payload.reason = input.reason;

    const res = await this.sendRpc<Partial<BranchDisposedPayload>>(
      "session.branch.dispose",
      payload,
      input.nodeId,
    );
    return {
      nodeId: input.nodeId,
      sessionId: res.sessionId ?? input.sessionId,
      branchId: res.branchId ?? input.branchId,
      agentProfileId: res.agentProfileId ?? input.agentProfileId,
      acpSessionId: res.acpSessionId ?? null,
      reason: res.reason ?? input.reason,
      closedUpstream: res.closedUpstream,
      deleteOutcome: res.deleteOutcome ?? null,
    };
  }

  async resetMainline(
    input: MainlineResetRequest & { nodeId: string },
  ): Promise<MainlineResetResult> {
    const payload: Record<string, unknown> = {
      nodeId: input.nodeId,
      sessionId: input.sessionId,
      anchorEntryId: input.anchorEntryId,
    };
    if (input.reason) payload.reason = input.reason;
    if (typeof input.includeAnchor === "boolean") {
      payload.includeAnchor = input.includeAnchor;
    }

    const res = await this.sendRpc<Partial<MainlineResetResult>>(
      "session.mainline.reset",
      payload,
      input.nodeId,
      20_000,
    );
    return {
      sessionId: res.sessionId ?? input.sessionId,
      anchorEntryId: res.anchorEntryId ?? input.anchorEntryId,
      previousEpoch: typeof res.previousEpoch === "number" ? res.previousEpoch : 0,
      mainlineEpoch: typeof res.mainlineEpoch === "number" ? res.mainlineEpoch : 0,
      detachedEntryIds: Array.isArray(res.detachedEntryIds) ? res.detachedEntryIds : [],
      detachedBranchIds: Array.isArray(res.detachedBranchIds) ? res.detachedBranchIds : [],
      ...(Array.isArray(res.unlandedBranchIds)
        ? { unlandedBranchIds: res.unlandedBranchIds }
        : {}),
      invalidatedHandleKeys: Array.isArray(res.invalidatedHandleKeys)
        ? res.invalidatedHandleKeys
        : [],
      ...(typeof res.noOp === "boolean" ? { noOp: res.noOp } : {}),
    };
  }

  async undoMainlineReset(
    input: MainlineUndoResetRequest & { nodeId: string },
  ): Promise<void> {
    await this.sendRpc(
      "session.mainline.undo_reset",
      {
        nodeId: input.nodeId,
        sessionId: input.sessionId,
      },
      input.nodeId,
      20_000,
    );
  }

  private sendSubscribeFrame(
    nodeId: string,
    sessionId: string,
    trigger: SubscribeTrigger,
    fromSeq: number,
  ): void {
    this.msgCounter += 1;
    const requestId = generateId("sub", this.msgCounter);
    const payload: Record<string, unknown> = {
      sessionId,
      trigger,
      includeThoughts: true,
    };
    if (fromSeq > 0) {
      payload.fromSeq = fromSeq;
    }

    const priority =
      trigger === "manual"
        ? HubPagePriority.ActiveSubscribeOrApproval
        : HubPagePriority.BackgroundReconnect;

    void this.pageScheduler
      .enqueue<void>({
        requestId,
        kind: "subscribe",
        priority,
        nodeId,
        sessionId,
        execute: ({ signal, reject }) => {
          if (!this.ws || this.ws.readyState !== 1) {
            reject(new Error("WebSocket is not connected"));
            return;
          }
          this.pendingPageRequests.set(requestId, {
            kind: "subscribe",
            nodeId,
            sessionId,
          });
          this.pendingSubscribeKeys.set(
            requestId,
            remoteSessionKey(nodeId, sessionId),
          );
          signal.addEventListener(
            "abort",
            () => {
              this.pendingPageRequests.delete(requestId);
              this.pendingSubscribeKeys.delete(requestId);
            },
            { once: true },
          );
          this.sendEnvelope("session.subscribe", payload, nodeId, requestId);
        },
      })
      .catch((err) => {
        if (err instanceof HubPageTimeoutError) {
          this.callbacks.onError?.("page_timeout", err.message);
        }
      });
  }

  private async openConnection(): Promise<void> {
    if (this.closed) return;
    const WSImpl = this.WebSocketImpl;
    if (!WSImpl) {
      this.setStatus("disconnected");
      return;
    }

    this.connecting = true;
    this.setStatus(this.backoffIndex > 0 ? "reconnecting" : "connecting");

    let ticketRes;
    try {
      ticketRes = await this.client.issueWSTicket();
    } catch (err) {
      this.connecting = false;
      if (this.closed) return;

      if (err instanceof ApiError) {
        if (err.status === 401) {
          this.setStatus("disconnected");
          this.callbacks.onAuthError?.(err.message);
          return;
        }
        if (err.status === 404 || err.status === 501) {
          // Server does not expose /v1/ws-ticket; stop cleanly without tight retries.
          this.setStatus("disconnected");
          return;
        }
      }
      this.scheduleReconnect();
      return;
    }

    if (this.closed) {
      this.connecting = false;
      return;
    }

    if (!ticketRes?.ticket) {
      this.connecting = false;
      this.scheduleReconnect();
      return;
    }

    const wsUrl = deriveHubWebSocketUrl(this.client.baseUrl, ticketRes.ticket);
    let socket: WebSocket;
    try {
      socket = new WSImpl(wsUrl);
    } catch {
      this.connecting = false;
      this.scheduleReconnect();
      return;
    }

    this.ws = socket;
    this.connectionHadBusinessProgress = false;
    this.connectionOpenedAt = null;
    this.pendingSubscribeKeys.clear();

    socket.onopen = () => {
      if (this.closed || this.ws !== socket) {
        try {
          socket.close(1000, "stale connection");
        } catch {
          // ignore
        }
        return;
      }
      this.connecting = false;
      this.connectionOpenedAt = this.now();
      this.setStatus("connected");

      for (const sub of this.activeSubscriptions.values()) {
        if (sub.pendingInitialSend) {
          sub.pendingInitialSend = false;
          this.sendSubscribeFrame(
            sub.nodeId,
            sub.sessionId,
            sub.pendingTrigger,
            sub.lastSeq,
          );
          continue;
        }
        if (sub.resubscribeExhausted) {
          continue;
        }
        if (sub.autoResubscribeRemaining <= 0) {
          sub.resubscribeExhausted = true;
          this.callbacks.onError?.(
            "resubscribe_exhausted",
            `Automatic resubscribe paused for session ${sub.sessionId} after repeated disconnects without session progress; re-select the session to retry.`,
          );
          continue;
        }
        sub.autoResubscribeRemaining -= 1;
        this.sendSubscribeFrame(
          sub.nodeId,
          sub.sessionId,
          "auto",
          sub.lastSeq,
        );
      }
    };

    socket.onmessage = (event: MessageEvent) => {
      if (this.closed || this.ws !== socket) return;
      if (typeof event.data !== "string") return;
      this.handleRawMessage(event.data);
    };

    socket.onerror = () => {
      // Browser fires close immediately after error; reconnect is handled in onclose.
    };

    socket.onclose = (event: CloseEvent) => {
      if (this.ws !== socket) return;
      this.ws = null;
      this.connecting = false;
      const closeCode = typeof event?.code === "number" ? event.code : 0;
      const hadProgress = this.connectionHadBusinessProgress;
      const stableMs =
        this.connectionOpenedAt !== null ? this.now() - this.connectionOpenedAt : 0;
      this.connectionHadBusinessProgress = false;
      this.connectionOpenedAt = null;
      this.pendingSubscribeKeys.clear();
      this.pendingPageRequests.clear();
      this.pageScheduler.cancelAll("connection_closed");
      this.rejectAllRpcs(new Error("WebSocket connection closed"));

      if (this.closed) {
        this.setStatus("closed");
        return;
      }

      if (closeCode === WS_CLOSE_MESSAGE_TOO_BIG) {
        // Never reset backoff on RFC 6455 1009 (Message Too Big) and never replay
        // active subscriptions verbatim until the user explicitly resubscribes.
        for (const sub of this.activeSubscriptions.values()) {
          sub.pendingInitialSend = false;
          sub.autoResubscribeRemaining = 0;
          sub.resubscribeExhausted = true;
        }
        const reason =
          typeof event?.reason === "string" && event.reason.trim()
            ? event.reason.trim()
            : "WebSocket frame exceeded server message size limit";
        this.callbacks.onError?.(
          "payload_too_large",
          `Hub closed connection with 1009 (${reason}); automatic resubscribe paused until user retries.`,
        );
      } else if (hadProgress && stableMs >= this.reconnectBackoffResetMs) {
        // Only refill reconnect backoff after confirmed business progress AND
        // >= 60s stable uptime on a non-1009 connection (matching polyglot_core).
        this.backoffIndex = 0;
      }

      this.scheduleReconnect();
    };
  }

  private handleRawMessage(raw: string): void {
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      return;
    }
    if (!parsed || typeof parsed !== "object") return;
    const env = parsed as HubEnvelope<Record<string, unknown>>;
    if (typeof env.type !== "string") return;
    const payload =
      env.payload && typeof env.payload === "object"
        ? env.payload
        : ({} as Record<string, unknown>);

    if (this.envelopeListeners.size > 0) {
      for (const listener of this.envelopeListeners) {
        try {
          listener(env);
        } catch {
          // Isolate extension listeners from core transport dispatch
        }
      }
    }

    if (env.type === "session.entries.page.result") {
      const corrId = env.correlationId;
      if (!corrId) return;
      const pendingPage = this.pendingPageRequests.get(corrId);
      if (!pendingPage) {
        // Late response for an expired/cancelled request: record late drop only.
        this.pageScheduler.resolveById(corrId, payload);
        return;
      }
      if (pendingPage.kind !== "entries_page") {
        // Mismatched response kind for an active request: discard without touching its slot.
        return;
      }
      this.pendingPageRequests.delete(corrId);
      try {
        const validated = validateCatalogEntriesPage(payload);
        this.connectionHadBusinessProgress = true;
        this.pageScheduler.resolveById(corrId, validated);
      } catch (err) {
        this.pageScheduler.rejectById(corrId, err);
      }
      return;
    }

    if (env.type === "session.entry.detail.result") {
      const corrId = env.correlationId;
      if (!corrId) return;
      const pendingPage = this.pendingPageRequests.get(corrId);
      if (!pendingPage) {
        // Late response for an expired/cancelled request: record late drop only.
        this.pageScheduler.resolveById(corrId, payload);
        return;
      }
      if (pendingPage.kind !== "entry_detail") {
        // Mismatched response kind for an active request: discard without touching its slot.
        return;
      }
      this.pendingPageRequests.delete(corrId);
      try {
        const validated = validateDetailResult(payload);
        this.connectionHadBusinessProgress = true;
        this.pageScheduler.resolveById(corrId, validated);
      } catch (err) {
        this.pageScheduler.rejectById(corrId, err);
      }
      return;
    }

    if (env.type === "ack" && env.correlationId) {
      const subKey = this.pendingSubscribeKeys.get(env.correlationId);
      if (subKey) {
        this.pendingSubscribeKeys.delete(env.correlationId);
        if (payload.ok !== false) {
          const sub = this.activeSubscriptions.get(subKey);
          if (sub) {
            // Successful subscribe ack (including `up_to_date` on idle sessions)
            // restores this session's auto-resubscribe budget, without resetting
            // connection-level reconnect backoff.
            sub.autoResubscribeRemaining = this.autoResubscribeBudget;
            sub.resubscribeExhausted = false;
          }
        }
      }
      const pendingPage = this.pendingPageRequests.get(env.correlationId);
      if (pendingPage) {
        if (payload.ok === false) {
          this.pendingPageRequests.delete(env.correlationId);
          const code =
            typeof payload.code === "string" && payload.code.trim()
              ? payload.code.trim()
              : "ack_rejected";
          const detail =
            typeof payload.detail === "string" && payload.detail
              ? payload.detail
              : typeof payload.message === "string" && payload.message
                ? payload.message
                : "Request rejected by node";
          const retryable =
            typeof payload.retryable === "boolean" ? payload.retryable : undefined;
          const details =
            payload.details &&
            typeof payload.details === "object" &&
            !Array.isArray(payload.details)
              ? (payload.details as Record<string, unknown>)
              : undefined;
          this.pageScheduler.rejectById(
            env.correlationId,
            new HubRpcError(code, detail, { retryable, details }),
          );
          return;
        }
        if (
          pendingPage.kind === "subscribe" &&
          (payload.detail === "up_to_date" || payload.detail === "replayed")
        ) {
          this.pendingPageRequests.delete(env.correlationId);
          this.pageScheduler.resolveById(env.correlationId, undefined);
          return;
        }
      }
      const pending = this.pendingRpcs.get(env.correlationId);
      if (pending) {
        clearTimeout(pending.timer);
        this.pendingRpcs.delete(env.correlationId);
        if (payload.ok === false) {
          const code =
            typeof payload.code === "string" && payload.code.trim()
              ? payload.code.trim()
              : "ack_rejected";
          const detail =
            typeof payload.detail === "string" && payload.detail
              ? payload.detail
              : typeof payload.message === "string" && payload.message
                ? payload.message
                : "Request rejected by node";
          const retryable =
            typeof payload.retryable === "boolean" ? payload.retryable : undefined;
          const details =
            payload.details &&
            typeof payload.details === "object" &&
            !Array.isArray(payload.details)
              ? (payload.details as Record<string, unknown>)
              : undefined;
          pending.reject(new HubRpcError(code, detail, { retryable, details }));
        } else {
          this.connectionHadBusinessProgress = true;
          pending.resolve(payload);
        }
      }
      return;
    }

    if (env.type === "error") {
      const code =
        typeof payload.code === "string" && payload.code.trim()
          ? payload.code.trim()
          : "error";
      const message =
        typeof payload.message === "string" && payload.message
          ? payload.message
          : code;
      const retryable =
        typeof payload.retryable === "boolean" ? payload.retryable : undefined;
      const details =
        payload.details &&
        typeof payload.details === "object" &&
        !Array.isArray(payload.details)
          ? (payload.details as Record<string, unknown>)
          : undefined;
      if (env.correlationId) {
        const pendingPage = this.pendingPageRequests.get(env.correlationId);
        if (pendingPage) {
          this.pendingPageRequests.delete(env.correlationId);
          this.pendingSubscribeKeys.delete(env.correlationId);
          this.pageScheduler.rejectById(
            env.correlationId,
            new HubRpcError(code, message, { retryable, details }),
          );
          if (pendingPage.kind === "subscribe") {
            this.callbacks.onError?.(code, message);
          }
          return;
        }
        const pending = this.pendingRpcs.get(env.correlationId);
        if (pending) {
          clearTimeout(pending.timer);
          this.pendingRpcs.delete(env.correlationId);
          pending.reject(new HubRpcError(code, message, { retryable, details }));
          return;
        }
      }
      this.callbacks.onError?.(code, message);
      return;
    }

    if (env.correlationId && !PUSH_STREAM_EVENT_TYPES.has(env.type)) {
      const pending = this.pendingRpcs.get(env.correlationId);
      if (pending) {
        clearTimeout(pending.timer);
        this.pendingRpcs.delete(env.correlationId);
        this.connectionHadBusinessProgress = true;
        pending.resolve(payload);
        if (env.type !== "session.branch.disposed") {
          return;
        }
      }
    }

    switch (env.type) {
      case "node.presence": {
        const data = payload as unknown as NodePresencePayload;
        if (Array.isArray(data.nodes)) {
          this.callbacks.onNodePresence?.(data.nodes);
        }
        break;
      }

      case "node.inventory": {
        const data = payload as unknown as NodeInventoryPayload;
        const nodeId = data.nodeId || env.nodeId || "";
        if (nodeId) {
          this.callbacks.onNodeInventory?.({ ...data, nodeId });
        }
        break;
      }

      case "session.snapshot": {
        const snap = payload as unknown as RemoteSessionSnapshot & {
          nodeId?: string;
          sessionId?: string;
        };
        const nodeId = env.nodeId || snap.header?.nodeId || snap.nodeId || "";
        const sessionId = snap.header?.id || snap.sessionId || "";
        if (nodeId && sessionId) {
          const normalizedSnap: RemoteSessionSnapshot = {
            ...snap,
            header: {
              ...(snap.header ?? {}),
              id: sessionId,
              nodeId,
            },
          };

          // Release the active subscribe slot ONLY if correlationId matches
          // (or when correlationId is omitted and the active slot is a
          // subscribe for the same session). Never release another request's slot.
          const matchingSubId = this.findMatchingActiveSubscribeId(
            env.correlationId,
            nodeId,
            sessionId,
          );

          let validatedSnap: RemoteSessionSnapshot;
          try {
            validatedSnap = validateCatalogSnapshot(normalizedSnap);
          } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            if (matchingSubId) {
              this.pendingPageRequests.delete(matchingSubId);
              this.pendingSubscribeKeys.delete(matchingSubId);
              this.pageScheduler.rejectById(matchingSubId, err);
            }
            this.callbacks.onError?.("invalid_payload", msg);
            break;
          }

          if (matchingSubId) {
            this.pendingPageRequests.delete(matchingSubId);
            this.pendingSubscribeKeys.delete(matchingSubId);
            this.pageScheduler.resolveById(matchingSubId, undefined);
          } else if (
            env.correlationId &&
            !this.pendingRpcs.has(env.correlationId)
          ) {
            // Late snapshot with an expired/cancelled or mismatched
            // correlationId: drop completely without mutating state, refilling
            // budgets, or releasing any other request's slot.
            break;
          }

          const key = remoteSessionKey(nodeId, sessionId);
          const sub = this.activeSubscriptions.get(key);
          if (sub) {
            if (typeof validatedSnap.seq === "number") {
              sub.lastSeq = Math.max(sub.lastSeq, validatedSnap.seq);
            }
            sub.autoResubscribeRemaining = this.autoResubscribeBudget;
            sub.resubscribeExhausted = false;
            this.connectionHadBusinessProgress = true;
          }
          this.callbacks.onSessionSnapshot?.(nodeId, validatedSnap);
        }
        break;
      }

      case "session.delta": {
        const delta = payload as unknown as SessionDeltaPayload;
        const nodeId = delta.nodeId || env.nodeId || "";
        const sessionId = delta.sessionId || "";
        if (nodeId && sessionId) {
          let validatedDelta: SessionDeltaPayload;
          try {
            validatedDelta = validateCatalogDelta(delta);
          } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            this.callbacks.onError?.("invalid_payload", msg);
            break;
          }
          const key = remoteSessionKey(nodeId, sessionId);
          const sub = this.activeSubscriptions.get(key);
          if (sub) {
            if (typeof validatedDelta.seq === "number") {
              sub.lastSeq = Math.max(sub.lastSeq, validatedDelta.seq);
            }
            sub.autoResubscribeRemaining = this.autoResubscribeBudget;
            sub.resubscribeExhausted = false;
            this.connectionHadBusinessProgress = true;
          }
          this.callbacks.onSessionDelta?.(nodeId, { ...validatedDelta, nodeId });
        }
        break;
      }

      case "approval.requested":
      case "approval.request": {
        const appr = payload as unknown as RemoteApprovalRequest;
        if (appr.approvalId && appr.sessionId) {
          try {
            const validatedApproval = validateApprovalRequested({
              ...appr,
              nodeId: appr.nodeId || env.nodeId,
            });
            this.callbacks.onApprovalRequested?.(validatedApproval);
          } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            this.callbacks.onError?.("invalid_payload", msg);
          }
        }
        break;
      }

      case "approval.resolved": {
        const resolved = payload as unknown as ApprovalResolvedPayload;
        if (resolved.approvalId) {
          this.callbacks.onApprovalResolved?.({
            ...resolved,
            nodeId: resolved.nodeId || env.nodeId,
          });
        }
        break;
      }

      case "session.branch.disposed": {
        const disposed = payload as unknown as BranchDisposedPayload;
        const nodeId = disposed.nodeId || env.nodeId || "";
        if (disposed.sessionId && disposed.branchId) {
          this.callbacks.onBranchDisposed?.(nodeId, { ...disposed, nodeId });
        }
        break;
      }

      case "orchestration.child_completed": {
        const ev = payload as unknown as Partial<OrchestrationChildCompletedEvent>;
        const status = ev.status;
        if (
          typeof ev.parentSessionId === "string" &&
          ev.parentSessionId.trim() &&
          typeof ev.childSessionId === "string" &&
          ev.childSessionId.trim() &&
          (status === "completed" || status === "failed" || status === "cancelled")
        ) {
          this.callbacks.onChildCompleted?.({
            parentNodeId:
              typeof ev.parentNodeId === "string" && ev.parentNodeId.trim()
                ? ev.parentNodeId.trim()
                : null,
            parentSessionId: ev.parentSessionId.trim(),
            childSessionId: ev.childSessionId.trim(),
            childTitle:
              typeof ev.childTitle === "string" && ev.childTitle.trim()
                ? ev.childTitle.trim()
                : null,
            sourceNodeId:
              typeof ev.sourceNodeId === "string" && ev.sourceNodeId.trim()
                ? ev.sourceNodeId.trim()
                : env.nodeId || "",
            sourceSessionId:
              typeof ev.sourceSessionId === "string" && ev.sourceSessionId.trim()
                ? ev.sourceSessionId.trim()
                : ev.childSessionId.trim(),
            status,
            summary: typeof ev.summary === "string" ? ev.summary : undefined,
            completedAt:
              typeof ev.completedAt === "string" && ev.completedAt.trim()
                ? ev.completedAt.trim()
                : env.timestamp || "",
            notifyParentOnComplete:
              typeof ev.notifyParentOnComplete === "boolean"
                ? ev.notifyParentOnComplete
                : undefined,
          });
        }
        break;
      }
    }
  }

  private scheduleReconnect(): void {
    if (this.closed) return;
    this.clearReconnectTimer();
    const delay =
      this.backoffMs[Math.min(this.backoffIndex, this.backoffMs.length - 1)];
    this.backoffIndex = Math.min(this.backoffIndex + 1, this.backoffMs.length - 1);
    this.setStatus("reconnecting");
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (!this.closed) {
        void this.openConnection();
      }
    }, delay);
  }

  private clearReconnectTimer(): void {
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private rejectAllRpcs(err: Error): void {
    for (const pending of this.pendingRpcs.values()) {
      clearTimeout(pending.timer);
      pending.reject(err);
    }
    this.pendingRpcs.clear();
  }

  private findMatchingActiveSubscribeId(
    correlationId: string | undefined,
    nodeId: string,
    sessionId: string,
  ): string | null {
    const activeId = this.pageScheduler.activeRequestId;
    if (!activeId) return null;
    if (correlationId) {
      if (correlationId !== activeId) return null;
      const pending = this.pendingPageRequests.get(correlationId);
      return pending && pending.kind === "subscribe" ? correlationId : null;
    }
    const activePending = this.pendingPageRequests.get(activeId);
    if (
      activePending &&
      activePending.kind === "subscribe" &&
      activePending.nodeId === nodeId &&
      activePending.sessionId === sessionId
    ) {
      return activeId;
    }
    return null;
  }

  private setStatus(next: HubSocketStatus): void {
    if (this.status === next) return;
    this.status = next;
    this.callbacks.onStatusChange?.(next);
  }
}
