import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import type {
  EntryDetailController,
  EntryDetailViewSnapshot,
  SideBranchRecord,
  TranscriptEntry,
} from "../api/types";
import { MESSAGES } from "../i18n/messages";
import { AnchorSideBranchesStrip } from "./AnchorSideBranchesStrip";
import {
  buildAgentNameMap,
  resolveAgentDisplayName,
  stripMarkdownForPreview,
} from "./branchHelpers";
import { TurnGraphD3 } from "./TurnGraphD3";
import { computeTurnGraphLayout } from "./turnGraphLayout";

describe("TurnGraphD3 & AnchorSideBranchesStrip (ADR 0007)", () => {
  const entries: TranscriptEntry[] = [
    {
      type: "user_prompt",
      id: "u1",
      text: "Compare architectures for acme/demo-app",
    },
    {
      type: "thought",
      id: "b1-th",
      seq: 2,
      timestamp: "2026-12-16T12:00:00Z",
      agentId: "codex",
      branchId: "br-codex",
      startedAt: "2026-12-16T12:00:00Z",
      completedAt: "2026-12-16T12:00:02Z",
      durationMs: 2000,
      details: [{ kind: "thought", byteSize: 40, count: 1 }],
      detailTag: "done:b1-th",
    },
    {
      type: "assistant_message",
      id: "b1-msg",
      text: "Codex prefers Rust core",
      agentId: "codex",
      branchId: "br-codex",
    },
    {
      type: "assistant_message",
      id: "b2-msg",
      text: "Agy recommends hybrid rail",
      agentId: "agy",
      branchId: "br-agy",
    },
    {
      type: "assistant_message",
      id: "land-1",
      text: "Adopted codex recommendation",
      agentId: "codex",
      summaryOfBranchId: "br-codex",
      landedBy: "agent",
    },
    {
      type: "user_prompt",
      id: "u2",
      text: "Unbranched mainline follow-up turn",
    },
  ];

  const branches: SideBranchRecord[] = [
    {
      branchId: "br-codex",
      anchorEntryId: "u1",
      agentProfileId: "codex",
      status: "landed",
      mainlineEpoch: 1,
      summaryEntryId: "land-1",
      landedBy: "agent",
      pinned: true,
      tags: ["perf"],
      createdAt: "2026-12-16T12:00:00Z",
    },
    {
      branchId: "br-agy",
      anchorEntryId: "u1",
      agentProfileId: "agy",
      status: "active",
      mainlineEpoch: 1,
      returnPolicy: "manual",
      createdAt: "2026-12-16T12:00:01Z",
    },
    {
      branchId: "br-pruned",
      anchorEntryId: "u1",
      agentProfileId: "deepseek",
      status: "detached",
      mainlineEpoch: 1,
      detachedAtEpoch: 1,
      createdAt: "2026-12-16T12:00:02Z",
    },
  ];

  it("computes crossing-free lanes, hides unbranched mainline on status/provider filters, and retains off-tail anchored branches", () => {
    const layout = computeTurnGraphLayout(entries, branches);
    expect(layout.laneCount).toBe(3);
    expect(layout.nodes.map((n) => [n.id, n.lane])).toEqual([
      ["u1", 0],
      ["branch:br-codex", 1],
      ["branch:br-agy", 2],
      ["land-1", 0],
      ["u2", 0],
    ]);
    expect(layout.edges.some((e) => e.kind === "fork" && e.toLane === 1)).toBe(true);
    expect(
      layout.edges.some((e) => e.kind === "land" && e.fromLane === 1 && e.toLane === 0),
    ).toBe(true);

    // Pinned filter hides unbranched mainline turn `u2` AND unpinned `br-agy`.
    const pinnedOnly = computeTurnGraphLayout(entries, branches, {
      filter: "pinned",
    });
    expect(pinnedOnly.nodes.some((n) => n.id === "branch:br-codex")).toBe(true);
    expect(pinnedOnly.nodes.some((n) => n.id === "branch:br-agy")).toBe(false);
    expect(pinnedOnly.nodes.some((n) => n.id === "u2")).toBe(false);

    // Provider filter isolates matching agent branches and hides unbranched turns.
    const agyOnly = computeTurnGraphLayout(entries, branches, {
      providerFilter: "agy",
    });
    expect(agyOnly.nodes.map((n) => n.id)).toEqual(["u1", "branch:br-agy"]);

    // Off-tail branch anchored to an entry not loaded in `entries` is retained under synthetic group.
    const withOffTail = computeTurnGraphLayout(entries, [
      ...branches,
      {
        branchId: "br-old",
        anchorEntryId: "u0-paginated-out",
        agentProfileId: "codex",
        status: "active",
        mainlineEpoch: 1,
        createdAt: "2026-12-16T11:00:00Z",
      },
    ]);
    expect(withOffTail.nodes[0]?.kind).toBe("earlier_anchor_group");
    expect(withOffTail.nodes.some((n) => n.id === "branch:br-old")).toBe(true);
    const idleNode = withOffTail.nodes.find((n) => n.id === "branch:br-old");
    expect(idleNode?.isStreaming).toBe(false);
    expect(idleNode?.preview).toBe("Ready for follow-up");

    // Alias resolution (`agy` -> `Antigravity ACP`) and plain-text Markdown stripping
    const nameMap = buildAgentNameMap([
      { id: "antigravity", name: "Antigravity ACP", installed: true },
    ]);
    expect(resolveAgentDisplayName("agy", nameMap)).toBe("Antigravity ACP");
    expect(stripMarkdownForPreview("### **Title**\n- Check `code` path")).toBe(
      "Title Check code path",
    );
  });

  it("supports additive landing by default, multi-branch batch landing, explicit Replace Adopted, CJK IME guard, peer peek, and reset confirmation", async () => {
    const onFork = vi.fn();
    const onLand = vi.fn();
    const onLandBranches = vi.fn();
    const onPrune = vi.fn();
    const onRestore = vi.fn();
    const onUpdate = vi.fn();
    const onSend = vi.fn();
    const onReset = vi.fn();
    const onUndo = vi.fn();
    const onPeek = vi.fn(async () => ({
      sessionId: "sess-1",
      mainlineEpoch: 1,
      mainlineDelta: [],
      siblingSummaries: [
        {
          branchId: "br-codex",
          agentProfileId: "codex",
          status: "landed" as const,
          anchorEntryId: "u1",
          summaryEntryId: "land-1",
          summaryPreview: "Adopted codex recommendation",
        },
      ],
    }));

    const { container } = render(
      <TurnGraphD3
        entries={entries}
        sideBranches={branches}
        mainlineEpoch={1}
        messages={MESSAGES.en}
        onFork={onFork}
        onLand={onLand}
        onLandBranches={onLandBranches}
        onPrune={onPrune}
        onRestoreBranch={onRestore}
        onUpdateBranch={onUpdate}
        onSendBranchPrompt={onSend}
        onPeekBranch={onPeek}
        onResetMainline={onReset}
        onUndoReset={onUndo}
      />,
    );

    expect(screen.getByText("Turn Graph")).toBeInTheDocument();
    expect(screen.getByText("Epoch #1")).toBeInTheDocument();
    expect(container.querySelectorAll("svg g.tg-nodes circle").length).toBe(5);

    // 1. Default land on sibling with an already-adopted sibling is ADDITIVE (`switchAdopted: false`)!
    fireEvent.click(screen.getByTitle("Also land"));
    expect(onLand).toHaveBeenCalledWith("br-agy", { switchAdopted: false });

    // 2. Multi-select checkboxes + batch Land Selected (2) lands both branches additively!
    const checkboxes = screen.getAllByRole("checkbox");
    expect(checkboxes.length).toBe(2);
    fireEvent.click(checkboxes[0]);
    fireEvent.click(checkboxes[1]);
    fireEvent.click(screen.getByTestId("tg-land-selected-btn"));
    expect(onLandBranches).toHaveBeenCalledWith(["br-codex", "br-agy"], {
      switchAdopted: false,
    });

    // 3. Pin + inline rename/tag curation (pre-fills empty string, NOT fallback "agy branch").
    fireEvent.click(screen.getByTitle("Pin branch"));
    expect(onUpdate).toHaveBeenCalledWith("br-agy", { pinned: true });

    fireEvent.click(screen.getAllByTitle("Rename & tag branch")[1]);
    const titleInput = screen.getByLabelText("Branch title") as HTMLInputElement;
    expect(titleInput.value).toBe("");
    fireEvent.change(titleInput, { target: { value: "Hybrid Rail Proposal" } });
    fireEvent.change(screen.getByLabelText("Tags (comma-separated)"), {
      target: { value: "ui, m3" },
    });
    fireEvent.click(screen.getByText("Save"));
    expect(onUpdate).toHaveBeenCalledWith("br-agy", {
      title: "Hybrid Rail Proposal",
      tags: ["ui", "m3"],
    });

    // 4. Open Branch Inspector Drawer, verify staleness pill (+1 turn), peer peek, CJK IME guard, and explicit Replace Adopted.
    fireEvent.click(screen.getByTestId("tg-row-branch:br-agy"));
    expect(screen.getByTestId("tg-branch-checkout")).toBeInTheDocument();
    expect(screen.getByText("Mainline +1 turn")).toBeInTheDocument();

    fireEvent.click(screen.getByText("Peek peers"));
    await waitFor(() => {
      expect(onPeek).toHaveBeenCalledWith("br-agy");
      expect(screen.getByTestId("branch-peek-panel")).toBeInTheDocument();
    });

    const followupInput = screen.getByLabelText("Branch follow-up prompt");
    fireEvent.change(followupInput, { target: { value: "测试中文输入法" } });
    // CJK IME Enter (`keyCode: 229`) must NOT submit prematurely
    fireEvent.keyDown(followupInput, { key: "Enter", keyCode: 229 });
    expect(onSend).not.toHaveBeenCalled();

    // Real Enter submits cleanly
    fireEvent.keyDown(followupInput, { key: "Enter", keyCode: 13 });
    expect(onSend).toHaveBeenCalledWith("br-agy", "测试中文输入法");

    // Explicit secondary Replace Adopted lives inside the `···` overflow menu, triggers confirmation, then sends `switchAdopted: true`
    fireEvent.click(screen.getByTestId("branch-drawer-more-btn"));
    fireEvent.click(screen.getByRole("menuitem", { name: "Replace adopted" }));
    fireEvent.click(screen.getByRole("button", { name: "Replace adopted" }));
    expect(onLand).toHaveBeenCalledWith("br-agy", { switchAdopted: true });

    // Close drawer via Escape
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByTestId("tg-branch-checkout")).not.toBeInTheDocument();

    // 5. Detached toggle + restore pruned branch
    fireEvent.click(screen.getByRole("button", { name: "Detached" }));
    fireEvent.click(screen.getByTitle("Restore pruned side branch"));
    expect(onRestore).toHaveBeenCalledWith("br-pruned");

    // 6. Fork, Prune, Reset with confirmation (#16: hidden on u1 Turn 1, available on u2 with includeAnchor + prefillText), and Undo Reset
    fireEvent.click(screen.getAllByTitle("Fork a side branch from this turn")[0]);
    expect(onFork).toHaveBeenCalledWith("u1");
    fireEvent.click(screen.getByTitle("Prune side branch (move to detached)"));
    expect(onPrune).toHaveBeenCalledWith("br-agy");
    const u1Row = screen.getByTestId("tg-row-u1");
    expect(u1Row.querySelector('[title="Reset mainline to this anchor (undoable)"]')).toBeNull();
    const u2Row = screen.getByTestId("tg-row-u2");
    fireEvent.click(u2Row.querySelector('[title="Reset mainline to this anchor (undoable)"]')!);
    expect(onReset).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId("tg-reset-confirm-btn"));
    expect(onReset).toHaveBeenCalledWith("u2", {
      includeAnchor: true,
      prefillText: "Unbranched mainline follow-up turn",
    });
    fireEvent.click(screen.getByRole("button", { name: "Undo reset" }));
    expect(onUndo).toHaveBeenCalledTimes(1);
  });

  it("renders inline AnchorSideBranchesStrip with side-by-side multi-select batch landing and collapsed thoughts", () => {
    const onInspect = vi.fn();
    const onLandBranches = vi.fn();
    const twoActive: SideBranchRecord[] = [
      {
        branchId: "br-1",
        anchorEntryId: "u1",
        agentProfileId: "codex",
        status: "active",
        mainlineEpoch: 1,
        title: "Codex Plan",
        createdAt: "2026-12-16T12:00:00Z",
      },
      {
        branchId: "br-2",
        anchorEntryId: "u1",
        agentProfileId: "agy",
        status: "active",
        mainlineEpoch: 1,
        title: "Agy Plan",
        createdAt: "2026-12-16T12:00:01Z",
      },
    ];

    const expanded = new Set<string>();
    const detailController: EntryDetailController = {
      getEntryDetailState(entryId): EntryDetailViewSnapshot | null {
        if (!expanded.has(entryId)) return null;
        return {
          isExpanded: true,
          isLoading: false,
          hasMore: false,
          isIncomplete: false,
          isStale: false,
          isTimedOut: false,
          hasCrossPageTagMismatch: false,
          detailTag: `done:${entryId}`,
          error: null,
          parts: [
            {
              partIndex: 0,
              kind: "thought",
              partGeneration: "gen_0",
              text: "Private reasoning inside branch 1",
              assembledBytes: 33,
              totalBytes: 33,
              isComplete: true,
              fault: null,
            },
          ],
        };
      },
      expandEntryDetail(entryId) {
        expanded.add(entryId);
      },
      collapseEntryDetail(entryId) {
        expanded.delete(entryId);
      },
      retryEntryDetail(entryId) {
        expanded.add(entryId);
      },
    };

    render(
      <AnchorSideBranchesStrip
        anchorEntryId="u1"
        branches={twoActive}
        detailController={detailController}
        entries={[
          ...entries,
          {
            type: "thought",
            id: "th-br1",
            seq: 7,
            timestamp: "2026-12-16T12:00:02Z",
            branchId: "br-1",
            startedAt: "2026-12-16T12:00:00Z",
            completedAt: "2026-12-16T12:00:02Z",
            durationMs: 2000,
            details: [{ kind: "thought", byteSize: 33, count: 1 }],
            detailTag: "done:th-br1",
          },
          {
            type: "assistant_message",
            id: "msg-br1",
            branchId: "br-1",
            agentId: "codex",
            text: "**Codex markdown reply**",
          },
          {
            type: "assistant_message",
            id: "msg-br2",
            branchId: "br-2",
            agentId: "agy",
            text: "**Agy markdown reply**",
          },
        ]}
        messages={MESSAGES.en}
        onInspectBranch={onInspect}
        onLandBranches={onLandBranches}
      />,
    );

    // Thought starts collapsed
    expect(screen.queryByText("Private reasoning inside branch 1")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Thought/ }));
    expect(screen.getByText("Private reasoning inside branch 1")).toBeInTheDocument();

    // Select BOTH sibling branches and click Land Selected (2)
    const boxes = screen.getAllByRole("checkbox");
    fireEvent.click(boxes[0]);
    fireEvent.click(boxes[1]);
    fireEvent.click(screen.getByTestId("strip-land-selected"));
    expect(onLandBranches).toHaveBeenCalledWith(["br-1", "br-2"], {
      switchAdopted: false,
    });
  });

  it("collapses shared mergeGroupId into ONE Lane 0 node (#1), emits filtered mainlineBreak (#8), and hides Reset on U_1 & tail (#15, #16)", () => {
    const v2Entries: TranscriptEntry[] = [
      { type: "user_prompt", id: "u1", text: "Turn 1 prompt" },
      {
        type: "assistant_message",
        id: "land-a",
        agentId: "codex",
        summaryOfBranchId: "br-a",
        mergeGroupId: "mg-1",
        text: "Codex landed summary",
      },
      {
        type: "assistant_message",
        id: "land-b",
        agentId: "agy",
        summaryOfBranchId: "br-b",
        mergeGroupId: "mg-1",
        text: "Agy landed summary",
      },
      { type: "user_prompt", id: "u2", text: "Middle unbranched turn" },
      { type: "assistant_message", id: "a2", agentId: "codex", text: "Middle reply" },
      { type: "user_prompt", id: "u3", text: "Turn 3 prompt" },
      { type: "assistant_message", id: "a3", agentId: "codex", text: "Tail mainline reply" },
    ];
    const v2Branches: SideBranchRecord[] = [
      {
        branchId: "br-a",
        anchorEntryId: "u1",
        agentProfileId: "codex",
        status: "landed",
        mainlineEpoch: 1,
        summaryEntryId: "land-a",
        mergeGroupId: "mg-1",
        createdAt: "2026-12-17T00:00:00Z",
      },
      {
        branchId: "br-b",
        anchorEntryId: "u1",
        agentProfileId: "agy",
        status: "landed",
        mainlineEpoch: 1,
        summaryEntryId: "land-b",
        mergeGroupId: "mg-1",
        createdAt: "2026-12-17T00:00:01Z",
      },
      {
        branchId: "br-c",
        anchorEntryId: "u3",
        agentProfileId: "agy",
        status: "active",
        mainlineEpoch: 1,
        createdAt: "2026-12-17T00:00:02Z",
      },
    ];

    // #1: Single converged Lane 0 merge node with BOTH dashed land arcs targeting it
    const fullLayout = computeTurnGraphLayout(v2Entries, v2Branches);
    const mergedNode = fullLayout.nodes.find((n) => n.id === "merge:mg-1");
    expect(mergedNode).toBeDefined();
    expect(mergedNode?.lane).toBe(0);
    expect(mergedNode?.mergedBranchIds).toEqual(["br-a", "br-b"]);
    const landEdges = fullLayout.edges.filter(
      (e) => e.kind === "land" && e.toRow === mergedNode?.row && e.toLane === 0,
    );
    expect(landEdges).toHaveLength(2);

    // #8: Filtering by "agy" hides u2/a2 between merge:mg-1 and u3 -> emits mainlineBreak!
    const filteredLayout = computeTurnGraphLayout(v2Entries, v2Branches, {
      providerFilter: "agy",
    });
    const breakEdge = filteredLayout.edges.find((e) => e.kind === "mainlineBreak");
    expect(breakEdge).toBeDefined();
    expect(breakEdge?.skippedTurns).toBe(2);

    // Render and verify Reset hidden on u1 (#16) and tail a3 (#15), plus break pill on filter
    render(
      <TurnGraphD3
        entries={v2Entries}
        sideBranches={v2Branches}
        mainlineEpoch={1}
        messages={MESSAGES.en}
        onResetMainline={vi.fn()}
      />,
    );

    expect(screen.getByTestId("tg-row-merge:mg-1")).toBeInTheDocument();
    expect(
      screen.getByTestId("tg-row-u1").querySelector('[title="Reset mainline to this anchor (undoable)"]'),
    ).toBeNull();
    expect(
      screen.getByTestId("tg-row-a3").querySelector('[title="Reset mainline to this anchor (undoable)"]'),
    ).toBeNull();
    expect(
      screen.getByTestId("tg-row-u2").querySelector('[title="Reset mainline to this anchor (undoable)"]'),
    ).not.toBeNull();

    // Filter to Agy via provider filter -> renders `tg-mainline-break`
    fireEvent.click(screen.getByRole("combobox", { name: "Filter branches by agent" }));
    fireEvent.click(screen.getByRole("option", { name: /agy/i }));
    expect(screen.getByTestId("tg-mainline-break")).toHaveTextContent(/2 turns hidden/);
  });

  it("auto-hides strip when all branches landed (#4), caps 10-model tab strip to <=2 cards (#3), enforces read-only landed archive (#2), and shows summarizing spinner + mainline-parity trace (#12, #13)", () => {
    // 1. #4: Auto-hide strip completely when 0 active branches remain
    const { container: allLandedContainer } = render(
      <AnchorSideBranchesStrip
        anchorEntryId="u1"
        branches={[
          {
            branchId: "br-landed-only",
            anchorEntryId: "u1",
            agentProfileId: "codex",
            status: "landed",
            mainlineEpoch: 1,
            summaryEntryId: "land-1",
            createdAt: "2026-12-17T00:00:00Z",
          },
        ]}
        entries={entries}
        messages={MESSAGES.en}
        onInspectBranch={vi.fn()}
      />,
    );
    expect(allLandedContainer.firstChild).toBeNull();

    // 2. #3 + #12 + #13: 6 active models render scrollable tab bar + at most 2 cards simultaneously + real TraceCluster & telemetry + summarizing spinner
    const sixBranches: SideBranchRecord[] = Array.from({ length: 6 }, (_, i) => ({
      branchId: `br-slot-${i}`,
      anchorEntryId: "u1",
      agentProfileId: i % 2 === 0 ? "codex" : "agy",
      status: "active",
      mainlineEpoch: 1,
      title: `Model Slot ${i + 1}`,
      createdAt: `2026-12-17T00:00:0${i}Z`,
    }));
    const sixEntries: TranscriptEntry[] = [
      { type: "user_prompt", id: "u1", text: "Bench 6 models" },
      {
        type: "thought",
        id: "th-s0",
        seq: 2,
        timestamp: "2026-12-17T00:00:00Z",
        branchId: "br-slot-0",
        startedAt: "2026-12-17T00:00:00Z",
        completedAt: "2026-12-17T00:00:02Z",
        durationMs: 2000,
        details: [{ kind: "thought", byteSize: 40, count: 1 }],
        detailTag: "done:th-s0",
      },
      {
        type: "assistant_message",
        id: "a-s0-1",
        branchId: "br-slot-0",
        agentId: "codex",
        modelLabel: "gpt-5-codex",
        turnDurationMs: 1200,
        turnUsage: { totalTokens: 640 },
        text: "Turn 1 reply from slot 1.",
      },
      { type: "user_prompt", id: "u-s0-2", branchId: "br-slot-0", text: "Second turn" },
      {
        type: "assistant_message",
        id: "a-s0-2",
        branchId: "br-slot-0",
        agentId: "codex",
        modelLabel: "gpt-5-codex",
        text: "Turn 2 reply from slot 1.",
      },
    ];

    const { unmount } = render(
      <AnchorSideBranchesStrip
        anchorEntryId="u1"
        branches={sixBranches}
        entries={sixEntries}
        landingBranchIds={new Set(["br-slot-0"])}
        messages={MESSAGES.en}
        onInspectBranch={vi.fn()}
        onLandBranch={vi.fn()}
      />,
    );
    expect(screen.getAllByRole("tab")).toHaveLength(6);
    expect(screen.getByTestId("branch-compare-grid").querySelectorAll("article.branch-card")).toHaveLength(2);
    // #12: Multi-turn branch shows Summarizing… while landing
    expect(screen.getByText("Summarizing…")).toBeInTheDocument();
    // #13: Real mainline TraceCluster (duration 2.0s + Markdown thought + telemetry 640 tok)
    expect(screen.getByText("2.0s")).toBeInTheDocument();
    expect(screen.getByText("640 tok")).toBeInTheDocument();

    // Switching tab swaps active card without exceeding 2 cards
    fireEvent.click(screen.getByRole("tab", { name: /Model Slot 5/ }));
    expect(screen.getByTestId("branch-card-br-slot-4")).toBeInTheDocument();
    expect(screen.getByTestId("branch-compare-grid").querySelectorAll("article.branch-card")).toHaveLength(2);
    unmount();

    // 3. #2: Landed branch in BranchInspectorDrawer is read-only archive until explicitly reopened via `···` -> Reopen branch
    const onSend = vi.fn();
    render(
      <TurnGraphD3
        entries={entries}
        sideBranches={branches}
        mainlineEpoch={1}
        messages={MESSAGES.en}
        onSendBranchPrompt={onSend}
      />,
    );
    fireEvent.click(screen.getByTestId("tg-row-branch:br-codex"));
    expect(screen.getByTestId("branch-readonly-archive-bar")).toHaveTextContent(
      "Landed to mainline · Read-only archive",
    );
    expect(screen.queryByLabelText("Branch follow-up prompt")).toBeNull();

    // Reopen via overflow `···` menu unlocks the follow-up composer
    fireEvent.click(screen.getByTestId("branch-drawer-more-btn"));
    fireEvent.click(screen.getByTestId("branch-reopen-btn"));
    const reopenedInput = screen.getByLabelText("Branch follow-up prompt");
    fireEvent.change(reopenedInput, { target: { value: "Reopened follow-up" } });
    fireEvent.keyDown(reopenedInput, { key: "Enter", keyCode: 13 });
    expect(onSend).toHaveBeenCalledWith("br-codex", "Reopened follow-up");
  });

  it("collapses completed off-window branches, keeps cross-page landings local, and shares Lane 1 for active orphans", () => {
    const entries: TranscriptEntry[] = [
      {
        id: "u_tail_1",
        type: "user_prompt",
        timestamp: "2026-12-17T12:00:00Z",
        text: "Latest turn",
      },
      {
        id: "land_cross",
        type: "assistant_message",
        timestamp: "2026-12-17T12:00:05Z",
        text: "Landed from earlier anchor",
        agentId: "codex",
        summaryOfBranchId: "br_cross",
        landedBy: "auto",
        isStreaming: false,
      },
    ];

    const completedOlder: SideBranchRecord[] = Array.from({ length: 20 }, (_, i) => ({
      branchId: `br_old_${i}`,
      anchorEntryId: `u_old_${Math.floor(i / 2)}`,
      agentProfileId: i % 2 === 0 ? "codex" : "agy",
      status: "landed",
      mainlineEpoch: 0,
      summaryEntryId: `land_old_${i}`,
      createdAt: "2026-12-17T11:00:00Z",
    }));

    const crossingBranch: SideBranchRecord = {
      branchId: "br_cross",
      anchorEntryId: "u_old_anchor",
      agentProfileId: "codex",
      status: "landed",
      mainlineEpoch: 0,
      summaryEntryId: "land_cross",
      createdAt: "2026-12-17T11:50:00Z",
    };

    // 1. 20 completed older branches + 1 cross-page landing -> ZERO extra lanes!
    const collapsedLayout = computeTurnGraphLayout(
      entries,
      [...completedOlder, crossingBranch],
      { hasMoreBefore: true },
    );
    expect(collapsedLayout.laneCount).toBe(1);
    const earlierNode = collapsedLayout.nodes.find((n) => n.kind === "earlier_anchor_group");
    expect(earlierNode?.collapsedBranchCount).toBe(20);
    const crossLandedNode = collapsedLayout.nodes.find((n) => n.id === "land_cross");
    expect(crossLandedNode?.hasCrossPageContinuation).toBe(true);
    expect(crossLandedNode?.crossPageBranchIds).toEqual(["br_cross"]);
    // With hasMoreBefore=true, first loaded user prompt is NOT Turn 1 of the session.
    const firstLoadedUser = collapsedLayout.nodes.find((n) => n.id === "u_tail_1");
    expect(firstLoadedUser?.isFirstMainlineTurn).toBe(false);

    // 2. Adding 3 active off-window branches keeps all 3 reachable on a single shared Lane 1.
    const activeOrphans: SideBranchRecord[] = [0, 1, 2].map((i) => ({
      branchId: `br_active_${i}`,
      anchorEntryId: `u_old_active_${i}`,
      agentProfileId: "agy",
      status: "active",
      mainlineEpoch: 0,
      createdAt: "2026-12-17T11:55:00Z",
    }));
    const withActiveLayout = computeTurnGraphLayout(
      entries,
      [...completedOlder, crossingBranch, ...activeOrphans],
      { hasMoreBefore: true },
    );
    expect(withActiveLayout.laneCount).toBe(2);
    for (const b of activeOrphans) {
      const node = withActiveLayout.nodes.find((n) => n.id === `branch:${b.branchId}`);
      expect(node).toBeDefined();
      expect(node?.lane).toBe(1);
    }

    // 3. Searching a common keyword still keeps cross-page landings local (no rainbow lane explosion).
    const searchedLayout = computeTurnGraphLayout(
      entries,
      [...completedOlder, crossingBranch],
      { hasMoreBefore: true, query: "codex" },
    );
    expect(searchedLayout.nodes.find((n) => n.id === "land_cross")?.hasCrossPageContinuation).toBe(true);
    expect(searchedLayout.laneCount).toBeLessThanOrEqual(2);

    // 4. Reopened landed branch with `hasUnlandedUpdates: true` stays reachable even when off-window.
    const reopenedOffWindow: SideBranchRecord = {
      branchId: "br_reopened_off",
      anchorEntryId: "u_old_99",
      agentProfileId: "codex",
      status: "landed",
      hasUnlandedUpdates: true,
      mainlineEpoch: 0,
      summaryEntryId: "land_old_99",
      createdAt: "2026-12-17T11:58:00Z",
    };
    const withReopened = computeTurnGraphLayout(
      entries,
      [...completedOlder, reopenedOffWindow],
      { hasMoreBefore: true },
    );
    expect(withReopened.nodes.some((n) => n.id === "branch:br_reopened_off")).toBe(true);

    // 5. When history is fully loaded (`hasMoreBefore: false`), missing anchors stay reachable instead of dead-collapsing.
    const exhaustedLayout = computeTurnGraphLayout(
      entries,
      [completedOlder[0]],
      { hasMoreBefore: false },
    );
    expect(exhaustedLayout.nodes.some((n) => n.id === "branch:br_old_0")).toBe(true);
    expect(exhaustedLayout.laneCount).toBe(2);
  });

  it("consumes focusedBranchId once so clicking Follow resumes mainline auto-follow", () => {
    const entries: TranscriptEntry[] = [
      { id: "u1", type: "user_prompt", timestamp: "2026-12-17T12:00:00Z", text: "One" },
      { id: "a1", type: "assistant_message", timestamp: "2026-12-17T12:00:02Z", text: "Reply 1", agentId: "agy", isStreaming: false },
    ];
    const branches: SideBranchRecord[] = [
      { branchId: "br-1", anchorEntryId: "u1", agentProfileId: "codex", status: "active", mainlineEpoch: 0, createdAt: "2026-12-17T12:00:03Z" },
    ];
    const onClearFocus = vi.fn();
    render(
      <div className="context-body">
        <TurnGraphD3
          entries={entries}
          sideBranches={branches}
          focusedBranchId="br-1"
          onClearFocusedBranch={onClearFocus}
          messages={MESSAGES.en}
        />
      </div>,
    );
    // Focusing a branch pauses auto-follow and surfaces the Follow button.
    const followBtn = screen.getByTestId("tg-follow-resume-btn");
    expect(followBtn).toHaveTextContent("Follow");
    fireEvent.click(followBtn);
    expect(onClearFocus).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId("tg-follow-resume-btn")).toBeNull();
  });
});
