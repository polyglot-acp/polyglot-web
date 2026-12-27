import type { HubSocketStatus } from "../../core/api/hubSocket";
import type { HubEnvelope } from "../../core/api/types";
import type { KnowledgeState } from "./knowledgeStore";
import type {
  CurationActor,
  CurationOp,
  CurationPatch,
  KnowledgeChangedEvent,
  KnowledgePatchCommitResponse,
  KnowledgePatchesResponse,
  KnowledgeSnapshot,
  KnowledgeSnapshotResponse,
} from "./types";

/**
 * Minimal Hub WebSocket transport interface required by `KnowledgeClient`.
 * Satisfied directly by `HubSocket` while keeping `src/ext/knowledge/` decoupled.
 */
export interface KnowledgeSocketTransport {
  getStatus(): HubSocketStatus;
  sendRpc<T extends Record<string, unknown> = Record<string, unknown>>(
    type: string,
    payload: Record<string, unknown>,
    nodeId?: string,
    timeoutMs?: number,
  ): Promise<T>;
  addEnvelopeListener(
    listener: (envelope: HubEnvelope<Record<string, unknown>>) => void,
  ): () => void;
}

export interface FetchSnapshotOptions {
  includePruned?: boolean;
  includeArchived?: boolean;
  timeoutMs?: number;
}

export interface FetchPatchesOptions {
  limit?: number;
  timeoutMs?: number;
}

export interface CommitPatchInput {
  patchId?: string;
  clientOpId?: string;
  baseRev: number;
  expectedRev?: number | null;
  actor: CurationActor;
  deviceId: string;
  ops: CurationOp[];
  reason?: string | null;
  revertsPatchId?: string | null;
  createdAtMs?: number;
}

export interface CommitPatchOptions {
  timeoutMs?: number;
}

export type KnowledgeSyncOutcome =
  | {
      mode: "snapshot";
      snapshot: KnowledgeSnapshot;
    }
  | {
      mode: "patches";
      currentRev: number;
      patches: CurationPatch[];
    }
  | {
      mode: "noop";
      currentRev: number;
    };

let fallbackUuidSeq = 0;

/**
 * Generates an RFC 4122 v4 UUID for `clientOpId` idempotency keys,
 * with a non-secure-context fallback for plain HTTP LAN/Tailscale access.
 */
export function generateClientOpUuid(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  fallbackUuidSeq += 1;
  const timeHex = Date.now().toString(16).padStart(12, "0").slice(-12);
  const seqHex = fallbackUuidSeq.toString(16).padStart(4, "0").slice(-4);
  const randHex = Math.floor(Math.random() * 0xffff_ffff)
    .toString(16)
    .padStart(8, "0");
  return `${randHex}-${seqHex}-4000-8000-${timeHex}`;
}

export function buildCurationPatch(input: CommitPatchInput): CurationPatch {
  const clientOpId = input.clientOpId?.trim() || generateClientOpUuid();
  const patchId = input.patchId?.trim() || `patch_${clientOpId}`;
  return {
    patchId,
    clientOpId,
    rev: null,
    baseRev: input.baseRev,
    expectedRev: input.expectedRev ?? null,
    actor: input.actor,
    deviceId: input.deviceId,
    ops: input.ops,
    reason: input.reason ?? null,
    revertsPatchId: input.revertsPatchId ?? null,
    createdAtMs: input.createdAtMs ?? Date.now(),
  };
}

function isBuiltCurationPatch(input: CommitPatchInput | CurationPatch): input is CurationPatch {
  return (
    typeof input.patchId === "string" &&
    input.patchId.length > 0 &&
    typeof input.clientOpId === "string" &&
    input.clientOpId.length > 0 &&
    typeof input.createdAtMs === "number"
  );
}

/**
 * C2C WebSocket client for ADR 0016 stateless Hub-relayed knowledge sync.
 *
 * Strictly zero background polling: callers sync on WS connect/reconnect,
 * inbound `knowledge.changed` pushes, or explicit user mutations only.
 */
export class KnowledgeClient {
  private readonly transport: KnowledgeSocketTransport;

  constructor(transport: KnowledgeSocketTransport) {
    this.transport = transport;
  }

  async fetchSnapshot(
    authorityNodeId: string,
    opts: FetchSnapshotOptions = {},
  ): Promise<KnowledgeSnapshotResponse> {
    const res = await this.transport.sendRpc<Record<string, unknown>>(
      "knowledge.snapshot.req",
      {
        nodeId: authorityNodeId,
        includePruned: opts.includePruned ?? false,
        includeArchived: opts.includeArchived ?? false,
      },
      authorityNodeId,
      opts.timeoutMs,
    );

    if (typeof res.ok !== "boolean" || !res.snapshot || typeof res.snapshot !== "object") {
      throw new Error("Invalid knowledge.snapshot.res payload");
    }

    return res as unknown as KnowledgeSnapshotResponse;
  }

  async fetchPatches(
    authorityNodeId: string,
    afterRev: number,
    opts: FetchPatchesOptions = {},
  ): Promise<KnowledgePatchesResponse> {
    const payload: Record<string, unknown> = {
      nodeId: authorityNodeId,
      afterRev: Math.max(0, Math.floor(afterRev)),
    };
    if (typeof opts.limit === "number" && opts.limit > 0) {
      payload.limit = Math.min(500, Math.floor(opts.limit));
    }

    const res = await this.transport.sendRpc<Record<string, unknown>>(
      "knowledge.patches.req",
      payload,
      authorityNodeId,
      opts.timeoutMs,
    );

    if (
      typeof res.ok !== "boolean" ||
      typeof res.currentRev !== "number" ||
      typeof res.requiresSnapshot !== "boolean" ||
      !Array.isArray(res.patches)
    ) {
      throw new Error("Invalid knowledge.patches.res payload");
    }

    return res as unknown as KnowledgePatchesResponse;
  }

  async commitPatch(
    authorityNodeId: string,
    input: CommitPatchInput | CurationPatch,
    opts: CommitPatchOptions = {},
  ): Promise<{ patch: CurationPatch; response: KnowledgePatchCommitResponse }> {
    const patch = isBuiltCurationPatch(input) ? input : buildCurationPatch(input);
    const res = await this.transport.sendRpc<Record<string, unknown>>(
      "knowledge.patch.commit.req",
      { nodeId: authorityNodeId, patch },
      authorityNodeId,
      opts.timeoutMs,
    );

    if (
      typeof res.ok !== "boolean" ||
      typeof res.rev !== "number" ||
      typeof res.duplicate !== "boolean" ||
      typeof res.appliedOpCount !== "number"
    ) {
      throw new Error("Invalid knowledge.patch.commit.res payload");
    }

    return {
      patch,
      response: res as unknown as KnowledgePatchCommitResponse,
    };
  }

  /**
   * Subscribes to inbound `knowledge.changed { authorityNodeId, rev }` pushes
   * relayed by `polyglot-server`.
   */
  subscribeChanged(listener: (event: KnowledgeChangedEvent) => void): () => void {
    return this.transport.addEnvelopeListener((rawEnvelope) => {
      if (rawEnvelope.type !== "knowledge.changed") return;
      const payload = rawEnvelope.payload;
      if (
        payload &&
        typeof payload.authorityNodeId === "string" &&
        payload.authorityNodeId.length > 0 &&
        typeof payload.rev === "number" &&
        payload.rev >= 0
      ) {
        listener({ authorityNodeId: payload.authorityNodeId, rev: payload.rev });
      }
    });
  }

  /**
   * Performs one zero-polling catch-up pass against `authorityNodeId`:
   * - Cold start, authority switch, or `forceSnapshot` -> `knowledge.snapshot.req`
   * - Hydrated state -> `knowledge.patches.req { afterRev }` with automatic
   *   fallback to `knowledge.snapshot.req` when `requiresSnapshot` is true,
   *   when any remote patch is an undo/revert patch, or when a bounded page
   *   does not reach `currentRev`.
   */
  async syncFromAuthority(
    authorityNodeId: string,
    currentState: Pick<KnowledgeState, "hydrated" | "authorityNodeId" | "rev">,
    opts?: { forceSnapshot?: boolean; includePruned?: boolean; includeArchived?: boolean },
  ): Promise<KnowledgeSyncOutcome> {
    const needsFullSnapshot =
      Boolean(opts?.forceSnapshot) ||
      !currentState.hydrated ||
      currentState.authorityNodeId !== authorityNodeId;

    if (needsFullSnapshot) {
      const snapRes = await this.fetchSnapshot(authorityNodeId, {
        includePruned: opts?.includePruned ?? false,
        includeArchived: opts?.includeArchived ?? false,
      });
      if (!snapRes.ok) {
        throw new Error("Primary authority rejected knowledge snapshot request");
      }
      return {
        mode: "snapshot",
        snapshot: snapRes.snapshot,
      };
    }

    const patchesRes = await this.fetchPatches(authorityNodeId, currentState.rev);
    if (!patchesRes.ok) {
      throw new Error("Primary authority rejected knowledge patches request");
    }

    const hasRevertPatch = patchesRes.patches.some(
      (p) => typeof p.revertsPatchId === "string" && p.revertsPatchId.length > 0,
    );
    const maxPatchRev = patchesRes.patches.reduce(
      (max, p) => (typeof p.rev === "number" ? Math.max(max, p.rev) : max),
      currentState.rev,
    );
    const hasTruncatedPage =
      patchesRes.patches.length > 0 && maxPatchRev < patchesRes.currentRev;

    if (patchesRes.requiresSnapshot || hasRevertPatch || hasTruncatedPage) {
      const snapRes = await this.fetchSnapshot(authorityNodeId, {
        includePruned: opts?.includePruned ?? false,
        includeArchived: opts?.includeArchived ?? false,
      });
      if (!snapRes.ok) {
        throw new Error("Primary authority rejected fallback snapshot request");
      }
      return {
        mode: "snapshot",
        snapshot: snapRes.snapshot,
      };
    }

    if (patchesRes.patches.length === 0 && patchesRes.currentRev <= currentState.rev) {
      return {
        mode: "noop",
        currentRev: patchesRes.currentRev,
      };
    }

    return {
      mode: "patches",
      currentRev: patchesRes.currentRev,
      patches: patchesRes.patches,
    };
  }
}
