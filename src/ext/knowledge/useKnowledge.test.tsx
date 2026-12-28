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

type RpcHandler = (
  type: string,
  payload: Record<string, unknown>,
  nodeId?: string,
) => Promise<Record<string, unknown>>;

function createMockTransport(handler?: RpcHandler) {
  const listeners = new Set<(env: HubEnvelope<Record<string, unknown>>) => void>();
  const sent: Array<{ type: string; payload: Record<string, unknown>; nodeId?: string }> = [];

  const defaultHandler: RpcHandler = async (type) => {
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
            deviceId: "node_desktop_example0001",
            ops: [
              {
                op: "merge_tag_alias",
                aliasNormalized: "specs",
                canonicalTagId: "tag-docs",
                reason: "compaction_synonym_fold",
              },
            ],
            createdAtMs: 1798344700000,
          },
        ],
      };
    }
    if (type === "knowledge.patch.commit.req") {
      return { ok: true, rev: 9, duplicate: false, appliedOpCount: 1, skippedOpCount: 0 };
    }
    throw new Error(`Unexpected RPC ${type}`);
  };

  const transport: KnowledgeSocketTransport = {
    getStatus: () => "connected",
    sendRpc: vi.fn(async (type, payload, nodeId) => {
      sent.push({ type, payload, nodeId });
      return (handler ?? defaultHandler)(type, payload, nodeId);
    }) as KnowledgeSocketTransport["sendRpc"],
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
    emitChanged: (authorityNodeId: string, rev: number) => {
      const env: HubEnvelope<Record<string, unknown>> = {
        version: 1,
        id: `evt-${rev}`,
        type: "knowledge.changed",
        timestamp: "2026-12-27T04:42:00Z",
        nodeId: authorityNodeId,
        payload: { authorityNodeId, rev },
      };
      for (const listener of listeners) listener(env);
    },
  };
}

describe("useKnowledge", () => {
  it("hydrates on WS connect, catches up on knowledge.changed push, and commits user filing patches", async () => {
    const mock = createMockTransport();
    const nodes: HubNodeInfo[] = [
      { nodeId: "node_desktop_example0001", name: "Home Desktop", online: true, sessions: [] },
    ];

    const { result } = renderHook(() =>
      useKnowledge({
        transport: mock.transport,
        wsStatus: "connected",
        nodes,
        deviceId: "dev_web_1",
      }),
    );

    await waitFor(() => {
      expect(result.current.state.hydrated).toBe(true);
      expect(result.current.state.rev).toBe(7);
    });

    act(() => mock.emitChanged("node_desktop_example0001", 8));
    await waitFor(() => {
      expect(result.current.state.rev).toBe(8);
      expect(result.current.state.aliasesByNorm["specs"]?.canonicalTagId).toBe("tag-docs");
    });

    let ok = false;
    await act(async () => {
      ok = await result.current.fileSession({
        anchor: {
          nodeId: "node_mobile_example0002",
          sessionId: "sess_example0001",
          entryId: null,
        },
        folderId: "fld-workspace-example",
        tags: ["tag-demo-app"],
        userPinned: true,
        digestSummary: "Moved to Demo Workspace",
      });
    });

    expect(ok).toBe(true);
    expect(result.current.state.rev).toBe(9);
    expect(
      result.current.state.overlaysBySessionKey["node_mobile_example0002::sess_example0001"]
        ?.userPinned,
    ).toBe(true);
    expect(mock.sent.map((s) => s.type)).toEqual([
      "knowledge.snapshot.req",
      "knowledge.patches.req",
      "knowledge.patch.commit.req",
    ]);
  });

  it("catches up intervening revisions when concurrent commitPatch returns rev > prevRev + 1 (R1)", async () => {
    const mock = createMockTransport(async (type, payload) => {
      if (type === "knowledge.snapshot.req") {
        return { ok: true, snapshot: goldenSnapshot };
      }
      if (type === "knowledge.patch.commit.req") {
        return { ok: true, rev: 9, duplicate: false, appliedOpCount: 1 };
      }
      if (type === "knowledge.patches.req") {
        expect(payload.afterRev).toBe(7);
        return {
          ok: true,
          currentRev: 9,
          requiresSnapshot: false,
          patches: [
            {
              patchId: "p-peer-8",
              clientOpId: "op-peer-8",
              rev: 8,
              baseRev: 7,
              actor: "agent",
              deviceId: "node_desktop_example0001",
              ops: [
                {
                  op: "merge_tag_alias",
                  aliasNormalized: "specs",
                  canonicalTagId: "tag-docs",
                },
              ],
              createdAtMs: 1798344700000,
            },
            {
              patchId: "p-web-9",
              clientOpId: "op-web-9",
              rev: 9,
              baseRev: 7,
              actor: "user",
              deviceId: "dev_web_1",
              ops: [
                {
                  op: "file_session",
                  anchor: {
                    nodeId: "node_mobile_example0002",
                    sessionId: "sess_example0001",
                    entryId: null,
                  },
                  folderId: "fld-workspace-example",
                  tags: ["tag-demo-app"],
                  replaceTags: true,
                  userPinned: true,
                },
              ],
              createdAtMs: 1798344800000,
            },
          ],
        };
      }
      throw new Error(`Unexpected ${type}`);
    });

    const nodes: HubNodeInfo[] = [
      { nodeId: "node_desktop_example0001", name: "Home Desktop", online: true, sessions: [] },
    ];
    const { result } = renderHook(() =>
      useKnowledge({ transport: mock.transport, wsStatus: "connected", nodes }),
    );
    await waitFor(() => expect(result.current.state.rev).toBe(7));

    await act(async () => {
      const ok = await result.current.fileSession({
        anchor: {
          nodeId: "node_mobile_example0002",
          sessionId: "sess_example0001",
          entryId: null,
        },
        folderId: "fld-workspace-example",
        tags: ["tag-demo-app"],
        userPinned: true,
      });
      expect(ok).toBe(true);
    });

    // Intervening rev 8 alias fold was NOT skipped
    expect(result.current.state.rev).toBe(9);
    expect(result.current.state.aliasesByNorm["specs"]?.canonicalTagId).toBe("tag-docs");
  });

  it("forces snapshot catch-up without clobbering interleaved rev 8 tags when knowledge.changed races commitPatch (R1-delta)", async () => {
    let resolveCommit: ((res: Record<string, unknown>) => void) | null = null;
    let snapshotCalls = 0;

    const mock = createMockTransport(async (type) => {
      if (type === "knowledge.snapshot.req") {
        snapshotCalls += 1;
        if (snapshotCalls === 1) {
          return { ok: true, snapshot: goldenSnapshot };
        }
        return {
          ok: true,
          snapshot: {
            ...goldenSnapshot,
            rev: 9,
            tags: [
              ...goldenSnapshot.tags,
              {
                id: "tag-rev8",
                canonicalName: "rev8",
                usageCount: 1,
                lastUsedAtMs: 1798344700000,
                status: "active",
              },
            ],
          },
        };
      }
      if (type === "knowledge.patches.req") {
        return {
          ok: true,
          currentRev: 8,
          requiresSnapshot: false,
          patches: [
            {
              patchId: "p-peer-8",
              clientOpId: "op-peer-8",
              rev: 8,
              baseRev: 7,
              actor: "agent",
              deviceId: "node_desktop_example0001",
              ops: [{ op: "upsert_tag", canonicalName: "rev8" }],
              createdAtMs: 1798344700000,
            },
          ],
        };
      }
      if (type === "knowledge.patch.commit.req") {
        return new Promise<Record<string, unknown>>((res) => {
          resolveCommit = res;
        });
      }
      throw new Error(`Unexpected ${type}`);
    });

    const nodes: HubNodeInfo[] = [
      { nodeId: "node_desktop_example0001", name: "Home Desktop", online: true, sessions: [] },
    ];
    const { result } = renderHook(() =>
      useKnowledge({ transport: mock.transport, wsStatus: "connected", nodes }),
    );
    await waitFor(() => expect(result.current.state.rev).toBe(7));

    // Start user commit at prevRev = 7
    let commitPromise!: Promise<boolean>;
    act(() => {
      commitPromise = result.current.fileSession({
        anchor: {
          nodeId: "node_mobile_example0002",
          sessionId: "sess_example0001",
          entryId: null,
        },
        folderId: "fld-workspace-example",
        tags: ["tag-demo-app"],
        userPinned: true,
      });
    });
    await waitFor(() => expect(resolveCommit).not.toBeNull());

    // Interleaved knowledge.changed { rev: 8 } lands and syncs rev 8 before commitPatch returns rev 9
    act(() => mock.emitChanged("node_desktop_example0001", 8));
    await waitFor(() => {
      expect(result.current.state.rev).toBe(8);
      expect(result.current.state.tagsById["tag-rev8"]).toBeDefined();
    });

    // Now commitPatch resolves at rev 9 -> must NOT clobber tag-rev8 and must forceSnapshot to rev 9
    await act(async () => {
      resolveCommit!({ ok: true, rev: 9, duplicate: false, appliedOpCount: 1 });
      expect(await commitPromise).toBe(true);
    });

    expect(snapshotCalls).toBe(2);
    expect(result.current.state.rev).toBe(9);
    expect(result.current.state.tagsById["tag-rev8"]).toBeDefined();
  });

  it("resumes sync when Primary Authority node goes offline and returns online while Hub WS stays connected (R2)", async () => {
    let patchCalls = 0;
    const mock = createMockTransport(async (type) => {
      if (type === "knowledge.snapshot.req") {
        return { ok: true, snapshot: goldenSnapshot };
      }
      if (type === "knowledge.patches.req") {
        patchCalls += 1;
        return {
          ok: true,
          currentRev: 8,
          requiresSnapshot: false,
          patches: [
            {
              patchId: "p-8",
              clientOpId: "op-8",
              rev: 8,
              baseRev: 7,
              actor: "agent",
              deviceId: "node_desktop_example0001",
              ops: [
                {
                  op: "merge_tag_alias",
                  aliasNormalized: "specs",
                  canonicalTagId: "tag-docs",
                },
              ],
              createdAtMs: 1798344700000,
            },
          ],
        };
      }
      throw new Error(`Unexpected ${type}`);
    });

    const onlineNodes: HubNodeInfo[] = [
      { nodeId: "node_desktop_example0001", name: "Home Desktop", online: true, sessions: [] },
    ];
    const { result, rerender } = renderHook(
      ({ nodes }: { nodes: HubNodeInfo[] }) =>
        useKnowledge({ transport: mock.transport, wsStatus: "connected", nodes }),
      { initialProps: { nodes: onlineNodes } },
    );

    await waitFor(() => {
      expect(result.current.state.syncStatus).toBe("synced");
      expect(result.current.state.rev).toBe(7);
    });

    // Authority node disconnects while Web's Hub WS remains connected
    rerender({ nodes: [] });
    await waitFor(() => {
      expect(result.current.state.syncStatus).toBe("offline");
      expect(result.current.state.authorityNodeId).toBeNull();
    });

    // Same authority node comes back online -> must resume incremental sync immediately
    rerender({ nodes: onlineNodes });
    await waitFor(() => {
      expect(result.current.state.syncStatus).toBe("synced");
      expect(result.current.state.rev).toBe(8);
    });
    expect(patchCalls).toBe(1);
  });

  it("rolls back optimistic edits on commit failure, coalesces in-flight pushes, and isolates authority switch / disconnect resets (R3)", async () => {
    let resolveInFlightPatches: ((res: Record<string, unknown>) => void) | null = null;
    let rejectNodeASnap: ((err: Error) => void) | null = null;
    let snapshotCount = 0;

    const mock = createMockTransport(async (type, payload, nodeId) => {
      if (type === "knowledge.snapshot.req") {
        snapshotCount += 1;
        if (nodeId === "node-B") {
          return {
            ok: true,
            snapshot: { ...goldenSnapshot, authorityNodeId: "node-B", rev: 20 },
          };
        }
        if (snapshotCount === 3) {
          return new Promise<Record<string, unknown>>((_res, rej) => {
            rejectNodeASnap = rej;
          });
        }
        return { ok: true, snapshot: goldenSnapshot };
      }
      if (type === "knowledge.patches.req") {
        if (payload.afterRev === 7) {
          return new Promise<Record<string, unknown>>((res) => {
            resolveInFlightPatches = res;
          });
        }
        return {
          ok: true,
          currentRev: 9,
          requiresSnapshot: false,
          patches: [
            {
              patchId: "p-9",
              clientOpId: "op-9",
              rev: 9,
              baseRev: 8,
              actor: "agent",
              deviceId: "node_desktop_example0001",
              ops: [
                {
                  op: "merge_tag_alias",
                  aliasNormalized: "specs",
                  canonicalTagId: "tag-docs",
                },
              ],
              createdAtMs: 1798344800000,
            },
          ],
        };
      }
      if (type === "knowledge.patch.commit.req") {
        return { ok: false, rev: 7, duplicate: false, appliedOpCount: 0, error: "conflict" };
      }
      throw new Error(`Unexpected ${type}`);
    });

    const onError = vi.fn();
    const nodeA: HubNodeInfo[] = [
      { nodeId: "node_desktop_example0001", name: "Home Desktop", online: true, sessions: [] },
    ];
    const nodeB: HubNodeInfo[] = [
      { nodeId: "node-B", name: "Backup Desktop", online: true, sessions: [] },
    ];

    const { result, rerender } = renderHook(
      ({
        transport,
        wsStatus,
        nodes,
      }: {
        transport: KnowledgeSocketTransport | null;
        wsStatus: HubSocketStatus;
        nodes: HubNodeInfo[];
      }) => useKnowledge({ transport, wsStatus, nodes, onError }),
      {
        initialProps: {
          transport: mock.transport as KnowledgeSocketTransport | null,
          wsStatus: "connected" as HubSocketStatus,
          nodes: nodeA,
        },
      },
    );

    await waitFor(() => expect(result.current.state.rev).toBe(7));

    // 1. Trigger in-flight sync for rev 8; while in flight, rev 9 arrives AND a commit rejects ->
    //    optimistic overlay rolls back immediately and queued forceSnapshot drains cleanly.
    act(() => mock.emitChanged("node_desktop_example0001", 8));
    await waitFor(() => expect(resolveInFlightPatches).not.toBeNull());
    act(() => mock.emitChanged("node_desktop_example0001", 9));

    const overlayKey = "node_mobile_example0002::sess_example0001";
    const originalFolder = result.current.state.overlaysBySessionKey[overlayKey]?.folderId;

    await act(async () => {
      const ok = await result.current.fileSession({
        anchor: {
          nodeId: "node_mobile_example0002",
          sessionId: "sess_example0001",
          entryId: null,
        },
        folderId: "fld-workspace-example",
        tags: ["tag-demo-app"],
        userPinned: true,
      });
      expect(ok).toBe(false);
    });

    // Optimistic edit rolled back immediately even before in-flight sync finishes
    expect(result.current.state.overlaysBySessionKey[overlayKey]?.folderId).toBe(originalFolder);
    expect(onError).toHaveBeenCalledWith("conflict");

    // Settle in-flight rev 8 patches -> queued forceSnapshot runs (snapshotCount === 2)
    await act(async () => {
      resolveInFlightPatches!({
        ok: true,
        currentRev: 8,
        requiresSnapshot: false,
        patches: [],
      });
    });
    await waitFor(() => expect(snapshotCount).toBe(2));

    // 2. Start slow snapshot on nodeA (snapshotCount === 3), then switch to node-B ->
    //    node-B hydrates immediately and late nodeA rejection is ignored.
    act(() => {
      void result.current.refresh(true);
    });
    await waitFor(() => expect(rejectNodeASnap).not.toBeNull());

    rerender({ transport: mock.transport, wsStatus: "connected", nodes: nodeB });
    await waitFor(() => {
      expect(result.current.state.authorityNodeId).toBe("node-B");
      expect(result.current.state.rev).toBe(20);
    });

    await act(async () => {
      rejectNodeASnap!(new Error("node-A timed out"));
    });
    expect(result.current.state.authorityNodeId).toBe("node-B");
    expect(result.current.state.syncStatus).toBe("synced");

    // 3. Transport teardown resets cleanly (demo/disconnect path)
    rerender({ transport: null, wsStatus: "disconnected", nodes: nodeB });
    await waitFor(() => {
      expect(result.current.state.hydrated).toBe(false);
      expect(result.current.state.syncStatus).toBe("idle");
      expect(result.current.authorityNode).toBeNull();
    });
  });
});
