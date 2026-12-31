/**
 * ADR 0007 UTF-8 byte-slice reassemblers, multi-part EntryDetailReassembler,
 * and RunningDetailPullController.
 *
 * Enforces the four detail-integrity invariants verified across Polyglot clients:
 *   (a) Multi-part entries reload from start (`cursor: null`); only a single
 *       text part may tail-resume.
 *   (b) Monotonic `totalBytes` growth mid-pagination is valid; shrinking,
 *       out-of-bounds, length mismatches, or gaps flag incomplete.
 *   (c) Multi-part cross-page `detailTag` drift never declares complete with
 *       the final page's tag; auto-reloads at most 1 round before preserving
 *       content and marking incomplete.
 *   (d) Reconnect/resync staleness preserves the previously loaded body (or
 *       flags an interrupted initial load) and exposes an explicit incomplete
 *       prompt for manual Retry with zero automatic requests.
 */

import {
  CatalogProtocolError,
  utf8ByteLength,
  validateApprovalRequested,
  validateCatalogDelta,
  validateCatalogEntriesPage,
  validateCatalogEntry,
  validateCatalogPageCursor,
  validateCatalogSnapshot,
  validateDetailPageCursor,
  validateDetailPageItem,
  validateDetailResult,
  validateDiffTextSlice,
  validateTextByteSlice,
} from "../api/catalogProtocol";
import type {
  DetailKind,
  DetailPageCursor,
  DetailPageItem,
  DetailTarget,
  EntryDetailViewSnapshot,
  ImageAssetRef,
  ReassembledDetailPart,
  SessionEntryDetailResult,
  TextByteSlice,
} from "../api/types";

export {
  CatalogProtocolError,
  utf8ByteLength,
  validateApprovalRequested,
  validateCatalogDelta,
  validateCatalogEntriesPage,
  validateCatalogEntry,
  validateCatalogPageCursor,
  validateCatalogSnapshot,
  validateDetailPageCursor,
  validateDetailPageItem,
  validateDetailResult,
  validateDiffTextSlice,
  validateTextByteSlice,
};
export type { EntryDetailViewSnapshot, ReassembledDetailPart };

const utf8Encoder = new TextEncoder();
const utf8Decoder = new TextDecoder("utf-8", { fatal: false });

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

// ---------------------------------------------------------------------------
// UTF-8 Byte-Slice Reassemblers
// ---------------------------------------------------------------------------

/**
 * Forward UTF-8 byte-slice reassembler for detail parts.
 *
 * Enforces pitfall 5b:
 * - Monotonic `totalBytes` growth mid-pagination is VALID.
 * - Shrinking `totalBytes`, out-of-bounds slices, UTF-8 byte length mismatches,
 *   or gaps immediately mark the reassembler invalid (`isIncomplete = true`).
 */
export class TextSliceReassembler {
  private chunks: Uint8Array[] = [];
  private assembledLength = 0;
  private totalBytes = 0;
  private seenAny = false;
  private sawCompleteFlag = false;
  private faultReason: string | null = null;
  private cachedText: string | null = null;

  get assembledByteLength(): number {
    return this.assembledLength;
  }

  get expectedTotalBytes(): number {
    return this.totalBytes;
  }

  get fault(): string | null {
    return this.faultReason;
  }

  get hasContent(): boolean {
    return this.seenAny;
  }

  get isComplete(): boolean {
    if (this.faultReason !== null) return false;
    if (!this.seenAny) return false;
    return (
      this.assembledLength === this.totalBytes &&
      (this.sawCompleteFlag || this.totalBytes === 0)
    );
  }

  get isIncomplete(): boolean {
    return this.faultReason !== null || (this.seenAny && !this.isComplete);
  }

  reset(): void {
    this.chunks = [];
    this.assembledLength = 0;
    this.totalBytes = 0;
    this.seenAny = false;
    this.sawCompleteFlag = false;
    this.faultReason = null;
    this.cachedText = null;
  }

  addSlice(
    text: string,
    slice: TextByteSlice,
    options?: { reset?: boolean },
  ): boolean {
    if (options?.reset) {
      this.reset();
    }

    if (
      slice.offsetBytes < 0 ||
      slice.lengthBytes < 0 ||
      slice.totalBytes < 0
    ) {
      this.faultReason = "negative_slice_bounds";
      return false;
    }

    const encoded = utf8Encoder.encode(text);
    if (encoded.length !== slice.lengthBytes) {
      this.faultReason = "utf8_length_mismatch";
      return false;
    }

    if (slice.offsetBytes + slice.lengthBytes > slice.totalBytes) {
      this.faultReason = "slice_out_of_bounds";
      return false;
    }

    // Pitfall 5b: monotonic growth is valid; shrinking is a protocol violation.
    if (this.seenAny && slice.totalBytes < this.totalBytes) {
      this.faultReason = "total_bytes_shrank";
      return false;
    }

    if (slice.offsetBytes > this.assembledLength) {
      this.faultReason = "slice_gap";
      return false;
    }

    if (slice.offsetBytes < this.assembledLength) {
      // Handle redundant or partially overlapping slice cleanly without duplicating bytes.
      const overlapEnd = slice.offsetBytes + slice.lengthBytes;
      if (overlapEnd <= this.assembledLength) {
        this.totalBytes = Math.max(this.totalBytes, slice.totalBytes);
        this.seenAny = true;
        if (slice.isComplete && this.assembledLength === this.totalBytes) {
          this.sawCompleteFlag = true;
        }
        return this.faultReason === null;
      }
      const skip = this.assembledLength - slice.offsetBytes;
      const tail = encoded.subarray(skip);
      this.chunks.push(tail);
      this.assembledLength += tail.length;
    } else if (encoded.length > 0) {
      this.chunks.push(encoded);
      this.assembledLength += encoded.length;
    }

    this.seenAny = true;
    this.totalBytes = Math.max(this.totalBytes, slice.totalBytes);
    this.sawCompleteFlag =
      slice.isComplete && this.assembledLength === this.totalBytes;
    this.cachedText = null;
    return true;
  }

  get text(): string {
    if (this.cachedText !== null) return this.cachedText;
    if (this.chunks.length === 0) {
      this.cachedText = "";
      return "";
    }
    const merged = new Uint8Array(this.assembledLength);
    let offset = 0;
    for (const chunk of this.chunks) {
      merged.set(chunk, offset);
      offset += chunk.length;
    }
    this.cachedText = utf8Decoder.decode(merged);
    return this.cachedText;
  }
}

/**
 * Arbitrary-order UTF-8 byte-span merger for reverse history pagination of
 * oversized prose entries (`user_prompt`, `assistant_message`, `compaction`,
 * `child_completion`) whose UTF-8 bytes may be split across multiple pages.
 */
export interface ProseSliceBuffer {
  totalBytes: number;
  spans: Array<{ offset: number; bytes: Uint8Array }>;
}

export function mergeProseByteSlice(
  existing: ProseSliceBuffer | undefined,
  text: string,
  slice: TextByteSlice,
): { buffer: ProseSliceBuffer; text: string; isComplete: boolean } {
  const bytes = utf8Encoder.encode(text);
  const totalBytes = Math.max(existing?.totalBytes ?? 0, slice.totalBytes);
  const rawSpans = [...(existing?.spans ?? [])];

  if (bytes.length > 0) {
    rawSpans.push({ offset: slice.offsetBytes, bytes });
  }
  rawSpans.sort((a, b) => a.offset - b.offset);

  // Coalesce adjacent and overlapping spans using exact UTF-8 byte offsets.
  const merged: Array<{ offset: number; bytes: Uint8Array }> = [];
  for (const span of rawSpans) {
    if (merged.length === 0) {
      merged.push(span);
      continue;
    }
    const prev = merged[merged.length - 1];
    const prevEnd = prev.offset + prev.bytes.length;
    const spanEnd = span.offset + span.bytes.length;

    if (span.offset <= prevEnd) {
      if (spanEnd <= prevEnd) {
        continue;
      }
      const suffixOffset = prevEnd - span.offset;
      const suffix = span.bytes.subarray(suffixOffset);
      const combined = new Uint8Array(prev.bytes.length + suffix.length);
      combined.set(prev.bytes, 0);
      combined.set(suffix, prev.bytes.length);
      merged[merged.length - 1] = { offset: prev.offset, bytes: combined };
    } else {
      merged.push(span);
    }
  }

  const isComplete =
    totalBytes === 0 ||
    (merged.length === 1 &&
      merged[0].offset === 0 &&
      merged[0].bytes.length >= totalBytes);

  let decoded: string;
  if (merged.length === 0) {
    decoded = "";
  } else if (merged.length === 1) {
    decoded = utf8Decoder.decode(merged[0].bytes);
  } else {
    decoded = merged.map((s) => utf8Decoder.decode(s.bytes)).join("");
  }

  return {
    buffer: { totalBytes, spans: merged },
    text: decoded,
    isComplete,
  };
}

// ---------------------------------------------------------------------------
// EntryDetailReassembler (Pitfalls 5a, 5b, 5c)
// ---------------------------------------------------------------------------

class MutableDetailPart {
  partIndex: number;
  kind: DetailKind;
  partGeneration: string;
  encoding?: "json" | "text";
  toolOutputOrigin?: "raw_output" | "content_text";
  terminalId?: string;
  terminalCommand?: string | null;
  terminalExitCode?: number | null;
  diffPath?: string;
  diffIsDeleted = false;
  diffAddedLines = 0;
  diffRemovedLines = 0;
  diffHasOldText = false;
  diffTotalOldBytes = 0;
  diffTotalNewBytes = 0;
  imageItem?: ImageAssetRef;
  readonly textReassembler = new TextSliceReassembler();
  readonly diffOldReassembler = new TextSliceReassembler();
  readonly diffNewReassembler = new TextSliceReassembler();

  constructor(partIndex: number, kind: DetailKind, partGeneration: string) {
    this.partIndex = partIndex;
    this.kind = kind;
    this.partGeneration = partGeneration;
  }

  resetForGeneration(partGeneration: string, kind: DetailKind): void {
    this.partGeneration = partGeneration;
    this.kind = kind;
    this.encoding = undefined;
    this.toolOutputOrigin = undefined;
    this.terminalId = undefined;
    this.terminalCommand = undefined;
    this.terminalExitCode = undefined;
    this.diffPath = undefined;
    this.diffIsDeleted = false;
    this.diffAddedLines = 0;
    this.diffRemovedLines = 0;
    this.diffHasOldText = false;
    this.diffTotalOldBytes = 0;
    this.diffTotalNewBytes = 0;
    this.imageItem = undefined;
    this.textReassembler.reset();
    this.diffOldReassembler.reset();
    this.diffNewReassembler.reset();
  }

  get isComplete(): boolean {
    if (this.kind === "image") {
      return this.imageItem !== undefined;
    }
    if (this.kind === "diff") {
      const oldOk =
        this.diffTotalOldBytes === 0 || this.diffOldReassembler.isComplete;
      const newOk =
        this.diffTotalNewBytes === 0 || this.diffNewReassembler.isComplete;
      return (
        this.diffOldReassembler.fault === null &&
        this.diffNewReassembler.fault === null &&
        oldOk &&
        newOk
      );
    }
    return this.textReassembler.isComplete;
  }

  get fault(): string | null {
    if (this.kind === "diff") {
      return this.diffOldReassembler.fault ?? this.diffNewReassembler.fault;
    }
    return this.textReassembler.fault;
  }

  snapshot(): ReassembledDetailPart {
    if (this.kind === "diff") {
      return {
        partIndex: this.partIndex,
        kind: "diff",
        partGeneration: this.partGeneration,
        text: "",
        diffPath: this.diffPath,
        diffIsDeleted: this.diffIsDeleted,
        diffAddedLines: this.diffAddedLines,
        diffRemovedLines: this.diffRemovedLines,
        diffOldText: this.diffHasOldText ? this.diffOldReassembler.text : null,
        diffNewText: this.diffNewReassembler.text,
        assembledBytes:
          this.diffOldReassembler.assembledByteLength +
          this.diffNewReassembler.assembledByteLength,
        totalBytes: this.diffTotalOldBytes + this.diffTotalNewBytes,
        isComplete: this.isComplete,
        fault: this.fault,
      };
    }
    if (this.kind === "image") {
      return {
        partIndex: this.partIndex,
        kind: "image",
        partGeneration: this.partGeneration,
        text: "",
        image: this.imageItem,
        assembledBytes: this.imageItem?.byteSize ?? 0,
        totalBytes: this.imageItem?.byteSize ?? 0,
        isComplete: this.isComplete,
        fault: null,
      };
    }
    return {
      partIndex: this.partIndex,
      kind: this.kind,
      partGeneration: this.partGeneration,
      encoding: this.encoding,
      toolOutputOrigin: this.toolOutputOrigin,
      text: this.textReassembler.text,
      terminalId: this.terminalId,
      terminalCommand: this.terminalCommand,
      terminalExitCode: this.terminalExitCode,
      assembledBytes: this.textReassembler.assembledByteLength,
      totalBytes: this.textReassembler.expectedTotalBytes,
      isComplete: this.isComplete,
      fault: this.fault,
    };
  }
}

export class EntryDetailReassembler {
  private readonly partMap = new Map<number, MutableDetailPart>();
  private currentDetailTag: string | null = null;
  private hasMoreFlag = false;
  private nextPageCursor: DetailPageCursor | null = null;
  private missingCursorFault = false;
  private faultMessageText: string | null = null;
  private roundStartDetailTag: string | null = null;
  private roundTagDrifted = false;
  private crossPageTagMismatch = false;
  private fullReloadSeenParts: Set<number> | null = null;

  get detailTag(): string | null {
    return this.currentDetailTag;
  }

  get hasMore(): boolean {
    return this.hasMoreFlag;
  }

  get nextCursor(): DetailPageCursor | null {
    return this.nextPageCursor;
  }

  get hasCrossPageTagMismatch(): boolean {
    return this.crossPageTagMismatch;
  }

  get faultMessage(): string | null {
    if (this.faultMessageText) return this.faultMessageText;
    for (const part of this.partMap.values()) {
      if (part.fault) return part.fault;
    }
    return null;
  }

  get hasAnyContent(): boolean {
    return this.partMap.size > 0;
  }

  get parts(): ReassembledDetailPart[] {
    return [...this.partMap.values()]
      .sort((a, b) => a.partIndex - b.partIndex)
      .map((p) => p.snapshot());
  }

  get isIncomplete(): boolean {
    if (this.missingCursorFault || this.crossPageTagMismatch) return true;
    if (this.hasMoreFlag) return true;
    for (const part of this.partMap.values()) {
      if (!part.isComplete) return true;
    }
    return false;
  }

  /**
   * Pitfall 5a: Only a single non-image, non-diff text part at index 0 may
   * tail-resume. Multi-part entries (e.g. `stdout` + `stderr` or
   * `tool_input` + `tool_output`) MUST return `null` so refresh reloads from
   * start and never silently drops growth in an earlier part.
   */
  get resumeCursor(): DetailPageCursor | null {
    if (this.isIncomplete || this.partMap.size !== 1) {
      return null;
    }
    const part = this.partMap.get(0);
    if (!part) return null;
    if (part.kind === "image" || part.kind === "diff") {
      return null;
    }
    return {
      partIndex: 0,
      partGeneration: part.partGeneration,
      byteOffset: part.textReassembler.assembledByteLength,
    };
  }

  reset(): void {
    this.partMap.clear();
    this.currentDetailTag = null;
    this.hasMoreFlag = false;
    this.nextPageCursor = null;
    this.missingCursorFault = false;
    this.faultMessageText = null;
    this.roundStartDetailTag = null;
    this.roundTagDrifted = false;
    this.crossPageTagMismatch = false;
    this.fullReloadSeenParts = null;
  }

  applyPage(
    rawPage: SessionEntryDetailResult,
    options?: { fromStart?: boolean; preValidated?: boolean },
  ): void {
    const page = options?.preValidated ? rawPage : validateDetailResult(rawPage);
    if (page.notModified) {
      return;
    }

    const fromStart = options?.fromStart ?? false;
    const startingNewRound =
      fromStart || page.resetToStart || this.roundStartDetailTag === null;

    if (page.resetToStart || fromStart) {
      this.partMap.clear();
      this.fullReloadSeenParts = new Set<number>();
    }

    if (startingNewRound) {
      this.roundStartDetailTag = page.detailTag;
      this.roundTagDrifted = false;
      this.crossPageTagMismatch = false;
    } else if (page.detailTag !== this.roundStartDetailTag) {
      this.roundTagDrifted = true;
    }

    for (const item of page.items) {
      this.fullReloadSeenParts?.add(item.partIndex);
      this.applyItem(item);
    }

    this.hasMoreFlag = page.hasMore;
    this.nextPageCursor = page.nextCursor;

    if (page.hasMore && page.nextCursor === null) {
      this.currentDetailTag = page.detailTag;
      this.missingCursorFault = true;
      this.faultMessageText =
        "Detail page reported hasMore=true with null nextCursor.";
      return;
    }

    this.missingCursorFault = false;
    this.faultMessageText = null;

    if (!page.hasMore) {
      if (this.fullReloadSeenParts !== null) {
        const seen = this.fullReloadSeenParts;
        for (const idx of [...this.partMap.keys()]) {
          if (!seen.has(idx)) {
            this.partMap.delete(idx);
          }
        }
        this.fullReloadSeenParts = null;
      }

      // Pitfall 5c: Multi-part cross-page detailTag drift MUST NOT declare
      // complete under the final page's tag.
      if (this.roundTagDrifted && this.partMap.size > 1) {
        this.crossPageTagMismatch = true;
        this.faultMessageText =
          "Detail tag changed mid-pagination across multiple parts.";
        this.currentDetailTag = this.roundStartDetailTag;
      } else {
        this.currentDetailTag = page.detailTag;
      }
    } else if (startingNewRound) {
      this.currentDetailTag = page.detailTag;
    }
  }

  applyInlineApprovalItems(params: {
    items: DetailPageItem[];
    hasMoreDetail: boolean;
    nextDetailCursor: DetailPageCursor | null;
    preValidated?: boolean;
  }): void {
    this.reset();
    for (const item of params.items) {
      this.applyItem(
        params.preValidated ? item : validateDetailPageItem(item),
      );
    }
    this.hasMoreFlag = params.hasMoreDetail;
    this.nextPageCursor = params.nextDetailCursor;
    if (params.hasMoreDetail && params.nextDetailCursor === null) {
      this.missingCursorFault = true;
      this.faultMessageText =
        "Approval reported hasMoreDetail=true with null nextDetailCursor.";
    }
  }

  private applyItem(item: DetailPageItem): void {
    const existing = this.partMap.get(item.partIndex);
    const part =
      existing ??
      new MutableDetailPart(item.partIndex, item.kind, item.partGeneration);
    this.partMap.set(item.partIndex, part);

    const shouldReset =
      existing !== undefined &&
      (item.replaced ||
        part.partGeneration !== item.partGeneration ||
        part.kind !== item.kind);
    if (shouldReset) {
      part.resetForGeneration(item.partGeneration, item.kind);
    }

    switch (item.kind) {
      case "tool_input":
        part.encoding = item.encoding;
        part.textReassembler.addSlice(item.data, item.slice, {
          reset: item.replaced,
        });
        break;
      case "tool_output":
        part.toolOutputOrigin = item.origin;
        part.encoding = item.encoding;
        part.textReassembler.addSlice(item.data, item.slice, {
          reset: item.replaced,
        });
        break;
      case "terminal":
        part.terminalId = item.terminalId;
        part.terminalCommand = item.command;
        part.terminalExitCode = item.exitCode;
        part.textReassembler.addSlice(item.output, item.slice, {
          reset: item.replaced,
        });
        break;
      case "thought":
        part.textReassembler.addSlice(item.text, item.slice, {
          reset: item.replaced,
        });
        break;
      case "shell_stdout":
      case "shell_stderr":
        part.textReassembler.addSlice(item.data, item.slice, {
          reset: item.replaced,
        });
        break;
      case "diff":
        part.diffPath = item.path;
        part.diffIsDeleted = item.isDeleted;
        part.diffAddedLines = item.addedLines;
        part.diffRemovedLines = item.removedLines;
        part.diffTotalOldBytes = item.slice.totalOldBytes;
        part.diffTotalNewBytes = item.slice.totalNewBytes;
        if (item.oldText !== null) {
          part.diffHasOldText = true;
          if (item.slice.section === "old") {
            part.diffOldReassembler.addSlice(
              item.oldText,
              {
                offsetBytes: item.slice.offsetBytes,
                lengthBytes: item.slice.lengthBytes,
                totalBytes: item.slice.totalOldBytes,
                isComplete:
                  item.slice.offsetBytes + item.slice.lengthBytes ===
                  item.slice.totalOldBytes,
              },
              { reset: item.replaced },
            );
          } else if (
            item.slice.offsetBytes === 0 &&
            !part.diffOldReassembler.hasContent
          ) {
            const oldLen = utf8ByteLength(item.oldText);
            part.diffOldReassembler.addSlice(
              item.oldText,
              {
                offsetBytes: 0,
                lengthBytes: oldLen,
                totalBytes: item.slice.totalOldBytes,
                isComplete: oldLen === item.slice.totalOldBytes,
              },
              { reset: item.replaced },
            );
          }
        }
        if (item.slice.section === "new") {
          part.diffNewReassembler.addSlice(
            item.newText,
            {
              offsetBytes: item.slice.offsetBytes,
              lengthBytes: item.slice.lengthBytes,
              totalBytes: item.slice.totalNewBytes,
              isComplete:
                item.slice.offsetBytes + item.slice.lengthBytes ===
                item.slice.totalNewBytes,
            },
            { reset: item.replaced && item.oldText === null },
          );
        }
        break;
      case "image":
        part.imageItem = item;
        break;
    }
  }
}

// ---------------------------------------------------------------------------
// RunningDetailPullController (Behaviors 1, 2, 5a-5d)
// ---------------------------------------------------------------------------

export type DetailPullReason = "user_open" | "running_refresh" | "user_retry";

export type DetailPageFetcher = (params: {
  target: DetailTarget;
  cursor: DetailPageCursor | null;
  ifNoneMatchTag: string | null;
  reason: DetailPullReason;
  signal: AbortSignal;
}) => Promise<SessionEntryDetailResult>;

export class RunningDetailPullController {
  readonly target: DetailTarget;
  readonly reassembler: EntryDetailReassembler;
  private readonly fetcher: DetailPageFetcher;
  private readonly onUpdated?: () => void;

  private expanded = false;
  private livePullArmed = false;
  private inFlight = false;
  private pendingFollowUp = false;
  private latestObservedTag: string | null = null;
  private lastErrorMessage: string | null = null;
  private lastErrorTimedOut = false;
  private staleAfterResync = false;
  private epoch = 0;
  private mismatchReloadRemaining = 0;
  private activeAbortController: AbortController | null = null;

  constructor(options: {
    target: DetailTarget;
    reassembler?: EntryDetailReassembler;
    fetcher: DetailPageFetcher;
    onUpdated?: () => void;
  }) {
    this.target = options.target;
    this.reassembler = options.reassembler ?? new EntryDetailReassembler();
    this.fetcher = options.fetcher;
    this.onUpdated = options.onUpdated;
  }

  get isExpanded(): boolean {
    return this.expanded;
  }

  get isLoading(): boolean {
    return this.inFlight;
  }

  get isStale(): boolean {
    if (this.staleAfterResync) return true;
    if (
      !this.inFlight &&
      this.reassembler.detailTag !== null &&
      this.latestObservedTag !== null &&
      this.reassembler.detailTag !== this.latestObservedTag
    ) {
      return true;
    }
    return false;
  }

  get snapshot(): EntryDetailViewSnapshot {
    const stale = this.isStale;
    return {
      isExpanded: this.expanded,
      isLoading: this.inFlight,
      parts: this.reassembler.parts,
      detailTag: this.reassembler.detailTag,
      hasMore: this.reassembler.hasMore,
      isIncomplete:
        this.reassembler.isIncomplete || stale || this.lastErrorMessage !== null,
      isStale: stale,
      hasCrossPageTagMismatch: this.reassembler.hasCrossPageTagMismatch,
      error: this.lastErrorMessage,
      isTimedOut: this.lastErrorTimedOut,
    };
  }

  /**
   * Expand the card and start an on-demand fetch (`priority = 2`).
   * If already cached and complete with a matching `detailTag`, skips
   * redundant network work.
   */
  expand(currentDetailTag?: string | null): void {
    if (currentDetailTag) {
      this.latestObservedTag = currentDetailTag;
    }
    this.expanded = true;
    this.livePullArmed = true;
    this.lastErrorMessage = null;
    this.lastErrorTimedOut = false;

    const alreadyFresh =
      this.reassembler.detailTag !== null &&
      !this.reassembler.isIncomplete &&
      !this.staleAfterResync &&
      (this.latestObservedTag === null ||
        this.reassembler.detailTag === this.latestObservedTag);

    if (alreadyFresh) {
      this.onUpdated?.();
      return;
    }

    this.staleAfterResync = false;
    if (!this.inFlight) {
      this.mismatchReloadRemaining = 1;
      void this.startPull("user_open", false);
    } else {
      this.pendingFollowUp = true;
    }
  }

  /**
   * Collapse the card and immediately stop all active/queued pulls.
   */
  collapse(): void {
    const changed = this.expanded || this.inFlight || this.livePullArmed;
    this.expanded = false;
    this.livePullArmed = false;
    this.pendingFollowUp = false;
    this.mismatchReloadRemaining = 0;
    this.epoch += 1;
    this.inFlight = false;
    this.abortActivePull("detail_collapsed");
    if (changed) {
      this.onUpdated?.();
    }
  }

  /**
   * Stop pulling on leaving the session view.
   */
  onLeaveSession(): void {
    this.collapse();
  }

  /**
   * Stop pulling on WebSocket disconnect.
   * Preserves `expanded` and cached body so reconnect/resync can surface
   * Pitfall 5d stale/incomplete state without auto-resuming pulls (Behavior 2).
   * If an initial load was interrupted before any content arrived, marks
   * `staleAfterResync` so the UI offers an explicit incomplete/Retry prompt.
   */
  onDisconnected(): void {
    const interruptedInitialLoad =
      this.expanded && (this.inFlight || !this.reassembler.hasAnyContent);
    const changed =
      this.inFlight ||
      this.livePullArmed ||
      this.pendingFollowUp ||
      (interruptedInitialLoad && !this.staleAfterResync);
    this.livePullArmed = false;
    this.pendingFollowUp = false;
    this.mismatchReloadRemaining = 0;
    this.epoch += 1;
    this.inFlight = false;
    this.abortActivePull("disconnected");
    if (interruptedInitialLoad) {
      this.staleAfterResync = true;
    }
    if (changed) {
      this.onUpdated?.();
    }
  }

  /**
   * Pitfall 5d: Called when a resync or reconnect snapshot arrives.
   * Never auto-resumes pulling. If the card is expanded and either its cached
   * body no longer matches the host's `detailTag` or no content was loaded yet,
   * preserves any existing body and marks `staleAfterResync = true` so the UI
   * displays an explicit incomplete/Retry prompt with 0 automatic requests.
   */
  onResyncSnapshot(nextDetailTag: string | null): void {
    if (nextDetailTag) {
      this.latestObservedTag = nextDetailTag;
    }
    // Never auto-resume after resync/reconnect; stop any lingering in-flight pull.
    this.livePullArmed = false;
    this.pendingFollowUp = false;
    this.mismatchReloadRemaining = 0;
    this.epoch += 1;
    this.inFlight = false;
    this.abortActivePull("resync_snapshot");

    if (
      this.expanded &&
      (!this.reassembler.hasAnyContent ||
        (nextDetailTag !== null && this.reassembler.detailTag !== nextDetailTag))
    ) {
      this.staleAfterResync = true;
    }
    this.onUpdated?.();
  }

  /**
   * Called when a live `session.delta` updates this entry's `detailTag`.
   * - Collapsed or disarmed (after disconnect/resync/error/timeout): 0 requests.
   * - In-flight: coalesces any number of tag updates into at most 1 follow-up.
   */
  onCatalogDetailTagChanged(nextDetailTag: string): void {
    if (!nextDetailTag || nextDetailTag === this.latestObservedTag) return;
    this.latestObservedTag = nextDetailTag;

    if (!this.expanded) return;

    if (!this.livePullArmed) {
      if (
        this.reassembler.hasAnyContent &&
        this.reassembler.detailTag !== nextDetailTag
      ) {
        this.staleAfterResync = true;
        this.onUpdated?.();
      }
      return;
    }

    if (
      this.reassembler.detailTag === nextDetailTag &&
      !this.reassembler.isIncomplete
    ) {
      return;
    }

    if (this.inFlight) {
      this.pendingFollowUp = true;
      return;
    }

    this.lastErrorMessage = null;
    this.lastErrorTimedOut = false;
    this.staleAfterResync = false;
    this.mismatchReloadRemaining = 1;
    void this.startPull("running_refresh", false);
  }

  /**
   * Manual user retry after timeout, error, cross-page mismatch, or resync
   * staleness. Never triggered automatically on timeout.
   */
  retry(currentDetailTag?: string | null): void {
    if (currentDetailTag) {
      this.latestObservedTag = currentDetailTag;
    }
    this.expanded = true;
    this.livePullArmed = true;
    this.lastErrorMessage = null;
    this.lastErrorTimedOut = false;
    this.staleAfterResync = false;
    if (!this.inFlight) {
      this.mismatchReloadRemaining = 1;
      void this.startPull("user_retry", false);
    }
  }

  private computePullParams(): {
    cursor: DetailPageCursor | null;
    ifNoneMatchTag: string | null;
  } {
    const hasCachedComplete =
      this.reassembler.detailTag !== null && !this.reassembler.isIncomplete;
    const cursor = this.reassembler.hasMore
      ? this.reassembler.nextCursor
      : hasCachedComplete &&
          this.latestObservedTag !== null &&
          this.reassembler.detailTag !== this.latestObservedTag
        ? this.reassembler.resumeCursor
        : null;
    const ifNoneMatchTag =
      cursor === null && hasCachedComplete ? this.reassembler.detailTag : null;
    return { cursor, ifNoneMatchTag };
  }

  private resolveContinuation(
    reason: DetailPullReason,
  ): { nextReason: DetailPullReason; isContinuationPage: boolean } | null {
    if (!this.expanded || this.lastErrorMessage !== null) {
      return null;
    }
    if (this.reassembler.hasMore && this.reassembler.nextCursor !== null) {
      // Preserve pendingFollowUp across intermediate pages so tag updates that
      // arrive mid-pull still coalesce into 1 follow-up once this round finishes.
      return { nextReason: reason, isContinuationPage: true };
    }
    if (
      this.reassembler.hasCrossPageTagMismatch &&
      this.mismatchReloadRemaining > 0
    ) {
      this.mismatchReloadRemaining -= 1;
      this.pendingFollowUp = false;
      return { nextReason: "running_refresh", isContinuationPage: false };
    }
    if (
      !this.reassembler.hasCrossPageTagMismatch &&
      this.pendingFollowUp &&
      this.livePullArmed &&
      (this.latestObservedTag === null ||
        this.reassembler.detailTag !== this.latestObservedTag)
    ) {
      this.pendingFollowUp = false;
      return { nextReason: "running_refresh", isContinuationPage: false };
    }
    return null;
  }

  private abortActivePull(reason: string): void {
    const ctrl = this.activeAbortController;
    this.activeAbortController = null;
    if (ctrl && !ctrl.signal.aborted) {
      ctrl.abort(reason);
    }
  }

  private async startPull(
    reason: DetailPullReason,
    isContinuationPage: boolean,
  ): Promise<void> {
    if (!this.expanded || this.inFlight) return;
    const runEpoch = this.epoch;
    this.inFlight = true;
    if (!isContinuationPage) {
      this.pendingFollowUp = false;
    }
    const abortController = new AbortController();
    this.activeAbortController = abortController;
    this.onUpdated?.();

    try {
      const { cursor, ifNoneMatchTag } = this.computePullParams();
      const result = await this.fetcher({
        target: this.target,
        cursor,
        ifNoneMatchTag,
        reason,
        signal: abortController.signal,
      });

      if (runEpoch !== this.epoch || !this.expanded) return;

      this.reassembler.applyPage(result, { fromStart: cursor === null });
      if (
        !this.pendingFollowUp &&
        !this.reassembler.hasMore &&
        !this.reassembler.hasCrossPageTagMismatch &&
        this.reassembler.detailTag !== null
      ) {
        this.latestObservedTag = this.reassembler.detailTag;
      }
      this.lastErrorMessage = null;
      this.lastErrorTimedOut = false;
      this.staleAfterResync = false;
    } catch (err) {
      if (runEpoch !== this.epoch || !this.expanded) return;
      this.lastErrorMessage = err instanceof Error ? err.message : String(err);
      this.lastErrorTimedOut = isRecord(err) && err.code === "page_timeout";
      // Disarm live pulling on timeout or error: never auto-retry on subsequent
      // detailTag deltas until the user explicitly triggers Retry.
      this.livePullArmed = false;
      this.pendingFollowUp = false;
    } finally {
      if (this.activeAbortController === abortController) {
        this.activeAbortController = null;
      }
      if (runEpoch === this.epoch) {
        const continuation = this.resolveContinuation(reason);
        this.inFlight = false;
        if (continuation !== null) {
          void this.startPull(
            continuation.nextReason,
            continuation.isContinuationPage,
          );
        } else {
          this.onUpdated?.();
        }
      }
    }
  }
}
