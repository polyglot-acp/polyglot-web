import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type {
  ApprovalDetailViewSnapshot,
  EntryDetailController,
  EntryDetailViewSnapshot,
  HubNodeInfo,
  RemoteApprovalRequest,
  RemoteSessionState,
} from "../api/types";
import { MESSAGES } from "../i18n/messages";
import { RemoteTranscriptView } from "./RemoteTranscriptView";
import {
  buildEntryAssetCacheKey,
  RemoteBlobImageCache,
} from "./remoteBlobImageCache";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const SYNTH_NODE: HubNodeInfo = {
  nodeId: "node_synth",
  name: "Synth Desktop",
  online: true,
};

function makeBaseSession(
  overrides?: Partial<RemoteSessionState>,
): RemoteSessionState {
  return {
    nodeId: "node_synth",
    sessionId: "sess_synth",
    header: {
      id: "sess_synth",
      nodeId: "node_synth",
      title: "Catalog UI Test",
      status: "idle",
      workspacePath: "/workspace/synth",
    },
    seq: 10,
    entries: [
      {
        type: "user_prompt",
        id: "u_1",
        seq: 1,
        timestamp: "2026-01-01T00:00:00Z",
        text: "Inspect the build output",
        textSlice: { offsetBytes: 0, lengthBytes: 24, totalBytes: 24, isComplete: true },
      },
      {
        type: "thought",
        id: "th_1",
        seq: 2,
        timestamp: "2026-01-01T00:00:01Z",
        startedAt: "2026-01-01T00:00:01Z",
        completedAt: "2026-01-01T00:00:02Z",
        durationMs: 1000,
        details: [{ kind: "thought", byteSize: 120, count: 1 }],
        detailTag: "tag_th_1",
      },
      {
        type: "tool_call",
        id: "tc_1",
        seq: 3,
        timestamp: "2026-01-01T00:00:03Z",
        toolCallId: "call_1",
        title: "Capture screenshot",
        kind: "execute",
        status: "completed",
        durationMs: 250,
        changedFiles: [],
        details: [
          { kind: "tool_output", byteSize: 64, count: 1 },
          { kind: "image", byteSize: 4096, count: 1 },
        ],
        detailTag: "tag_tc_1",
      },
      {
        type: "local_shell",
        id: "sh_1",
        seq: 4,
        timestamp: "2026-01-01T00:00:04Z",
        command: "npm test",
        workingDirectory: "/workspace/synth",
        exitCode: null,
        isRunning: true,
        durationMs: null,
        sharedWithAgent: false,
        contextDelivered: false,
        details: [{ kind: "shell_stdout", byteSize: 256, count: 1 }],
        detailTag: "tag_sh_1",
      },
    ],
    totalEntryCount: 4,
    hasMoreBefore: false,
    nextBeforeCursor: null,
    configOptions: [],
    pendingApprovals: [],
    queuedPrompts: [],
    isQueuePaused: false,
    steerPhase: "idle",
    steerBuffer: [],
    backgroundTasks: [],
    transientChildCompletions: [],
    mainlineEpoch: 0,
    sideBranches: [],
    branchHandles: [],
    plan: [],
    loading: false,
    ...overrides,
  };
}

describe("Catalog/Detail UI behaviors (Behaviors 1, 5d, 6, 7, 8)", () => {
  it("Behavior 1: never expanding across scroll, disconnect/reconnect, and resubscribe issues 0 detail requests and 0 HTTP tool-image requests", () => {
    const expandSpy = vi.fn();
    const retrySpy = vi.fn();
    const loadImageSpy = vi.fn(async () => ({ ok: true, src: "blob:unused" }));
    const controller: EntryDetailController = {
      getEntryDetailState: () => null,
      expandEntryDetail: expandSpy,
      collapseEntryDetail: vi.fn(),
      retryEntryDetail: retrySpy,
      loadEntryAssetImage: loadImageSpy,
    };

    const session = makeBaseSession();
    const { container, rerender } = render(
      <RemoteTranscriptView
        session={session}
        node={SYNTH_NODE}
        wsStatus="connected"
        demoMode={false}
        decidingApprovalIds={new Set()}
        messages={MESSAGES.en}
        detailController={controller}
        onDecideApproval={vi.fn()}
      />,
    );

    // Scroll container
    fireEvent.scroll(container);

    // Simulate WS disconnect -> reconnect -> resubscribe snapshot with higher seq
    rerender(
      <RemoteTranscriptView
        session={session}
        node={SYNTH_NODE}
        wsStatus="reconnecting"
        demoMode={false}
        decidingApprovalIds={new Set()}
        messages={MESSAGES.en}
        detailController={controller}
        onDecideApproval={vi.fn()}
      />,
    );
    rerender(
      <RemoteTranscriptView
        session={{ ...session, seq: 15 }}
        node={SYNTH_NODE}
        wsStatus="connected"
        demoMode={false}
        decidingApprovalIds={new Set()}
        messages={MESSAGES.en}
        detailController={controller}
        onDecideApproval={vi.fn()}
      />,
    );

    expect(expandSpy).not.toHaveBeenCalled();
    expect(retrySpy).not.toHaveBeenCalled();
    expect(loadImageSpy).not.toHaveBeenCalled();
  });

  it("Behavior 5d UI: expanded shell card stale after resync preserves old body, shows stale banner, and triggers manual Retry on click", () => {
    const retrySpy = vi.fn();
    const detailState: EntryDetailViewSnapshot = {
      isExpanded: true,
      isLoading: false,
      parts: [
        {
          partIndex: 0,
          kind: "shell_stdout",
          partGeneration: "g1",
          text: "preserved-pre-disconnect-stdout",
          assembledBytes: 31,
          totalBytes: 31,
          isComplete: true,
          fault: null,
        },
      ],
      detailTag: "tag_sh_1",
      hasMore: false,
      isIncomplete: true,
      isStale: true,
      hasCrossPageTagMismatch: false,
      error: null,
      isTimedOut: false,
    };

    const controller: EntryDetailController = {
      getEntryDetailState: (entryId) => (entryId === "sh_1" ? detailState : null),
      expandEntryDetail: vi.fn(),
      collapseEntryDetail: vi.fn(),
      retryEntryDetail: retrySpy,
    };

    render(
      <RemoteTranscriptView
        session={makeBaseSession()}
        node={SYNTH_NODE}
        wsStatus="connected"
        demoMode={false}
        decidingApprovalIds={new Set()}
        messages={MESSAGES.en}
        detailController={controller}
        onDecideApproval={vi.fn()}
      />,
    );

    // Card initializes expanded from controller state (R7#2) and shows preserved body + stale banner.
    expect(screen.getByText(/preserved-pre-disconnect-stdout/)).toBeTruthy();
    expect(screen.getByTestId("detail-incomplete-banner")).toBeTruthy();
    expect(screen.getByText(MESSAGES.en.detailStaleNotice)).toBeTruthy();

    fireEvent.click(screen.getByTestId("detail-retry-btn"));
    expect(retrySpy).toHaveBeenCalledWith("sh_1", "tag_sh_1", null);
  });

  it("Behavior 6: oversized pending permission & cross-session approvals allow immediate Approve/Reject, show partial notice, and load more on click", () => {
    const onDecide = vi.fn();
    const onLoadMore = vi.fn();

    const permissionApproval: RemoteApprovalRequest = {
      approvalId: "appr_perm_1",
      sessionId: "sess_synth",
      kind: "permission",
      receivedAt: "2026-01-01T00:00:05Z",
      permission: {
        title: "Apply large migration patch",
        toolName: "apply_patch",
        options: [
          { optionId: "opt_allow", name: "Approve", kind: "allow_once" },
          { optionId: "opt_reject", name: "Reject", kind: "reject_once" },
        ],
        changedFiles: [
          { path: "src/db/migration.sql", addedLines: 120, removedLines: 10, isDeleted: false },
        ],
        details: [{ kind: "tool_input", byteSize: 40000, count: 1 }],
        inlineDetail: [
          {
            kind: "tool_input",
            partIndex: 0,
            partGeneration: "g1",
            replaced: false,
            encoding: "text",
            data: "-- page 1 inline preview",
            slice: { offsetBytes: 0, lengthBytes: 24, totalBytes: 40000, isComplete: false },
          },
        ],
        hasMoreDetail: true,
        nextDetailCursor: { partIndex: 0, partGeneration: "g1", byteOffset: 24 },
        totalDetailBytes: 40000,
      },
    };

    const dispatchApproval: RemoteApprovalRequest = {
      approvalId: "appr_disp_1",
      sessionId: "sess_synth",
      kind: "cross_session_dispatch",
      receivedAt: "2026-01-01T00:00:06Z",
      crossSessionDispatch: {
        id: "disp_1",
        targetSessionId: "sess_child",
        targetSessionTitle: "Child Worker",
        prompt: "Initial chunk of huge prompt...",
        promptSlice: {
          offsetBytes: 0,
          lengthBytes: 31,
          totalBytes: 20000,
          isComplete: false,
        },
        delegationChain: [],
        delegationDepth: 1,
        maxDelegationDepth: 3,
        isSameProject: true,
        willCreateSession: false,
        hasMoreDetail: true,
        nextDetailCursor: { partIndex: 0, partGeneration: "g_p", byteOffset: 31 },
        totalDetailBytes: 20000,
      },
    };

    const session = makeBaseSession({
      pendingApprovals: [permissionApproval, dispatchApproval],
    });
    const detailsMap = new Map<string, ApprovalDetailViewSnapshot>();

    render(
      <RemoteTranscriptView
        session={session}
        node={SYNTH_NODE}
        wsStatus="connected"
        demoMode={false}
        decidingApprovalIds={new Set()}
        messages={MESSAGES.en}
        approvalDetailsById={detailsMap}
        onLoadMoreApprovalDetail={onLoadMore}
        onDecideApproval={onDecide}
      />,
    );

    // Partial-content notices visible on both oversized approvals.
    const partialNotices = screen.getAllByText(MESSAGES.en.approvalPartialContentNotice);
    expect(partialNotices).toHaveLength(2);

    // Load more button triggers onLoadMoreApprovalDetail for permission approval.
    const loadMoreButtons = screen.getAllByText(MESSAGES.en.detailLoadMoreAction);
    expect(loadMoreButtons).toHaveLength(2);
    fireEvent.click(loadMoreButtons[0]);
    expect(onLoadMore).toHaveBeenCalledWith(permissionApproval);

    // Approve and Reject remain immediately clickable without waiting for page 2+.
    const approveBtn = screen.getByRole("button", { name: "Approve" });
    const rejectBtn = screen.getByRole("button", { name: "Reject" });
    expect((approveBtn as HTMLButtonElement).disabled).toBe(false);
    expect((rejectBtn as HTMLButtonElement).disabled).toBe(false);

    fireEvent.click(approveBtn);
    expect(onDecide).toHaveBeenCalledWith(permissionApproval, {
      kind: "permission_selected",
      optionId: "opt_allow",
    });

    fireEvent.click(screen.getByRole("button", { name: "Deny" }));
    expect(onDecide).toHaveBeenCalledWith(dispatchApproval, {
      kind: "cross_session_decision",
      decision: "deny",
    });
  });

  it("Behavior 7 UI: expanding tool card fetches ImageAssetRef via HTTP Blob URL (with Authorization header) and revokes on unmount", async () => {
    const revokedUrls: string[] = [];
    const blobCache = new RemoteBlobImageCache({
      createObjectUrl: () => "blob:synth/tool-img-1",
      revokeObjectUrl: (u) => revokedUrls.push(u),
    });

    const fetchMock = vi.fn(async () => {
      return new Response(new Uint8Array([137, 80, 78, 71]), {
        status: 200,
        headers: { "Content-Type": "image/png" },
      });
    });
    vi.stubGlobal("fetch", fetchMock);

    const toolDetail: EntryDetailViewSnapshot = {
      isExpanded: true,
      isLoading: false,
      parts: [
        {
          partIndex: 0,
          kind: "image",
          partGeneration: "g_img",
          text: "",
          image: {
            kind: "image",
            partIndex: 0,
            partGeneration: "g_img",
            replaced: false,
            assetId: "asset_shot_1",
            mimeType: "image/png",
            byteSize: 4096,
            width: 800,
            height: 600,
            source: {
              kind: "entry_asset",
              sessionId: "sess_synth",
              entryId: "tc_1",
              traceEntryId: null,
              assetId: "asset_shot_1",
            },
          },
          assembledBytes: 4096,
          totalBytes: 4096,
          isComplete: true,
          fault: null,
        },
      ],
      detailTag: "tag_tc_1",
      hasMore: false,
      isIncomplete: false,
      isStale: false,
      hasCrossPageTagMismatch: false,
      error: null,
      isTimedOut: false,
    };

    let isToolExpanded = false;
    const controller: EntryDetailController = {
      getEntryDetailState: (entryId) =>
        entryId === "tc_1" && isToolExpanded ? toolDetail : null,
      expandEntryDetail: (entryId) => {
        if (entryId === "tc_1") isToolExpanded = true;
      },
      collapseEntryDetail: (entryId) => {
        if (entryId === "tc_1") isToolExpanded = false;
      },
      retryEntryDetail: vi.fn(),
      loadEntryAssetImage: async (source) => {
        const key = buildEntryAssetCacheKey(
          "https://hub.example.invalid#1",
          "node_synth",
          source.sessionId,
          source.entryId,
          source.assetId,
        );
        const entry = await blobCache.getOrFetch(key, async () => {
          const resp = await fetch(
            `https://hub.example.invalid/v1/nodes/node_synth/files/raw?sessionId=${source.sessionId}&entryId=${source.entryId}&assetId=${source.assetId}`,
            { headers: { Authorization: "Bearer pgt_synth_tok" } },
          );
          return { blob: await resp.blob(), contentType: "image/png" };
        });
        return { ok: true, src: entry.objectUrl };
      },
    };

    const { unmount } = render(
      <RemoteTranscriptView
        session={makeBaseSession()}
        node={SYNTH_NODE}
        wsStatus="connected"
        demoMode={false}
        decidingApprovalIds={new Set()}
        messages={MESSAGES.en}
        detailController={controller}
        onDecideApproval={vi.fn()}
      />,
    );

    // Before expanding, zero HTTP image requests.
    expect(fetchMock).not.toHaveBeenCalled();

    // Expand the tool card.
    fireEvent.click(screen.getByText("Capture screenshot"));

    const img = await waitFor(() => screen.getByRole("img"));
    expect(img.getAttribute("src")).toBe("blob:synth/tool-img-1");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [reqUrl, reqInit] = fetchMock.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ];
    expect(reqUrl).toContain("/v1/nodes/node_synth/files/raw");
    expect(reqUrl).not.toContain("pgt_synth_tok");
    expect((reqInit.headers as Record<string, string>).Authorization).toBe(
      "Bearer pgt_synth_tok",
    );

    // Unmount and simulate session cleanup revoking Blob URLs.
    unmount();
    blobCache.revokeAll(true);
    expect(revokedUrls).toEqual(["blob:synth/tool-img-1"]);
  });

  it("Behavior 8 UI: sanitizes untrusted remote detail Markdown through DOMPurify without injecting raw HTML/scripts", () => {
    const xssPayload =
      'Safe heading\n\n<script>window.__xss_ran = true</script><img src="x" onerror="window.__xss_img = true" />[click](javascript:alert(1))';

    const thoughtDetail: EntryDetailViewSnapshot = {
      isExpanded: true,
      isLoading: false,
      parts: [
        {
          partIndex: 0,
          kind: "thought",
          partGeneration: "g_th",
          text: xssPayload,
          assembledBytes: xssPayload.length,
          totalBytes: xssPayload.length,
          isComplete: true,
          fault: null,
        },
      ],
      detailTag: "tag_th_1",
      hasMore: false,
      isIncomplete: false,
      isStale: false,
      hasCrossPageTagMismatch: false,
      error: null,
      isTimedOut: false,
    };

    const controller: EntryDetailController = {
      getEntryDetailState: (entryId) => (entryId === "th_1" ? thoughtDetail : null),
      expandEntryDetail: vi.fn(),
      collapseEntryDetail: vi.fn(),
      retryEntryDetail: vi.fn(),
    };

    const { container } = render(
      <RemoteTranscriptView
        session={makeBaseSession()}
        node={SYNTH_NODE}
        wsStatus="connected"
        demoMode={false}
        decidingApprovalIds={new Set()}
        messages={MESSAGES.en}
        detailController={controller}
        onDecideApproval={vi.fn()}
      />,
    );

    // Thought card is expanded from controller state and renders sanitized Markdown.
    expect(screen.getByText(/Safe heading/)).toBeTruthy();
    expect(container.querySelector("script")).toBeNull();
    const imgs = container.querySelectorAll("img");
    for (const img of imgs) {
      expect(img.getAttribute("onerror")).toBeNull();
    }
    const links = container.querySelectorAll("a");
    for (const link of links) {
      expect(link.getAttribute("href") ?? "").not.toMatch(/^javascript:/i);
    }
  });

  it("preserves expanded row state across virtualized unmount/remount from detailController (R7#2)", () => {
    const thoughtDetail: EntryDetailViewSnapshot = {
      isExpanded: true,
      isLoading: false,
      parts: [
        {
          partIndex: 0,
          kind: "thought",
          partGeneration: "g_th",
          text: "Expanded reasoning survives scroll remount",
          assembledBytes: 42,
          totalBytes: 42,
          isComplete: true,
          fault: null,
        },
      ],
      detailTag: "tag_th_1",
      hasMore: false,
      isIncomplete: false,
      isStale: false,
      hasCrossPageTagMismatch: false,
      error: null,
      isTimedOut: false,
    };

    const controller: EntryDetailController = {
      getEntryDetailState: (entryId) => (entryId === "th_1" ? thoughtDetail : null),
      expandEntryDetail: vi.fn(),
      collapseEntryDetail: vi.fn(),
      retryEntryDetail: vi.fn(),
    };

    const first = render(
      <RemoteTranscriptView
        session={makeBaseSession()}
        node={SYNTH_NODE}
        wsStatus="connected"
        demoMode={false}
        decidingApprovalIds={new Set()}
        messages={MESSAGES.en}
        detailController={controller}
        onDecideApproval={vi.fn()}
      />,
    );
    expect(screen.getByText(/Expanded reasoning survives scroll remount/)).toBeTruthy();
    first.unmount();

    // Remounting (simulating virtualizer scrolling the row back into view) keeps it expanded.
    render(
      <RemoteTranscriptView
        session={makeBaseSession()}
        node={SYNTH_NODE}
        wsStatus="connected"
        demoMode={false}
        decidingApprovalIds={new Set()}
        messages={MESSAGES.en}
        detailController={controller}
        onDecideApproval={vi.fn()}
      />,
    );
    expect(screen.getByText(/Expanded reasoning survives scroll remount/)).toBeTruthy();
  });

  it("shows incomplete banner and Retry button on ApprovalCard when approvalDetail is incomplete with hasMore=false (R5 UI)", () => {
    const onLoadMore = vi.fn();
    const permissionApproval: RemoteApprovalRequest = {
      approvalId: "appr_inc_1",
      sessionId: "sess_synth",
      kind: "permission",
      receivedAt: "2026-01-01T00:00:07Z",
      permission: {
        title: "Patch config",
        toolName: "apply_patch",
        options: [{ optionId: "opt_allow", name: "Approve", kind: "allow_once" }],
        changedFiles: [],
        details: [{ kind: "tool_input", byteSize: 4000, count: 1 }],
        inlineDetail: [],
        hasMoreDetail: false,
        nextDetailCursor: null,
        totalDetailBytes: 4000,
      },
    };

    const detailsMap = new Map<string, ApprovalDetailViewSnapshot>([
      [
        "appr_inc_1",
        {
          approvalId: "appr_inc_1",
          isLoading: false,
          parts: [],
          hasMore: false,
          nextCursor: null,
          isIncomplete: true,
          error: null,
          isTimedOut: false,
        },
      ],
    ]);

    render(
      <RemoteTranscriptView
        session={makeBaseSession({ pendingApprovals: [permissionApproval] })}
        node={SYNTH_NODE}
        wsStatus="connected"
        demoMode={false}
        decidingApprovalIds={new Set()}
        messages={MESSAGES.en}
        approvalDetailsById={detailsMap}
        onLoadMoreApprovalDetail={onLoadMore}
        onDecideApproval={vi.fn()}
      />,
    );

    expect(screen.getByText(MESSAGES.en.detailIncompleteNotice)).toBeTruthy();
    fireEvent.click(screen.getByText(MESSAGES.en.detailRetryAction));
    expect(onLoadMore).toHaveBeenCalledWith(permissionApproval);
  });
});
