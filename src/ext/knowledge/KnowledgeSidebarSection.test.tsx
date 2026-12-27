import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import type { HubNodeInfo } from "../../core/api/types";
import goldenBundle from "./__fixtures__/knowledge_v1_golden.json";
import { KnowledgeSidebarSection } from "./KnowledgeSidebarSection";
import { createInitialKnowledgeState, knowledgeReducer } from "./knowledgeStore";
import type { KnowledgeSnapshot } from "./types";

const goldenSnapshot = (
  goldenBundle.envelopes.find((e) => e.type === "knowledge.snapshot.res")?.payload as {
    snapshot: KnowledgeSnapshot;
  }
).snapshot;

const NOW_MS = new Date(2026, 11, 27, 15, 0, 0).getTime();

function buildFixtureState() {
  return knowledgeReducer(createInitialKnowledgeState(), {
    type: "APPLY_SNAPSHOT",
    syncedAtMs: NOW_MS,
    snapshot: {
      ...goldenSnapshot,
      overlays: [
        {
          anchor: {
            nodeId: "dev_pda_android",
            sessionId: "sess_tt_pinned",
            entryId: null,
          },
          folderId: "fld-sports-tt",
          topicTags: ["tag-table-tennis"],
          digestSummary: "Picked 87.7g Fan A blade (D09C + Rozena) and booked EATT 1v1 trial.",
          userPinned: true,
          updatedBy: "user",
          updatedAtMs: new Date(2026, 11, 27, 10, 0, 0).getTime(), // Today
        },
        {
          anchor: {
            nodeId: "dev_desktop_home",
            sessionId: "sess_arch_week",
            entryId: null,
          },
          folderId: "fld-polyglot-dev",
          topicTags: ["tag-polyglot"],
          digestSummary: "Finalized ADR 0016 stateless relay tenant boundary.",
          userPinned: false,
          updatedBy: "agent",
          updatedAtMs: new Date(2026, 11, 23, 10, 0, 0).getTime(), // This Week
        },
        {
          anchor: {
            nodeId: "dev_desktop_home",
            sessionId: "sess_inbox_month",
            entryId: null,
          },
          folderId: null,
          topicTags: [],
          digestSummary: "Draft notes on hand-pour coffee grind curves.",
          userPinned: false,
          updatedBy: "agent",
          updatedAtMs: new Date(2026, 11, 8, 10, 0, 0).getTime(), // This Month
        },
      ],
    },
  });
}

const FIXTURE_NODES: HubNodeInfo[] = [
  {
    nodeId: "dev_desktop_home",
    name: "Home Desktop",
    online: true,
    sessions: [
      {
        id: "sess_arch_week",
        nodeId: "dev_desktop_home",
        title: "ADR 0016 Relay Review",
        updatedAt: new Date(2026, 11, 23, 10, 0, 0).toISOString(),
      },
      {
        id: "sess_inbox_month",
        nodeId: "dev_desktop_home",
        title: "Coffee Grinder Notes",
        updatedAt: new Date(2026, 11, 8, 10, 0, 0).toISOString(),
      },
    ],
  },
  {
    nodeId: "dev_pda_android",
    name: "Polyglot PDA",
    online: true,
    sessions: [
      {
        id: "sess_tt_pinned",
        nodeId: "dev_pda_android",
        title: "Fan A Racket Setup",
        updatedAt: new Date(2026, 11, 27, 10, 0, 0).toISOString(),
      },
    ],
  },
];

describe("KnowledgeSidebarSection", () => {
  it("renders Topic Folders, Dynamic Time View (Today/Week/Month), userPinned badge, and alias-folded tag filtering", () => {
    const state = buildFixtureState();
    const onSelectRemoteSession = vi.fn();
    const onToggleSessionPin = vi.fn(async () => true);

    const { rerender } = render(
      <KnowledgeSidebarSection
        state={state}
        authorityNode={FIXTURE_NODES[0]}
        wsStatus="connected"
        nodes={FIXTURE_NODES}
        activeRemoteRef={null}
        locale="en"
        nowMs={NOW_MS}
        onSelectRemoteSession={onSelectRemoteSession}
        onFileSession={vi.fn(async () => true)}
        onToggleSessionPin={onToggleSessionPin}
        onRefresh={vi.fn()}
      />,
    );

    // Topics view displays clean folder names, 1-line digests, canonical tag pills, and zero raw tag- IDs
    expect(screen.getByText("Sports & Table Tennis")).toBeInTheDocument();
    expect(screen.getByText("Polyglot Architecture")).toBeInTheDocument();
    expect(screen.getByText("Inbox")).toBeInTheDocument();
    expect(screen.getByText("Fan A Racket Setup")).toBeInTheDocument();
    expect(screen.getByText(/Picked 87\.7g Fan A blade/)).toBeInTheDocument();
    expect(screen.getByTestId("kb-pinned-badge-sess_tt_pinned")).toBeInTheDocument();
    expect(screen.queryByText("tag-table-tennis")).not.toBeInTheDocument();

    // Clicking pin toggle emits onToggleSessionPin with flipped boolean
    fireEvent.click(screen.getByRole("button", { name: "Pin placement: Fan A Racket Setup" }));
    expect(onToggleSessionPin).toHaveBeenCalledWith(
      { nodeId: "dev_pda_android", sessionId: "sess_tt_pinned", entryId: null },
      false,
    );

    // Filter by canonical tag chip #table-tennis
    fireEvent.click(screen.getByRole("button", { name: "#table-tennis" }));
    expect(screen.getByText("Fan A Racket Setup")).toBeInTheDocument();
    expect(screen.queryByText("ADR 0016 Relay Review")).not.toBeInTheDocument();

    // Clear filter and switch to Dynamic Time View
    fireEvent.click(screen.getByRole("button", { name: /Clear filters/ }));
    fireEvent.click(screen.getByRole("tab", { name: "Time" }));

    expect(screen.getByTestId("kb-time-bucket-today")).toHaveTextContent("Fan A Racket Setup");
    expect(screen.getByTestId("kb-time-bucket-week")).toHaveTextContent("ADR 0016 Relay Review");
    expect(screen.getByTestId("kb-time-bucket-month")).toHaveTextContent("Coffee Grinder Notes");

    // Alias-folded search query ("pingpong" -> matches #table-tennis session)
    rerender(
      <KnowledgeSidebarSection
        state={state}
        authorityNode={FIXTURE_NODES[0]}
        wsStatus="connected"
        nodes={FIXTURE_NODES}
        activeRemoteRef={null}
        searchQuery="pingpong"
        locale="en"
        nowMs={NOW_MS}
        onSelectRemoteSession={onSelectRemoteSession}
        onFileSession={vi.fn(async () => true)}
        onToggleSessionPin={onToggleSessionPin}
        onRefresh={vi.fn()}
      />,
    );
    expect(screen.getByText("Fan A Racket Setup")).toBeInTheDocument();
    expect(screen.queryByText("ADR 0016 Relay Review")).not.toBeInTheDocument();
  });

  it("files a session via compact popover with folder, userPinned toggle, and alias-folded tag attachment", async () => {
    const state = buildFixtureState();
    const onFileSession = vi.fn(async () => true);

    render(
      <KnowledgeSidebarSection
        state={state}
        authorityNode={FIXTURE_NODES[0]}
        wsStatus="connected"
        nodes={FIXTURE_NODES}
        activeRemoteRef={null}
        locale="en"
        nowMs={NOW_MS}
        onSelectRemoteSession={vi.fn()}
        onFileSession={onFileSession}
        onToggleSessionPin={vi.fn(async () => true)}
        onRefresh={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "File: Coffee Grinder Notes" }));

    expect(await screen.findByText("File & Tag Session")).toBeInTheDocument();

    // Select folder "Sports & Table Tennis"
    const folderSelect = screen.getByLabelText("Topic folder");
    fireEvent.change(folderSelect, { target: { value: "fld-sports-tt" } });

    // Toggle userPinned on
    fireEvent.click(screen.getByRole("checkbox"));

    // Type retired alias "pingpong" -> shows alias-fold hint and attaches canonical tag-table-tennis
    const tagInput = screen.getByRole("textbox", { name: "Canonical tags" });
    fireEvent.change(tagInput, { target: { value: "pingpong" } });
    expect(screen.getByText("Folds into #table-tennis")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Add" }));

    // Save emits file_session mutation to authority
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(onFileSession).toHaveBeenCalledWith({
        anchor: {
          nodeId: "dev_desktop_home",
          sessionId: "sess_inbox_month",
          entryId: null,
        },
        folderId: "fld-sports-tt",
        tags: ["tag-table-tennis"],
        userPinned: true,
        digestSummary: "Draft notes on hand-pour coffee grind curves.",
      });
    });
  });

  it("renders graceful offline / no-authority empty state without blocking navigation back to Projects", () => {
    const onSwitchToProjects = vi.fn();

    render(
      <KnowledgeSidebarSection
        state={createInitialKnowledgeState()}
        authorityNode={null}
        wsStatus="disconnected"
        nodes={[]}
        activeRemoteRef={null}
        locale="en"
        onSelectRemoteSession={vi.fn()}
        onFileSession={vi.fn(async () => false)}
        onToggleSessionPin={vi.fn(async () => false)}
        onRefresh={vi.fn()}
        onSwitchToProjects={onSwitchToProjects}
      />,
    );

    expect(screen.getByTestId("kb-offline-empty-state")).toBeInTheDocument();
    expect(screen.getByText("Knowledge authority offline")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Back to Projects" }));
    expect(onSwitchToProjects).toHaveBeenCalledTimes(1);
  });
});
