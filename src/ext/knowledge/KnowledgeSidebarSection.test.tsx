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
            nodeId: "node_mobile_example0002",
            sessionId: "sess_docs_pinned",
            entryId: null,
          },
          folderId: "fld-docs-example",
          topicTags: ["tag-docs"],
          digestSummary: "Reviewed acme/demo-app API schema guidelines and drafted v1 endpoint examples.",
          userPinned: true,
          updatedBy: "user",
          updatedAtMs: new Date(2026, 11, 27, 10, 0, 0).getTime(), // Today
        },
        {
          anchor: {
            nodeId: "node_desktop_example0001",
            sessionId: "sess_arch_week",
            entryId: null,
          },
          folderId: "fld-workspace-example",
          topicTags: ["tag-demo-app"],
          digestSummary: "Finalized ADR 0016 stateless relay tenant boundary.",
          userPinned: false,
          updatedBy: "agent",
          updatedAtMs: new Date(2026, 11, 23, 10, 0, 0).getTime(), // This Week
        },
        {
          anchor: {
            nodeId: "node_desktop_example0001",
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
    nodeId: "node_desktop_example0001",
    name: "Home Desktop",
    online: true,
    sessions: [
      {
        id: "sess_arch_week",
        nodeId: "node_desktop_example0001",
        title: "ADR 0016 Relay Review",
        updatedAt: new Date(2026, 11, 23, 10, 0, 0).toISOString(),
      },
      {
        id: "sess_inbox_month",
        nodeId: "node_desktop_example0001",
        title: "Coffee Grinder Notes",
        updatedAt: new Date(2026, 11, 8, 10, 0, 0).toISOString(),
      },
      {
        id: "sess_unfiled_live",
        nodeId: "node_desktop_example0001",
        title: "Streaming Remote Session",
        status: "running",
        updatedAt: new Date(2026, 11, 27, 14, 55, 0).toISOString(),
      },
    ],
  },
  {
    nodeId: "node_mobile_example0002",
    name: "Polyglot PDA",
    online: true,
    sessions: [
      {
        id: "sess_docs_pinned",
        nodeId: "node_mobile_example0002",
        title: "API Schema Guidelines",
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

    expect(screen.getByText("Documentation & Specs")).toBeInTheDocument();
    expect(screen.getByText("Demo Workspace")).toBeInTheDocument();
    expect(screen.getByText("Inbox")).toBeInTheDocument();
    expect(screen.getByText("API Schema Guidelines")).toBeInTheDocument();
    expect(screen.getByText(/Reviewed acme\/demo-app API schema guidelines/)).toBeInTheDocument();
    expect(screen.getByTestId("kb-pinned-badge-sess_docs_pinned")).toBeInTheDocument();
    expect(screen.queryByText("tag-docs")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Pin placement: API Schema Guidelines" }));
    expect(onToggleSessionPin).toHaveBeenCalledWith(
      { nodeId: "node_mobile_example0002", sessionId: "sess_docs_pinned", entryId: null },
      false,
    );

    fireEvent.click(screen.getByRole("button", { name: "#docs" }));
    expect(screen.getByText("API Schema Guidelines")).toBeInTheDocument();
    expect(screen.queryByText("ADR 0016 Relay Review")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Clear filters/ }));
    fireEvent.click(screen.getByRole("tab", { name: "Time" }));

    expect(screen.getByTestId("kb-time-bucket-today")).toHaveTextContent("API Schema Guidelines");
    expect(screen.getByTestId("kb-time-bucket-week")).toHaveTextContent("ADR 0016 Relay Review");
    expect(screen.getByTestId("kb-time-bucket-month")).toHaveTextContent("Coffee Grinder Notes");

    // Alias-folded search query ("documentation" -> matches #docs session)
    rerender(
      <KnowledgeSidebarSection
        state={state}
        authorityNode={FIXTURE_NODES[0]}
        wsStatus="connected"
        nodes={FIXTURE_NODES}
        activeRemoteRef={null}
        searchQuery="documentation"
        locale="en"
        nowMs={NOW_MS}
        onSelectRemoteSession={onSelectRemoteSession}
        onFileSession={vi.fn(async () => true)}
        onToggleSessionPin={onToggleSessionPin}
        onRefresh={vi.fn()}
      />,
    );
    expect(screen.getByText("API Schema Guidelines")).toBeInTheDocument();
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
    fireEvent.change(folderSelect, { target: { value: "fld-docs-example" } });
    fireEvent.click(screen.getByRole("checkbox"));

    const tagInput = screen.getByRole("textbox", { name: "Canonical tags" });
    fireEvent.change(tagInput, { target: { value: "documentation" } });
    expect(screen.getByText("Folds into #docs")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Add" }));

    const digestInput = screen.getByLabelText("1-line digest") as HTMLInputElement;
    fireEvent.change(digestInput, { target: { value: "Unsaved user draft" } });

    // Simulate incoming streaming node/session delta while popover stays open
    const updatedNodes: HubNodeInfo[] = FIXTURE_NODES.map((n) =>
      n.nodeId === "node_desktop_example0001"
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
    expect(folderSelect.value).toBe("fld-docs-example");
    expect(digestInput.value).toBe("Unsaved user draft");

    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(onFileSession).toHaveBeenCalledWith({
        anchor: {
          nodeId: "node_desktop_example0001",
          sessionId: "sess_unfiled_live",
          entryId: null,
        },
        folderId: "fld-docs-example",
        tags: ["tag-docs"],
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
          activeRemoteRef={{ nodeId: "node_mobile_example0002", sessionId: "sess_docs_pinned" }}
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
