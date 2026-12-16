import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import type { SideBranchRecord, TranscriptEntry } from "../api/types";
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
      text: "Inspecting zero-copy buffer boundaries.",
      agentId: "codex",
      branchId: "br-codex",
      startedAt: "2026-12-16T12:00:00Z",
      completedAt: "2026-12-16T12:00:02Z",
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

    // Explicit secondary Replace Adopted triggers confirmation, then sends `switchAdopted: true`
    fireEvent.click(screen.getByRole("button", { name: "Replace adopted" }));
    const confirmBtns = screen.getAllByRole("button", { name: "Replace adopted" });
    fireEvent.click(confirmBtns[confirmBtns.length - 1]);
    expect(onLand).toHaveBeenCalledWith("br-agy", { switchAdopted: true });

    // Close drawer via Escape
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByTestId("tg-branch-checkout")).not.toBeInTheDocument();

    // 5. Detached toggle + restore pruned branch
    fireEvent.click(screen.getByRole("button", { name: "Detached" }));
    fireEvent.click(screen.getByTitle("Restore pruned side branch"));
    expect(onRestore).toHaveBeenCalledWith("br-pruned");

    // 6. Fork, Prune, Reset with confirmation, and Undo Reset
    fireEvent.click(screen.getAllByTitle("Fork a side branch from this turn")[0]);
    expect(onFork).toHaveBeenCalledWith("u1");
    fireEvent.click(screen.getByTitle("Prune side branch (move to detached)"));
    expect(onPrune).toHaveBeenCalledWith("br-agy");
    fireEvent.click(screen.getAllByTitle("Reset mainline to this anchor (undoable)")[0]);
    expect(onReset).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId("tg-reset-confirm-btn"));
    expect(onReset).toHaveBeenCalledWith("u1");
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

    render(
      <AnchorSideBranchesStrip
        anchorEntryId="u1"
        branches={twoActive}
        entries={[
          ...entries,
          {
            type: "thought",
            id: "th-br1",
            branchId: "br-1",
            text: "Private reasoning inside branch 1",
            completedAt: "2026-12-16T12:00:02Z",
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
});
