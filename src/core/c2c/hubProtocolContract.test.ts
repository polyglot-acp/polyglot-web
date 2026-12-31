import { describe, expect, it } from "vitest";
import { groupTranscriptBlocks } from "../ui/transcriptBlocks";

import type {
  HubNodeInfo,
  OrchestrationChildCompletedEvent,
  RemoteSessionSnapshot,
  SessionDeltaPayload,
} from "../api/types";
import goldenBundle from "./__fixtures__/hub_protocol_v1_golden.json";
import {
  CatalogProtocolError,
  validateApprovalRequested,
  validateCatalogDelta,
  validateCatalogEntriesPage,
  validateCatalogSnapshot,
  validateDetailResult,
} from "./detailReassembler";
import {
  applyChildCompletedEvent,
  applyNodeInventory,
  applySessionDelta,
  applySessionSnapshot,
  createInitialRemoteSessionState,
  getUnpersistedChildCompletions,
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
  it("contains valid v1 envelope headers, unique ids, and correlated responses across every golden case", () => {
    const entries = Object.entries(cases);
    expect(entries.length).toBeGreaterThan(0);
    const seenIds = new Set<string>();
    for (const [caseName, env] of entries) {
      expect(env.version, caseName).toBe(1);
      expect(env.id.length, caseName).toBeGreaterThan(0);
      expect(seenIds.has(env.id), `duplicate golden envelope id: ${env.id}`).toBe(false);
      seenIds.add(env.id);
      expect(env.type.length, caseName).toBeGreaterThan(0);
      expect(env.timestamp.length, caseName).toBeGreaterThan(0);
      expect(env.payload && typeof env.payload === "object", caseName).toBe(true);
      if (
        (env.type.endsWith(".result") || env.type.endsWith(".res")) &&
        env.type !== "host.hook.result"
      ) {
        expect(
          typeof env.correlationId === "string" && env.correlationId.length > 0,
          `${caseName} (${env.type}) must carry correlationId`,
        ).toBe(true);
      }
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
    expect(afterQueue.queuedPrompts).toHaveLength(2);
    expect(afterQueue.header.queuedPromptCount).toBe(1);
    expect(afterQueue.queuedPrompts[0]?.id).toBe("q-2");
    expect(afterQueue.queuedPrompts[1]).toMatchObject({
      id: "q-3",
      sourceSessionId: "child-golden-1",
      sourceSessionTitle: "Benchmark Worker",
      isChildCompletionNotification: true,
      createdAtMs: 1797314425000,
    });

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

  it("validates ADR 0007 v2 + ADR 0003 landedTrace + latest v1 golden cases and projects session_delta_v2_convergence_and_reset", () => {
    expect(cases.session_mainline_reset_include_anchor?.type).toBe("session.mainline.reset");
    expect(cases.session_mainline_reset_include_anchor?.payload.includeAnchor).toBe(true);
    expect(cases.session_mainline_reset_include_anchor?.payload.anchorEntryId).toBe("entry-u2");

    expect(cases.session_mainline_reset_result_v2?.type).toBe("session.mainline.reset.result");
    expect(cases.session_mainline_reset_result_v2?.correlationId).toBe("golden-reset-v2-1");
    expect(cases.session_mainline_reset_result_v2?.payload.unlandedBranchIds).toEqual(["br-u1-1"]);
    expect(cases.session_mainline_reset_result_v2?.payload.noOp).toBe(false);

    expect(cases.session_mainline_reset_result_noop?.type).toBe("session.mainline.reset.result");
    expect(cases.session_mainline_reset_result_noop?.payload.noOp).toBe(true);
    expect(cases.session_mainline_reset_result_noop?.payload.detachedEntryIds).toEqual([]);

    expect(cases.session_branch_land_v2?.type).toBe("session.branch.land");
    expect(cases.session_branch_land_v2?.payload.mergeGroupId).toBe("mg-golden-0001");
    expect(cases.session_branch_land_v2?.payload.skipSummarization).toBe(true);

    expect(cases.session_branch_land_result_v2?.type).toBe("session.branch.land.result");
    expect(cases.session_branch_land_result_v2?.payload.mergeGroupId).toBe("mg-golden-0001");
    expect(cases.session_branch_land_result_v2?.payload.summarized).toBe(true);

    expect(cases.session_branch_land_batch_v2?.type).toBe("session.branch.land_batch");
    expect(cases.session_branch_land_batch_v2?.payload.mergeGroupId).toBe("mg-golden-0002");
    expect(cases.session_branch_land_batch_v2?.payload.skipSummarization).toBe(false);

    expect(cases.session_branch_land_batch_result_v2?.type).toBe(
      "session.branch.land_batch.result",
    );
    expect(cases.session_branch_land_batch_result_v2?.payload.mergeGroupId).toBe(
      "mg-golden-0002",
    );
    const batchItems = cases.session_branch_land_batch_result_v2?.payload.items as Array<{
      branchId: string;
      summarized?: boolean;
    }>;
    expect(batchItems).toHaveLength(2);
    expect(batchItems[0]?.summarized).toBe(true);
    expect(batchItems[1]?.summarized).toBe(false);

    // Apply golden v2 convergence + reset delta through remoteSessionState
    const seed = applySessionSnapshot(undefined, "node-desktop-1", {
      header: { id: "sess-golden-1", nodeId: "node-desktop-1", status: "idle", mainlineEpoch: 2 },
      seq: 21,
      totalEntryCount: 3,
      hasMoreBefore: false,
      nextBeforeCursor: null,
      pendingApprovalIds: [],
      entries: [
        {
          type: "user_prompt",
          id: "entry-u1",
          seq: 1,
          timestamp: "2026-12-17T00:00:00Z",
          text: "Turn 1",
          textSlice: { offsetBytes: 0, lengthBytes: 6, totalBytes: 6, isComplete: true },
        },
        {
          type: "user_prompt",
          id: "entry-u2",
          seq: 2,
          timestamp: "2026-12-17T00:00:01Z",
          text: "Turn 2",
          textSlice: { offsetBytes: 0, lengthBytes: 6, totalBytes: 6, isComplete: true },
        },
        {
          type: "assistant_message",
          id: "land_1",
          seq: 3,
          timestamp: "2026-12-17T00:00:02Z",
          text: "Initial summary",
          textSlice: { offsetBytes: 0, lengthBytes: 15, totalBytes: 15, isComplete: true },
          isStreaming: false,
          summaryOfBranchId: "br-agy-1",
        },
      ],
    });

    const v2Delta = cases.session_delta_v2_convergence_and_reset
      .payload as unknown as SessionDeltaPayload;
    const projected = applySessionDelta(seed, v2Delta);

    expect(projected.seq).toBe(22);
    expect(projected.mainlineEpoch).toBe(3);
    const detachedLand = projected.entries.find((e) => e.id === "land_1");
    expect(detachedLand?.detached).toBe(true);
    if (detachedLand?.type === "assistant_message") {
      expect(detachedLand.mergeGroupId).toBe("mg-golden-0002");
      expect(detachedLand.modelLabel).toBe("Gemini 4 Neon");
    }
    const revertedBranch = projected.sideBranches?.find((b) => b.branchId === "br-agy-1");
    expect(revertedBranch?.status).toBe("active");
    expect(revertedBranch?.summaryEntryId).toBeFalsy();
    expect(revertedBranch?.mergeGroupId).toBeFalsy();

    // ADR 0003 §2.3 immutable landedTrace snapshot on tool-only landed mainline entry
    const traceDelta = cases.session_delta_landed_trace_snapshot
      ?.payload as unknown as SessionDeltaPayload;
    expect(traceDelta).toBeTruthy();
    const withLandedTrace = applySessionDelta(projected, traceDelta);
    expect(withLandedTrace.seq).toBe(23);
    const landedToolOnly = withLandedTrace.entries.find((e) => e.id === "land_trace_1");
    expect(landedToolOnly?.type).toBe("assistant_message");
    if (landedToolOnly?.type === "assistant_message") {
      expect(landedToolOnly.text).toBe("");
      expect(landedToolOnly.summaryOfBranchId).toBe("br-agy-tool-only");
      expect(landedToolOnly.landedTrace).toHaveLength(2);
      expect(landedToolOnly.landedTrace?.[0]?.type).toBe("thought");
      expect(landedToolOnly.landedTrace?.[1]?.type).toBe("tool_call");
    }

    // Latest v1 protocol golden cases synced from polyglot-acpd
    expect(cases.session_compact_manual?.type).toBe("session.compact");
    expect(cases.session_delta_compaction_and_usage?.type).toBe("session.delta");
    expect(cases.host_hook_invoke?.type).toBe("host.hook.invoke");
    expect(cases.host_hook_result?.type).toBe("host.hook.result");
    expect(cases.session_background_task_cancel?.type).toBe("session.background_task.cancel");
    expect(cases.orchestration_child_completed_default?.type).toBe("orchestration.child_completed");
    expect(cases.orchestration_child_completed_notify?.type).toBe("orchestration.child_completed");
    expect(cases.orchestration_child_completed_notify?.payload.childTitle).toBe(
      "Acme Utils CI Audit",
    );
    expect(cases.session_delta_child_completion?.type).toBe("session.delta");
    expect(cases.session_evicted?.type).toBe("session.evicted");
    expect(cases.provider_auth_stderr?.type).toBe("provider.auth.stderr");
    expect(cases.provider_auth_cancel?.type).toBe("provider.auth.cancel");
    expect(cases.provider_query?.type).toBe("provider.query");
    expect(cases.session_goal_control?.type).toBe("session.goal.control");
    expect(cases.prompt_queue_control?.type).toBe("prompt.queue.control");
  });

  it("projects golden session_delta_child_completion entries and dedupes against transient orchestration.child_completed", () => {
    const base = applySessionSnapshot(undefined, "node-desktop-1", {
      header: { id: "sess-golden-1", nodeId: "node-desktop-1", status: "idle" },
      seq: 210,
      entries: [],
      totalEntryCount: 0,
      hasMoreBefore: false,
      nextBeforeCursor: null,
      pendingApprovalIds: [],
    });

    const childDelta = cases.session_delta_child_completion
      ?.payload as unknown as SessionDeltaPayload;
    expect(childDelta).toBeTruthy();

    const projected = applySessionDelta(base, childDelta);
    expect(projected.seq).toBe(211);
    expect(projected.entries).toHaveLength(2);

    const first = projected.entries[0];
    expect(first?.type).toBe("child_completion");
    if (first?.type === "child_completion") {
      expect(first).toMatchObject({
        id: "child_completion_1",
        childSessionId: "sess-child-99",
        childTitle: "Integration Audit Worker",
        sourceNodeId: "node-worker-2",
        status: "completed",
        summary: "All 14 integration checks passed with zero regressions.",
      });
    }

    const second = projected.entries[1];
    expect(second?.type).toBe("child_completion");
    if (second?.type === "child_completion") {
      expect(second).toMatchObject({
        id: "child_completion_2",
        childSessionId: "sess-child-100",
        childTitle: "Acme Utils CI Audit",
        sourceNodeId: "node-worker-2",
        status: "failed",
        error: "Build failed: missing lockfile entry for acme-utils.",
      });
    }

    // Matching transient orchestration.child_completed (same timestamp as persisted entry) is strictly deduped
    const notifyEvent = {
      ...(cases.orchestration_child_completed_notify
        ?.payload as unknown as OrchestrationChildCompletedEvent),
      completedAt: "2026-12-28T09:31:00Z",
    };
    const afterTransient = applyChildCompletedEvent(projected, notifyEvent);
    expect(afterTransient).toBe(projected);
    expect(
      getUnpersistedChildCompletions(
        afterTransient.entries,
        afterTransient.transientChildCompletions,
      ),
    ).toHaveLength(0);

    // Reverse arrival order: transient arrives before persisted delta -> cleared once delta lands
    const transientFirst = applyChildCompletedEvent(base, notifyEvent);
    expect(transientFirst.transientChildCompletions).toHaveLength(1);
    const afterDelta = applySessionDelta(transientFirst, childDelta);
    expect(afterDelta.transientChildCompletions).toHaveLength(0);
    expect(afterDelta.entries).toHaveLength(2);
  });

  it("validates all ADR 0007 catalog/detail golden fixtures strictly and rejects legacy wire shapes", () => {
    // 1. Catalog snapshot, delta, entries page, detail responses, and paginated approvals
    const snap = validateCatalogSnapshot(cases.session_snapshot_active.payload);
    expect(snap.pendingApprovalIds).toBeDefined();
    expect(snap.nextBeforeCursor).toBeDefined();

    const pageRes = validateCatalogEntriesPage(
      cases.session_entries_page_res_text_slice.payload,
    );
    expect(pageRes.hasMoreBefore).toBe(true);
    expect(pageRes.nextBeforeCursor).toBeTruthy();

    const runningPatches = validateCatalogDelta(
      cases.session_delta_running_patches.payload,
    );
    expect(runningPatches.ops.length).toBeGreaterThan(0);

    for (const key of [
      "session_entry_detail_res_prefix",
      "session_entry_detail_res_replaced",
      "session_entry_detail_res_diff",
      "session_entry_detail_res_asset_ref",
      "session_entry_detail_res_approval",
    ] as const) {
      const res = validateDetailResult(cases[key].payload);
      expect(res.sessionId).toBeTruthy();
      expect(res.detailTag).toBeTruthy();
    }

    for (const key of [
      "approval_requested_permission",
      "approval_requested_permission_paginated",
      "approval_requested_question",
      "approval_requested_cross_session_paginated",
    ] as const) {
      const appr = validateApprovalRequested(cases[key].payload);
      expect(appr.approvalId).toBeTruthy();
    }

    // Check file stream pull golden fixtures exist and are structurally valid
    expect(cases.node_file_stream_pull_path?.type).toBe("node.file.stream.pull");
    expect(cases.node_file_stream_pull_entry_asset?.type).toBe("node.file.stream.pull");

    // 2. Zero legacy compatibility: reject missing required catalog fields & forbidden legacy fields
    expect(() =>
      validateCatalogSnapshot({
        header: { id: "s1" },
        seq: 1,
        entries: [],
        oldestSeq: 1,
      }),
    ).toThrow(CatalogProtocolError);

    expect(() =>
      validateCatalogSnapshot({
        header: { id: "s1" },
        seq: 1,
        entries: [],
        totalEntryCount: 0,
        hasMoreBefore: false,
        nextBeforeCursor: null,
        pendingApprovalIds: [],
        consolidatedDiffs: [],
      }),
    ).toThrow(CatalogProtocolError);

    expect(() =>
      validateCatalogSnapshot({
        header: { id: "s1" },
        seq: 1,
        entries: [
          {
            type: "thought",
            id: "th-legacy",
            seq: 1,
            timestamp: "2026-12-30T10:00:00Z",
            text: "legacy inline thought forbidden",
            startedAt: "2026-12-30T10:00:00Z",
            completedAt: null,
            durationMs: null,
            details: [],
            detailTag: "live:b:1",
          },
        ],
        totalEntryCount: 1,
        hasMoreBefore: false,
        nextBeforeCursor: null,
        pendingApprovalIds: [],
      }),
    ).toThrow(CatalogProtocolError);

    expect(() =>
      validateCatalogSnapshot({
        header: { id: "s1" },
        seq: 1,
        entries: [
          {
            type: "tool_call",
            id: "tc-legacy",
            seq: 1,
            timestamp: "2026-12-30T10:00:00Z",
            toolCallId: "tc-1",
            title: "Read",
            kind: "read",
            status: "completed",
            durationMs: 10,
            changedFiles: [],
            details: [],
            detailTag: "done:1",
            rawOutput: "forbidden",
          },
        ],
        totalEntryCount: 1,
        hasMoreBefore: false,
        nextBeforeCursor: null,
        pendingApprovalIds: [],
      }),
    ).toThrow(CatalogProtocolError);

    expect(() =>
      validateCatalogSnapshot({
        header: { id: "s1" },
        seq: 1,
        entries: [
          {
            type: "local_shell",
            id: "sh-legacy",
            seq: 1,
            timestamp: "2026-12-30T10:00:00Z",
            command: "ls",
            workingDirectory: "/tmp",
            exitCode: 0,
            isRunning: false,
            durationMs: 12,
            sharedWithAgent: false,
            contextDelivered: false,
            details: [],
            detailTag: "done:1",
            stdout: "forbidden",
          },
        ],
        totalEntryCount: 1,
        hasMoreBefore: false,
        nextBeforeCursor: null,
        pendingApprovalIds: [],
      }),
    ).toThrow(CatalogProtocolError);
  });

  it("projects golden session_delta_subagents_replace and isolates subagent entries from mainline", () => {
    const base = applySessionSnapshot(undefined, "node-example-1", {
      header: { id: "sess-example-1", nodeId: "node-example-1", status: "running" },
      seq: 13,
      entries: [
        {
          type: "assistant_message",
          id: "main-1",
          seq: 1,
          timestamp: "2026-12-31T00:00:00Z",
          text: "Mainline intact",
          textSlice: { offsetBytes: 0, lengthBytes: 15, totalBytes: 15, isComplete: true },
          isStreaming: false,
        },
      ],
      totalEntryCount: 1,
      hasMoreBefore: false,
      nextBeforeCursor: null,
      pendingApprovalIds: [],
    });

    const subagentDelta = cases.session_delta_subagents_replace
      ?.payload as unknown as SessionDeltaPayload;
    expect(subagentDelta).toBeTruthy();

    const projected = applySessionDelta(base, subagentDelta);
    expect(projected.seq).toBe(14);
    expect(projected.subagents).toHaveLength(1);
    expect(projected.subagents?.[0]?.id).toBe("sub-example-0001");
    expect(projected.subagents?.[0]?.status).toBe("running");

    const mainlineBlocks = groupTranscriptBlocks(projected.entries);
    expect(mainlineBlocks).toHaveLength(1);
    expect(mainlineBlocks[0]?.kind).toBe("entry");
    if (mainlineBlocks[0]?.kind === "entry") {
      expect(mainlineBlocks[0].entry.id).toBe("main-1");
    }

    const subagentBlocks = groupTranscriptBlocks(projected.entries, {
      subagentId: "sub-example-0001",
    });
    expect(subagentBlocks).toHaveLength(1);
    expect(subagentBlocks[0]?.kind).toBe("trace");
  });
});
