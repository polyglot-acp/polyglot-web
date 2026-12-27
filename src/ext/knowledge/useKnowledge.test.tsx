import { act, renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import type { HubSocketStatus } from "../../core/api/hubSocket";
import type { HubEnvelope, HubNodeInfo } from "../../core/api/types";
import goldenBundle from "./__fixtures__/knowledge_v1_golden.json";
import type { KnowledgeSocketTransport } from "./knowledgeClient";
import type { KnowledgeSnapshot } from "./types";
import { useKnowledge } from "./useKnowledge";

const goldenSnapshot = (
  goldenBundle.envelopes.find((e) => e.type === "knowledge.snapshot.res")?.payload as {
    snapshot: KnowledgeSnapshot;
  }
).snapshot;

function createMockTransport() {
  const listeners = new Set<(env: HubEnvelope<Record<string, unknown>>) => void>();
  const sent: Array<{ type: string; payload: Record<string, unknown>; nodeId?: string }> = [];
  let status: HubSocketStatus = "connected";

  const rpcImpl = vi.fn(
    async (
      type: string,
      payload: Record<string, unknown>,
      nodeId?: string,
    ): Promise<Record<string, unknown>> => {
      sent.push({ type, payload, nodeId });
      if (type === "knowledge.snapshot.req") {
        return { ok: true, snapshot: goldenSnapshot };
      }
      if (type === "knowledge.patches.req") {
        return {
          ok: true,
          currentRev: 8,
          requiresSnapshot: false,
          patches: [
            {
              patchId: "patch-8",
              clientOpId: "op-compact-008",
              rev: 8,
              baseRev: 7,
              actor: "agent",
              deviceId: "dev_desktop_home",
              ops: [
                {
                  op: "merge_tag_alias",
                  aliasNormalized: "tt",
                  canonicalTagId: "tag-table-tennis",
                  reason: "compaction_synonym_fold",
                },
              ],
              createdAtMs: 1798344700000,
            },
          ],
        };
      }
      if (type === "knowledge.patch.commit.req") {
        return {
          ok: true,
          rev: 9,
          duplicate: false,
          appliedOpCount: 1,
          skippedOpCount: 0,
        };
      }
      throw new Error(`Unexpected RPC ${type}`);
    },
  );

  const transport: KnowledgeSocketTransport = {
    getStatus: () => status,
    sendRpc: rpcImpl as KnowledgeSocketTransport["sendRpc"],
    addEnvelopeListener: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };

  return {
    transport,
    sent,
    setStatus: (next: HubSocketStatus) => {
      status = next;
    },
    emitEnvelope: (env: HubEnvelope<Record<string, unknown>>) => {
      for (const listener of listeners) listener(env);
    },
  };
}

describe("useKnowledge", () => {
  it("hydrates on WS connect, catches up on knowledge.changed push, and commits user filing patches", async () => {
    const mock = createMockTransport();
    const nodes: HubNodeInfo[] = [
      { nodeId: "dev_desktop_home", name: "Home Desktop", online: true, sessions: [] },
    ];

    const { result } = renderHook(() =>
      useKnowledge({
        transport: mock.transport,
        wsStatus: "connected",
        nodes,
        deviceId: "dev_web_1",
      }),
    );

    // 1. Initial connect -> snapshot hydration
    await waitFor(() => {
      expect(result.current.state.hydrated).toBe(true);
      expect(result.current.state.rev).toBe(7);
    });
    expect(mock.sent.map((s) => s.type)).toEqual(["knowledge.snapshot.req"]);

    // 2. Inbound knowledge.changed push { rev: 8 } -> incremental patches catch-up
    act(() => {
      mock.emitEnvelope({
        version: 1,
        id: "evt-8",
        type: "knowledge.changed",
        timestamp: "2026-12-27T04:42:00Z",
        nodeId: "dev_desktop_home",
        payload: { authorityNodeId: "dev_desktop_home", rev: 8 },
      });
    });

    await waitFor(() => {
      expect(result.current.state.rev).toBe(8);
      expect(result.current.state.aliasesByNorm["tt"]?.canonicalTagId).toBe(
        "tag-table-tennis",
      );
    });
    expect(mock.sent.map((s) => s.type)).toEqual([
      "knowledge.snapshot.req",
      "knowledge.patches.req",
    ]);

    // 3. Explicit user mutation -> emits knowledge.patch.commit.req with UUID clientOpId
    let ok = false;
    await act(async () => {
      ok = await result.current.fileSession({
        anchor: {
          nodeId: "dev_pda_android",
          sessionId: "sess_bca13bde1ae0e133",
          entryId: null,
        },
        folderId: "fld-polyglot-dev",
        tags: ["tag-polyglot"],
        userPinned: true,
        digestSummary: "Moved to Polyglot Architecture",
      });
    });

    expect(ok).toBe(true);
    expect(result.current.state.rev).toBe(9);
    expect(
      result.current.state.overlaysBySessionKey["dev_pda_android::sess_bca13bde1ae0e133"]
        ?.userPinned,
    ).toBe(true);
    expect(mock.sent[2]?.type).toBe("knowledge.patch.commit.req");
  });
});
