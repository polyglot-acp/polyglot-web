import { describe, expect, it } from "vitest";

import type {
  HubNodeInfo,
  RemoteSessionSnapshot,
  SessionDeltaPayload,
} from "../api/types";
import goldenBundle from "./__fixtures__/hub_protocol_v1_golden.json";
import {
  applyNodeInventory,
  applySessionDelta,
  applySessionSnapshot,
  createInitialRemoteSessionState,
} from "./remoteSessionState";

interface GoldenEnvelope {
  version: number;
  id: string;
  type: string;
  timestamp: string;
  nodeId?: string;
  correlationId?: string;
  payload: Record<string, unknown>;
}

const cases = goldenBundle.cases as unknown as Record<string, GoldenEnvelope>;

describe("Hub Protocol v1 golden contract fixtures", () => {
  it("contains valid v1 envelope headers across every golden case", () => {
    const entries = Object.entries(cases);
    expect(entries.length).toBeGreaterThanOrEqual(8);
    for (const [, env] of entries) {
      expect(env.version).toBe(1);
      expect(env.id.length).toBeGreaterThan(0);
      expect(env.type.length).toBeGreaterThan(0);
      expect(env.timestamp.length).toBeGreaterThan(0);
    }
  });

  it("applies golden snapshot, canonical queue_replace, and settlement deltas accurately", () => {
    const snapPayload = cases.session_snapshot_active
      .payload as unknown as RemoteSessionSnapshot;

    const initial = createInitialRemoteSessionState(
      "node-desktop-1",
      "sess-golden-1",
      snapPayload.header,
    );
    const snapped = applySessionSnapshot(initial, "node-desktop-1", snapPayload);

    expect(snapped.header.status).toBe("running");
    expect(snapped.entries).toHaveLength(4);
    expect(snapped.isQueuePaused).toBe(true);
    expect(snapped.queuePauseReason).toBe("manual");
    expect(snapped.queuedPrompts).toHaveLength(1);
    expect(snapped.queuedPrompts[0]?.id).toBe("q-1");

    const queueDelta = cases.session_delta_queue_replace
      .payload as unknown as SessionDeltaPayload;
    const afterQueue = applySessionDelta(snapped, queueDelta);
    expect(afterQueue.seq).toBe(13);
    expect(afterQueue.isQueuePaused).toBe(true);
    expect(afterQueue.queuePauseReason).toBe("manual");
    expect(afterQueue.queuedPrompts).toHaveLength(1);
    expect(afterQueue.queuedPrompts[0]?.id).toBe("q-2");

    const settleDelta = cases.session_delta_settlement
      .payload as unknown as SessionDeltaPayload;
    const settled = applySessionDelta(afterQueue, settleDelta);
    expect(settled.seq).toBe(14);
    expect(settled.header.status).toBe("idle");

    const thought = settled.entries[1];
    expect(thought?.type).toBe("thought");
    if (thought?.type === "thought") {
      expect(thought.completedAt).toBeTruthy();
    }

    const tool = settled.entries[2];
    expect(tool?.type).toBe("tool_call");
    if (tool?.type === "tool_call") {
      expect(tool.status).toBe("completed");
    }

    const assistant = settled.entries[3];
    expect(assistant?.type).toBe("assistant_message");
    if (assistant?.type === "assistant_message") {
      expect(assistant.isStreaming).toBe(false);
    }
  });

  it("applies sparse node.inventory golden fixture and validates Web pure-image prompt.send contract", () => {
    const invPayload = cases.node_inventory_sparse.payload as {
      nodeId: string;
      sessions: Array<{
        id: string;
        title: string;
        status?: string;
        entryCount?: number;
      }>;
    };
    const existing: HubNodeInfo[] = [
      {
        nodeId: "node-desktop-1",
        name: "Contract Desktop",
        online: true,
        agents: [{ id: "agy", name: "Antigravity", installed: true }],
        sessions: [],
      },
    ];
    const updated = applyNodeInventory(existing, {
      nodeId: invPayload.nodeId,
      sessions: invPayload.sessions.map((s) => ({
        id: s.id,
        nodeId: invPayload.nodeId,
        title: s.title,
        status: s.status,
        entryCount: s.entryCount,
      })),
    });
    expect(updated).toHaveLength(1);
    expect(updated[0]?.agents).toHaveLength(1);
    expect(updated[0]?.sessions).toHaveLength(1);
    expect(updated[0]?.sessions?.[0]?.id).toBe("sess-golden-1");

    // Verify golden pure-image prompt.send payload matches Web's attachment wire shape.
    const imgPrompt = cases.prompt_send_web_image_only.payload as {
      sessionId: string;
      prompt: string;
      attachments: Array<{
        kind: string;
        displayName: string;
        mimeType?: string;
        bytesBase64?: string;
      }>;
    };
    expect(imgPrompt.prompt).toBe("");
    expect(imgPrompt.attachments).toHaveLength(1);
    expect(imgPrompt.attachments[0]?.kind).toBe("image");
    expect(imgPrompt.attachments[0]?.mimeType).toBe("image/png");
    expect(imgPrompt.attachments[0]?.bytesBase64?.length).toBeGreaterThan(20);
  });

  it("validates golden node.file.transfer.{init,chunk,commit,abort} contract shapes", () => {
    expect(cases.node_file_transfer_init?.type).toBe("node.file.transfer.init");
    expect(cases.node_file_transfer_init?.payload.transferId).toBe("xfer_golden_001");
    expect(cases.node_file_transfer_init?.payload.preferredTransport).toBe("relay_chunked");

    expect(cases.node_file_transfer_chunk?.type).toBe("node.file.transfer.chunk");
    expect(cases.node_file_transfer_chunk?.payload.offset).toBe(0);
    expect(cases.node_file_transfer_chunk?.payload.isLast).toBe(true);

    expect(cases.node_file_transfer_commit?.type).toBe("node.file.transfer.commit");
    expect(cases.node_file_transfer_commit?.payload.transferId).toBe("xfer_golden_001");

    expect(cases.node_file_transfer_abort?.type).toBe("node.file.transfer.abort");
    expect(cases.node_file_transfer_abort?.payload.reason).toBe("user_removed_attachment");
  });

  it("validates all 16 ADR 0007 golden branch & mainline epoch envelopes", () => {
    expect(cases.session_mainline_reset?.type).toBe("session.mainline.reset");
    expect(cases.session_mainline_reset?.payload.anchorEntryId).toBe("entry-2");

    expect(cases.session_mainline_reset_result?.type).toBe("session.mainline.reset.result");
    expect(cases.session_mainline_reset_result?.correlationId).toBe("golden-reset-1");
    expect(cases.session_mainline_reset_result?.payload.mainlineEpoch).toBe(1);

    expect(cases.session_mainline_undo_reset?.type).toBe("session.mainline.undo_reset");
    expect(cases.session_mainline_undo_reset?.payload.sessionId).toBe("sess-golden-1");

    expect(cases.session_branch_dispose?.type).toBe("session.branch.dispose");
    expect(cases.session_branch_dispose?.payload.branchId).toBe("br-1");

    expect(cases.session_branch_disposed?.type).toBe("session.branch.disposed");
    expect(cases.session_branch_disposed?.payload.closedUpstream).toBe(true);

    expect(cases.session_branch_broadcast?.type).toBe("session.branch.broadcast");
    expect(Array.isArray(cases.session_branch_broadcast?.payload.targets)).toBe(true);

    expect(cases.session_branch_broadcast_result?.type).toBe("session.branch.broadcast.result");
    expect(cases.session_branch_broadcast_result?.correlationId).toBe("golden-branch-broadcast-1");

    expect(cases.session_branch_fork?.type).toBe("session.branch.fork");
    expect(cases.session_branch_fork?.payload.anchorEntryId).toBe("entry-10");

    expect(cases.session_branch_land?.type).toBe("session.branch.land");
    expect(cases.session_branch_land?.payload.disposeUpstream).toBe(true);

    expect(cases.session_branch_land_result?.type).toBe("session.branch.land.result");
    expect(cases.session_branch_land_result?.correlationId).toBe("golden-branch-land-1");

    expect(cases.session_branch_prune?.type).toBe("session.branch.prune");
    expect(cases.session_branch_prune?.payload.branchId).toBe("br-agy-1");

    expect(cases.session_branch_peek?.type).toBe("session.branch.peek");
    expect(cases.session_branch_peek?.payload.includeSiblingSummaries).toBe(true);

    expect(cases.session_branch_peek_result?.type).toBe("session.branch.peek.result");
    expect(cases.session_branch_peek_result?.correlationId).toBe("golden-branch-peek-1");

    expect(cases.session_branch_send?.type).toBe("session.branch.send");
    expect(cases.session_branch_send?.payload.branchId).toBe("br-codex-1");

    expect(cases.session_branch_update?.type).toBe("session.branch.update");
    expect(cases.session_branch_update?.payload.pinned).toBe(true);

    expect(cases.session_branch_restore?.type).toBe("session.branch.restore");
    expect(cases.session_branch_restore?.payload.branchId).toBe("br-agy-1");

    expect(cases.session_branch_broadcast_rich?.type).toBe("session.branch.broadcast");
    expect(cases.session_branch_broadcast_rich?.payload.returnPolicy).toBe("agent_decided");
    expect(cases.session_branch_broadcast_rich?.payload.maxRounds).toBe(2);

    expect(cases.session_branch_land_batch?.type).toBe("session.branch.land_batch");
    expect(cases.session_branch_land_batch?.payload.branchIds).toEqual([
      "br-agy-1",
      "br-deepseek-1",
    ]);
    expect(cases.session_branch_land_batch?.payload.switchAdopted).toBe(false);

    expect(cases.session_branch_land_batch_result?.type).toBe(
      "session.branch.land_batch.result",
    );
    expect(cases.session_branch_land_batch_result?.correlationId).toBe(
      "golden-branch-land-batch-1",
    );
    expect(
      Array.isArray(cases.session_branch_land_batch_result?.payload.items),
    ).toBe(true);

    expect(cases.session_branch_cancel?.type).toBe("session.branch.cancel");
    expect(cases.session_branch_cancel?.payload.branchId).toBe("br-deepseek-1");

    expect(cases.session_search_branch_scope?.type).toBe("session.search");
    expect(cases.session_search_branch_scope?.payload.scope).toBe("branch");
    expect(cases.session_search_branch_scope?.payload.branchId).toBe("br-agy-1");
  });
});
