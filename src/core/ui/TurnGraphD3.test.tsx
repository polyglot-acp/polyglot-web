import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import type { SideBranchRecord, TranscriptEntry } from "../api/types";
import { TurnGraphD3 } from "./TurnGraphD3";
import { computeTurnGraphLayout } from "./turnGraphLayout";

describe("TurnGraphD3 (ADR 0007 M2)", () => {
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
  ];

  it("computes deterministic Lane-0 mainline and Lane 1..k fork/land edges", () => {
    const layout = computeTurnGraphLayout(entries, branches);
    expect(layout.laneCount).toBe(3);
    expect(layout.nodes.map((n) => [n.id, n.lane])).toEqual([
      ["u1", 0],
      ["branch:br-codex", 1],
      ["branch:br-agy", 2],
      ["land-1", 0],
    ]);
    expect(layout.edges.some((e) => e.kind === "fork" && e.toLane === 1)).toBe(true);
    expect(layout.edges.some((e) => e.kind === "fork" && e.toLane === 2)).toBe(true);
    expect(layout.edges.some((e) => e.kind === "land" && e.fromLane === 1 && e.toLane === 0)).toBe(
      true,
    );
  });

  it("renders D3 SVG circles/paths and invokes Fork, Land, Prune, Reset callbacks", () => {
    const onFork = vi.fn();
    const onLand = vi.fn();
    const onPrune = vi.fn();
    const onReset = vi.fn();

    const { container } = render(
      <TurnGraphD3
        entries={entries}
        sideBranches={branches}
        mainlineEpoch={1}
        onFork={onFork}
        onLand={onLand}
        onPrune={onPrune}
        onResetMainline={onReset}
      />,
    );

    expect(screen.getByText(/Turn Graph · Epoch #1/)).toBeInTheDocument();
    expect(container.querySelectorAll("svg g.tg-nodes circle").length).toBe(4);
    expect(container.querySelectorAll("svg g.tg-edges path").length).toBe(4);

    fireEvent.click(screen.getAllByTitle("Fork side branch from this turn")[0]);
    expect(onFork).toHaveBeenCalledWith("u1");

    fireEvent.click(screen.getByTitle("Adopt / Land branch onto mainline"));
    expect(onLand).toHaveBeenCalledWith("br-agy");

    fireEvent.click(screen.getByTitle("Prune side branch"));
    expect(onPrune).toHaveBeenCalledWith("br-agy");

    fireEvent.click(screen.getAllByTitle("Reset mainline to this anchor")[0]);
    expect(onReset).toHaveBeenCalledWith("u1");
  });
});
