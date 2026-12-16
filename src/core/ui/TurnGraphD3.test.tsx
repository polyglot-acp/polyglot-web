import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import type { SideBranchRecord, TranscriptEntry } from "../api/types";
import { TurnGraphD3 } from "./TurnGraphD3";
import { computeTurnGraphLayout } from "./turnGraphLayout";

describe("TurnGraphD3 (ADR 0007 M2 + M3)", () => {
  const entries: TranscriptEntry[] = [
    {
      type: "user_prompt",
      id: "u1",
      text: "Compare architectures for acme/demo-app",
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

  it("computes deterministic Lane-0 mainline, Lane 1..k fork/land edges, and tag/pinned filtering", () => {
    const layout = computeTurnGraphLayout(entries, branches);
    expect(layout.laneCount).toBe(3);
    expect(layout.nodes.map((n) => [n.id, n.lane])).toEqual([
      ["u1", 0],
      ["branch:br-codex", 1],
      ["branch:br-agy", 2],
      ["land-1", 0],
    ]);
    expect(layout.edges.some((e) => e.kind === "fork" && e.toLane === 1)).toBe(true);
    expect(layout.edges.some((e) => e.kind === "land" && e.fromLane === 1 && e.toLane === 0)).toBe(
      true,
    );

    const pinnedOnly = computeTurnGraphLayout(entries, branches, {
      filter: "pinned",
    });
    expect(pinnedOnly.nodes.some((n) => n.id === "branch:br-codex")).toBe(true);
    expect(pinnedOnly.nodes.some((n) => n.id === "branch:br-agy")).toBe(false);
  });

  it("renders D3 SVG and drives full M3 CRUD (checkout follow-up, switch-adopted, pin/rename/tag, restore)", () => {
    const onFork = vi.fn();
    const onLand = vi.fn();
    const onPrune = vi.fn();
    const onRestore = vi.fn();
    const onUpdate = vi.fn();
    const onSend = vi.fn();
    const onReset = vi.fn();

    const { container } = render(
      <TurnGraphD3
        entries={entries}
        sideBranches={branches}
        mainlineEpoch={1}
        onFork={onFork}
        onLand={onLand}
        onPrune={onPrune}
        onRestoreBranch={onRestore}
        onUpdateBranch={onUpdate}
        onSendBranchPrompt={onSend}
        onResetMainline={onReset}
      />,
    );

    expect(screen.getByText(/Turn Graph · Epoch #1/)).toBeInTheDocument();
    expect(container.querySelectorAll("svg g.tg-nodes circle").length).toBe(4);

    // Switch adopted from landed codex to active agy sibling at same anchor.
    fireEvent.click(screen.getByTitle("Switch adopted reply to this branch"));
    expect(onLand).toHaveBeenCalledWith("br-agy", { switchAdopted: true });

    // Pin + inline rename/tag curation.
    fireEvent.click(screen.getByTitle("Pin branch"));
    expect(onUpdate).toHaveBeenCalledWith("br-agy", { pinned: true });

    fireEvent.click(screen.getAllByTitle("Rename & tag branch")[1]);
    fireEvent.change(screen.getByLabelText("Branch title"), {
      target: { value: "Hybrid Rail Proposal" },
    });
    fireEvent.change(screen.getByLabelText("Branch tags"), {
      target: { value: "ui, m3" },
    });
    fireEvent.click(screen.getByText("Save"));
    expect(onUpdate).toHaveBeenCalledWith("br-agy", {
      title: "Hybrid Rail Proposal",
      tags: ["ui", "m3"],
    });

    // Checkout agy branch and send interactive multi-turn follow-up.
    fireEvent.click(screen.getByTestId("tg-row-branch:br-agy"));
    expect(screen.getByTestId("tg-branch-checkout")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Branch follow-up prompt"), {
      target: { value: "Add virtualization metrics" },
    });
    fireEvent.click(screen.getByTitle("Send branch follow-up"));
    expect(onSend).toHaveBeenCalledWith("br-agy", "Add virtualization metrics");

    // Show detached and restore pruned branch.
    fireEvent.click(screen.getByLabelText("Detached"));
    fireEvent.click(screen.getByTitle("Restore pruned side branch"));
    expect(onRestore).toHaveBeenCalledWith("br-pruned");

    fireEvent.click(screen.getAllByTitle("Fork side branch from this turn")[0]);
    expect(onFork).toHaveBeenCalledWith("u1");
    fireEvent.click(screen.getByTitle("Prune side branch"));
    expect(onPrune).toHaveBeenCalledWith("br-agy");
    fireEvent.click(screen.getAllByTitle("Reset mainline to this anchor")[0]);
    expect(onReset).toHaveBeenCalledWith("u1");
  });
});
