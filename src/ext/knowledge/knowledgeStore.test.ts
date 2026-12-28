import { describe, expect, it } from "vitest";

import type { HubNodeInfo } from "../../core/api/types";
import goldenBundle from "./__fixtures__/knowledge_v1_golden.json";
import {
  buildKnowledgeSessionItems,
  classifyTimeBucket,
  createInitialKnowledgeState,
  filterKnowledgeSessions,
  getTagDisplayLabel,
  groupSessionsByTimeWindow,
  groupSessionsByTopicFolder,
  INBOX_FOLDER_ID,
  knowledgeReducer,
  normalizeTagName,
  resolveTagToCanonicalId,
  selectPrimaryAuthorityNode,
} from "./knowledgeStore";
import type { CurationPatch, KnowledgeSnapshot } from "./types";

const goldenSnapshot = (
  goldenBundle.envelopes.find((e) => e.type === "knowledge.snapshot.res")?.payload as {
    snapshot: KnowledgeSnapshot;
  }
).snapshot;

describe("knowledgeStore", () => {
  it("hydrates golden snapshot, folds aliases without corrupting tag counts, and does not skip revs on partial patch pages", () => {
    let state = knowledgeReducer(createInitialKnowledgeState(), {
      type: "APPLY_SNAPSHOT",
      snapshot: goldenSnapshot,
      syncedAtMs: 1798344600000,
    });

    expect(state.hydrated).toBe(true);
    expect(state.rev).toBe(7);
    expect(Object.keys(state.foldersById)).toHaveLength(2);
    expect(getTagDisplayLabel("tag-docs", state.tagsById)).toBe("docs");
    expect(normalizeTagName("  #Demo_App  ")).toBe("demo-app");
    expect(state.tagsById["tag-demo-app"]?.usageCount).toBe(12);

    // Alias "documentation" already exists in golden snapshot
    expect(
      resolveTagToCanonicalId("#Documentation", state.tagsById, state.aliasesByNorm),
    ).toBe("tag-docs");

    // Apply rev 8 merge_tag_alias patch with currentRev=10 -> rev stops at 8 (never skips 9..10)
    const aliasPatch: CurationPatch = {
      patchId: "patch-compact-8",
      clientOpId: "op-compact-008",
      rev: 8,
      baseRev: 7,
      actor: "agent",
      deviceId: "node_desktop_example0001",
      ops: [
        {
          op: "merge_tag_alias",
          aliasNormalized: "specs",
          canonicalTagId: "tag-docs",
          reason: "compaction_synonym_fold",
        },
      ],
      createdAtMs: 1798344700000,
    };
    state = knowledgeReducer(state, {
      type: "APPLY_PATCHES",
      patches: [aliasPatch],
      currentRev: 10,
    });

    expect(state.rev).toBe(8);
    expect(state.tagsById["tag-demo-app"]?.usageCount).toBe(12);
    expect(resolveTagToCanonicalId("SPECS", state.tagsById, state.aliasesByNorm)).toBe(
      "tag-docs",
    );

    const nodes: HubNodeInfo[] = [
      {
        nodeId: "node_desktop_example0001",
        name: "Home Desktop",
        online: true,
        sessions: [
          {
            id: "sess_arch_1",
            nodeId: "node_desktop_example0001",
            title: "ADR 0016 Architecture Review",
            updatedAt: "2026-12-27T04:00:00Z",
          },
        ],
      },
      {
        nodeId: "node_mobile_example0002",
        name: "Polyglot PDA",
        online: true,
        sessions: [
          {
            id: "sess_example0001",
            nodeId: "node_mobile_example0002",
            title: "API Schema Guidelines",
            updatedAt: "2026-12-27T03:00:00Z",
          },
        ],
      },
    ];

    const items = buildKnowledgeSessionItems(state, nodes);
    expect(items).toHaveLength(2);

    // Filter by retired alias "documentation" and "specs" -> both match the docs session!
    const byDocAlias = filterKnowledgeSessions(items, state, { tagOrAlias: "documentation" });
    expect(byDocAlias.map((i) => i.sessionId)).toEqual(["sess_example0001"]);

    const bySpecs = filterKnowledgeSessions(items, state, { tagOrAlias: "#SPECS" });
    expect(bySpecs.map((i) => i.sessionId)).toEqual(["sess_example0001"]);

    // Filter by Inbox returns only unfiled desktop session
    const inbox = filterKnowledgeSessions(items, state, { folderId: INBOX_FOLDER_ID });
    expect(inbox.map((i) => i.sessionId)).toEqual(["sess_arch_1"]);
  });

  it("enforces userPinned immutability during authority patch replay while permitting user updates", () => {
    let state = knowledgeReducer(createInitialKnowledgeState(), {
      type: "APPLY_SNAPSHOT",
      snapshot: goldenSnapshot,
    });

    // User pins and files the session into fld-docs-example
    state = knowledgeReducer(state, {
      type: "APPLY_PATCHES",
      currentRev: 8,
      patches: [
        {
          patchId: "p-user-pin",
          clientOpId: "op-user-pin",
          rev: 8,
          baseRev: 7,
          actor: "user",
          deviceId: "web-1",
          ops: [
            {
              op: "file_session",
              anchor: {
                nodeId: "node_mobile_example0002",
                sessionId: "sess_example0001",
                entryId: null,
              },
              folderId: "fld-docs-example",
              tags: ["tag-docs"],
              userPinned: true,
            },
          ],
          createdAtMs: 1798344800000,
        },
      ],
    });

    const key = "node_mobile_example0002::sess_example0001";
    expect(state.overlaysBySessionKey[key]?.userPinned).toBe(true);

    // Agent attempts to move folder and unpin -> MUST be blocked to stay converged with Authority
    state = knowledgeReducer(state, {
      type: "APPLY_PATCHES",
      currentRev: 9,
      patches: [
        {
          patchId: "p-agent-move",
          clientOpId: "op-agent-move",
          rev: 9,
          baseRev: 8,
          actor: "agent",
          deviceId: "node_desktop_example0001",
          ops: [
            {
              op: "file_session",
              anchor: {
                nodeId: "node_mobile_example0002",
                sessionId: "sess_example0001",
                entryId: null,
              },
              folderId: "fld-workspace-example",
              userPinned: false,
            },
          ],
          createdAtMs: 1798344900000,
        },
      ],
    });

    expect(state.overlaysBySessionKey[key]?.folderId).toBe("fld-docs-example");
    expect(state.overlaysBySessionKey[key]?.userPinned).toBe(true);
  });

  it("groups sessions accurately into Today / This Week / This Month / Earlier with pinned-first ordering", () => {
    const nowMs = new Date(2026, 11, 27, 15, 30, 0).getTime(); // Dec 27, 2026 15:30 local
    const todayTs = new Date(2026, 11, 27, 9, 0, 0).getTime();
    const todayOlderPinnedTs = new Date(2026, 11, 27, 8, 0, 0).getTime();
    const weekTs = new Date(2026, 11, 24, 12, 0, 0).getTime(); // 3 days ago
    const monthTs = new Date(2026, 11, 10, 12, 0, 0).getTime(); // 17 days ago
    const earlierTs = new Date(2026, 10, 1, 12, 0, 0).getTime(); // 56 days ago

    expect(classifyTimeBucket(todayTs, nowMs)).toBe("today");
    expect(classifyTimeBucket(weekTs, nowMs)).toBe("week");
    expect(classifyTimeBucket(monthTs, nowMs)).toBe("month");
    expect(classifyTimeBucket(earlierTs, nowMs)).toBe("earlier");

    const state = knowledgeReducer(createInitialKnowledgeState(), {
      type: "APPLY_SNAPSHOT",
      snapshot: {
        ...goldenSnapshot,
        overlays: [
          {
            anchor: { nodeId: "n1", sessionId: "s-today-pinned", entryId: null },
            folderId: "fld-docs-example",
            topicTags: ["tag-docs"],
            digestSummary: "Pinned morning drill",
            userPinned: true,
            updatedBy: "user",
            updatedAtMs: todayOlderPinnedTs,
          },
          {
            anchor: { nodeId: "n1", sessionId: "s-today-newer", entryId: null },
            folderId: "fld-docs-example",
            topicTags: [],
            digestSummary: "Afternoon follow-up",
            userPinned: false,
            updatedBy: "agent",
            updatedAtMs: todayTs,
          },
          {
            anchor: { nodeId: "n1", sessionId: "s-week", entryId: null },
            folderId: "fld-workspace-example",
            topicTags: ["tag-demo-app"],
            digestSummary: "Weekly sync notes",
            userPinned: false,
            updatedBy: "agent",
            updatedAtMs: weekTs,
          },
          {
            anchor: { nodeId: "n1", sessionId: "s-month", entryId: null },
            folderId: null,
            topicTags: [],
            digestSummary: "Mid-month exploration",
            userPinned: false,
            updatedBy: "agent",
            updatedAtMs: monthTs,
          },
          {
            anchor: { nodeId: "n1", sessionId: "s-earlier", entryId: null },
            folderId: null,
            topicTags: [],
            digestSummary: "Older archive note",
            userPinned: false,
            updatedBy: "agent",
            updatedAtMs: earlierTs,
          },
        ],
      },
    });

    const items = buildKnowledgeSessionItems(state, [
      { nodeId: "n1", name: "Desktop Host", online: true, sessions: [] },
    ]);
    const timeGroups = groupSessionsByTimeWindow(items, nowMs);

    expect(timeGroups.map((g) => g.bucket)).toEqual(["today", "week", "month", "earlier"]);
    expect(timeGroups[0].items.map((i) => i.sessionId)).toEqual([
      "s-today-pinned",
      "s-today-newer",
    ]);

    const folderGroups = groupSessionsByTopicFolder(items, state);
    expect(folderGroups.map((g) => g.name)).toEqual([
      "Documentation & Specs",
      "Demo Workspace",
      "Inbox",
    ]);
  });

  it("selects Primary Authority via positive capability/role priority over acpd_daemon and workers", () => {
    // Explicit knowledgeAuthority capability wins over plain desktop
    const byCapability = selectPrimaryAuthorityNode([
      { nodeId: "desk-1", name: "Desktop", kind: "desktop", online: true },
      {
        nodeId: "daemon-auth",
        name: "Authority Daemon",
        kind: "acpd_daemon",
        online: true,
        capabilities: { knowledgeAuthority: true },
      },
    ]);
    expect(byCapability?.nodeId).toBe("daemon-auth");

    // Explicit role === "authority" wins over plain desktop
    const byRole = selectPrimaryAuthorityNode([
      { nodeId: "desk-1", name: "Desktop", kind: "desktop", online: true },
      { nodeId: "role-auth", name: "Role Host", kind: "acpd_daemon", role: "authority", online: true },
    ]);
    expect(byRole?.nodeId).toBe("role-auth");

    // Positive desktop kind wins over acpd_daemon and worker (never a negative blacklist)
    const desktopOverDaemon = selectPrimaryAuthorityNode([
      { nodeId: "daemon-1", name: "Cloud Daemon", kind: "acpd_daemon", online: true },
      { nodeId: "worker-1", name: "Cloud Worker", kind: "worker", online: true },
      { nodeId: "desk-offline", name: "Offline Mac", kind: "desktop", online: false },
      { nodeId: "desk-home", name: "Home Desktop", kind: "desktop", online: true },
    ]);
    expect(desktopOverDaemon?.nodeId).toBe("desk-home");

    // When Desktop is offline, persistent acpd_daemon wins over ephemeral worker
    const daemonOverWorker = selectPrimaryAuthorityNode([
      { nodeId: "worker-1", name: "Cloud Worker", kind: "worker", online: true },
      { nodeId: "desk-offline", name: "Offline Mac", kind: "desktop", online: false },
      { nodeId: "daemon-1", name: "Cloud Daemon", kind: "acpd_daemon", online: true },
    ]);
    expect(daemonOverWorker?.nodeId).toBe("daemon-1");

    // Single headless daemon still falls back cleanly
    const singleDaemon = selectPrimaryAuthorityNode([
      { nodeId: "daemon-only", name: "Solo Daemon", kind: "acpd_daemon", online: true },
    ]);
    expect(singleDaemon?.nodeId).toBe("daemon-only");
    expect(selectPrimaryAuthorityNode([])).toBeNull();
  });
});
