import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import type { HostTurnMeta, TranscriptEntry } from "../api/types";
import { MESSAGES } from "../i18n/messages";
import { TranscriptEntryList } from "./TranscriptEntryList";
import { groupTranscriptBlocks } from "./transcriptBlocks";

describe("ADR 0019 Host Maintenance Turns (Web)", () => {
  const pillMeta: HostTurnMeta = {
    origin: "host",
    presentation: "pill",
    touchActivityTimestamp: false,
    hostTurnId: "ht-web-1",
    pillMeta: {
      label: "Distilled knowledge",
      icon: "sparkle",
    },
  };

  const sampleEntries: TranscriptEntry[] = [
    {
      type: "user_prompt",
      id: "u1",
      text: "How should we structure ADR 0019?",
    },
    {
      type: "assistant_message",
      id: "a1",
      text: "Use an orthogonal turnMeta primitive.",
      isStreaming: false,
    },
    {
      type: "user_prompt",
      id: "u2",
      text: "Distill durable conclusions.",
      turnMeta: pillMeta,
    },
    {
      type: "tool_call",
      id: "tc2",
      toolCallId: "tc-kb-1",
      title: "polyglot_kb_crystallize",
      kind: "execute",
      status: "completed",
      durationMs: 120,
      changedFiles: [],
      details: [],
      detailTag: "tag-1",
      turnMeta: pillMeta,
    },
    {
      type: "assistant_message",
      id: "a2",
      text: "Crystallized 1 card.",
      isStreaming: false,
      turnMeta: pillMeta,
    },
    {
      type: "user_prompt",
      id: "u3",
      text: "Hidden housekeeping check",
      turnMeta: {
        origin: "host",
        presentation: "hidden",
        hostTurnId: "ht-hidden-1",
      },
    },
  ];

  it("groups contiguous pill entries by hostTurnId and hides hidden turns", () => {
    const blocks = groupTranscriptBlocks(sampleEntries);
    expect(blocks).toHaveLength(3);
    expect(blocks[0].kind).toBe("entry");
    expect(blocks[1].kind).toBe("entry");
    expect(blocks[2].kind).toBe("host_turn_pill");
    if (blocks[2].kind === "host_turn_pill") {
      expect(blocks[2].hostTurnId).toBe("ht-web-1");
      expect(blocks[2].entries.map((e) => e.id)).toEqual(["u2", "tc2", "a2"]);
    }
  });

  it("renders a collapsed pill and expands details on click", () => {
    render(
      <TranscriptEntryList
        entries={sampleEntries}
        sessionSettled
        messages={MESSAGES.en}
      />,
    );

    expect(screen.getByText("Distilled knowledge")).toBeTruthy();
    expect(screen.getByText("3 steps")).toBeTruthy();
    expect(screen.queryByText("Hidden housekeeping check")).toBeNull();
    expect(screen.queryByText("Crystallized 1 card.")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: /Distilled knowledge/i }));
    expect(screen.getByText(/Crystallized 1 card\./)).toBeTruthy();
    expect(screen.getByText(/polyglot_kb_crystallize/)).toBeTruthy();
  });
});
