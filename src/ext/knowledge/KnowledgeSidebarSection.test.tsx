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
      {
        id: "sess_unfiled_live",
        nodeId: "dev_desktop_home",
        title: "Streaming Remote Session",
        status: "running",
        updatedAt: new Date(2026, 11, 27, 14, 55, 0).toISOString(),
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

    expect(screen.getByText("Sports & Table Tennis")).toBeInTheDocument();
    expect(screen.getByText("Polyglot Architecture")).toBeInTheDocument();
    expect(screen.getByText("Inbox")).toBeInTheDocument();
    expect(screen.getByText("Fan A Racket Setup")).toBeInTheDocument();
    expect(screen.getByText(/Picked 87\.7g Fan A blade/)).toBeInTheDocument();
    expect(screen.getByTestId("kb-pinned-badge-sess_tt_pinned")).toBeInTheDocument();
    expect(screen.queryByText("tag-table-tennis")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Pin placement: Fan A Racket Setup" }));
    expect(onToggleSessionPin).toHaveBeenCalledWith(
      { nodeId: "dev_pda_android", sessionId: "sess_tt_pinned", entryId: null },
      false,
    );

    fireEvent.click(screen.getByRole("button", { name: "#table-tennis" }));
    expect(screen.getByText("Fan A Racket Setup")).toBeInTheDocument();
    expect(screen.queryByText("ADR 0016 Relay Review")).not.toBeInTheDocument();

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

  it("preserves unsaved popover edits on unfiled sessions when nodes stream updates (R4) and files cleanly", async () => {
    const state = buildFixtureState();
    const onFileSession = vi.fn(async () => true);

    const { rerender } = render(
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

    fireEvent.click(screen.getByRole("button", { name: "File: Streaming Remote Session" }));
    expect(await screen.findByText("File & Tag Session")).toBeInTheDocument();

    const folderSelect = screen.getByLabelText("Topic folder") as HTMLSelectElement;
    fireEvent.change(folderSelect, { target: { value: "fld-sports-tt" } });
    fireEvent.click(screen.getByRole("checkbox"));

    const tagInput = screen.getByRole("textbox", { name: "Canonical tags" });
    fireEvent.change(tagInput, { target: { value: "pingpong" } });
    expect(screen.getByText("Folds into #table-tennis")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Add" }));

    const digestInput = screen.getByLabelText("1-line digest") as HTMLInputElement;
    fireEvent.change(digestInput, { target: { value: "Unsaved user draft" } });

    // Simulate incoming streaming node/session delta while popover stays open
    const updatedNodes: HubNodeInfo[] = FIXTURE_NODES.map((n) =>
      n.nodeId === "dev_desktop_home"
        ? {
            ...n,
            sessions: n.sessions?.map((s) =>
              s.id === "sess_unfiled_live"
                ? { ...s, updatedAt: new Date(2026, 11, 27, 14, 59, 0).toISOString() }
                : s,
            ),
          }
        : n,
    );
    rerender(
      <KnowledgeSidebarSection
        state={state}
        authorityNode={updatedNodes[0]}
        wsStatus="connected"
        nodes={updatedNodes}
        activeRemoteRef={null}
        locale="en"
        nowMs={NOW_MS}
        onSelectRemoteSession={vi.fn()}
        onFileSession={onFileSession}
        onToggleSessionPin={vi.fn(async () => true)}
        onRefresh={vi.fn()}
      />,
    );

    // Unsaved edits must survive the nodes update untouched
    expect(folderSelect.value).toBe("fld-sports-tt");
    expect(digestInput.value).toBe("Unsaved user draft");

    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(onFileSession).toHaveBeenCalledWith({
        anchor: {
          nodeId: "dev_desktop_home",
          sessionId: "sess_unfiled_live",
          entryId: null,
        },
        folderId: "fld-sports-tt",
        tags: ["tag-table-tennis"],
        userPinned: true,
        digestSummary: "Unsaved user draft",
      });
    });
  });

  it("renders gracefully on narrow mobile viewport (360x792) and supports offline empty state", () => {
    const onSwitchToProjects = vi.fn();
    Object.defineProperty(window, "innerWidth", { value: 360, configurable: true });
    Object.defineProperty(window, "innerHeight", { value: 792, configurable: true });

    const { rerender } = render(
      <div style={{ width: 320 }}>
        <KnowledgeSidebarSection
          state={buildFixtureState()}
          authorityNode={FIXTURE_NODES[0]}
          wsStatus="connected"
          nodes={FIXTURE_NODES}
          activeRemoteRef={{ nodeId: "dev_pda_android", sessionId: "sess_tt_pinned" }}
          locale="zh"
          nowMs={NOW_MS}
          onSelectRemoteSession={vi.fn()}
          onFileSession={vi.fn(async () => true)}
          onToggleSessionPin={vi.fn(async () => true)}
          onRefresh={vi.fn()}
        />
      </div>,
    );

    expect(screen.getByTestId("knowledge-sidebar-section")).toBeInTheDocument();
    expect(screen.getByTestId("kb-active-session-pill")).toBeInTheDocument();
    expect(screen.getByText("运行中")).toBeInTheDocument();

    rerender(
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
