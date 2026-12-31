import { describe, expect, it } from "vitest";

import type {
  DetailKind,
  DetailPageCursor,
  DetailPageItem,
  RemoteSessionSnapshot,
  SessionEntryDetailResult,
} from "../api/types";
import {
  EntryDetailReassembler,
  RunningDetailPullController,
  TextSliceReassembler,
  utf8ByteLength,
} from "./detailReassembler";
import {
  applySessionSnapshot,
  prependRemoteEntriesPage,
} from "./remoteSessionState";

const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8");

interface Deferred<T> {
  readonly promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (reason?: unknown) => void;
}

function createDeferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

async function flushMicrotasks(): Promise<void> {
  for (let i = 0; i < 12; i += 1) {
    await Promise.resolve();
  }
}

/**
 * Slices a UTF-8 byte array backward/forward on valid UTF-8 codepoint boundaries
 * matching acpd's real UTF-8 byte-budget paginator (never JS UTF-16 `.length`).
 */
function sliceUtf8ByByteRange(
  bytes: Uint8Array,
  startByte: number,
  endByte: number,
): string {
  return decoder.decode(bytes.subarray(startByte, endByte));
}

function findUtf8CharBoundaryBefore(bytes: Uint8Array, target: number): number {
  let pos = Math.max(0, Math.min(target, bytes.length));
  while (pos > 0 && (bytes[pos] & 0xc0) === 0x80) {
    pos -= 1;
  }
  return pos;
}

function findUtf8CharBoundaryAtOrAfter(
  bytes: Uint8Array,
  target: number,
): number {
  let pos = Math.max(0, Math.min(target, bytes.length));
  while (pos < bytes.length && (bytes[pos] & 0xc0) === 0x80) {
    pos += 1;
  }
  return pos;
}

interface HostPart {
  kind: "shell_stdout" | "shell_stderr" | "thought" | "tool_input" | "tool_output";
  generation: string;
  text: string;
}

/**
 * Stateful host simulator that implements real ADR 0007 UTF-8 byte-budget
 * pagination and allows content mutations between page requests to test
 * Desktop review pitfalls 5a–5d realistically.
 */
class DynamicDetailHost {
  detailTag: string;
  parts: HostPart[];
  pageByteBudget: number;
  readonly requests: Array<{
    cursor: DetailPageCursor | null;
    ifNoneMatchTag: string | null;
  }> = [];
  private onBeforeServe?: (callIndex: number, host: DynamicDetailHost) => void;

  constructor(options: {
    detailTag: string;
    parts: HostPart[];
    pageByteBudget: number;
    onBeforeServe?: (callIndex: number, host: DynamicDetailHost) => void;
  }) {
    this.detailTag = options.detailTag;
    this.parts = options.parts.map((p) => ({ ...p }));
    this.pageByteBudget = options.pageByteBudget;
    this.onBeforeServe = options.onBeforeServe;
  }

  serve(params: {
    sessionId?: string;
    entryId?: string;
    cursor: DetailPageCursor | null;
    ifNoneMatchTag: string | null;
  }): SessionEntryDetailResult {
    const callIdx = this.requests.length;
    this.requests.push({
      cursor: params.cursor ? { ...params.cursor } : null,
      ifNoneMatchTag: params.ifNoneMatchTag,
    });
    this.onBeforeServe?.(callIdx, this);

    const sessionId = params.sessionId ?? "sess_synth";
    const entryId = params.entryId ?? "entry_synth";

    if (
      params.cursor === null &&
      params.ifNoneMatchTag !== null &&
      params.ifNoneMatchTag === this.detailTag
    ) {
      return {
        sessionId,
        target: { kind: "entry", entryId, traceEntryId: null },
        detailTag: this.detailTag,
        notModified: true,
        resetToStart: false,
        items: [],
        hasMore: false,
        nextCursor: null,
      };
    }

    let resetToStart = false;
    let partIndex = params.cursor?.partIndex ?? 0;
    let byteOffset = params.cursor?.byteOffset ?? 0;

    if (params.cursor !== null) {
      const targetPart = this.parts[partIndex];
      if (!targetPart || targetPart.generation !== params.cursor.partGeneration) {
        resetToStart = true;
        partIndex = 0;
        byteOffset = 0;
      } else {
        const total = utf8ByteLength(targetPart.text);
        if (byteOffset > total) {
          resetToStart = true;
          partIndex = 0;
          byteOffset = 0;
        }
      }
    }

    const items: DetailPageItem[] = [];
    let remainingBudget = this.pageByteBudget;

    while (partIndex < this.parts.length && remainingBudget > 0) {
      const part = this.parts[partIndex];
      const rawBytes = encoder.encode(part.text);
      const totalBytes = rawBytes.length;

      if (byteOffset === totalBytes && totalBytes > 0 && params.cursor !== null) {
        // Already at tail of this part; advance to next part.
        partIndex += 1;
        byteOffset = 0;
        continue;
      }

      const targetEnd = Math.min(totalBytes, byteOffset + remainingBudget);
      let sliceEnd = findUtf8CharBoundaryBefore(rawBytes, targetEnd);
      if (sliceEnd === byteOffset && byteOffset < totalBytes) {
        // Always make forward progress of at least one UTF-8 character.
        sliceEnd = findUtf8CharBoundaryAtOrAfter(rawBytes, byteOffset + 1);
      }

      const chunkText = sliceUtf8ByByteRange(rawBytes, byteOffset, sliceEnd);
      const lengthBytes = sliceEnd - byteOffset;
      const isComplete = sliceEnd === totalBytes;

      items.push(
        this.buildItem(part.kind, partIndex, part.generation, chunkText, {
          offsetBytes: byteOffset,
          lengthBytes,
          totalBytes,
          isComplete,
        }),
      );

      remainingBudget -= Math.max(1, lengthBytes);
      if (isComplete) {
        partIndex += 1;
        byteOffset = 0;
      } else {
        byteOffset = sliceEnd;
      }
    }

    const hasMore = partIndex < this.parts.length;
    const nextCursor: DetailPageCursor | null = hasMore
      ? {
          partIndex,
          partGeneration: this.parts[partIndex].generation,
          byteOffset,
        }
      : null;

    return {
      sessionId,
      target: { kind: "entry", entryId, traceEntryId: null },
      detailTag: this.detailTag,
      notModified: false,
      resetToStart,
      items,
      hasMore,
      nextCursor,
    };
  }

  private buildItem(
    kind: HostPart["kind"],
    partIndex: number,
    partGeneration: string,
    chunkText: string,
    slice: {
      offsetBytes: number;
      lengthBytes: number;
      totalBytes: number;
      isComplete: boolean;
    },
  ): DetailPageItem {
    if (kind === "thought") {
      return {
        kind: "thought",
        partIndex,
        partGeneration,
        replaced: false,
        text: chunkText,
        slice,
      };
    }
    if (kind === "tool_input") {
      return {
        kind: "tool_input",
        partIndex,
        partGeneration,
        replaced: false,
        encoding: "text",
        data: chunkText,
        slice,
      };
    }
    if (kind === "tool_output") {
      return {
        kind: "tool_output",
        partIndex,
        partGeneration,
        replaced: false,
        origin: "raw_output",
        encoding: "text",
        data: chunkText,
        slice,
      };
    }
    return {
      kind: kind as Extract<DetailKind, "shell_stdout" | "shell_stderr">,
      partIndex,
      partGeneration,
      replaced: false,
      data: chunkText,
      slice,
    };
  }
}

describe("Behavior 4: Reverse history pagination & UTF-8 byte-offset prose splitting", () => {
  it("reassembles multi-page reverse history without drops, duplicates, or order drift across multi-byte UTF-8 cuts", () => {
    // Mix ASCII, 3-byte CJK, and 4-byte emoji so JS UTF-16 length !== UTF-8 byte length.
    const longProse =
      "前段分析：星夜猫耳测试🚀✨，中间段落校验 UTF-8 字节偏移量🌍🔥，尾段结论完美收敛！";
    const fullBytes = encoder.encode(longProse);
    expect(fullBytes.length).toBeGreaterThan(longProse.length);

    // Choose raw byte cut targets intentionally landing inside multi-byte sequences
    // and snap to valid UTF-8 codepoint boundaries like acpd does.
    const cut2 = findUtf8CharBoundaryBefore(fullBytes, Math.floor(fullBytes.length * 0.68));
    const cut1 = findUtf8CharBoundaryBefore(fullBytes, Math.floor(fullBytes.length * 0.34));
    expect(cut1).toBeGreaterThan(0);
    expect(cut2).toBeGreaterThan(cut1);
    expect(cut2).toBeLessThan(fullBytes.length);

    const chunkHead = sliceUtf8ByByteRange(fullBytes, 0, cut1);
    const chunkMid = sliceUtf8ByByteRange(fullBytes, cut1, cut2);
    const chunkTail = sliceUtf8ByByteRange(fullBytes, cut2, fullBytes.length);
    expect(chunkHead + chunkMid + chunkTail).toBe(longProse);

    // Snapshot holds the tail slice of seq=2 plus complete entry seq=3.
    const snapshot: RemoteSessionSnapshot = {
      header: { id: "sess_utf8", status: "idle" },
      seq: 3,
      entries: [
        {
          type: "assistant_message",
          id: "e_2",
          seq: 2,
          timestamp: "2026-01-01T00:00:02Z",
          text: chunkTail,
          textSlice: {
            offsetBytes: cut2,
            lengthBytes: fullBytes.length - cut2,
            totalBytes: fullBytes.length,
            isComplete: false,
          },
          isStreaming: false,
        },
        {
          type: "user_prompt",
          id: "e_3",
          seq: 3,
          timestamp: "2026-01-01T00:00:03Z",
          text: "Follow-up prompt",
          textSlice: {
            offsetBytes: 0,
            lengthBytes: utf8ByteLength("Follow-up prompt"),
            totalBytes: utf8ByteLength("Follow-up prompt"),
            isComplete: true,
          },
        },
      ],
      totalEntryCount: 4,
      hasMoreBefore: true,
      nextBeforeCursor: { entrySeq: 2, textEndByte: cut2 },
      pendingApprovalIds: [],
    };

    let state = applySessionSnapshot(undefined, "node_synth", snapshot);
    expect(state.entries.map((e) => e.id)).toEqual(["e_2", "e_3"]);
    expect(state.nextBeforeCursor).toEqual({ entrySeq: 2, textEndByte: cut2 });

    // Page 1 returns middle UTF-8 slice of e_2.
    state = prependRemoteEntriesPage(state, {
      sessionId: "sess_utf8",
      entries: [
        {
          type: "assistant_message",
          id: "e_2",
          seq: 2,
          timestamp: "2026-01-01T00:00:02Z",
          text: chunkMid,
          textSlice: {
            offsetBytes: cut1,
            lengthBytes: cut2 - cut1,
            totalBytes: fullBytes.length,
            isComplete: false,
          },
          isStreaming: false,
        },
      ],
      totalEntryCount: 4,
      hasMoreBefore: true,
      nextBeforeCursor: { entrySeq: 2, textEndByte: cut1 },
    });
    expect(state.entries.map((e) => e.id)).toEqual(["e_2", "e_3"]);
    expect(
      state.entries[0].type === "assistant_message"
        ? state.entries[0].textSlice?.isComplete
        : null,
    ).toBe(false);

    // Page 2 returns head UTF-8 slice of e_2 AND older entries e_0, e_1.
    state = prependRemoteEntriesPage(state, {
      sessionId: "sess_utf8",
      entries: [
        {
          type: "user_prompt",
          id: "e_0",
          seq: 0,
          timestamp: "2026-01-01T00:00:00Z",
          text: "Initial question",
          textSlice: {
            offsetBytes: 0,
            lengthBytes: utf8ByteLength("Initial question"),
            totalBytes: utf8ByteLength("Initial question"),
            isComplete: true,
          },
        },
        {
          type: "thought",
          id: "e_1",
          seq: 1,
          timestamp: "2026-01-01T00:00:01Z",
          startedAt: "2026-01-01T00:00:01Z",
          completedAt: "2026-01-01T00:00:01.5Z",
          durationMs: 500,
          details: [{ kind: "thought", byteSize: 42, count: 1 }],
          detailTag: "tag_thought_1",
        },
        {
          type: "assistant_message",
          id: "e_2",
          seq: 2,
          timestamp: "2026-01-01T00:00:02Z",
          text: chunkHead,
          textSlice: {
            offsetBytes: 0,
            lengthBytes: cut1,
            totalBytes: fullBytes.length,
            isComplete: false,
          },
          isStreaming: false,
        },
      ],
      totalEntryCount: 4,
      hasMoreBefore: false,
      nextBeforeCursor: null,
    });

    expect(state.entries.map((e) => e.id)).toEqual(["e_0", "e_1", "e_2", "e_3"]);
    expect(state.hasMoreBefore).toBe(false);
    expect(state.nextBeforeCursor).toBeNull();
    const reassembled = state.entries[2];
    expect(reassembled.type).toBe("assistant_message");
    if (reassembled.type === "assistant_message") {
      expect(reassembled.text).toBe(longProse);
      expect(reassembled.textSlice).toEqual({
        offsetBytes: 0,
        lengthBytes: fullBytes.length,
        totalBytes: fullBytes.length,
        isComplete: true,
      });
    }
  });
});

describe("Behavior 5: Detail integrity invariants & Desktop review pitfalls 5a–5d", () => {
  it("Pitfall 5a: reloads multi-part entries from start (cursor: null) when an earlier part grows, while single-part entries tail-resume", async () => {
    // 1) Multi-part shell (stdout + stderr): stdout grows after initial load.
    const multiHost = new DynamicDetailHost({
      detailTag: "v1",
      pageByteBudget: 64,
      parts: [
        { kind: "shell_stdout", generation: "g_out", text: "stdout-line-1\n" },
        { kind: "shell_stderr", generation: "g_err", text: "stderr-warn-1\n" },
      ],
    });

    const multiCtrl = new RunningDetailPullController({
      target: { kind: "entry", entryId: "shell_1", traceEntryId: null },
      fetcher: async ({ cursor, ifNoneMatchTag }) =>
        multiHost.serve({ entryId: "shell_1", cursor, ifNoneMatchTag }),
    });

    multiCtrl.expand("v1");
    await flushMicrotasks();

    expect(multiCtrl.snapshot.isIncomplete).toBe(false);
    expect(multiCtrl.snapshot.detailTag).toBe("v1");
    expect(multiCtrl.snapshot.parts.map((p) => p.text)).toEqual([
      "stdout-line-1\n",
      "stderr-warn-1\n",
    ]);
    // Multi-part MUST NOT expose a tail resumeCursor.
    expect(multiCtrl.reassembler.resumeCursor).toBeNull();

    // Earlier part (stdout) grows while stderr stays unchanged!
    multiHost.parts[0].text += "stdout-line-2-appended\n";
    multiHost.detailTag = "v2";
    multiCtrl.onCatalogDetailTagChanged("v2");
    await flushMicrotasks();

    // Refresh request MUST start from cursor: null so stdout growth is never dropped.
    expect(multiHost.requests[multiHost.requests.length - 1]?.cursor).toBeNull();
    expect(multiCtrl.snapshot.isIncomplete).toBe(false);
    expect(multiCtrl.snapshot.detailTag).toBe("v2");
    expect(multiCtrl.snapshot.parts[0].text).toBe(
      "stdout-line-1\nstdout-line-2-appended\n",
    );
    expect(multiCtrl.snapshot.parts[1].text).toBe("stderr-warn-1\n");

    // 2) Single-part entry (thought): tail-resumes from byteOffset.
    const singleHost = new DynamicDetailHost({
      detailTag: "s1",
      pageByteBudget: 64,
      parts: [{ kind: "thought", generation: "g_th", text: "思考第一段🚀" }],
    });
    const singleCtrl = new RunningDetailPullController({
      target: { kind: "entry", entryId: "th_1", traceEntryId: null },
      fetcher: async ({ cursor, ifNoneMatchTag }) =>
        singleHost.serve({ entryId: "th_1", cursor, ifNoneMatchTag }),
    });

    singleCtrl.expand("s1");
    await flushMicrotasks();
    const firstBytes = utf8ByteLength("思考第一段🚀");
    expect(singleCtrl.reassembler.resumeCursor).toEqual({
      partIndex: 0,
      partGeneration: "g_th",
      byteOffset: firstBytes,
    });

    singleHost.parts[0].text += "追加第二段✨";
    singleHost.detailTag = "s2";
    singleCtrl.onCatalogDetailTagChanged("s2");
    await flushMicrotasks();

    expect(singleHost.requests[1]?.cursor).toEqual({
      partIndex: 0,
      partGeneration: "g_th",
      byteOffset: firstBytes,
    });
    expect(singleCtrl.snapshot.isIncomplete).toBe(false);
    expect(singleCtrl.snapshot.parts[0].text).toBe("思考第一段🚀追加第二段✨");
  });

  it("Pitfall 5b: allows monotonic totalBytes growth mid-pagination, but flags shrink, OOB, UTF-8 mismatch, and gaps as incomplete", async () => {
    // Dynamic host appends more bytes to part 0 between page 1 and page 2!
    const growingHost = new DynamicDetailHost({
      detailTag: "grow_1",
      pageByteBudget: 12,
      parts: [{ kind: "shell_stdout", generation: "g1", text: "0123456789abcdefghij" }],
      onBeforeServe: (callIdx, host) => {
        if (callIdx === 1) {
          host.parts[0].text += "KLMNOPQRST";
          host.detailTag = "grow_2";
        }
      },
    });

    const ctrl = new RunningDetailPullController({
      target: { kind: "entry", entryId: "shell_grow", traceEntryId: null },
      fetcher: async ({ cursor, ifNoneMatchTag }) =>
        growingHost.serve({ entryId: "shell_grow", cursor, ifNoneMatchTag }),
    });

    ctrl.expand("grow_1");
    await flushMicrotasks();

    expect(ctrl.snapshot.isIncomplete).toBe(false);
    expect(ctrl.snapshot.parts[0].text).toBe("0123456789abcdefghijKLMNOPQRST");
    expect(ctrl.snapshot.parts[0].assembledBytes).toBe(30);
    expect(ctrl.snapshot.parts[0].totalBytes).toBe(30);

    // Fault 1: totalBytes shrinks mid-stream -> incomplete.
    const shrinkR = new TextSliceReassembler();
    expect(
      shrinkR.addSlice("hello", {
        offsetBytes: 0,
        lengthBytes: 5,
        totalBytes: 20,
        isComplete: false,
      }),
    ).toBe(true);
    expect(
      shrinkR.addSlice("world", {
        offsetBytes: 5,
        lengthBytes: 5,
        totalBytes: 15,
        isComplete: false,
      }),
    ).toBe(false);
    expect(shrinkR.isIncomplete).toBe(true);
    expect(shrinkR.fault).toBe("total_bytes_shrank");

    // Fault 2: slice out of bounds -> incomplete.
    const oobR = new TextSliceReassembler();
    expect(
      oobR.addSlice("hello", {
        offsetBytes: 8,
        lengthBytes: 5,
        totalBytes: 10,
        isComplete: true,
      }),
    ).toBe(false);
    expect(oobR.isIncomplete).toBe(true);
    expect(oobR.fault).toBe("slice_out_of_bounds");

    // Fault 3: UTF-8 byte length mismatch -> incomplete.
    const lenR = new TextSliceReassembler();
    expect(
      lenR.addSlice("你好", {
        offsetBytes: 0,
        lengthBytes: 2, // wrong: JS length instead of 6 UTF-8 bytes
        totalBytes: 6,
        isComplete: false,
      }),
    ).toBe(false);
    expect(lenR.isIncomplete).toBe(true);
    expect(lenR.fault).toBe("utf8_length_mismatch");

    // Fault 4: gap between slices -> incomplete.
    const gapR = new TextSliceReassembler();
    expect(
      gapR.addSlice("abc", {
        offsetBytes: 0,
        lengthBytes: 3,
        totalBytes: 10,
        isComplete: false,
      }),
    ).toBe(true);
    expect(
      gapR.addSlice("xyz", {
        offsetBytes: 5,
        lengthBytes: 3,
        totalBytes: 10,
        isComplete: false,
      }),
    ).toBe(false);
    expect(gapR.isIncomplete).toBe(true);
    expect(gapR.fault).toBe("slice_gap");
  });

  it("Pitfall 5c: detects multi-part cross-page detailTag drift, auto-reloads at most 1 round, and preserves body + incomplete if still drifting", async () => {
    // Scenario 1: Host mutates part 0 & detailTag mid-round 1, then stabilizes on reload round 2.
    const stabilizingHost = new DynamicDetailHost({
      detailTag: "tag_a",
      pageByteBudget: 16,
      parts: [
        { kind: "shell_stdout", generation: "g_out", text: "OUT_1_INITIAL_TEXT" },
        { kind: "shell_stderr", generation: "g_err", text: "ERR_1_INITIAL_TEXT" },
      ],
      onBeforeServe: (callIdx, host) => {
        if (callIdx === 1) {
          // Mutate earlier part mid-pagination!
          host.parts[0].text = "OUT_1_MUTATED_TEXT";
          host.detailTag = "tag_b";
        }
      },
    });

    const ctrl1 = new RunningDetailPullController({
      target: { kind: "entry", entryId: "shell_drift_ok", traceEntryId: null },
      fetcher: async ({ cursor, ifNoneMatchTag }) =>
        stabilizingHost.serve({ entryId: "shell_drift_ok", cursor, ifNoneMatchTag }),
    });

    ctrl1.expand("tag_a");
    await flushMicrotasks();

    // Auto-reloaded 1 round and converged cleanly with the mutated earlier part!
    expect(ctrl1.snapshot.isIncomplete).toBe(false);
    expect(ctrl1.snapshot.hasCrossPageTagMismatch).toBe(false);
    expect(ctrl1.snapshot.detailTag).toBe("tag_b");
    expect(ctrl1.snapshot.parts[0].text).toBe("OUT_1_MUTATED_TEXT");
    expect(ctrl1.snapshot.parts[1].text).toBe("ERR_1_INITIAL_TEXT");

    // Scenario 2: Host keeps changing detailTag on EVERY page -> auto-reloads
    // at most 1 round (2 full rounds total), preserves body, marks incomplete,
    // and NEVER declares complete under the final page's tag!
    let tick = 0;
    const perpetuallyDriftingHost = new DynamicDetailHost({
      detailTag: "drift_0",
      pageByteBudget: 10,
      parts: [
        { kind: "shell_stdout", generation: "g_out", text: "STDOUT_PART_BODY" },
        { kind: "shell_stderr", generation: "g_err", text: "STDERR_PART_BODY" },
      ],
      onBeforeServe: (_callIdx, host) => {
        tick += 1;
        host.detailTag = `drift_${tick}`;
      },
    });

    const ctrl2 = new RunningDetailPullController({
      target: { kind: "entry", entryId: "shell_drift_forever", traceEntryId: null },
      fetcher: async ({ cursor, ifNoneMatchTag }) =>
        perpetuallyDriftingHost.serve({
          entryId: "shell_drift_forever",
          cursor,
          ifNoneMatchTag,
        }),
    });

    ctrl2.expand("drift_0");
    await flushMicrotasks();

    const fullRoundStarts = perpetuallyDriftingHost.requests.filter(
      (r) => r.cursor === null,
    ).length;
    // Initial round + at most 1 auto-reload round = exactly 2 starts.
    expect(fullRoundStarts).toBe(2);
    expect(ctrl2.snapshot.isIncomplete).toBe(true);
    expect(ctrl2.snapshot.hasCrossPageTagMismatch).toBe(true);
    // Must NOT declare the final page's tag as complete.
    expect(ctrl2.snapshot.detailTag).not.toBe(perpetuallyDriftingHost.detailTag);
    // Body is preserved for user inspection rather than wiped blank.
    expect(ctrl2.snapshot.parts.length).toBe(2);
    expect(ctrl2.snapshot.parts[0].text).toBe("STDOUT_PART_BODY");
    expect(ctrl2.snapshot.parts[1].text).toBe("STDERR_PART_BODY");
  });

  it("Pitfall 5d: preserves old body and marks stale/incomplete after disconnect + resync with zero auto-requests until manual Retry", async () => {
    const host = new DynamicDetailHost({
      detailTag: "rev_1",
      pageByteBudget: 128,
      parts: [{ kind: "shell_stdout", generation: "g1", text: "old-cached-output" }],
    });

    const ctrl = new RunningDetailPullController({
      target: { kind: "entry", entryId: "shell_stale", traceEntryId: null },
      fetcher: async ({ cursor, ifNoneMatchTag }) =>
        host.serve({ entryId: "shell_stale", cursor, ifNoneMatchTag }),
    });

    ctrl.expand("rev_1");
    await flushMicrotasks();
    expect(ctrl.snapshot.parts[0].text).toBe("old-cached-output");
    expect(ctrl.snapshot.isIncomplete).toBe(false);
    expect(host.requests).toHaveLength(1);

    // Disconnect and reconnect with a newer detailTag on the host.
    ctrl.onDisconnected();
    host.parts[0].text = "old-cached-output\nnew-post-reconnect-output";
    host.detailTag = "rev_2";
    ctrl.onResyncSnapshot("rev_2");
    await flushMicrotasks();

    // Must NOT auto-resume on reconnect/resync!
    expect(host.requests).toHaveLength(1);
    // Old body preserved, explicitly marked stale & incomplete for Retry UI.
    expect(ctrl.snapshot.isExpanded).toBe(true);
    expect(ctrl.snapshot.isStale).toBe(true);
    expect(ctrl.snapshot.isIncomplete).toBe(true);
    expect(ctrl.snapshot.parts[0].text).toBe("old-cached-output");

    // Further catalog tag updates while disarmed still issue 0 requests.
    host.detailTag = "rev_3";
    ctrl.onCatalogDetailTagChanged("rev_3");
    await flushMicrotasks();
    expect(host.requests).toHaveLength(1);

    // Manual Retry re-arms and loads fresh content cleanly.
    ctrl.retry("rev_3");
    await flushMicrotasks();
    expect(host.requests).toHaveLength(2);
    expect(ctrl.snapshot.isStale).toBe(false);
    expect(ctrl.snapshot.isIncomplete).toBe(false);
    expect(ctrl.snapshot.detailTag).toBe("rev_3");
    expect(ctrl.snapshot.parts[0].text).toBe(
      "old-cached-output\nnew-post-reconnect-output",
    );
  });
});

describe("Behavior 2: Running-card detailTag coalescing & immediate stop", () => {
  it("coalesces multiple in-flight detailTag changes into 1 follow-up and stops immediately on collapse/leave/disconnect", async () => {
    const flights: Array<{
      cursor: DetailPageCursor | null;
      deferred: Deferred<SessionEntryDetailResult>;
    }> = [];

    const ctrl = new RunningDetailPullController({
      target: { kind: "entry", entryId: "shell_live", traceEntryId: null },
      fetcher: ({ cursor }) => {
        const deferred = createDeferred<SessionEntryDetailResult>();
        flights.push({ cursor, deferred });
        return deferred.promise;
      },
    });

    // Initial expand triggers flight #1.
    ctrl.expand("t1");
    expect(flights).toHaveLength(1);

    // Five rapid detailTag updates arrive while flight #1 is still in flight.
    ctrl.onCatalogDetailTagChanged("t2");
    ctrl.onCatalogDetailTagChanged("t3");
    ctrl.onCatalogDetailTagChanged("t4");
    ctrl.onCatalogDetailTagChanged("t5");
    ctrl.onCatalogDetailTagChanged("t6");
    expect(flights).toHaveLength(1);

    // Resolve flight #1 with t1 -> coalesced into exactly 1 follow-up (flight #2).
    flights[0].deferred.resolve({
      sessionId: "sess_synth",
      target: { kind: "entry", entryId: "shell_live", traceEntryId: null },
      detailTag: "t1",
      notModified: false,
      resetToStart: false,
      items: [
        {
          kind: "shell_stdout",
          partIndex: 0,
          partGeneration: "g1",
          replaced: false,
          data: "part1",
          slice: { offsetBytes: 0, lengthBytes: 5, totalBytes: 5, isComplete: true },
        },
      ],
      hasMore: false,
      nextCursor: null,
    });
    await flushMicrotasks();

    expect(flights).toHaveLength(2);
    expect(flights[1].cursor).toEqual({
      partIndex: 0,
      partGeneration: "g1",
      byteOffset: 5,
    });

    // Collapse while flight #2 is in flight -> stops immediately & ignores late response.
    ctrl.collapse();
    expect(ctrl.snapshot.isExpanded).toBe(false);
    expect(ctrl.snapshot.isLoading).toBe(false);

    flights[1].deferred.resolve({
      sessionId: "sess_synth",
      target: { kind: "entry", entryId: "shell_live", traceEntryId: null },
      detailTag: "t6",
      notModified: false,
      resetToStart: false,
      items: [
        {
          kind: "shell_stdout",
          partIndex: 0,
          partGeneration: "g1",
          replaced: false,
          data: "+late",
          slice: { offsetBytes: 5, lengthBytes: 5, totalBytes: 10, isComplete: true },
        },
      ],
      hasMore: false,
      nextCursor: null,
    });
    await flushMicrotasks();

    // Collapsed card ignores late result and ignores new detailTag changes.
    expect(ctrl.snapshot.parts[0].text).toBe("part1");
    ctrl.onCatalogDetailTagChanged("t7");
    await flushMicrotasks();
    expect(flights).toHaveLength(2);

    // Re-expand and test onLeaveSession immediate stop.
    ctrl.expand("t7");
    expect(flights).toHaveLength(3);
    ctrl.onLeaveSession();
    expect(ctrl.snapshot.isExpanded).toBe(false);
    ctrl.onCatalogDetailTagChanged("t8");
    await flushMicrotasks();
    expect(flights).toHaveLength(3);
  });

  it("checks EntryDetailReassembler resetToStart clears stale parts cleanly", () => {
    const r = new EntryDetailReassembler();
    r.applyPage(
      {
        sessionId: "sess_synth",
        target: { kind: "entry", entryId: "e_reset", traceEntryId: null },
        detailTag: "tag_1",
        notModified: false,
        resetToStart: false,
        items: [
          {
            kind: "shell_stdout",
            partIndex: 0,
            partGeneration: "g1",
            replaced: false,
            data: "old-stdout",
            slice: { offsetBytes: 0, lengthBytes: 10, totalBytes: 10, isComplete: true },
          },
          {
            kind: "shell_stderr",
            partIndex: 1,
            partGeneration: "g1",
            replaced: false,
            data: "old-stderr",
            slice: { offsetBytes: 0, lengthBytes: 10, totalBytes: 10, isComplete: true },
          },
        ],
        hasMore: false,
        nextCursor: null,
      },
      { fromStart: true },
    );
    expect(r.parts).toHaveLength(2);

    r.applyPage({
      sessionId: "sess_synth",
      target: { kind: "entry", entryId: "e_reset", traceEntryId: null },
      detailTag: "tag_2",
      notModified: false,
      resetToStart: true,
      items: [
        {
          kind: "shell_stdout",
          partIndex: 0,
          partGeneration: "g2",
          replaced: true,
          data: "fresh",
          slice: { offsetBytes: 0, lengthBytes: 5, totalBytes: 5, isComplete: true },
        },
      ],
      hasMore: false,
      nextCursor: null,
    });
    expect(r.parts).toHaveLength(1);
    expect(r.parts[0].text).toBe("fresh");
    expect(r.isIncomplete).toBe(false);
  });

  it("preserves pendingFollowUp across multi-page pulls without clobbering latestObservedTag (R3)", async () => {
    const flights: Array<{
      cursor: DetailPageCursor | null;
      deferred: Deferred<SessionEntryDetailResult>;
    }> = [];

    const ctrl = new RunningDetailPullController({
      target: { kind: "entry", entryId: "shell_mp", traceEntryId: null },
      fetcher: async ({ cursor }) => {
        const deferred = createDeferred<SessionEntryDetailResult>();
        flights.push({ cursor, deferred });
        return deferred.promise;
      },
    });

    ctrl.expand("live:1");
    expect(flights).toHaveLength(1);

    // A newer detailTag arrives while page 1 of a 2-page response is still in flight.
    ctrl.onCatalogDetailTagChanged("live:3");

    // Page 1 returns hasMore: true with older tag "live:1".
    flights[0].deferred.resolve({
      sessionId: "sess_synth",
      target: { kind: "entry", entryId: "shell_mp", traceEntryId: null },
      detailTag: "live:1",
      notModified: false,
      resetToStart: false,
      items: [
        {
          kind: "shell_stdout",
          partIndex: 0,
          partGeneration: "g1",
          replaced: false,
          data: "chunk1",
          slice: { offsetBytes: 0, lengthBytes: 6, totalBytes: 12, isComplete: false },
        },
      ],
      hasMore: true,
      nextCursor: { partIndex: 0, partGeneration: "g1", byteOffset: 6 },
    });
    await flushMicrotasks();

    // Continuation page 2 is dispatched for live:1.
    expect(flights).toHaveLength(2);
    expect(flights[1].cursor).toEqual({
      partIndex: 0,
      partGeneration: "g1",
      byteOffset: 6,
    });

    // Page 2 finishes live:1; pendingFollowUp for live:3 MUST still fire!
    flights[1].deferred.resolve({
      sessionId: "sess_synth",
      target: { kind: "entry", entryId: "shell_mp", traceEntryId: null },
      detailTag: "live:1",
      notModified: false,
      resetToStart: false,
      items: [
        {
          kind: "shell_stdout",
          partIndex: 0,
          partGeneration: "g1",
          replaced: false,
          data: "chunk2",
          slice: { offsetBytes: 6, lengthBytes: 6, totalBytes: 12, isComplete: true },
        },
      ],
      hasMore: false,
      nextCursor: null,
    });
    await flushMicrotasks();

    expect(flights).toHaveLength(3);
    flights[2].deferred.resolve({
      sessionId: "sess_synth",
      target: { kind: "entry", entryId: "shell_mp", traceEntryId: null },
      detailTag: "live:3",
      notModified: false,
      resetToStart: false,
      items: [
        {
          kind: "shell_stdout",
          partIndex: 0,
          partGeneration: "g1",
          replaced: false,
          data: "chunk3",
          slice: { offsetBytes: 12, lengthBytes: 6, totalBytes: 18, isComplete: true },
        },
      ],
      hasMore: false,
      nextCursor: null,
    });
    await flushMicrotasks();

    expect(ctrl.snapshot.detailTag).toBe("live:3");
    expect(ctrl.snapshot.parts[0].text).toBe("chunk1chunk2chunk3");
    expect(ctrl.snapshot.isIncomplete).toBe(false);
  });

  it("disarms live pull on timeout/error so subsequent detailTag deltas never auto-retry until manual retry (R4)", async () => {
    let calls = 0;
    const ctrl = new RunningDetailPullController({
      target: { kind: "entry", entryId: "shell_to", traceEntryId: null },
      fetcher: async () => {
        calls += 1;
        if (calls === 1) {
          throw Object.assign(new Error("Request timed out"), {
            code: "page_timeout",
          });
        }
        return {
          sessionId: "sess_synth",
          target: { kind: "entry", entryId: "shell_to", traceEntryId: null },
          detailTag: "live:4",
          notModified: false,
          resetToStart: false,
          items: [
            {
              kind: "shell_stdout",
              partIndex: 0,
              partGeneration: "g1",
              replaced: false,
              data: "recovered",
              slice: { offsetBytes: 0, lengthBytes: 9, totalBytes: 9, isComplete: true },
            },
          ],
          hasMore: false,
          nextCursor: null,
        };
      },
    });

    ctrl.expand("live:1");
    await flushMicrotasks();
    expect(calls).toBe(1);
    expect(ctrl.snapshot.isTimedOut).toBe(true);
    expect(ctrl.snapshot.isIncomplete).toBe(true);

    // Subsequent detailTag deltas MUST issue 0 automatic retries while disarmed.
    ctrl.onCatalogDetailTagChanged("live:2");
    ctrl.onCatalogDetailTagChanged("live:3");
    ctrl.onCatalogDetailTagChanged("live:4");
    await flushMicrotasks();
    expect(calls).toBe(1);

    // Manual retry re-arms and succeeds.
    ctrl.retry("live:4");
    await flushMicrotasks();
    expect(calls).toBe(2);
    expect(ctrl.snapshot.isTimedOut).toBe(false);
    expect(ctrl.snapshot.isIncomplete).toBe(false);
    expect(ctrl.snapshot.parts[0].text).toBe("recovered");
  });

  it("applies multi-part inline approval items without synthetic detailTag mismatch when page 2 arrives (R5)", () => {
    const r = new EntryDetailReassembler();
    r.applyInlineApprovalItems({
      items: [
        {
          kind: "tool_input",
          partIndex: 0,
          partGeneration: "g_in",
          replaced: false,
          encoding: "text",
          data: '{"cmd":"deploy"}',
          slice: { offsetBytes: 0, lengthBytes: 16, totalBytes: 16, isComplete: true },
        },
        {
          kind: "diff",
          partIndex: 1,
          partGeneration: "g_diff",
          replaced: false,
          path: "src/app.ts",
          isDeleted: false,
          addedLines: 2,
          removedLines: 0,
          oldText: null,
          newText: "const a = 2;",
          slice: {
            section: "new",
            offsetBytes: 0,
            lengthBytes: 12,
            totalOldBytes: 0,
            totalNewBytes: 24,
            isComplete: false,
          },
        },
      ],
      hasMoreDetail: true,
      nextDetailCursor: { partIndex: 1, partGeneration: "g_diff", byteOffset: 12 },
    });

    r.applyPage({
      sessionId: "sess_synth",
      target: { kind: "approval", approvalId: "appr_1" },
      detailTag: "appr:v1",
      notModified: false,
      resetToStart: false,
      items: [
        {
          kind: "diff",
          partIndex: 1,
          partGeneration: "g_diff",
          replaced: false,
          path: "src/app.ts",
          isDeleted: false,
          addedLines: 2,
          removedLines: 0,
          oldText: null,
          newText: "\nconst b = 3",
          slice: {
            section: "new",
            offsetBytes: 12,
            lengthBytes: 12,
            totalOldBytes: 0,
            totalNewBytes: 24,
            isComplete: true,
          },
        },
      ],
      hasMore: false,
      nextCursor: null,
    });

    expect(r.hasCrossPageTagMismatch).toBe(false);
    expect(r.isIncomplete).toBe(false);
    expect(r.detailTag).toBe("appr:v1");
    expect(r.parts[1]?.diffNewText).toBe("const a = 2;\nconst b = 3");
  });

  it("marks expanded card stale/incomplete when disconnected during initial page-1 fetch (R7#1)", async () => {
    const flight = createDeferred<SessionEntryDetailResult>();
    const ctrl = new RunningDetailPullController({
      target: { kind: "entry", entryId: "th_init_drop", traceEntryId: null },
      fetcher: async () => flight.promise,
    });

    ctrl.expand("tag_1");
    expect(ctrl.snapshot.isExpanded).toBe(true);
    expect(ctrl.snapshot.isLoading).toBe(true);

    // Disconnect before page 1 ever resolves -> must show stale/incomplete + Retry, never blank dead-end.
    ctrl.onDisconnected();
    expect(ctrl.snapshot.isLoading).toBe(false);
    expect(ctrl.snapshot.isStale).toBe(true);
    expect(ctrl.snapshot.isIncomplete).toBe(true);
  });
});

function createMulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Deterministic event-driven barrier driven by `RunningDetailPullController.onUpdated`:
 * resolves the exact moment `ctrl.isLoading` transitions to `false` (zero sleeps,
 * zero fixed-count microtask spin loops).
 */
function createIdleWaiter(): {
  readonly onUpdated: () => void;
  waitForIdle: (ctrl: RunningDetailPullController) => Promise<void>;
} {
  let waiters: Array<() => void> = [];
  return {
    onUpdated: () => {
      const pending = waiters;
      waiters = [];
      for (const resolve of pending) resolve();
    },
    waitForIdle: async (ctrl: RunningDetailPullController) => {
      while (ctrl.isLoading) {
        await new Promise<void>((resolve) => {
          waiters.push(resolve);
        });
      }
    },
  };
}

describe("Adversarial large-buffer & randomized multi-part stress tests", () => {
  it("converges byte-for-byte on large local_shell (100k stdout + 600k stderr) when stdout appends LATE between page 1 and page 2", async () => {
    const initialStdout = "o".repeat(100_000);
    const fullStderr = "e".repeat(600_000);
    let mutated = false;
    const idle = createIdleWaiter();

    const host = new DynamicDetailHost({
      detailTag: "shell:v1",
      pageByteBudget: 200_000,
      parts: [
        { kind: "shell_stdout", generation: "g_out", text: initialStdout },
        { kind: "shell_stderr", generation: "g_err", text: fullStderr },
      ],
      onBeforeServe: (callIndex, h) => {
        // After page 1 has been served and before page 2 is built, append "LATE" to stdout.
        if (callIndex === 1 && !mutated) {
          mutated = true;
          h.parts[0].text += "LATE";
          h.detailTag = "shell:v2";
        }
      },
    });

    const ctrl = new RunningDetailPullController({
      target: { kind: "entry", entryId: "shell_big", traceEntryId: null },
      onUpdated: idle.onUpdated,
      fetcher: async ({ cursor, ifNoneMatchTag }) =>
        host.serve({ entryId: "shell_big", cursor, ifNoneMatchTag }),
    });

    ctrl.expand("shell:v1");
    await idle.waitForIdle(ctrl);

    expect(mutated).toBe(true);
    expect(ctrl.snapshot.isIncomplete).toBe(false);
    expect(ctrl.snapshot.hasCrossPageTagMismatch).toBe(false);
    expect(ctrl.snapshot.detailTag).toBe("shell:v2");
    expect(ctrl.snapshot.parts).toHaveLength(2);
    expect(ctrl.snapshot.parts[0].text).toBe(initialStdout + "LATE");
    expect(ctrl.snapshot.parts[1].text).toBe(fullStderr);
  });

  for (const emitSignal of [false, true]) {
    it(`bounds auto-reload to at most 1 round under per-page stdout growth (signal=${String(emitSignal)}) and converges via all 3 recovery paths`, async () => {
      const makeGrowingScenario = () => {
        let growing = true;
        let version = 1;
        const idle = createIdleWaiter();
        const host = new DynamicDetailHost({
          detailTag: "live:1",
          pageByteBudget: 200_000,
          parts: [
            { kind: "shell_stdout", generation: "g_out", text: "o".repeat(100_000) },
            { kind: "shell_stderr", generation: "g_err", text: "e".repeat(600_000) },
          ],
          onBeforeServe: (callIndex, h) => {
            if (!growing || callIndex === 0) return;
            version += 1;
            h.parts[0].text += `[tick${version}]`;
            h.detailTag = `live:${version}`;
            if (emitSignal) {
              ctrl.onCatalogDetailTagChanged(h.detailTag);
            }
          },
        });

        const ctrl = new RunningDetailPullController({
          target: { kind: "entry", entryId: "shell_grow", traceEntryId: null },
          onUpdated: idle.onUpdated,
          fetcher: async ({ cursor, ifNoneMatchTag }) =>
            host.serve({ entryId: "shell_grow", cursor, ifNoneMatchTag }),
        });

        return {
          host,
          ctrl,
          waitForIdle: () => idle.waitForIdle(ctrl),
          stopGrowth: () => {
            growing = false;
          },
          bumpFinalTag: () => {
            version += 1;
            host.parts[0].text += "[FINAL]";
            host.detailTag = `live:${version}`;
            return host.detailTag;
          },
        };
      };

      // Verify bounded stop + Recovery Path 1: growth stops and a new detailTag arrives.
      {
        const sc = makeGrowingScenario();
        sc.ctrl.expand("live:1");
        await sc.waitForIdle();

        // Initial round (4 pages) + at most 1 auto-reload round (4 pages) = <= 8 requests.
        expect(sc.host.requests.length).toBeLessThanOrEqual(8);
        expect(sc.ctrl.snapshot.isIncomplete).toBe(true);
        expect(sc.ctrl.snapshot.hasCrossPageTagMismatch).toBe(true);
        expect(sc.ctrl.snapshot.parts.length).toBeGreaterThan(0);

        sc.stopGrowth();
        const finalTag = sc.bumpFinalTag();
        sc.ctrl.onCatalogDetailTagChanged(finalTag);
        await sc.waitForIdle();

        expect(sc.ctrl.snapshot.isIncomplete).toBe(false);
        expect(sc.ctrl.snapshot.detailTag).toBe(sc.host.detailTag);
        expect(sc.ctrl.snapshot.parts.map((p) => p.text)).toEqual(
          sc.host.parts.map((p) => p.text),
        );
      }

      // Verify bounded stop + Recovery Path 2: growth stops with NO new tag -> manual retry().
      {
        const sc = makeGrowingScenario();
        sc.ctrl.expand("live:1");
        await sc.waitForIdle();
        expect(sc.ctrl.snapshot.isIncomplete).toBe(true);

        sc.stopGrowth();
        sc.ctrl.retry(sc.host.detailTag);
        await sc.waitForIdle();

        expect(sc.ctrl.snapshot.isIncomplete).toBe(false);
        expect(sc.ctrl.snapshot.detailTag).toBe(sc.host.detailTag);
        expect(sc.ctrl.snapshot.parts.map((p) => p.text)).toEqual(
          sc.host.parts.map((p) => p.text),
        );
      }

      // Verify bounded stop + Recovery Path 3: growth stops -> collapse() then expand().
      {
        const sc = makeGrowingScenario();
        sc.ctrl.expand("live:1");
        await sc.waitForIdle();
        expect(sc.ctrl.snapshot.isIncomplete).toBe(true);

        sc.stopGrowth();
        sc.ctrl.collapse();
        sc.ctrl.expand(sc.host.detailTag);
        await sc.waitForIdle();

        expect(sc.ctrl.snapshot.isIncomplete).toBe(false);
        expect(sc.ctrl.snapshot.detailTag).toBe(sc.host.detailTag);
        expect(sc.ctrl.snapshot.parts.map((p) => p.text)).toEqual(
          sc.host.parts.map((p) => p.text),
        );
      }
    });
  }

  it("holds the byte-for-byte completeness invariant across 20 deterministic random seeds of multi-part mutations and pagination budgets", async () => {
    const alphabet = ["a", "Z", "中", "猫", "🚀", "✨", "\n", "0"];
    const partKinds: HostPart["kind"][] = [
      "shell_stdout",
      "shell_stderr",
      "tool_input",
      "tool_output",
    ];

    for (let seed = 1; seed <= 20; seed += 1) {
      const rand = createMulberry32(seed * 9973 + 17);
      const randText = (len: number) => {
        let out = "";
        for (let i = 0; i < len; i += 1) {
          out += alphabet[Math.floor(rand() * alphabet.length)];
        }
        return out;
      };

      const numParts = 2 + Math.floor(rand() * 3); // 2..4 parts
      const parts: HostPart[] = [];
      for (let i = 0; i < numParts; i += 1) {
        parts.push({
          kind: partKinds[i % partKinds.length],
          generation: `g_${seed}_${i}_0`,
          text: randText(40 + Math.floor(rand() * 180)),
        });
      }

      const pageByteBudget = 32 + Math.floor(rand() * 160);
      const emitSignal = rand() < 0.5;
      let allowMutations = true;
      let mutationBudget = 1 + Math.floor(rand() * 5);
      let tagSeq = 1;
      const idle = createIdleWaiter();

      const host = new DynamicDetailHost({
        detailTag: `s${seed}:v1`,
        pageByteBudget,
        parts,
        onBeforeServe: (callIndex, h) => {
          if (!allowMutations || callIndex === 0 || mutationBudget <= 0) return;
          if (rand() < 0.65) {
            mutationBudget -= 1;
            tagSeq += 1;
            const targetIdx = Math.floor(rand() * h.parts.length);
            if (rand() < 0.25) {
              // Generation replacement on a random part
              h.parts[targetIdx].generation = `g_${seed}_${targetIdx}_${tagSeq}`;
              h.parts[targetIdx].text = randText(30 + Math.floor(rand() * 120));
            } else {
              // Append bytes to a random (often earlier) part
              h.parts[targetIdx].text += randText(10 + Math.floor(rand() * 80));
            }
            h.detailTag = `s${seed}:v${tagSeq}`;
            if (emitSignal) {
              ctrl.onCatalogDetailTagChanged(h.detailTag);
            }
          }
        },
      });

      const ctrl = new RunningDetailPullController({
        target: { kind: "entry", entryId: `rand_${seed}`, traceEntryId: null },
        onUpdated: idle.onUpdated,
        fetcher: async ({ cursor, ifNoneMatchTag }) =>
          host.serve({ entryId: `rand_${seed}`, cursor, ifNoneMatchTag }),
      });

      ctrl.expand(host.detailTag);
      await idle.waitForIdle(ctrl);

      // Core invariant check after turbulent pull:
      // whenever detailTag matches host AND isIncomplete === false, every part MUST match host byte-for-byte.
      if (
        ctrl.snapshot.detailTag === host.detailTag &&
        !ctrl.snapshot.isIncomplete
      ) {
        expect(ctrl.snapshot.parts.map((p) => p.text)).toEqual(
          host.parts.map((p) => p.text),
        );
      }

      // Freeze mutations and converge via retry if incomplete or stale -> MUST match host byte-for-byte.
      allowMutations = false;
      if (
        ctrl.snapshot.isIncomplete ||
        ctrl.snapshot.detailTag !== host.detailTag
      ) {
        ctrl.retry(host.detailTag);
        await idle.waitForIdle(ctrl);
      }

      expect(ctrl.snapshot.isIncomplete).toBe(false);
      expect(ctrl.snapshot.detailTag).toBe(host.detailTag);
      expect(ctrl.snapshot.parts.map((p) => p.text)).toEqual(
        host.parts.map((p) => p.text),
      );
      expect(host.requests.length).toBeLessThan(200);
    }
  });
});
