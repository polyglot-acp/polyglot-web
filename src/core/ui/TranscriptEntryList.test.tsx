import { fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type {
  EntryDetailController,
  EntryDetailViewSnapshot,
  ReassembledDetailPart,
  ThoughtEntry,
  ToolCallEntry,
  TranscriptEntry,
} from "../api/types";
import { MESSAGES } from "../i18n/messages";
import { TranscriptEntryList } from "./TranscriptEntryList";
import {
  buildDiffHunkPreview,
  computeToolDiffStats,
  formatToolTitle,
  groupTranscriptBlocks,
  measureVirtualElement,
  toDisplayRelativePath,
} from "./transcriptBlocks";

function makeToolCall(
  id: string,
  overrides: Partial<ToolCallEntry> = {},
): ToolCallEntry {
  return {
    type: "tool_call",
    id,
    seq: 1,
    timestamp: "2026-12-14T00:00:01Z",
    toolCallId: `call_${id}`,
    title: `File polyglot-web/src/file-${id}.ts`,
    kind: "read",
    status: "completed",
    durationMs: 12,
    changedFiles: [],
    details: [{ kind: "tool_output", byteSize: 32, count: 1 }],
    detailTag: `done:${id}`,
    ...overrides,
  };
}

function makeDetailPart(
  partIndex: number,
  kind: ReassembledDetailPart["kind"],
  text: string,
): ReassembledDetailPart {
  return {
    partIndex,
    kind,
    partGeneration: `gen_${partIndex}`,
    text,
    assembledBytes: text.length,
    totalBytes: text.length,
    isComplete: true,
    fault: null,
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
    timestamp: "2026-12-14T00:00:00Z",
    startedAt: "2026-12-14T00:00:00Z",
    completedAt: "2026-12-14T00:00:04Z",
    durationMs: 4000,
    details: [{ kind: "thought", byteSize: 32, count: 1 }],
    detailTag: `done:${id}`,
    ...overrides,
  };
}

function createMockDetailController(
  byEntryId: Record<string, ReassembledDetailPart[]>,
): EntryDetailController & { expandedCalls: string[] } {
  const expandedKeys = new Set<string>();
  const expandedCalls: string[] = [];
  const keyOf = (entryId: string, traceEntryId?: string | null) =>
    traceEntryId ? `${entryId}#${traceEntryId}` : entryId;
  return {
    expandedCalls,
    getEntryDetailState(entryId, traceEntryId): EntryDetailViewSnapshot | null {
      const key = keyOf(entryId, traceEntryId);
      if (!expandedKeys.has(key)) return null;
      const parts = byEntryId[key] ?? byEntryId[traceEntryId ?? entryId] ?? [];
      return {
        isExpanded: true,
        isLoading: false,
        hasMore: false,
        isIncomplete: false,
        isStale: false,
        isTimedOut: false,
        hasCrossPageTagMismatch: false,
        detailTag: `done:${key}`,
        error: null,
        parts,
      };
    },
    expandEntryDetail(entryId, _detailTag, traceEntryId) {
      const key = keyOf(entryId, traceEntryId);
      expandedKeys.add(key);
      expandedCalls.push(key);
    },
    collapseEntryDetail(entryId, traceEntryId) {
      expandedKeys.delete(keyOf(entryId, traceEntryId));
    },
    retryEntryDetail(entryId, _detailTag, traceEntryId) {
      expandedKeys.add(keyOf(entryId, traceEntryId));
    },
  };
}

function parseTranslateY(el: HTMLElement): number {
  const match = el.style.transform.match(/translateY\(([-\d.]+)px\)/);
  return match ? Number(match[1]) : Number.NaN;
}

describe("transcriptBlocks helpers", () => {
  it("groups consecutive thought and tool_call entries into unified borderless traces", () => {
    const entries: TranscriptEntry[] = [
      { type: "user_prompt", id: "u1", text: "Check files" },
      makeThought("th1", {
        startedAt: "2026-12-14T00:00:00Z",
        completedAt: "2026-12-14T00:00:04Z",
        durationMs: 4000,
      }),
      makeToolCall("t1"),
      makeToolCall("t2"),
      makeThought("th2", {
        startedAt: "2026-12-14T00:00:05Z",
        completedAt: "2026-12-14T00:00:07Z",
        durationMs: 2000,
      }),
      makeToolCall("t3"),
      { type: "assistant_message", id: "a1", text: "Done!" },
    ];

    const blocks = groupTranscriptBlocks(entries);
    expect(blocks).toHaveLength(3);
    expect(blocks[0]).toMatchObject({ kind: "entry", key: "u1" });
    expect(blocks[1]).toMatchObject({ kind: "trace", key: "trace:th1" });
    expect(blocks[2]).toMatchObject({ kind: "entry", key: "a1" });

    if (blocks[1].kind === "trace") {
      expect(blocks[1].items).toHaveLength(4);
      expect(blocks[1].items[0].kind).toBe("thought");
      expect(blocks[1].items[1].kind).toBe("tool_run");
      if (blocks[1].items[1].kind === "tool_run") {
        expect(blocks[1].items[1].entries.map((e) => e.id)).toEqual(["t1", "t2"]);
      }
      expect(blocks[1].items[2].kind).toBe("thought");
      expect(blocks[1].items[3].kind).toBe("tool_run");
    }
  });

  it("deduplicates duplicate block keys defensively", () => {
    const entries: TranscriptEntry[] = [
      { type: "assistant_message", id: "dup", text: "first" },
      { type: "assistant_message", id: "dup", text: "second" },
    ];
    const blocks = groupTranscriptBlocks(entries);
    expect(blocks.map((b) => b.key)).toEqual(["dup", "dup#2"]);
  });

  it("strips matching workspace prefixes and redundant read File prefixes", () => {
    expect(
      toDisplayRelativePath(
        "/Users/dev/proj/polyglot-web/src/App.tsx",
        "/Users/dev/proj",
      ),
    ).toBe("polyglot-web/src/App.tsx");

    expect(
      toDisplayRelativePath(
        "C:\\Users\\dev\\proj\\src\\App.tsx",
        "c:/Users/dev/proj/",
      ),
    ).toBe("src/App.tsx");

    expect(
      formatToolTitle(
        makeToolCall("r1", {
          title: "File /Users/dev/proj/polyglot-web/src/core/c2c/useC2CRemote.ts",
          kind: "read",
        }),
        "/Users/dev/proj",
      ),
    ).toBe("polyglot-web/src/core/c2c/useC2CRemote.ts");

    expect(
      formatToolTitle(
        makeToolCall("r2", { title: "Read src/api/hubSocket.ts", kind: "read" }),
        "/Users/dev/proj",
      ),
    ).toBe("Read src/api/hubSocket.ts");
  });

  it("computes trimmed diff hunk stats without counting unchanged lines", () => {
    const oldText = ["line1", "line2", "line3", "old4", "line5", "line6"].join("\n");
    const newText = ["line1", "line2", "line3", "new4a", "new4b", "line5", "line6"].join("\n");

    const hunk = buildDiffHunkPreview(oldText, newText, 20, 1);
    expect(hunk.added).toBe(2);
    expect(hunk.removed).toBe(1);
    expect(hunk.lines).toEqual([
      { kind: "context", text: "line3" },
      { kind: "del", text: "old4" },
      { kind: "add", text: "new4a" },
      { kind: "add", text: "new4b" },
      { kind: "context", text: "line5" },
    ]);

    const stats = computeToolDiffStats(
      makeToolCall("d1", {
        kind: "edit",
        changedFiles: [
          { path: "a.ts", addedLines: 2, removedLines: 1, isDeleted: false },
        ],
      }),
    );
    expect(stats).toEqual({ added: 2, removed: 1 });
  });

  it("measures live DOM height and rounds up sub-pixel values", () => {
    const el = document.createElement("div");
    vi.spyOn(el, "getBoundingClientRect").mockReturnValue({
      height: 142.3,
      width: 600,
      top: 0,
      left: 0,
      right: 600,
      bottom: 142.3,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });
    expect(measureVirtualElement(el)).toBe(143);

    const fakeRoEntry = {
      borderBoxSize: [{ blockSize: 215.2, inlineSize: 600 }],
    } as unknown as ResizeObserverEntry;
    expect(measureVirtualElement(el, fakeRoEntry)).toBe(216);
  });
});

describe("TranscriptEntryList redesigned trace & tool rail", () => {
  it("renders 1–4 tool calls as quiet single-line rows that expand on click and support direct file preview", () => {
    const onOpenFile = vi.fn();
    const detailController = createMockDetailController({
      th_1: [makeDetailPart(0, "thought", "Checking the c2c hook")],
      "1": [makeDetailPart(0, "tool_output", "export function useC2CRemote() {}")],
      "2": [makeDetailPart(0, "tool_output", "func handleSnapshot() {}")],
    });
    const entries: TranscriptEntry[] = [
      makeThought("th_1", {
        startedAt: "2026-12-14T00:00:00.000Z",
        completedAt: "2026-12-14T00:00:08.300Z",
        durationMs: 8300,
        modelLabel: "Gemini 4 Neon",
      }),
      makeToolCall("1", {
        title: "File polyglot-web/src/core/c2c/useC2CRemote.ts",
      }),
      makeToolCall("2", {
        title: "Inspect hub.go",
        changedFiles: [
          { path: "internal/hub/hub.go", addedLines: 4, removedLines: 1, isDeleted: false },
        ],
      }),
    ];

    render(
      <TranscriptEntryList
        entries={entries}
        workspacePath="/Users/dev/workspace"
        messages={MESSAGES.zh}
        detailController={detailController}
        onOpenFile={onOpenFile}
      />,
    );

    // Zero detail requests before user expands anything
    expect(detailController.expandedCalls).toHaveLength(0);

    // Completed thought starts collapsed as a borderless single line
    expect(screen.getByText("思考过程")).toBeInTheDocument();
    expect(screen.getByText("8.3s")).toBeInTheDocument();
    expect(screen.queryByText("Checking the c2c hook")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /思考过程/ }));
    expect(screen.getByText("Checking the c2c hook")).toBeInTheDocument();

    // Completed tool calls omit noisy "completed" pills and start collapsed
    expect(screen.queryByText("completed")).not.toBeInTheDocument();
    expect(screen.getByText("polyglot-web/src/core/c2c/useC2CRemote.ts")).toBeInTheDocument();
    expect(screen.queryByText("export function useC2CRemote() {}")).not.toBeInTheDocument();

    // Quick-open button works directly without expanding the row
    fireEvent.click(screen.getByRole("button", { name: /internal\/hub\/hub\.go/ }));
    expect(onOpenFile).toHaveBeenCalledWith("internal/hub/hub.go");
    expect(screen.queryByText("func handleSnapshot() {}")).not.toBeInTheDocument();

    // Clicking the compact row expands its thread-rail details
    fireEvent.click(
      screen.getByRole("button", {
        expanded: false,
        name: /polyglot-web\/src\/core\/c2c\/useC2CRemote\.ts/,
      }),
    );
    expect(screen.getByText("export function useC2CRemote() {}")).toBeInTheDocument();

    // Collapsing again hides the thread-rail body
    fireEvent.click(
      screen.getByRole("button", {
        expanded: true,
        name: /polyglot-web\/src\/core\/c2c\/useC2CRemote\.ts/,
      }),
    );
    expect(screen.queryByText("export function useC2CRemote() {}")).not.toBeInTheDocument();
  });

  it("auto-folds 5+ consecutive completed tool calls into a summary line and keeps running/failed runs open", () => {
    const detailController = createMockDetailController({
      f5: [makeDetailPart(0, "tool_output", "FAIL: assertion failed")],
    });
    const completedRun: TranscriptEntry[] = [
      makeToolCall("c1", { kind: "read" }),
      makeToolCall("c2", { kind: "read" }),
      makeToolCall("c3", { kind: "read" }),
      makeToolCall("c4", { kind: "search", title: "Search hub.go" }),
      makeToolCall("c5", { kind: "edit", title: "Edit App.tsx" }),
    ];

    const { rerender } = render(
      <TranscriptEntryList
        entries={completedRun}
        workspacePath="/Users/dev/workspace"
        messages={MESSAGES.zh}
        detailController={detailController}
      />,
    );

    // Collapsed into one quiet summary line
    const summaryBtn = screen.getByRole("button", { name: /5 步工具调用/ });
    expect(summaryBtn).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByText("3 read · 1 search · 1 edit")).toBeInTheDocument();
    expect(screen.queryByText("Search hub.go")).not.toBeInTheDocument();

    // Clicking expands the compact single-line rail
    fireEvent.click(summaryBtn);
    expect(summaryBtn).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("Search hub.go")).toBeInTheDocument();

    // A run with a failed call shows the failed row in the rail without auto-fetching details until clicked
    const failedRun: TranscriptEntry[] = [
      makeToolCall("f1", { kind: "read" }),
      makeToolCall("f2", { kind: "read" }),
      makeToolCall("f3", { kind: "read" }),
      makeToolCall("f4", { kind: "read" }),
      makeToolCall("f5", {
        kind: "execute",
        title: "npm test",
        status: "failed",
      }),
    ];

    rerender(
      <TranscriptEntryList
        entries={failedRun}
        workspacePath="/Users/dev/workspace"
        messages={MESSAGES.zh}
        detailController={detailController}
      />,
    );

    expect(screen.getByText("npm test")).toBeInTheDocument();
    expect(screen.queryByText("FAIL: assertion failed")).not.toBeInTheDocument();
    expect(detailController.expandedCalls).toHaveLength(0);

    fireEvent.click(screen.getByRole("button", { name: /npm test/ }));
    expect(screen.getByText("FAIL: assertion failed")).toBeInTheDocument();
  });

  it("treats stale in_progress tool calls as settled when sessionSettled is true", () => {
    const staleRun: TranscriptEntry[] = [
      makeToolCall("s1", { kind: "execute", status: "in_progress", title: "hostname" }),
      makeToolCall("s2", { kind: "read", status: "completed" }),
      makeToolCall("s3", { kind: "execute", status: "in_progress", title: "cat config" }),
      makeToolCall("s4", { kind: "read", status: "completed" }),
      makeToolCall("s5", { kind: "execute", status: "in_progress", title: "ls logs" }),
    ];

    render(
      <TranscriptEntryList
        entries={staleRun}
        sessionSettled
        workspacePath="/Users/dev/workspace"
        messages={MESSAGES.zh}
      />,
    );

    // Should auto-fold calmly and not display noisy "运行中" badges on a settled session
    const summaryBtn = screen.getByRole("button", { name: /5 步工具调用/ });
    expect(summaryBtn).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText("运行中")).not.toBeInTheDocument();
  });
});

describe("TranscriptEntryList virtualizer layout & overlap regression", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  function mockHeightByTextContent(heightMap: Record<string, number>) {
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (
      this: HTMLElement,
    ) {
      let height = 40;
      if (this.classList.contains("test-scroll-viewport")) {
        height = 1400;
      } else if (this.hasAttribute("data-index")) {
        const txt = this.textContent ?? "";
        for (const [needle, h] of Object.entries(heightMap)) {
          if (txt.includes(needle)) {
            height = h;
            break;
          }
        }
      }
      return {
        height,
        width: 780,
        top: 0,
        left: 0,
        right: 780,
        bottom: height,
        x: 0,
        y: 0,
        toJSON: () => ({}),
      };
    });
  }

  it("prevents overlapping cards across sliding-window index shifts and prepended older entries", () => {
    mockHeightByTextContent({
      "OLD_LEAD": 60,
      "TALL_ASSISTANT_REPLY": 620,
      "FOLLOWUP_USER_PROMPT": 72,
      "NEW_TAIL_REPLY": 90,
      "OLDER_PREPEND": 84,
    });

    const scrollEl = document.createElement("div");
    scrollEl.className = "test-scroll-viewport";
    Object.defineProperty(scrollEl, "clientHeight", { value: 1400, configurable: true });
    Object.defineProperty(scrollEl, "offsetHeight", { value: 1400, configurable: true });
    const scrollRef = { current: scrollEl };

    const initialEntries: TranscriptEntry[] = [
      { type: "user_prompt", id: "e0", text: "OLD_LEAD" },
      { type: "assistant_message", id: "e1", text: "TALL_ASSISTANT_REPLY" },
      { type: "user_prompt", id: "e2", text: "FOLLOWUP_USER_PROMPT" },
    ];

    const { rerender, container } = render(
      <TranscriptEntryList
        sessionKey="node1:sess1"
        entries={initialEntries}
        messages={MESSAGES.zh}
        scrollElementRef={scrollRef}
        forceVirtualize
      />,
    );

    const findRow = (needle: string) => {
      const rows = Array.from(container.querySelectorAll<HTMLElement>("[data-index]"));
      const hit = rows.find((r) => (r.textContent ?? "").includes(needle));
      if (!hit) throw new Error(`Virtual row containing "${needle}" not found`);
      return hit;
    };

    const tallRow1 = findRow("TALL_ASSISTANT_REPLY");
    const followupRow1 = findRow("FOLLOWUP_USER_PROMPT");
    expect(parseTranslateY(followupRow1)).toBeGreaterThanOrEqual(
      parseTranslateY(tallRow1) + 620 + 18,
    );

    // 1. Sliding-window snapshot refresh: drops e0 and appends e3 (same array length = 3,
    //    shifting TALL_ASSISTANT_REPLY from index 1 -> index 0 and FOLLOWUP from 2 -> 1!).
    const shiftedEntries: TranscriptEntry[] = [
      { type: "assistant_message", id: "e1", text: "TALL_ASSISTANT_REPLY" },
      { type: "user_prompt", id: "e2", text: "FOLLOWUP_USER_PROMPT" },
      { type: "assistant_message", id: "e3", text: "NEW_TAIL_REPLY" },
    ];

    rerender(
      <TranscriptEntryList
        sessionKey="node1:sess1"
        entries={shiftedEntries}
        messages={MESSAGES.zh}
        scrollElementRef={scrollRef}
        forceVirtualize
      />,
    );

    const tallRow2 = findRow("TALL_ASSISTANT_REPLY");
    const followupRow2 = findRow("FOLLOWUP_USER_PROMPT");
    expect(tallRow2.getAttribute("data-index")).toBe("0");
    expect(followupRow2.getAttribute("data-index")).toBe("1");
    expect(parseTranslateY(followupRow2)).toBeGreaterThanOrEqual(
      parseTranslateY(tallRow2) + 620 + 18,
    );

    // 2. Load earlier messages prepend: shifts all existing indices forward by +2.
    const prependedEntries: TranscriptEntry[] = [
      { type: "user_prompt", id: "old_1", text: "OLDER_PREPEND 1" },
      { type: "user_prompt", id: "old_2", text: "OLDER_PREPEND 2" },
      ...shiftedEntries,
    ];

    rerender(
      <TranscriptEntryList
        sessionKey="node1:sess1"
        entries={prependedEntries}
        messages={MESSAGES.zh}
        scrollElementRef={scrollRef}
        forceVirtualize
      />,
    );

    const tallRow3 = findRow("TALL_ASSISTANT_REPLY");
    const followupRow3 = findRow("FOLLOWUP_USER_PROMPT");
    expect(tallRow3.getAttribute("data-index")).toBe("2");
    expect(followupRow3.getAttribute("data-index")).toBe("3");
    expect(parseTranslateY(followupRow3)).toBeGreaterThanOrEqual(
      parseTranslateY(tallRow3) + 620 + 18,
    );
  });

  it("resets virtualizer measurements cleanly when switching sessionKey", () => {
    mockHeightByTextContent({
      "SESSION_A_TALL": 580,
      "SESSION_A_NEXT": 60,
      "SESSION_B_SHORT": 72,
      "SESSION_B_NEXT": 60,
    });

    const scrollEl = document.createElement("div");
    scrollEl.className = "test-scroll-viewport";
    Object.defineProperty(scrollEl, "clientHeight", { value: 1400, configurable: true });
    Object.defineProperty(scrollEl, "offsetHeight", { value: 1400, configurable: true });
    const scrollRef = { current: scrollEl };

    const { rerender, container } = render(
      <TranscriptEntryList
        sessionKey="node1:sessA"
        entries={[
          { type: "assistant_message", id: "m0", text: "SESSION_A_TALL" },
          { type: "user_prompt", id: "m1", text: "SESSION_A_NEXT" },
        ]}
        messages={MESSAGES.zh}
        scrollElementRef={scrollRef}
        forceVirtualize
      />,
    );

    const nextA = Array.from(container.querySelectorAll<HTMLElement>("[data-index]")).find((r) =>
      (r.textContent ?? "").includes("SESSION_A_NEXT"),
    )!;
    expect(parseTranslateY(nextA)).toBe(580 + 18);

    // Switch to Session B (even with identical entry IDs m0/m1!) -> must not inherit 580px!
    rerender(
      <TranscriptEntryList
        sessionKey="node1:sessB"
        entries={[
          { type: "assistant_message", id: "m0", text: "SESSION_B_SHORT" },
          { type: "user_prompt", id: "m1", text: "SESSION_B_NEXT" },
        ]}
        messages={MESSAGES.zh}
        scrollElementRef={scrollRef}
        forceVirtualize
      />,
    );

    const nextB = Array.from(container.querySelectorAll<HTMLElement>("[data-index]")).find((r) =>
      (r.textContent ?? "").includes("SESSION_B_NEXT"),
    )!;
    expect(parseTranslateY(nextB)).toBe(72 + 18);
  });

  it("loads user_prompt image attachments on click (zero eager fetch) and renders cached thumbnails immediately", async () => {
    const load = vi.fn().mockResolvedValue({
      exists: true,
      src: "data:image/png;base64,iVBORw0KGgo=",
      resolvedPath: "/Users/dev/clipboard_cache/clipboard_remote_1.png",
      byteSize: 1234,
    });
    const getCached = vi.fn((path: string) =>
      path.includes("cached")
        ? {
            exists: true,
            src: "data:image/png;base64,CACHED==",
            resolvedPath: path,
            byteSize: 512,
          }
        : undefined,
    );
    const onOpenLightbox = vi.fn();

    render(
      <TranscriptEntryList
        entries={[
          {
            type: "user_prompt",
            id: "u-img",
            text: "look at these",
            attachments: [
              {
                kind: "image",
                displayName: "cached.png",
                path: "/Users/dev/clipboard_cache/cached.png",
              },
              {
                kind: "image",
                displayName: "history.png",
                path: "/Users/dev/clipboard_cache/clipboard_remote_1.png",
              },
              {
                kind: "file",
                displayName: "README.md",
                path: "README.md",
              },
            ],
          },
        ]}
        messages={MESSAGES.zh}
        imageResolver={{ getCached, load }}
        onOpenLightbox={onOpenLightbox}
      />,
    );

    // Zero eager network fetch for historical image attachments.
    expect(load).not.toHaveBeenCalled();

    // Cached image renders an immediate inline thumbnail and opens lightbox without fetching.
    const cachedBtn = screen.getByRole("button", { name: /cached\.png/ });
    expect(cachedBtn.querySelector("img")).not.toBeNull();
    fireEvent.click(cachedBtn);
    expect(onOpenLightbox).toHaveBeenCalledWith(
      "data:image/png;base64,CACHED==",
      "cached.png",
      "/Users/dev/clipboard_cache/cached.png",
    );
    expect(load).not.toHaveBeenCalled();

    // Uncached historical image fetches lazily on click and opens lightbox.
    const historyBtn = screen.getByRole("button", { name: /history\.png/ });
    expect(historyBtn.querySelector("img")).toBeNull();
    fireEvent.click(historyBtn);
    await vi.waitFor(() => {
      expect(load).toHaveBeenCalledWith("/Users/dev/clipboard_cache/clipboard_remote_1.png");
      expect(onOpenLightbox).toHaveBeenCalledWith(
        "data:image/png;base64,iVBORw0KGgo=",
        "history.png",
        "/Users/dev/clipboard_cache/clipboard_remote_1.png",
      );
      expect(historyBtn.querySelector("img")).not.toBeNull();
    });
  });

  it("emits structured quote attachments from message quote button and selection popover with bound comment", () => {
    const onQuote = vi.fn();

    const { container } = render(
      <TranscriptEntryList
        sessionId="sess-web-quote-1"
        entries={[
          {
            type: "user_prompt",
            id: "u-1",
            text: "Explain the architecture",
          },
          {
            type: "assistant_message",
            id: "a-1",
            text: "Compute and storage are cleanly separated across crates.",
            agentId: "agy",
          },
        ]}
        messages={MESSAGES.en}
        onQuote={onQuote}
      />,
    );

    // 1. Whole-message Quote button on assistant message emits structured quote attachment.
    const quoteButtons = screen.getAllByRole("button", { name: "Quote" });
    expect(quoteButtons.length).toBeGreaterThanOrEqual(2);
    fireEvent.click(quoteButtons[1]);
    expect(onQuote).toHaveBeenCalledTimes(1);
    expect(onQuote.mock.calls[0][0]).toMatchObject({
      kind: "quote",
      sourceSessionId: "sess-web-quote-1",
      sourceEntryId: "a-1",
      turnIndex: 1,
      agentId: "agy",
      quotedText: "Compute and storage are cleanly separated across crates.",
    });

    // 2. Text selection inside transcript shows floating Quote + Comment bar and emits bound comment.
    const assistantNode = container.querySelector('[data-quote-entry-id="a-1"]')!;
    const range = document.createRange();
    range.selectNodeContents(assistantNode);
    Object.defineProperty(range, "getBoundingClientRect", {
      value: () => ({
        top: 120,
        left: 200,
        width: 140,
        height: 20,
        right: 340,
        bottom: 140,
      }),
    });
    const fakeSelection = {
      isCollapsed: false,
      rangeCount: 1,
      toString: () => "cleanly separated",
      getRangeAt: () => range,
      removeAllRanges: vi.fn(),
    } as unknown as Selection;
    const getSelSpy = vi.spyOn(window, "getSelection").mockReturnValue(fakeSelection);

    try {
      fireEvent.mouseUp(container.querySelector(".transcript-entry-list-root")!);
      expect(screen.getByRole("toolbar", { name: "Quote" })).toBeInTheDocument();

      fireEvent.click(screen.getByRole("button", { name: "Comment" }));
      const commentInput = screen.getByPlaceholderText("Add comment, press Enter…");
      fireEvent.change(commentInput, { target: { value: "Verify this invariant" } });
      fireEvent.submit(commentInput.closest("form")!);

      expect(onQuote).toHaveBeenCalledTimes(2);
      expect(onQuote.mock.calls[1][0]).toMatchObject({
        kind: "quote",
        sourceSessionId: "sess-web-quote-1",
        sourceEntryId: "a-1",
        turnIndex: 1,
        agentId: "agy",
        quotedText: "cleanly separated",
        comment: "Verify this invariant",
      });
    } finally {
      getSelSpy.mockRestore();
    }
  });

  it("renders rich sent-bubble quote cards with jump-to-source highlight and supports quoting inside thought and tool_call blocks", () => {
    const onQuote = vi.fn();
    const detailController = createMockDetailController({
      "th-1": [
        makeDetailPart(0, "thought", "Checking compiler flags carefully before patching."),
      ],
      "tc-1": [
        makeDetailPart(0, "tool_output", "test hub_contract::ok ... ok"),
      ],
    });

    const { container } = render(
      <TranscriptEntryList
        sessionId="sess-web-quote-2"
        fallbackAgentId="agy"
        detailController={detailController}
        entries={[
          {
            type: "user_prompt",
            id: "u-1",
            text: "Inspect build output",
          },
          makeThought("th-1", {
            startedAt: "2026-12-16T00:00:00Z",
            completedAt: "2026-12-16T00:00:02Z",
            durationMs: 2000,
          }),
          makeToolCall("tc-1", {
            title: "Run cargo test",
          }),
          {
            type: "assistant_message",
            id: "a-1",
            text: "All tests pass.",
            agentId: "agy",
          },
          {
            type: "user_prompt",
            id: "u-2",
            text: "Follow up on these",
            attachments: [
              {
                kind: "quote",
                displayName: "Turn 1: Checking compiler flags",
                sourceEntryId: "th-1",
                turnIndex: 1,
                quotedText: "Checking compiler flags carefully",
                comment: "Why this flag?",
              },
            ],
          },
        ]}
        messages={MESSAGES.en}
        onQuote={onQuote}
      />,
    );

    // 1. Rich quote card inside sent user bubble shows excerpt + bound comment, and clicking jumps + auto-expands + highlights target thought.
    expect(screen.getByText("Checking compiler flags carefully")).toBeInTheDocument();
    expect(screen.getByText("Why this flag?")).toBeInTheDocument();
    const quoteCardBtn = screen.getByText("Checking compiler flags carefully").closest("button")!;
    fireEvent.click(quoteCardBtn);

    const thoughtNode = container.querySelector('[data-quote-entry-id="th-1"]')!;
    expect(thoughtNode).toHaveClass("is-quote-highlighted");
    expect(thoughtNode).toHaveClass("is-expanded");
    expect(screen.getByText("Checking compiler flags carefully before patching.")).toBeInTheDocument();

    // 2. Selection inside expanded tool_call emits structured quote bound to the tool_call entry ID.
    fireEvent.click(screen.getByText("Run cargo test"));
    const toolNode = container.querySelector('[data-quote-entry-id="tc-1"]')!;
    const toolOutputEl = toolNode.querySelector(".trace-code-out")!;
    const range = document.createRange();
    range.selectNodeContents(toolOutputEl);
    Object.defineProperty(range, "getBoundingClientRect", {
      value: () => ({
        top: 160,
        left: 220,
        width: 150,
        height: 20,
        right: 370,
        bottom: 180,
      }),
    });
    const fakeSelection = {
      isCollapsed: false,
      rangeCount: 1,
      toString: () => "hub_contract::ok",
      getRangeAt: () => range,
      removeAllRanges: vi.fn(),
    } as unknown as Selection;
    const getSelSpy = vi.spyOn(window, "getSelection").mockReturnValue(fakeSelection);

    try {
      fireEvent.mouseUp(container.querySelector(".transcript-entry-list-root")!);
      fireEvent.click(screen.getByRole("toolbar", { name: "Quote" }).querySelector("button")!);
      expect(onQuote).toHaveBeenCalledWith(
        expect.objectContaining({
          kind: "quote",
          sourceSessionId: "sess-web-quote-2",
          sourceEntryId: "tc-1",
          turnIndex: 1,
          quotedText: "hub_contract::ok",
        }),
      );
    } finally {
      getSelSpy.mockRestore();
    }
  });

  it("auto-loads earlier entries when scrolled near top, compensates scrollTop on prepend, and pauses auto-trigger on error", () => {
    const onLoadEarlier = vi.fn();
    const scrollEl = document.createElement("div");
    let scrollHeightValue = 1600;
    let scrollTopValue = 900;
    Object.defineProperty(scrollEl, "clientHeight", { value: 600, configurable: true });
    Object.defineProperty(scrollEl, "scrollHeight", {
      get: () => scrollHeightValue,
      configurable: true,
    });
    Object.defineProperty(scrollEl, "scrollTop", {
      get: () => scrollTopValue,
      set: (v: number) => {
        scrollTopValue = v;
      },
      configurable: true,
    });
    const scrollRef = { current: scrollEl };

    const initialEntries = [
      { type: "user_prompt" as const, id: "e-50", text: "Turn 50" },
      { type: "assistant_message" as const, id: "e-51", text: "Reply 51" },
    ];

    const { rerender } = render(
      <TranscriptEntryList
        sessionKey="sess-auto-1"
        entries={initialEntries}
        messages={MESSAGES.en}
        scrollElementRef={scrollRef}
        hasMoreBefore
        totalEntryCount={100}
        onLoadEarlier={onLoadEarlier}
      />,
    );

    // Scrolling far from top should not trigger auto-load.
    scrollTopValue = 800;
    fireEvent.scroll(scrollEl);
    expect(onLoadEarlier).not.toHaveBeenCalled();

    // Scrolling within top threshold auto-triggers onLoadEarlier once.
    scrollTopValue = 120;
    fireEvent.scroll(scrollEl);
    expect(onLoadEarlier).toHaveBeenCalledTimes(1);

    // Simulate older page prepended and scrollHeight growing by 450px -> scrollTop shifts +450px.
    scrollHeightValue = 2050;
    rerender(
      <TranscriptEntryList
        sessionKey="sess-auto-1"
        entries={[
          { type: "user_prompt", id: "e-48", text: "Turn 48" },
          { type: "assistant_message", id: "e-49", text: "Reply 49" },
          ...initialEntries,
        ]}
        messages={MESSAGES.en}
        scrollElementRef={scrollRef}
        hasMoreBefore
        totalEntryCount={100}
        onLoadEarlier={onLoadEarlier}
      />,
    );
    expect(scrollTopValue).toBe(570);

    // When loadMoreError is present, scrolling near top does NOT auto-loop, and retry pill is clickable.
    rerender(
      <TranscriptEntryList
        sessionKey="sess-auto-1"
        entries={initialEntries}
        messages={MESSAGES.en}
        scrollElementRef={scrollRef}
        hasMoreBefore
        totalEntryCount={100}
        loadMoreError="network timeout"
        onLoadEarlier={onLoadEarlier}
      />,
    );
    scrollTopValue = 40;
    fireEvent.scroll(scrollEl);
    expect(onLoadEarlier).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: /Retry/i }));
    expect(onLoadEarlier).toHaveBeenCalledTimes(2);
  });

  it("groups consecutive mainline landed entries sharing mergeGroupId into one MainlineMergeGroupCard (#1, #4)", () => {
    const onInspectBranch = vi.fn();
    const { container } = render(
      <TranscriptEntryList
        sessionId="sess-mg"
        entries={[
          { type: "user_prompt", id: "u1", text: "Compare two storage engines" },
          {
            type: "assistant_message",
            id: "land-1",
            agentId: "codex",
            modelLabel: "gpt-5-codex",
            summaryOfBranchId: "br-1",
            mergeGroupId: "mg-1",
            text: "SQLite WAL gives low-latency local writes.",
          },
          {
            type: "assistant_message",
            id: "land-2",
            agentId: "antigravity",
            modelLabel: "gemini-4-hydrogen",
            summaryOfBranchId: "br-2",
            mergeGroupId: "mg-1",
            text: "DuckDB shines for columnar scans.",
          },
        ]}
        sideBranches={[
          {
            branchId: "br-1",
            anchorEntryId: "u1",
            agentProfileId: "codex",
            status: "landed",
            mainlineEpoch: 1,
            summaryEntryId: "land-1",
            mergeGroupId: "mg-1",
            createdAt: "2026-12-17T00:00:00Z",
          },
          {
            branchId: "br-2",
            anchorEntryId: "u1",
            agentProfileId: "antigravity",
            status: "landed",
            mainlineEpoch: 1,
            summaryEntryId: "land-2",
            mergeGroupId: "mg-1",
            createdAt: "2026-12-17T00:00:01Z",
          },
        ]}
        messages={MESSAGES.en}
        onInspectBranch={onInspectBranch}
      />,
    );

    // One merged container card; inline side-branch strip auto-hidden because 0 active branches!
    expect(screen.getByTestId("merge-group-mg-1")).toBeInTheDocument();
    expect(screen.queryByTestId("anchor-branches-strip-u1")).not.toBeInTheDocument();
    expect(screen.getByText("Merged · 2 models")).toBeInTheDocument();

    // Switch between Side-by-side and Stacked layouts
    const grid = container.querySelector(".merge-group-grid")!;
    expect(grid).not.toHaveClass("is-stacked");
    fireEvent.click(screen.getByRole("button", { name: "Stacked" }));
    expect(grid).toHaveClass("is-stacked");

    // Per-model Inspect branch link routes to its own branchId
    fireEvent.click(screen.getByTestId("branch-provenance-br-2"));
    expect(onInspectBranch).toHaveBeenCalledWith("br-2");
  });

  it("routes catalog portal metadata on polyglot_branch_peek to actual target session + branch (#11)", () => {
    const onOpenTurnGraph = vi.fn();
    render(
      <TranscriptEntryList
        sessionId="sess-caller"
        entries={[
          makeToolCall("tc-peek-nested", {
            title: "polyglot_branch_peek",
            branchId: undefined,
            portal: {
              action: "branch_peek",
              outcome: "ok",
              targetSessionId: "sess-other-repo",
              branchId: "br-peer-target",
            },
          }),
        ]}
        messages={MESSAGES.en}
        onOpenTurnGraph={onOpenTurnGraph}
      />,
    );

    expect(screen.getByText(/Peeked · sess-other-repo · br-peer-target/)).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("branch-mcp-jump-tc-peek-nested"));
    expect(onOpenTurnGraph).toHaveBeenCalledWith("sess-other-repo", "br-peer-target");
  });

  it("renders catalog portal metadata for multiple polyglot_branch_peek calls (#11)", () => {
    const onOpenTurnGraph = vi.fn();
    render(
      <TranscriptEntryList
        sessionId="sess-live-1"
        entries={[
          makeToolCall("tc-peek-pascal", {
            title: "polyglot_branch_peek",
            portal: {
              action: "branch_peek",
              outcome: "ok",
              targetSessionId: "sess-live-1",
              branchId: "br_deepseek_example01",
            },
          }),
          makeToolCall("tc-peek-content-json", {
            title: "polyglot_branch_peek",
            portal: {
              action: "branch_peek",
              outcome: "ok",
              targetSessionId: "sess-content-2",
              branchId: "br_content_example02",
            },
          }),
        ]}
        messages={MESSAGES.en}
        onOpenTurnGraph={onOpenTurnGraph}
      />,
    );

    expect(
      screen.getByText(/Peeked · sess-live-1 · br_deepseek_example01/),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("branch-mcp-jump-tc-peek-pascal"));
    expect(onOpenTurnGraph).toHaveBeenCalledWith("sess-live-1", "br_deepseek_example01");

    expect(
      screen.getByText(/Peeked · sess-content-2 · br_content_example02/),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("branch-mcp-jump-tc-peek-content-json"));
    expect(onOpenTurnGraph).toHaveBeenCalledWith(
      "sess-content-2",
      "br_content_example02",
    );
  });

  it("treats executed thought/tool-only side branches as landable and skips truly empty branches in Land All", () => {
    const onLandBranches = vi.fn();
    const onLandBranch = vi.fn();
    const onInspectBranch = vi.fn();

    render(
      <TranscriptEntryList
        entries={[
          {
            id: "u-empty-land",
            type: "user_prompt",
            text: "Recap last night",
            timestamp: "2026-04-17T13:50:00Z",
          },
          {
            id: "m-astra",
            type: "assistant_message",
            branchId: "br-astra",
            text: "Astra reply",
            timestamp: "2026-04-17T13:50:05Z",
          },
          makeThought("th-neon", {
            branchId: "br-tool-only-neon",
            startedAt: "2026-04-17T13:50:07Z",
            completedAt: "2026-04-17T13:50:08Z",
            durationMs: 1000,
            timestamp: "2026-04-17T13:50:07Z",
          }),
          makeToolCall("denied-mcp", {
            branchId: "br-tool-only-neon",
            title: "MCP Tool polyglot_list_sessions",
            kind: "other",
            status: "failed",
          }),
          {
            id: "u-unstarted-ds",
            type: "user_prompt",
            branchId: "br-empty-ds",
            text: "Recap last night",
            timestamp: "2026-04-17T13:50:00Z",
          },
        ]}
        sideBranches={[
          {
            branchId: "br-astra",
            anchorEntryId: "u-empty-land",
            agentProfileId: "codex",
            title: "6.3 Astra",
            status: "active",
            mainlineEpoch: 0,
            createdAt: "2026-04-17T13:50:00Z",
            updatedAt: "2026-04-17T13:50:05Z",
          },
          {
            branchId: "br-tool-only-neon",
            anchorEntryId: "u-empty-land",
            agentProfileId: "agy",
            title: "Gemini 4 Neon",
            status: "active",
            mainlineEpoch: 0,
            createdAt: "2026-04-17T13:50:00Z",
            updatedAt: "2026-04-17T13:50:08Z",
          },
          {
            branchId: "br-empty-ds",
            anchorEntryId: "u-empty-land",
            agentProfileId: "custom-deepseek",
            title: "DeepSeek-V4-Pro",
            status: "active",
            mainlineEpoch: 0,
            createdAt: "2026-04-17T13:50:00Z",
            updatedAt: "2026-04-17T13:50:00Z",
          },
        ]}
        messages={MESSAGES.en}
        onInspectBranch={onInspectBranch}
        onLandBranch={onLandBranch}
        onLandBranches={onLandBranches}
      />,
    );

    // Land all submits BOTH the prose branch and the executed tool/thought-only branch,
    // skipping only the branch with zero executed assistant/thought/tool activity.
    fireEvent.click(screen.getByTestId("strip-land-all"));
    expect(onLandBranches).toHaveBeenCalledWith(
      ["br-astra", "br-tool-only-neon"],
      {
        switchAdopted: false,
      },
    );

    // Tool-only executed branch has a selectable checkbox; unexecuted branch does not.
    const toolOnlyTab = screen.getByTestId("branch-tab-br-tool-only-neon");
    expect(toolOnlyTab.querySelector('[role="checkbox"]')).not.toBeNull();
    const emptyTab = screen.getByTestId("branch-tab-br-empty-ds");
    expect(emptyTab.querySelector('[role="checkbox"]')).toBeNull();
  });

  it("renders immutable landedTrace snapshots on standalone and merge-group landed mainline entries", () => {
    render(
      <TranscriptEntryList
        entries={[
          {
            id: "u-trace-1",
            type: "user_prompt",
            text: "Check tools",
            timestamp: "2026-04-17T13:50:00Z",
          },
          {
            id: "land-standalone-tool-only",
            type: "assistant_message",
            agentId: "agy",
            modelLabel: "Gemini 4 Neon",
            summaryOfBranchId: "br-solo-tool",
            landedBy: "user",
            isStreaming: false,
            text: "",
            landedTrace: [
              makeThought("th-solo-1", {
                startedAt: "2026-04-17T13:50:01Z",
                completedAt: "2026-04-17T13:50:03Z",
                durationMs: 2000,
              }),
              makeToolCall("solo-mcp", {
                title: "MCP Tool polyglot_list_sessions",
                kind: "other",
                status: "failed",
              }),
            ],
          },
          {
            id: "land-mg-1",
            type: "assistant_message",
            agentId: "codex",
            modelLabel: "6.3 Astra",
            summaryOfBranchId: "br-mg-1",
            mergeGroupId: "mg-trace-1",
            landedBy: "user",
            isStreaming: false,
            text: "Astra finished.",
            landedTrace: [
              makeToolCall("mg-read", {
                title: "Read README.md",
                kind: "read",
                status: "completed",
              }),
            ],
          },
          {
            id: "land-mg-2",
            type: "assistant_message",
            agentId: "agy",
            modelLabel: "Gemini 4 Neon",
            summaryOfBranchId: "br-mg-2",
            mergeGroupId: "mg-trace-1",
            landedBy: "user",
            isStreaming: false,
            text: "",
            landedTrace: [
              makeToolCall("mg-denied", {
                title: "MCP Tool polyglot_read_session",
                kind: "other",
                status: "failed",
              }),
            ],
          },
        ]}
        messages={MESSAGES.en}
        onInspectBranch={vi.fn()}
      />,
    );

    expect(screen.getByTestId("landed-trace-land-standalone-tool-only")).toBeTruthy();
    expect(screen.getByText(/MCP Tool polyglot_list_sessions/)).toBeTruthy();

    expect(screen.getByTestId("merge-group-mg-trace-1")).toBeTruthy();
    expect(screen.getByTestId("landed-trace-land-mg-1")).toBeTruthy();
    expect(screen.getByTestId("landed-trace-land-mg-2")).toBeTruthy();
    expect(screen.getByText("Astra finished.")).toBeTruthy();
    expect(screen.getByText(/MCP Tool polyglot_read_session/)).toBeTruthy();
  });

  it("omits thought blocks cleanly when showThoughts is false across mainline, landedTrace, and side branches without mutating entries", () => {
    const entries: TranscriptEntry[] = [
      { type: "user_prompt", id: "u-cot-1", text: "Summarize status" },
      makeThought("th-main-1", {
        startedAt: "2026-12-22T01:00:00Z",
        completedAt: "2026-12-22T01:00:02Z",
        durationMs: 2000,
      }),
      makeToolCall("cot-t1", { title: "Read status.md" }),
      makeThought("th-main-2", {
        startedAt: "2026-12-22T01:00:03Z",
        completedAt: "2026-12-22T01:00:04Z",
        durationMs: 1000,
      }),
      {
        type: "assistant_message",
        id: "a-cot-1",
        text: "All systems green.",
        landedTrace: [
          makeThought("th-landed-only", {
            startedAt: "2026-12-22T01:00:04Z",
            completedAt: "2026-12-22T01:00:05Z",
            durationMs: 1000,
          }),
        ],
      },
      makeThought("th-branch-1", {
        branchId: "br-cot-1",
        startedAt: "2026-12-22T01:00:06Z",
        completedAt: "2026-12-22T01:00:07Z",
        durationMs: 1000,
      }),
      {
        type: "assistant_message",
        id: "a-branch-1",
        branchId: "br-cot-1",
        text: "Side branch answer.",
      },
    ];

    const hiddenBlocks = groupTranscriptBlocks(entries, { showThoughts: false });
    expect(hiddenBlocks.map((b) => b.kind)).toEqual(["entry", "trace", "entry"]);
    if (hiddenBlocks[1].kind === "trace") {
      expect(hiddenBlocks[1].items).toHaveLength(1);
      expect(hiddenBlocks[1].items[0].kind).toBe("tool_run");
    }

    const sideBranches = [
      {
        branchId: "br-cot-1",
        anchorEntryId: "u-cot-1",
        agentProfileId: "agy",
        title: "Branch CoT",
        status: "active" as const,
        mainlineEpoch: 0,
        createdAt: "2026-12-22T01:00:05Z",
        updatedAt: "2026-12-22T01:00:08Z",
      },
    ];

    const { rerender } = render(
      <TranscriptEntryList
        entries={entries}
        sideBranches={sideBranches}
        showThoughts={true}
        messages={MESSAGES.en}
        onInspectBranch={vi.fn()}
      />,
    );

    expect(screen.getAllByText(MESSAGES.en.thoughtLabel).length).toBeGreaterThanOrEqual(4);
    expect(screen.getByTestId("landed-trace-a-cot-1")).toBeTruthy();
    expect(screen.getByText(/Read status\.md/)).toBeTruthy();
    expect(screen.getByText("All systems green.")).toBeTruthy();
    expect(screen.getByText("Side branch answer.")).toBeTruthy();

    rerender(
      <TranscriptEntryList
        entries={entries}
        sideBranches={sideBranches}
        showThoughts={false}
        messages={MESSAGES.en}
        onInspectBranch={vi.fn()}
      />,
    );

    expect(screen.queryAllByText(MESSAGES.en.thoughtLabel)).toHaveLength(0);
    expect(screen.queryByTestId("landed-trace-a-cot-1")).toBeNull();
    expect(screen.getByText(/Read status\.md/)).toBeTruthy();
    expect(screen.getByText("All systems green.")).toBeTruthy();
    expect(screen.getByText("Side branch answer.")).toBeTruthy();
    // Underlying entries array remains untouched
    expect(entries.filter((e) => e.type === "thought")).toHaveLength(3);

    rerender(
      <TranscriptEntryList
        entries={entries}
        sideBranches={sideBranches}
        showThoughts={true}
        messages={MESSAGES.en}
        onInspectBranch={vi.fn()}
      />,
    );

    expect(screen.getAllByText(MESSAGES.en.thoughtLabel).length).toBeGreaterThanOrEqual(4);
    expect(screen.getByTestId("landed-trace-a-cot-1")).toBeTruthy();
  });

  it("renders persisted child_completion capsules with status, fallback title, node name, expandable summary/error, and navigation", () => {
    const onOpenChildSession = vi.fn();
    const entries: TranscriptEntry[] = [
      {
        type: "child_completion",
        id: "cc-ok",
        timestamp: "2026-12-28T09:30:00Z",
        childSessionId: "sess-child-99",
        childTitle: "Integration Audit Worker",
        sourceNodeId: "node-worker-2",
        status: "completed",
        summary: "All **14** checks passed.",
      },
      {
        type: "child_completion",
        id: "cc-fail",
        timestamp: "2026-12-28T09:31:00Z",
        childSessionId: "sess-child-100",
        sourceNodeId: "node-worker-2",
        status: "failed",
        error: "Build failed: missing lockfile entry.",
      },
      {
        type: "child_completion",
        id: "cc-cancel",
        timestamp: "2026-12-28T09:32:00Z",
        childSessionId: "sess-child-101",
        childTitle: "Canceled Probe",
        sourceNodeId: "node-unknown",
        status: "cancelled",
      },
      {
        type: "child_completion",
        id: "cc-detached",
        timestamp: "2026-12-28T09:33:00Z",
        childSessionId: "sess-child-102",
        childTitle: "Detached Hidden Worker",
        sourceNodeId: "node-worker-2",
        status: "completed",
        detached: true,
        detachedAtEpoch: 1,
      },
    ];

    render(
      <TranscriptEntryList
        entries={entries}
        nodes={[
          { nodeId: "node-worker-2", name: "Build Worker West", online: true },
        ]}
        messages={MESSAGES.en}
        onOpenChildSession={onOpenChildSession}
      />,
    );

    // Detached entry is filtered out on active mainline
    expect(screen.queryByTestId("child-completion-cc-detached")).toBeNull();

    // 1. Completed entry with childTitle, resolved node name, expandable summary, and navigation
    const okCapsule = screen.getByTestId("child-completion-cc-ok");
    expect(okCapsule).toHaveAttribute("data-child-completion-status", "completed");
    expect(okCapsule).toHaveAttribute("data-child-completion-source", "persisted");
    // Must NOT stamp data-mainline-entry-id (Turn Graph scroll-spy only tracks user/assistant turns)
    expect(okCapsule).not.toHaveAttribute("data-mainline-entry-id");
    expect(okCapsule).toHaveTextContent("Integration Audit Worker");
    expect(okCapsule).toHaveTextContent("Completed");
    expect(okCapsule).toHaveTextContent("Build Worker West");
    expect(screen.queryByText(/checks passed/)).toBeNull();

    const expandOkBtn = within(okCapsule).getByRole("button", { name: MESSAGES.en.childCompletionExpandDetails });
    fireEvent.click(expandOkBtn);
    expect(within(okCapsule).getByText(/checks passed/)).toBeTruthy();
    fireEvent.click(within(okCapsule).getByRole("button", { name: MESSAGES.en.childCompletionCollapseDetails }));
    expect(within(okCapsule).queryByText(/checks passed/)).toBeNull();

    fireEvent.click(
      within(okCapsule).getByRole("button", {
        name: `${MESSAGES.en.childCompletionOpenSession}: Integration Audit Worker`,
      }),
    );
    expect(onOpenChildSession).toHaveBeenCalledWith("node-worker-2", "sess-child-99");

    // 2. Failed entry without childTitle falls back to childSessionId and expands error detail
    const failCapsule = screen.getByTestId("child-completion-cc-fail");
    expect(failCapsule).toHaveAttribute("data-child-completion-status", "failed");
    expect(failCapsule).toHaveTextContent("sess-child-100");
    expect(failCapsule).toHaveTextContent("Failed");
    fireEvent.click(
      within(failCapsule).getByRole("button", { name: MESSAGES.en.childCompletionExpandDetails }),
    );
    expect(within(failCapsule).getByText("Build failed: missing lockfile entry.")).toBeTruthy();

    // 3. Cancelled entry without summary/error falls back to sourceNodeId and renders no expand toggle
    const cancelCapsule = screen.getByTestId("child-completion-cc-cancel");
    expect(cancelCapsule).toHaveAttribute("data-child-completion-status", "cancelled");
    expect(cancelCapsule).toHaveTextContent("Canceled Probe");
    expect(cancelCapsule).toHaveTextContent("Cancelled");
    expect(cancelCapsule).toHaveTextContent("node-unknown");
    expect(
      within(cancelCapsule).queryByRole("button", { name: MESSAGES.en.childCompletionExpandDetails }),
    ).toBeNull();
  });

  it("threads node display names and onOpenChildSession into side-branch child_completion capsules", () => {
    const onOpenChildSession = vi.fn();
    render(
      <TranscriptEntryList
        entries={[
          { type: "user_prompt", id: "u-br-cc", text: "Run side branch check" },
          {
            type: "child_completion",
            id: "cc-in-branch",
            branchId: "br-cc-1",
            timestamp: "2026-12-28T10:15:00Z",
            childSessionId: "sess-child-br",
            childTitle: "Branch Worker",
            sourceNodeId: "node-worker-2",
            status: "completed",
            summary: "Branch child finished.",
          },
        ]}
        sideBranches={[
          {
            branchId: "br-cc-1",
            anchorEntryId: "u-br-cc",
            agentProfileId: "agy",
            title: "Side Check",
            status: "active",
            mainlineEpoch: 0,
            createdAt: "2026-12-28T10:14:00Z",
            updatedAt: "2026-12-28T10:15:00Z",
          },
        ]}
        nodes={[
          { nodeId: "node-worker-2", name: "Build Worker West", online: true },
        ]}
        messages={MESSAGES.en}
        onInspectBranch={vi.fn()}
        onOpenChildSession={onOpenChildSession}
      />,
    );

    const branchCapsule = screen.getByTestId("child-completion-cc-in-branch");
    expect(branchCapsule).not.toHaveAttribute("data-mainline-entry-id");
    expect(branchCapsule).toHaveTextContent("Branch Worker");
    expect(branchCapsule).toHaveTextContent("Build Worker West");

    fireEvent.click(
      within(branchCapsule).getByRole("button", {
        name: `${MESSAGES.en.childCompletionOpenSession}: Branch Worker`,
      }),
    );
    expect(onOpenChildSession).toHaveBeenCalledWith("node-worker-2", "sess-child-br");
  });
});
