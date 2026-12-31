import { beforeEach, describe, expect, it } from "vitest";

import { HubRpcError } from "../api/hubSocket";
import type {
  HubNodeAgent,
  HubNodeInfo,
  RemoteApprovalRequest,
  RemoteSessionSnapshot,
  ThoughtEntry,
  ToolCallEntry,
} from "../api/types";
import { utf8ByteLength } from "./detailReassembler";
import {
  BYPASS_PERMISSIONS_MODE_ID,
  applyBranchDisposed,
  applyChildCompletedEvent,
  applyNodeInventory,
  applySessionDelta,
  applySessionSnapshot,
  backfillNodeAgentCapabilities,
  createInitialRemoteSessionState,
  getStreamingBranchIds,
  getUnpersistedChildCompletions,
  hasDeltaSeqGap,
  hydrateNodesWithAgentCache,
  isActiveTurnSessionStatus,
  isNeedsPermissionSessionStatus,
  isPermissionOptionAllow,
  isPermissionOptionReject,
  isPlaceholderTitle,
  isRunningSessionStatus,
  isSettledSessionStatus,
  mergeNodeInventoryIntoSessionState,
  normalizeSessionStatus,
  prependRemoteEntriesPage,
  projectAgentConfigOptions,
  resolveRemoteConfigSlots,
  saveCachedNodeAgents,
  shouldResyncFromInventory,
  toTransientChildCompletionEntry,
} from "./remoteSessionState";
import {
  isPermissionOutcomeApproved,
  isUnsupportedBatchLandError,
} from "./c2cTypes";

function makeSlice(text: string) {
  const bytes = utf8ByteLength(text);
  return { offsetBytes: 0, lengthBytes: bytes, totalBytes: bytes, isComplete: true };
}

function makeSnapshot(
  partial: Partial<RemoteSessionSnapshot> &
    Pick<RemoteSessionSnapshot, "header" | "seq" | "entries">,
): RemoteSessionSnapshot {
  return {
    totalEntryCount: partial.entries.length,
    hasMoreBefore: false,
    nextBeforeCursor: null,
    pendingApprovalIds: [],
    ...partial,
  };
}

function makeThought(
  id: string,
  overrides: Partial<ThoughtEntry> = {},
): ThoughtEntry {
  return {
    type: "thought",
    id,
    seq: 1,
    timestamp: "2026-12-14T16:45:00Z",
    startedAt: "2026-12-14T16:45:00Z",
    completedAt: null,
    durationMs: null,
    details: [{ kind: "thought", byteSize: 32, count: 1 }],
    detailTag: `live:test:${id}`,
    ...overrides,
  };
}

function makeToolCall(
  id: string,
  overrides: Partial<ToolCallEntry> = {},
): ToolCallEntry {
  return {
    type: "tool_call",
    id,
    seq: 2,
    timestamp: "2026-12-15T05:38:11Z",
    toolCallId: id,
    title: "Read file",
    kind: "read",
    status: "completed",
    durationMs: 12,
    changedFiles: [],
    details: [],
    detailTag: `done:${id}`,
    ...overrides,
  };
}

describe("remoteSessionState capability caching and pagination preservation", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("projects per-model configOptions and hides thought_level when a model explicitly maps to empty array", () => {
    const agent: HubNodeAgent = {
      id: "agy",
      name: "Antigravity",
      installed: true,
      configOptions: [
        {
          id: "model",
          name: "Model",
          category: "model",
          currentValue: "model-a",
          options: [
            { value: "model-a", name: "Model A" },
            { value: "model-b", name: "Model B" },
          ],
        },
        {
          id: "thought_level",
          name: "Reasoning",
          category: "thought_level",
          currentValue: "medium",
          options: [
            { value: "low", name: "Low" },
            { value: "medium", name: "Medium" },
            { value: "high", name: "High" },
          ],
        },
        {
          id: "mode",
          name: "Mode",
          category: "mode",
          currentValue: "default",
          options: [{ value: "default", name: "Default" }],
        },
      ],
      modelConfigOptions: {
        "model-a": [
          {
            id: "thought_level",
            name: "Reasoning",
            category: "thought_level",
            currentValue: "high",
            options: [
              { value: "medium", name: "Medium" },
              { value: "high", name: "High" },
            ],
          },
        ],
        "model-b": [],
      },
    };

    const optsA = projectAgentConfigOptions(agent, {
      modelId: "model-a",
      modeId: BYPASS_PERMISSIONS_MODE_ID,
    });
    const slotsA = resolveRemoteConfigSlots(optsA);
    expect(slotsA.model?.currentValue).toBe("model-a");
    expect(slotsA.thought?.currentValue).toBe("high");
    expect(slotsA.thought?.options.map((o) => o.value)).toEqual(["medium", "high"]);
    expect(slotsA.mode?.currentValue).toBe(BYPASS_PERMISSIONS_MODE_ID);

    const optsB = projectAgentConfigOptions(agent, { modelId: "model-b" });
    const slotsB = resolveRemoteConfigSlots(optsB);
    expect(slotsB.model?.currentValue).toBe("model-b");
    expect(slotsB.thought).toBeNull();
  });

  it("preserves older paginated sessions on capped node.inventory push and keeps cached agents when omitted", () => {
    const initial: HubNodeInfo[] = [
      {
        nodeId: "node-1",
        name: "Mac Studio",
        online: true,
        agents: [{ id: "codex", name: "Codex", installed: true }],
        sessions: [
          { id: "s1", nodeId: "node-1", title: "Session 1" },
          { id: "s2", nodeId: "node-1", title: "Session 2" },
          { id: "s3", nodeId: "node-1", title: "Older Paginated Session 3" },
        ],
        totalSessionCount: 4,
        hasMoreSessions: true,
      },
    ];

    // Routine capped push omits `agents` and only includes top 2 sessions with hasMoreSessions: true
    const next = applyNodeInventory(initial, {
      nodeId: "node-1",
      sessions: [
        { id: "s0", nodeId: "node-1", title: "Newest Session 0" },
        { id: "s1", nodeId: "node-1", title: "Session 1 Updated" },
      ],
      totalSessionCount: 5,
      hasMoreSessions: true,
    });

    expect(next[0].agents).toEqual([{ id: "codex", name: "Codex", installed: true }]);
    expect(next[0].sessions?.map((s) => s.id)).toEqual(["s0", "s1", "s2", "s3"]);
    expect(next[0].sessions?.[1].title).toBe("Session 1 Updated");
    expect(next[0].hasMoreSessions).toBe(true);
  });

  it("persists and hydrates node agent capabilities in localStorage and supports snapshot backfill", () => {
    saveCachedNodeAgents("node-cache", [
      {
        id: "agy",
        name: "Antigravity",
        installed: true,
        tierLabel: "Google AI Ultra",
        configOptions: [
          {
            id: "model",
            name: "Model",
            category: "model",
            currentValue: "gemini-4-neon",
            options: [{ value: "gemini-4-neon", name: "Gemini 4 Neon" }],
          },
        ],
      },
    ]);

    const bareNodes: HubNodeInfo[] = [
      {
        nodeId: "node-cache",
        name: "Cached Node",
        online: true,
      },
    ];

    const hydrated = hydrateNodesWithAgentCache(bareNodes);
    expect(hydrated[0].agents?.[0].tierLabel).toBe("Google AI Ultra");
    expect(hydrated[0].agents?.[0].configOptions?.[0].currentValue).toBe("gemini-4-neon");

    const backfilled = backfillNodeAgentCapabilities(hydrated, "node-cache", "codex", [
      {
        id: "model",
        name: "Model",
        category: "model",
        currentValue: "gpt-5-codex",
        options: [{ value: "gpt-5-codex", name: "gpt-5-codex" }],
      },
    ]);
    expect(backfilled[0].agents?.find((a) => a.id === "codex")?.configOptions).toHaveLength(1);
  });

  it("clears lingering isStreaming entries on settled snapshot, status_update, and node inventory", () => {
    const initial = createInitialRemoteSessionState("node-1", "sess-1");
    const streamed = applySessionDelta(initial, {
      nodeId: "node-1",
      sessionId: "sess-1",
      seq: 2,
      ops: [
        { op: "status_update", status: "running", activityState: "talking" },
        {
          op: "entry_append",
          entry: makeThought("th-1", {
            startedAt: "2026-12-14T16:45:00Z",
            completedAt: null,
          }),
        },
        {
          op: "entry_append",
          entry: {
            type: "assistant_message",
            id: "msg-1",
            seq: 2,
            timestamp: "2026-12-14T16:45:01Z",
            text: "All done :3",
            textSlice: makeSlice("All done :3"),
            isStreaming: true,
          },
        },
      ],
    });
    expect(streamed.entries[1].type === "assistant_message" && streamed.entries[1].isStreaming).toBe(
      true,
    );

    // 1. status_update -> idle clears open streaming assistant + thought
    const afterIdleDelta = applySessionDelta(streamed, {
      nodeId: "node-1",
      sessionId: "sess-1",
      seq: 3,
      ops: [{ op: "status_update", status: "idle", activityState: "done" }],
    });
    expect(
      afterIdleDelta.entries[1].type === "assistant_message" &&
        afterIdleDelta.entries[1].isStreaming,
    ).toBe(false);
    expect(
      afterIdleDelta.entries[0].type === "thought" && Boolean(afterIdleDelta.entries[0].completedAt),
    ).toBe(true);

    // 2. mergeNodeInventoryIntoSessionState -> idle clears stale streaming state
    const afterInventoryIdle = mergeNodeInventoryIntoSessionState(streamed, {
      id: "sess-1",
      nodeId: "node-1",
      status: "idle",
      activityState: "done",
    });
    expect(
      afterInventoryIdle.entries[1].type === "assistant_message" &&
        afterInventoryIdle.entries[1].isStreaming,
    ).toBe(false);

    // 3. applySessionSnapshot with idle header normalizes stale isStreaming: true & hydrates queue
    const snapped = applySessionSnapshot(
      undefined,
      "node-1",
      makeSnapshot({
        header: { id: "sess-1", nodeId: "node-1", status: "idle" },
        seq: 10,
        entries: [
          {
            type: "assistant_message",
            id: "msg-1",
            seq: 1,
            timestamp: "2026-12-14T16:45:02Z",
            text: "Recovered reply",
            textSlice: makeSlice("Recovered reply"),
            isStreaming: true,
          },
        ],
        queuedPrompts: [{ id: "q1", text: "Follow up next" }],
        isQueuePaused: true,
        queuePauseReason: "manual",
      }),
    );
    expect(snapped.entries[0].type === "assistant_message" && snapped.entries[0].isStreaming).toBe(
      false,
    );
    expect(snapped.queuedPrompts).toEqual([{ id: "q1", text: "Follow up next" }]);
    expect(snapped.isQueuePaused).toBe(true);
    expect(snapped.queuePauseReason).toBe("manual");

    // 4. queue_replace delta replaces queued prompts & pause state
    const afterQueueDelta = applySessionDelta(snapped, {
      nodeId: "node-1",
      sessionId: "sess-1",
      seq: 11,
      ops: [
        {
          op: "queue_replace",
          queuedPrompts: [
            { id: "q1", text: "Follow up next" },
            { id: "q2", text: "Check logs too" },
          ],
          isPaused: false,
          pauseReason: null,
        },
      ],
    });
    expect(afterQueueDelta.queuedPrompts.map((q) => q.id)).toEqual(["q1", "q2"]);
    expect(afterQueueDelta.isQueuePaused).toBe(false);
    expect(afterQueueDelta.header.queuedPromptCount).toBe(2);
  });

  it("detects stale inventory entry counts, settled-while-streaming turns, and delta seq gaps", () => {
    const snapped = applySessionSnapshot(
      undefined,
      "node-1",
      makeSnapshot({
        header: { id: "sess-1", nodeId: "node-1", status: "running" },
        seq: 10,
        totalEntryCount: 140,
        entries: [
          makeThought("th-140", {
            seq: 140,
            startedAt: "2026-12-15T05:38:10Z",
            completedAt: null,
          }),
        ],
      }),
    );

    // Appending a new entry advances totalEntryCount alongside entries.
    const appended = applySessionDelta(snapped, {
      nodeId: "node-1",
      sessionId: "sess-1",
      seq: 11,
      ops: [
        {
          op: "entry_append",
          entry: makeToolCall("tc-141", {
            seq: 141,
            toolCallId: "tc-141",
            title: "Read file",
            status: "completed",
          }),
        },
      ],
    });
    expect(appended.totalEntryCount).toBe(141);

    // Same count + still running -> no resync needed.
    expect(
      shouldResyncFromInventory(appended, {
        id: "sess-1",
        nodeId: "node-1",
        status: "running",
        entryCount: 141,
      }),
    ).toBe(false);

    // Remote entryCount jumped ahead -> resync required.
    expect(
      shouldResyncFromInventory(appended, {
        id: "sess-1",
        nodeId: "node-1",
        status: "running",
        entryCount: 147,
      }),
    ).toBe(true);

    // Turn settled to idle while local thought is still open (missed turn-end deltas) -> resync required.
    expect(
      shouldResyncFromInventory(appended, {
        id: "sess-1",
        nodeId: "node-1",
        status: "idle",
        entryCount: 141,
      }),
    ).toBe(true);

    // Delta seq gap detection.
    expect(hasDeltaSeqGap(11, 12)).toBe(false);
    expect(hasDeltaSeqGap(11, 11)).toBe(false);
    expect(hasDeltaSeqGap(0, 5)).toBe(false);
    expect(hasDeltaSeqGap(11, 14)).toBe(true);
  });

  it("projects steer_state_update, background_tasks_replace, and queued configOverrides (ADR-0002)", () => {
    const initial = createInitialRemoteSessionState("node-1", "sess-adr2");
    const snapped = applySessionSnapshot(
      initial,
      "node-1",
      makeSnapshot({
        header: { id: "sess-adr2", title: "Steer & BG", status: "running" },
        seq: 5,
        entries: [],
        queuedPrompts: [
          {
            id: "q-1",
            text: "Next FIFO",
            configOverrides: { model: "gpt-5.4" },
            restoreConfigAfterTurn: { mode: "default" },
          },
        ],
        steerPhase: "awaiting_tool_boundary",
        steerBuffer: [{ id: "st-1", text: "Pivot now" }],
        backgroundTasks: [
          {
            id: "bg-1",
            kind: "cron",
            title: "CronCreate",
            status: "running",
            toolCallId: "tc-bg-1",
          },
        ],
      }),
    );

    expect(snapped.queuedPrompts[0]?.configOverrides).toEqual({ model: "gpt-5.4" });
    expect(snapped.queuedPrompts[0]?.restoreConfigAfterTurn).toEqual({ mode: "default" });
    expect(snapped.steerPhase).toBe("awaiting_tool_boundary");
    expect(snapped.steerBuffer[0]?.text).toBe("Pivot now");
    expect(snapped.backgroundTasks).toHaveLength(1);

    const updated = applySessionDelta(snapped, {
      sessionId: "sess-adr2",
      seq: 6,
      ops: [
        {
          op: "steer_state_update",
          phase: "cancelling",
          bufferedPrompts: [{ id: "st-1", text: "Pivot now" }],
        },
        {
          op: "background_tasks_replace",
          tasks: [
            {
              id: "bg-1",
              kind: "cron",
              title: "CronCreate",
              status: "completed",
              toolCallId: "tc-bg-1",
            },
          ],
        },
      ],
    });
    expect(updated.steerPhase).toBe("cancelling");
    expect(updated.backgroundTasks[0]?.status).toBe("completed");
  });

  it("treats Desktop 'Untitled session' as placeholder, derives fallback title on first prompt, and prevents stale inventory overwrite", () => {
    expect(isPlaceholderTitle("Untitled session", "sess-t1")).toBe(true);
    expect(isPlaceholderTitle("Untitled", "sess-t1")).toBe(true);
    expect(isPlaceholderTitle("New Desktop Session", "sess-t1")).toBe(true);
    expect(isPlaceholderTitle("新建会话", "sess-t1")).toBe(true);

    const initial = createInitialRemoteSessionState("node-1", "sess-t1", {
      id: "sess-t1",
      nodeId: "node-1",
      title: "Untitled session",
      status: "idle",
    });

    const afterPrompt = applySessionDelta(initial, {
      sessionId: "sess-t1",
      seq: 1,
      ops: [
        {
          op: "entry_append",
          entry: {
            type: "user_prompt",
            id: "u-1",
            seq: 1,
            timestamp: "2026-12-16T00:00:00Z",
            text: "Fix remote session title sync",
            textSlice: makeSlice("Fix remote session title sync"),
          },
        },
      ],
    });
    expect(afterPrompt.header.title).toBe("Fix remote session title sync");

    // Stale inventory with "Untitled session" must not clobber the derived title.
    const afterStaleInventory = mergeNodeInventoryIntoSessionState(afterPrompt, {
      id: "sess-t1",
      nodeId: "node-1",
      title: "Untitled session",
      status: "running",
    });
    expect(afterStaleInventory.header.title).toBe("Fix remote session title sync");

    // Sidebar node inventory merge also preserves optimistic/derived title against stale placeholder.
    const nodesWithTitle: HubNodeInfo[] = [
      {
        nodeId: "node-1",
        name: "Desktop",
        online: true,
        sessions: [{ id: "sess-t1", nodeId: "node-1", title: "Fix remote session title sync" }],
      },
    ];
    const mergedNodes = applyNodeInventory(nodesWithTitle, {
      nodeId: "node-1",
      sessions: [{ id: "sess-t1", nodeId: "node-1", title: "Untitled session" }],
    });
    expect(mergedNodes[0].sessions?.[0].title).toBe("Fix remote session title sync");

    // Subsequent Agent title_update upgrades the title cleanly.
    const afterAutoTitle = applySessionDelta(afterStaleInventory, {
      sessionId: "sess-t1",
      seq: 2,
      ops: [{ op: "title_update", title: "Remote Title Sync Fix" }],
    });
    expect(afterAutoTitle.header.title).toBe("Remote Title Sync Fix");
  });

  it("isolates streaming side branches from mainline resync storms, premature settlement, fallback titles, and restores landed status on undo_reset", () => {
    const initial = applySessionSnapshot(
      undefined,
      "node-1",
      makeSnapshot({
        header: {
          id: "sess-br",
          nodeId: "node-1",
          title: "Untitled session",
          status: "idle",
          mainlineEpoch: 0,
        },
        seq: 5,
        totalEntryCount: 1,
        entries: [
          {
            type: "user_prompt",
            id: "u1",
            seq: 1,
            timestamp: "2026-12-16T12:00:00Z",
            text: "Mainline task",
            textSlice: makeSlice("Mainline task"),
          },
          makeThought("br-th-1", {
            seq: 2,
            branchId: "br-1",
            startedAt: "2026-12-16T12:00:00Z",
            completedAt: null,
          }),
          {
            type: "assistant_message",
            id: "br-a-1",
            seq: 3,
            timestamp: "2026-12-16T12:00:01Z",
            branchId: "br-1",
            agentId: "agy",
            text: "Streaming branch chunk",
            textSlice: makeSlice("Streaming branch chunk"),
            isStreaming: true,
          },
        ],
        sideBranches: [
          {
            branchId: "br-1",
            anchorEntryId: "u1",
            agentProfileId: "agy",
            status: "active",
            mainlineEpoch: 0,
            turnStatus: "running",
            createdAt: "2026-12-16T12:00:00Z",
          },
          {
            branchId: "br-2",
            anchorEntryId: "u1",
            agentProfileId: "codex",
            status: "landed",
            mainlineEpoch: 0,
            summaryEntryId: "land-2",
            createdAt: "2026-12-16T12:00:01Z",
          },
        ],
        branchHandles: [
          {
            branchId: "br-1",
            agentProfileId: "agy",
            mainlineEpoch: 0,
            acpSessionId: "acp-1",
            syncedEntryCount: 1,
            status: "active",
          },
        ],
      }),
    );

    // Mainline idle snapshot must NOT prematurely settle active side-branch entries!
    const brMsg = initial.entries.find((e) => e.id === "br-a-1");
    expect(brMsg?.type === "assistant_message" && brMsg.isStreaming).toBe(true);
    const brThought = initial.entries.find((e) => e.id === "br-th-1");
    expect(brThought?.type === "thought" && !brThought.completedAt).toBe(true);
    expect(initial.header.activeBranchCount).toBe(1);
    expect(getStreamingBranchIds(initial.entries, initial.sideBranches).has("br-1")).toBe(true);

    // node.inventory with status: "idle" while side branch streams must NOT trigger resync storm!
    expect(
      shouldResyncFromInventory(initial, {
        id: "sess-br",
        nodeId: "node-1",
        status: "idle",
        entryCount: 1,
      }),
    ).toBe(false);

    // mergeNodeInventoryIntoSessionState with idle status preserves streaming side-branch entry.
    const afterInv = mergeNodeInventoryIntoSessionState(initial, {
      id: "sess-br",
      nodeId: "node-1",
      status: "idle",
    });
    const brMsgAfterInv = afterInv.entries.find((e) => e.id === "br-a-1");
    expect(brMsgAfterInv?.type === "assistant_message" && brMsgAfterInv.isStreaming).toBe(true);

    // Appending a side-branch user_prompt does NOT inflate totalEntryCount.
    const afterBranchAppend = applySessionDelta(afterInv, {
      sessionId: "sess-br",
      seq: 6,
      ops: [
        {
          op: "entry_append",
          entry: {
            type: "user_prompt",
            id: "br-u-2",
            seq: 4,
            timestamp: "2026-12-16T12:00:02Z",
            branchId: "br-1",
            text: "Branch follow-up prompt",
            textSlice: makeSlice("Branch follow-up prompt"),
          },
        },
      ],
    });
    expect(afterBranchAppend.totalEntryCount).toBe(1);

    // mainline_reset detaches branches and invalidates prior-epoch handles; undo_reset preserves landed status!
    const afterReset = applySessionDelta(afterBranchAppend, {
      sessionId: "sess-br",
      seq: 7,
      ops: [
        {
          op: "mainline_reset",
          mainlineEpoch: 1,
          detachedEntryIds: ["br-a-1"],
          detachedBranchIds: ["br-1", "br-2"],
        },
      ],
    });
    expect(afterReset.header.activeBranchCount).toBe(0);
    expect(afterReset.branchHandles?.[0]?.status).toBe("invalidated");

    const afterUndo = applySessionDelta(afterReset, {
      sessionId: "sess-br",
      seq: 8,
      ops: [
        {
          op: "mainline_undo_reset",
          mainlineEpoch: 0,
          restoredEntryIds: ["br-a-1"],
          restoredBranchIds: ["br-1", "br-2"],
        },
      ],
    });
    expect(afterUndo.sideBranches?.find((b) => b.branchId === "br-1")?.status).toBe("active");
    expect(afterUndo.sideBranches?.find((b) => b.branchId === "br-2")?.status).toBe("landed");
    expect(afterUndo.header.activeBranchCount).toBe(1);

    // applyBranchDisposed transitions matching handle to disposed and branch turnStatus to idle.
    const afterDisposed = applyBranchDisposed(initial, {
      nodeId: "node-1",
      sessionId: "sess-br",
      branchId: "br-1",
      agentProfileId: "agy",
      reason: "landed",
      closedUpstream: true,
    });
    expect(afterDisposed.branchHandles?.[0]?.status).toBe("disposed");
    expect(afterDisposed.sideBranches?.find((b) => b.branchId === "br-1")?.turnStatus).toBe("idle");
  });

  it("reverts surviving landed branches whose summary entry was detached on mainline_reset and restores them on undo (#14, #15)", () => {
    const initial = applySessionSnapshot(
      undefined,
      "node-1",
      makeSnapshot({
        header: {
          id: "sess-v2",
          nodeId: "node-1",
          title: "Reset unland test",
          status: "idle",
          mainlineEpoch: 1,
        },
        seq: 10,
        entries: [
          {
            type: "user_prompt",
            id: "u1",
            seq: 1,
            timestamp: "2026-12-16T12:00:00Z",
            text: "Turn 1",
            textSlice: makeSlice("Turn 1"),
          },
          {
            type: "assistant_message",
            id: "a1",
            seq: 2,
            timestamp: "2026-12-16T12:00:01Z",
            text: "Reply 1",
            textSlice: makeSlice("Reply 1"),
            isStreaming: false,
          },
          {
            type: "user_prompt",
            id: "u2",
            seq: 3,
            timestamp: "2026-12-16T12:00:02Z",
            text: "Turn 2",
            textSlice: makeSlice("Turn 2"),
          },
          {
            type: "assistant_message",
            id: "land-early",
            seq: 4,
            timestamp: "2026-12-16T12:00:03Z",
            text: "Early branch landed later",
            textSlice: makeSlice("Early branch landed later"),
            isStreaming: false,
            summaryOfBranchId: "br-early",
            mergeGroupId: "mg-1",
            landedBy: "user",
          },
        ],
        sideBranches: [
          {
            branchId: "br-early",
            anchorEntryId: "u1",
            agentProfileId: "codex",
            status: "landed",
            mainlineEpoch: 1,
            summaryEntryId: "land-early",
            mergeGroupId: "mg-1",
            landedBy: "user",
            createdAt: "2026-12-16T12:00:00Z",
          },
        ],
      }),
    );

    // #15: No-op reset (empty detached arrays and same epoch) leaves state unchanged
    const afterNoOp = applySessionDelta(initial, {
      sessionId: "sess-v2",
      seq: 11,
      ops: [
        {
          op: "mainline_reset",
          mainlineEpoch: 1,
          detachedEntryIds: [],
          detachedBranchIds: [],
          unlandedBranchIds: [],
        },
      ],
    });
    expect(afterNoOp.sideBranches?.[0]?.status).toBe("landed");

    // #14: Reset detaches u2 + land-early while br-early (anchored at u1) survives -> reverts to active
    const afterReset = applySessionDelta(afterNoOp, {
      sessionId: "sess-v2",
      seq: 12,
      ops: [
        {
          op: "mainline_reset",
          mainlineEpoch: 2,
          detachedEntryIds: ["u2", "land-early"],
          detachedBranchIds: [],
          unlandedBranchIds: ["br-early"],
        },
      ],
    });
    const reverted = afterReset.sideBranches?.find((b) => b.branchId === "br-early");
    expect(reverted?.status).toBe("active");
    expect(reverted?.summaryEntryId).toBeFalsy();
    expect(reverted?.mergeGroupId).toBeFalsy();
    expect(afterReset.header.activeBranchCount).toBe(1);

    // Undo restores land-early -> br-early returns cleanly to landed with summaryEntryId & mergeGroupId
    const afterUndo = applySessionDelta(afterReset, {
      sessionId: "sess-v2",
      seq: 13,
      ops: [
        {
          op: "mainline_undo_reset",
          mainlineEpoch: 1,
          restoredEntryIds: ["u2", "land-early"],
          restoredBranchIds: [],
        },
      ],
    });
    const restored = afterUndo.sideBranches?.find((b) => b.branchId === "br-early");
    expect(restored?.status).toBe("landed");
    expect(restored?.summaryEntryId).toBe("land-early");
    expect(restored?.mergeGroupId).toBe("mg-1");
    expect(afterUndo.header.activeBranchCount).toBe(0);
  });

  it("treats completed, stopped, and cancelled as settled terminal SessionStatus values without prematurely settling absent status", () => {
    for (const terminal of ["idle", "completed", "stopped", "cancelled", "canceled", "error"]) {
      expect(isSettledSessionStatus(terminal)).toBe(true);
      expect(isActiveTurnSessionStatus(terminal)).toBe(false);
      expect(isRunningSessionStatus(terminal)).toBe(false);
    }

    expect(normalizeSessionStatus("needsPermission")).toBe("needs_permission");
    expect(isNeedsPermissionSessionStatus("needs_permission")).toBe(true);
    expect(isNeedsPermissionSessionStatus("needsPermission")).toBe(true);
    expect(isRunningSessionStatus("needsPermission")).toBe(true);
    expect(isActiveTurnSessionStatus("running")).toBe(true);
    expect(isActiveTurnSessionStatus("connecting")).toBe(true);

    // Omitted or unknown status returns null and does NOT prematurely finalize streaming entries
    expect(normalizeSessionStatus(undefined)).toBeNull();
    expect(normalizeSessionStatus("mystery_state")).toBeNull();
    expect(isSettledSessionStatus(undefined)).toBe(false);

    const streaming = applySessionSnapshot(
      undefined,
      "node-1",
      makeSnapshot({
        header: { id: "s-term", status: "running" },
        seq: 1,
        entries: [
          {
            id: "a1",
            type: "assistant_message",
            seq: 1,
            timestamp: "2026-12-28T00:00:00Z",
            text: "working...",
            textSlice: makeSlice("working..."),
            isStreaming: true,
          },
        ],
      }),
    );
    expect(streaming.entries[0]?.type === "assistant_message" && streaming.entries[0].isStreaming).toBe(true);

    const afterCompleted = applySessionDelta(streaming, {
      sessionId: "s-term",
      seq: 2,
      ops: [{ op: "status_update", status: "completed" }],
    });
    expect(
      afterCompleted.entries[0]?.type === "assistant_message" &&
        afterCompleted.entries[0].isStreaming,
    ).toBe(false);

    const afterCancelled = mergeNodeInventoryIntoSessionState(streaming, {
      id: "s-term",
      status: "cancelled",
    });
    expect(
      afterCancelled.entries[0]?.type === "assistant_message" &&
        afterCancelled.entries[0].isStreaming,
    ).toBe(false);
  });

  it("gates batch land fallback strictly on structured HubRpcError codes and resolves permission approval by option kind", () => {
    expect(isUnsupportedBatchLandError(new HubRpcError("unsupported_type", "unsupported"))).toBe(true);
    expect(isUnsupportedBatchLandError(new HubRpcError("unknown_type", "unknown"))).toBe(true);
    expect(
      isUnsupportedBatchLandError(new HubRpcError("unsupported_in_headless_acpd", "headless")),
    ).toBe(true);

    // Must NEVER trigger replay on real domain/entity-missing errors or prose errors
    expect(isUnsupportedBatchLandError(new HubRpcError("not_found", "Session not found"))).toBe(false);
    expect(isUnsupportedBatchLandError(new HubRpcError("branch_not_found", "Branch not found"))).toBe(false);
    expect(isUnsupportedBatchLandError(new Error("Session not found"))).toBe(false);
    expect(isUnsupportedBatchLandError(new Error("unknown error"))).toBe(false);

    expect(isPermissionOptionAllow("allow_once")).toBe(true);
    expect(isPermissionOptionAllow("allow_always")).toBe(true);
    expect(isPermissionOptionAllow("reject_once")).toBe(false);
    expect(isPermissionOptionReject("reject_once")).toBe(true);
    expect(isPermissionOptionReject("reject_always")).toBe(true);
    expect(isPermissionOptionReject("allow_once")).toBe(false);

    const approval: RemoteApprovalRequest = {
      approvalId: "appr-1",
      sessionId: "sess-1",
      kind: "permission",
      receivedAt: "2026-12-30T10:00:00Z",
      permission: {
        toolCallId: "tc-shell-1",
        toolName: "shell",
        options: [
          { optionId: "opt_opaque_1", name: "Deny", kind: "reject_once" },
          { optionId: "reject_looking_id", name: "Allow", kind: "allow_once" },
        ],
        changedFiles: [],
        details: [],
        inlineDetail: [],
        hasMoreDetail: false,
        nextDetailCursor: null,
        totalDetailBytes: 0,
      },
    };
    // Opaque optionId with kind "reject_once" -> false (never fooled by missing "reject" prefix)
    expect(
      isPermissionOutcomeApproved(approval, {
        kind: "permission_selected",
        optionId: "opt_opaque_1",
      }),
    ).toBe(false);
    // Option whose ID starts with "reject" but structured kind is "allow_once" -> true
    expect(
      isPermissionOutcomeApproved(approval, {
        kind: "permission_selected",
        optionId: "reject_looking_id",
      }),
    ).toBe(true);
    // Missing optionId fails closed
    expect(
      isPermissionOutcomeApproved(approval, {
        kind: "permission_selected",
        optionId: "nonexistent",
      }),
    ).toBe(false);
  });

  it("dedupes transient orchestration.child_completed against persisted child_completion entries without suppressing later turns", () => {
    const initial = applySessionSnapshot(
      undefined,
      "node-parent",
      makeSnapshot({
        header: { id: "sess-parent", nodeId: "node-parent", status: "running" },
        seq: 10,
        entries: [],
      }),
    );

    const firstEvent = {
      parentNodeId: "node-parent",
      parentSessionId: "sess-parent",
      childSessionId: "sess-child-1",
      childTitle: "Worker A",
      sourceNodeId: "node-worker-2",
      status: "completed" as const,
      summary: "Round 1 done",
      completedAt: "2026-12-28T10:00:00Z",
    };

    // Duplicate transient pushes collapse to 1
    const withTransient = applyChildCompletedEvent(
      applyChildCompletedEvent(initial, firstEvent),
      firstEvent,
    );
    expect(withTransient.transientChildCompletions).toHaveLength(1);

    // Persisted entry arriving via delta clears the matching transient event
    const withPersisted = applySessionDelta(withTransient, {
      sessionId: "sess-parent",
      seq: 11,
      ops: [
        {
          op: "entry_append",
          entry: {
            type: "child_completion",
            id: "cc-1",
            seq: 11,
            timestamp: "2026-12-28T10:00:00Z",
            childSessionId: "sess-child-1",
            childTitle: "Worker A",
            sourceNodeId: "node-worker-2",
            status: "completed",
            summary: "Round 1 done",
          },
        },
      ],
    });
    expect(withPersisted.entries).toHaveLength(1);
    expect(withPersisted.transientChildCompletions).toHaveLength(0);

    // A second turn from the SAME child 5 minutes later must NOT be swallowed by round 1
    const secondTurnEvent = {
      ...firstEvent,
      summary: "Round 2 done",
      completedAt: "2026-12-28T10:05:00Z",
    };
    const withSecondTransient = applyChildCompletedEvent(withPersisted, secondTurnEvent);
    expect(withSecondTransient.transientChildCompletions).toHaveLength(1);
    expect(
      getUnpersistedChildCompletions(
        withSecondTransient.entries,
        withSecondTransient.transientChildCompletions,
      ),
    ).toHaveLength(1);

    // Mainline reset detaches child_completion and undo restores it cleanly
    const afterReset = applySessionDelta(withPersisted, {
      sessionId: "sess-parent",
      seq: 12,
      ops: [
        {
          op: "mainline_reset",
          mainlineEpoch: 1,
          detachedEntryIds: ["cc-1"],
          detachedBranchIds: [],
        },
      ],
    });
    expect(afterReset.entries[0]?.detached).toBe(true);

    const afterUndo = applySessionDelta(afterReset, {
      sessionId: "sess-parent",
      seq: 13,
      ops: [
        {
          op: "mainline_undo_reset",
          mainlineEpoch: 0,
          restoredEntryIds: ["cc-1"],
          restoredBranchIds: [],
        },
      ],
    });
    expect(afterUndo.entries[0]?.detached).toBe(false);

    // If a matching transient event arrived while cc-1 was detached, undo_reset prunes it immediately
    const withTransientWhileDetached = applyChildCompletedEvent(afterReset, firstEvent);
    expect(withTransientWhileDetached.transientChildCompletions).toHaveLength(1);
    const afterUndoPruned = applySessionDelta(withTransientWhileDetached, {
      sessionId: "sess-parent",
      seq: 13,
      ops: [
        {
          op: "mainline_undo_reset",
          mainlineEpoch: 0,
          restoredEntryIds: ["cc-1"],
          restoredBranchIds: [],
        },
      ],
    });
    expect(afterUndoPruned.transientChildCompletions).toHaveLength(0);

    // Side-branch child_completion entries must NEVER cover mainline transient notifications
    const withSideBranchEntry = applySessionSnapshot(
      undefined,
      "node-parent",
      makeSnapshot({
        header: { id: "sess-parent", nodeId: "node-parent", status: "running" },
        seq: 20,
        entries: [
          {
            type: "child_completion",
            id: "cc-branch",
            seq: 20,
            branchId: "br-1",
            timestamp: "2026-12-28T10:00:00Z",
            childSessionId: "sess-child-1",
            sourceNodeId: "node-worker-2",
            status: "completed",
          },
        ],
      }),
    );
    const mainlineAfterBranch = applyChildCompletedEvent(withSideBranchEntry, firstEvent);
    expect(mainlineAfterBranch.transientChildCompletions).toHaveLength(1);

    // Different sourceNodeId must NOT be falsely deduped by another node's entry
    const diffNodeEvent = { ...firstEvent, sourceNodeId: "node-worker-9" };
    const afterDiffNode = applyChildCompletedEvent(withPersisted, diffNodeEvent);
    expect(afterDiffNode.transientChildCompletions).toHaveLength(1);

    // Transient projection IDs remain distinct across sourceNodeId and status even when timestamp matches/omits
    const idA = toTransientChildCompletionEntry({
      ...firstEvent,
      status: "completed",
      completedAt: "2026-12-28T10:00:00Z",
    }).id;
    const idB = toTransientChildCompletionEntry({
      ...firstEvent,
      status: "failed",
      completedAt: "2026-12-28T10:00:00Z",
    }).id;
    const idC = toTransientChildCompletionEntry({
      ...firstEvent,
      sourceNodeId: "node-worker-9",
      status: "completed",
      completedAt: "",
    }).id;
    const idD = toTransientChildCompletionEntry({
      ...firstEvent,
      sourceNodeId: "node-worker-2",
      status: "completed",
      completedAt: "",
    }).id;
    expect(new Set([idA, idB, idC, idD]).size).toBe(4);

    // queuedPromptCount excludes internal isChildCompletionNotification items on snapshot and queue_replace
    const snapWithHiddenQueue = applySessionSnapshot(
      undefined,
      "node-parent",
      makeSnapshot({
        header: { id: "sess-parent", nodeId: "node-parent", status: "running" },
        seq: 30,
        entries: [],
        queuedPrompts: [
          { id: "q-user", text: "Visible follow-up" },
          { id: "q-child", text: "Hidden completion", isChildCompletionNotification: true },
        ],
      }),
    );
    expect(snapWithHiddenQueue.queuedPrompts).toHaveLength(2);
    expect(snapWithHiddenQueue.header.queuedPromptCount).toBe(1);

    // Fast second turn (<15s) with different summary must NOT be dropped (neither vs persisted nor vs transient)
    const fastSecondTurn = {
      ...firstEvent,
      summary: "Round 2 fast follow-up",
      completedAt: "2026-12-28T10:00:05Z",
    };
    const afterFastSecond = applyChildCompletedEvent(withPersisted, fastSecondTurn);
    expect(afterFastSecond.transientChildCompletions).toHaveLength(1);
    const twoFastTransients = applyChildCompletedEvent(
      applyChildCompletedEvent(initial, firstEvent),
      fastSecondTurn,
    );
    expect(twoFastTransients.transientChildCompletions).toHaveLength(2);
    expect(
      toTransientChildCompletionEntry({ ...firstEvent, summary: "Same second A" }).id,
    ).not.toBe(
      toTransientChildCompletionEntry({ ...firstEvent, summary: "Same second B" }).id,
    );

    // Delayed persisted entry (+60s busy-parent wakeup) with matching summary DOES clear the transient capsule
    const delayedPersisted = applySessionDelta(withTransient, {
      sessionId: "sess-parent",
      seq: 11,
      ops: [
        {
          op: "entry_append",
          entry: {
            type: "child_completion",
            id: "cc-delayed",
            seq: 12,
            timestamp: "2026-12-28T10:01:00Z",
            childSessionId: "sess-child-1",
            childTitle: "Worker A",
            sourceNodeId: "node-worker-2",
            status: "completed",
            summary: "Round 1 done",
          },
        },
      ],
    });
    expect(delayedPersisted.transientChildCompletions).toHaveLength(0);

    // Persisted entry without timestamp must NOT suppress a later turn with a different summary
    const timelessSnap = applySessionSnapshot(
      undefined,
      "node-parent",
      makeSnapshot({
        header: { id: "sess-parent", nodeId: "node-parent", status: "running" },
        seq: 40,
        entries: [
          {
            type: "child_completion",
            id: "cc-no-ts",
            seq: 40,
            timestamp: "",
            childSessionId: "sess-child-1",
            sourceNodeId: "node-worker-2",
            status: "completed",
            summary: "Round 1 done",
          },
        ],
      }),
    );
    const afterTimelessDiffSummary = applyChildCompletedEvent(timelessSnap, {
      ...firstEvent,
      summary: "Round 2 different output",
    });
    expect(afterTimelessDiffSummary.transientChildCompletions).toHaveLength(1);
  });

  it("preserves streamed text_append chunks on an incomplete tail slice when reverse pagination merges the head slice (R6)", () => {
    const head = "前段正文🚀：";
    const tail = "中段输出✨";
    const appended = "，尾段流式续写！";
    const headBytes = utf8ByteLength(head);
    const tailBytes = utf8ByteLength(tail);
    const initialTotal = headBytes + tailBytes;
    const finalTotal = initialTotal + utf8ByteLength(appended);

    // 1. Snapshot starts with only the incomplete tail slice of a streaming assistant_message.
    const snapped = applySessionSnapshot(
      undefined,
      "node-1",
      makeSnapshot({
        header: { id: "sess-stream-slice", nodeId: "node-1", status: "running" },
        seq: 10,
        totalEntryCount: 1,
        hasMoreBefore: true,
        nextBeforeCursor: { entrySeq: 1, textEndByte: headBytes },
        entries: [
          {
            type: "assistant_message",
            id: "msg-split",
            seq: 1,
            timestamp: "2026-12-30T10:00:00Z",
            text: tail,
            textSlice: {
              offsetBytes: headBytes,
              lengthBytes: tailBytes,
              totalBytes: initialTotal,
              isComplete: false,
            },
            isStreaming: true,
          },
        ],
      }),
    );

    // 2. Live text_append delta streams additional UTF-8 bytes onto msg-split.
    const afterStream = applySessionDelta(snapped, {
      sessionId: "sess-stream-slice",
      seq: 11,
      ops: [{ op: "text_append", entryId: "msg-split", field: "text", delta: appended }],
    });
    const streamedEntry = afterStream.entries[0];
    expect(streamedEntry.type).toBe("assistant_message");
    if (streamedEntry.type === "assistant_message") {
      expect(streamedEntry.text).toBe(tail + appended);
      expect(streamedEntry.textSlice).toEqual({
        offsetBytes: headBytes,
        lengthBytes: finalTotal - headBytes,
        totalBytes: finalTotal,
        isComplete: false,
      });
    }

    // 3. Reverse pagination fetches the head slice; MUST preserve streamed appended bytes!
    const afterPrepend = prependRemoteEntriesPage(afterStream, {
      sessionId: "sess-stream-slice",
      entries: [
        {
          type: "assistant_message",
          id: "msg-split",
          seq: 1,
          timestamp: "2026-12-30T10:00:00Z",
          text: head,
          textSlice: {
            offsetBytes: 0,
            lengthBytes: headBytes,
            totalBytes: finalTotal,
            isComplete: false,
          },
          isStreaming: true,
        },
      ],
      totalEntryCount: 1,
      hasMoreBefore: false,
      nextBeforeCursor: null,
    });

    const merged = afterPrepend.entries[0];
    expect(merged.type).toBe("assistant_message");
    if (merged.type === "assistant_message") {
      expect(merged.text).toBe(head + tail + appended);
      expect(merged.textSlice).toEqual({
        offsetBytes: 0,
        lengthBytes: finalTotal,
        totalBytes: finalTotal,
        isComplete: true,
      });
    }
  });

  it("preserves schema-canonical stopped status and tool_call kind in background_tasks_replace without resurrecting stopped tasks as running", () => {
    const base = applySessionSnapshot(
      undefined,
      "node-1",
      makeSnapshot({
        header: { id: "sess-bg", status: "idle" },
        seq: 1,
        entries: [],
      }),
    );

    const updated = applySessionDelta(base, {
      sessionId: "sess-bg",
      seq: 2,
      ops: [
        {
          op: "background_tasks_replace",
          tasks: [
            {
              id: "bg_running",
              kind: "tool_call",
              title: "gh event listen",
              status: "running",
            },
            {
              id: "bg_stopped",
              kind: "terminal",
              title: "old watcher",
              status: "stopped",
            },
            {
              id: "bg_unknown_terminal",
              kind: "other",
              title: "unknown future terminal",
              status: "timed_out" as unknown as "stopped",
            },
          ],
        },
      ],
    });

    expect(updated.backgroundTasks).toEqual([
      { id: "bg_running", kind: "tool_call", title: "gh event listen", status: "running" },
      { id: "bg_stopped", kind: "terminal", title: "old watcher", status: "stopped" },
      {
        id: "bg_unknown_terminal",
        kind: "other",
        title: "unknown future terminal",
        status: "stopped",
      },
    ]);
  });
});
