import {
  getEntrySubagentId,
  type AssistantMessageEntry,
  type BranchLandedBy,
  type BranchReturnPolicy,
  type BranchTurnStatus,
  type SideBranchRecord,
  type TranscriptEntry,
} from "../api/types";
import type { Messages } from "../i18n/messages";
import {
  resolveAgentDisplayName,
  resolveBranchDisplayLabel,
  stripMarkdownForPreview,
} from "./branchHelpers";

export type TurnGraphFilter = "all" | "active" | "landed" | "pinned";

export interface TurnGraphNode {
  id: string;
  row: number;
  lane: number;
  kind:
    | "mainline_user"
    | "mainline_assistant"
    | "mainline_landed"
    | "side_branch"
    | "earlier_anchor_group";
  label: string;
  preview: string;
  agentId?: string | null;
  branchId?: string | null;
  mergeGroupId?: string | null;
  mergedBranchIds?: string[];
  mergedEntryIds?: string[];
  mergedAgentIds?: string[];
  status?: "active" | "landed" | "detached";
  entryId?: string;
  resetAnchorEntryId?: string;
  userPromptText?: string;
  anchorEntryId?: string;
  summaryEntryId?: string | null;
  originalMainlineIndex?: number;
  isFirstMainlineTurn?: boolean;
  isLastMainlineEntry?: boolean;
  pinned?: boolean;
  tags?: string[];
  turnCount?: number;
  isStreaming?: boolean;
  landedBy?: BranchLandedBy;
  returnPolicy?: BranchReturnPolicy;
  turnStatus?: BranchTurnStatus;
  hasUnlandedUpdates?: boolean;
  worktreePath?: string | null;
  detached: boolean;
  /** Number of completed, wholly-older branches collapsed into an `earlier_anchor_group` row. */
  collapsedBranchCount?: number;
  /** Branch IDs whose fork anchor lies before the loaded page but landed on this visible node. */
  crossPageBranchIds?: string[];
  hasCrossPageContinuation?: boolean;
}

export interface TurnGraphEdge {
  id: string;
  fromRow: number;
  fromLane: number;
  toRow: number;
  toLane: number;
  kind: "mainline" | "mainlineBreak" | "fork" | "land";
  skippedTurns?: number;
  branchId?: string | null;
  anchorEntryId?: string | null;
  summaryEntryId?: string | null;
}

export interface TurnGraphLayout {
  nodes: TurnGraphNode[];
  edges: TurnGraphEdge[];
  laneCount: number;
}

export interface ComputeTurnGraphLayoutOptions {
  showDetached?: boolean;
  filter?: TurnGraphFilter;
  providerFilter?: string;
  query?: string;
  agentNameById?: ReadonlyMap<string, string>;
  streamingBranchIds?: ReadonlySet<string>;
  messages?: Messages;
  hasMoreBefore?: boolean;
  focusedBranchId?: string | null;
}

function formatThoughtDurationPreview(
  startedAt?: string,
  completedAt?: string | null,
  durationMs?: number | null,
): string {
  let ms = typeof durationMs === "number" && durationMs >= 0 ? durationMs : null;
  if (ms === null && startedAt && completedAt) {
    const delta = Date.parse(completedAt) - Date.parse(startedAt);
    if (Number.isFinite(delta) && delta >= 0) ms = delta;
  }
  if (ms === null) return "Thought";
  if (ms < 1000) return `Thought · ${Math.round(ms)}ms`;
  const seconds = ms / 1000;
  return seconds < 10
    ? `Thought · ${seconds.toFixed(1)}s`
    : `Thought · ${Math.round(seconds)}s`;
}

function summarizeEntry(entry: TranscriptEntry): string {
  switch (entry.type) {
    case "user_prompt":
    case "assistant_message":
      return stripMarkdownForPreview(entry.text).slice(0, 96);
    case "thought":
      return formatThoughtDurationPreview(
        entry.startedAt,
        entry.completedAt,
        entry.durationMs,
      );
    case "tool_call":
      return `${entry.title} (${entry.status})`;
    case "local_shell":
      return `$ ${entry.command}`.slice(0, 96);
    case "provider_handoff":
      return `Switched to ${entry.toAgentName}`;
    case "compaction":
      return entry.summary
        ? stripMarkdownForPreview(entry.summary).slice(0, 96)
        : `Context compacted (${entry.status})`;
    case "child_completion":
      return `${entry.childTitle || entry.childSessionId} (${entry.status})`.slice(0, 96);
  }
}

function matchesBranchFilter(
  branch: SideBranchRecord,
  preview: string,
  agentName: string,
  filter: TurnGraphFilter,
  providerFilter: string,
  queryLower: string,
): boolean {
  if (filter === "active" && branch.status !== "active") return false;
  if (filter === "landed" && branch.status !== "landed") return false;
  if (filter === "pinned" && !branch.pinned) return false;
  if (providerFilter && providerFilter !== "all" && branch.agentProfileId !== providerFilter) {
    return false;
  }
  if (!queryLower) return true;
  const hay = [
    branch.title ?? "",
    branch.agentProfileId,
    agentName,
    ...(branch.tags ?? []),
    preview,
  ]
    .join(" ")
    .toLowerCase();
  return hay.includes(queryLower);
}

/**
 * Deterministic Aerospace Git-rail layout for ADR 0007 v2 Turn Graph:
 * - Lane 0 is always the canonical linear `main` spine.
 * - Consecutive mainline landed entries sharing a `mergeGroupId` collapse into
 *   ONE converged Lane 0 merge node (`Merged · A + B`) with all sibling dashed
 *   `land` arcs converging into that single node (#1).
 * - Filtered views track original mainline indices and emit `mainlineBreak`
 *   edges (`skippedTurns`) whenever visible mainline turns are non-contiguous (#8).
 * - First mainline turn (`U_1`) and latest active tail mainline entry are tagged
 *   so Reset Mainline guards enforce closed-interval / non-empty invariants (#15, #16).
 */
export function computeTurnGraphLayout(
  entries: TranscriptEntry[],
  sideBranches: SideBranchRecord[],
  options: ComputeTurnGraphLayoutOptions = {},
): TurnGraphLayout {
  const showDetached = options.showDetached ?? false;
  const filter = options.filter ?? "all";
  const providerFilter = options.providerFilter ?? "all";
  const queryLower = (options.query ?? "").trim().toLowerCase();
  const agentNameById = options.agentNameById;
  const streamingSet = options.streamingBranchIds;
  const messages = options.messages;
  const hasMoreBefore = options.hasMoreBefore ?? false;
  const focusedBranchId = options.focusedBranchId ?? null;
  const isFilteredView =
    filter !== "all" || (providerFilter !== "" && providerFilter !== "all");

  const mainlineEntries = entries.filter(
    (e) =>
      !e.branchId &&
      !getEntrySubagentId(e) &&
      (showDetached || !e.detached) &&
      (e.type === "user_prompt" || e.type === "assistant_message"),
  );

  // Identify first active mainline turn (U_1) and last active mainline entry for #15/#16 guards.
  // When older history has not been loaded yet (`hasMoreBefore`), the window's first entry is
  // NOT Turn 1 of the session.
  const activeMainlineEntries = mainlineEntries.filter((e) => !e.detached);
  const firstActiveUserEntry =
    activeMainlineEntries.find((e) => e.type === "user_prompt") ??
    activeMainlineEntries[0];
  const firstActiveMainlineId = hasMoreBefore
    ? null
    : (firstActiveUserEntry?.id ?? null);
  const lastActiveMainlineId =
    activeMainlineEntries[activeMainlineEntries.length - 1]?.id ?? null;

  const branchPreviewById = new Map<string, string>();
  const branchUserTurnsById = new Map<string, number>();
  const branchAssistantTurnsById = new Map<string, number>();
  const derivedStreamingIds = new Set<string>(streamingSet ?? []);

  for (const entry of entries) {
    if (!entry.branchId) continue;
    if (!showDetached && entry.detached) continue;
    if (entry.type === "user_prompt") {
      branchUserTurnsById.set(
        entry.branchId,
        (branchUserTurnsById.get(entry.branchId) ?? 0) + 1,
      );
      if (!branchPreviewById.has(entry.branchId) && entry.text.trim()) {
        branchPreviewById.set(entry.branchId, summarizeEntry(entry));
      }
    } else if (entry.type === "assistant_message") {
      branchAssistantTurnsById.set(
        entry.branchId,
        (branchAssistantTurnsById.get(entry.branchId) ?? 0) + 1,
      );
      if (entry.text.trim()) {
        branchPreviewById.set(entry.branchId, summarizeEntry(entry));
      }
      if (entry.isStreaming && !entry.detached) {
        derivedStreamingIds.add(entry.branchId);
      }
    } else if (entry.type === "thought" && !entry.completedAt && !entry.detached) {
      derivedStreamingIds.add(entry.branchId);
    }
  }

  for (const b of sideBranches) {
    if (b.status !== "detached" && b.turnStatus === "running") {
      derivedStreamingIds.add(b.branchId);
    }
  }

  const matchedBranchIds = new Set<string>();
  const branchesByAnchor = new Map<string, SideBranchRecord[]>();
  for (const branch of sideBranches) {
    if (!showDetached && branch.status === "detached") continue;
    const preview = branchPreviewById.get(branch.branchId) ?? "";
    const agentName = resolveAgentDisplayName(branch.agentProfileId, agentNameById);
    if (
      !matchesBranchFilter(
        branch,
        preview,
        agentName,
        filter,
        providerFilter,
        queryLower,
      )
    ) {
      continue;
    }
    matchedBranchIds.add(branch.branchId);
    const list = branchesByAnchor.get(branch.anchorEntryId) ?? [];
    list.push(branch);
    branchesByAnchor.set(branch.anchorEntryId, list);
  }

  const mainlineIds = new Set(mainlineEntries.map((e) => e.id));
  // Four-state pagination visibility projection for branches whose fork anchor is outside
  // the currently loaded mainline window:
  // 1. Crossing landing (anchor off-window, summaryEntryId visible on mainline, landed, not focused)
  //    -> attach a local cross-page continuation marker to the landed node (zero extra lanes).
  // 2. Wholly older & completed (anchor & summary off-window, status !== "active", not focused/queried)
  //    -> collapse into the single `earlier_anchor_group` count row (zero extra lanes).
  // 3. Active / running / unmerged / explicitly focused / query-matched off-window branch
  //    -> keep reachable under `earlier_anchor_group` on a compact shared lane.
  const visibleOrphanBranches: SideBranchRecord[] = [];
  const collapsedEarlierBranches: SideBranchRecord[] = [];
  const crossPageBranchesBySummaryId = new Map<string, SideBranchRecord[]>();
  const orphanGroupBranchIds = new Set<string>();

  for (const [anchorId, list] of branchesByAnchor.entries()) {
    if (mainlineIds.has(anchorId)) continue;
    for (const branch of list) {
      const isFocused = Boolean(focusedBranchId && branch.branchId === focusedBranchId);
      const hasUnlanded = Boolean(branch.hasUnlandedUpdates);
      const summaryVisible = Boolean(
        branch.summaryEntryId && mainlineIds.has(branch.summaryEntryId),
      );
      if (
        branch.status === "landed" &&
        summaryVisible &&
        !hasUnlanded &&
        !isFocused
      ) {
        // Always keep cross-page landings attached locally (even during search) so
        // searching common keywords never re-triggers full-height lane explosion.
        const existing = crossPageBranchesBySummaryId.get(branch.summaryEntryId!) ?? [];
        existing.push(branch);
        crossPageBranchesBySummaryId.set(branch.summaryEntryId!, existing);
      } else if (
        hasMoreBefore &&
        branch.status !== "active" &&
        !hasUnlanded &&
        !isFocused &&
        !queryLower
      ) {
        // Collapse completed, wholly-older branches ONLY when older history actually
        // remains unloaded; when history is exhausted (`hasMoreBefore === false`),
        // keep unresolved references reachable on the shared Lane 1 rail.
        collapsedEarlierBranches.push(branch);
      } else {
        visibleOrphanBranches.push(branch);
        orphanGroupBranchIds.add(branch.branchId);
      }
    }
  }

  // Pass 1: Build deterministic row order (lane assigned in Pass 2).
  const nodes: TurnGraphNode[] = [];
  const edges: TurnGraphEdge[] = [];
  const branchNodeById = new Map<string, TurnGraphNode>();
  const summaryRowByBranchId = new Map<string, number>();
  const anchorRowByBranchId = new Map<string, number>();

  const buildBranchNode = (branch: SideBranchRecord, row: number): TurnGraphNode => {
    const isStreaming = derivedStreamingIds.has(branch.branchId);
    const userCount = branchUserTurnsById.get(branch.branchId) ?? 0;
    const assistantCount = branchAssistantTurnsById.get(branch.branchId) ?? 0;
    const turnCount = Math.max(userCount, assistantCount);
    const existingPreview = branchPreviewById.get(branch.branchId);
    const fallbackPreview = isStreaming
      ? messages?.turnGraphStatusStreaming ?? "Streaming…"
      : branch.turnStatus === "error"
        ? messages?.turnGraphStatusError ?? "Error"
        : branch.status === "active"
          ? messages?.turnGraphStatusReady ?? "Ready for follow-up"
          : branch.status === "landed"
            ? messages?.turnGraphStatusLanded ?? "Adopted"
            : messages?.turnGraphStatusDetached ?? "Detached";

    return {
      id: `branch:${branch.branchId}`,
      row,
      lane: 1,
      kind: "side_branch",
      label: resolveBranchDisplayLabel(branch, agentNameById, messages),
      preview: existingPreview || fallbackPreview,
      agentId: branch.agentProfileId,
      branchId: branch.branchId,
      mergeGroupId: branch.mergeGroupId ?? null,
      status: branch.status,
      anchorEntryId: branch.anchorEntryId,
      summaryEntryId: branch.summaryEntryId,
      pinned: Boolean(branch.pinned),
      tags: branch.tags ?? [],
      turnCount,
      isStreaming,
      landedBy: branch.landedBy,
      returnPolicy: branch.returnPolicy,
      turnStatus: branch.turnStatus,
      hasUnlandedUpdates: branch.hasUnlandedUpdates,
      worktreePath: branch.worktreePath,
      detached: branch.status === "detached",
    };
  };

  let prevMainRow: number | null = null;
  let prevVisibleMainlineEndIdx: number | null = null;

  // Synthetic group for branches anchored outside the loaded tail or on non-prompt entries
  if (visibleOrphanBranches.length > 0 || collapsedEarlierBranches.length > 0) {
    const groupRow = nodes.length;
    const collapsedCount = collapsedEarlierBranches.length;
    const loadLabel = messages?.turnGraphLoadEarlierAnchor ?? "Load earlier turns";
    nodes.push({
      id: "earlier-anchors",
      row: groupRow,
      lane: 0,
      kind: "earlier_anchor_group",
      label:
        collapsedCount > 0
          ? `${messages?.turnGraphEarlierTurnsGroup ?? "Branches on earlier turns"} (${collapsedCount})`
          : (messages?.turnGraphEarlierTurnsGroup ?? "Branches on earlier turns"),
      preview: loadLabel,
      detached: false,
      collapsedBranchCount: collapsedCount,
    });
    prevMainRow = groupRow;

    for (const branch of visibleOrphanBranches) {
      const bRow = nodes.length;
      const bNode = buildBranchNode(branch, bRow);
      nodes.push(bNode);
      branchNodeById.set(branch.branchId, bNode);
      anchorRowByBranchId.set(branch.branchId, groupRow);
    }
  }

  for (let i = 0; i < mainlineEntries.length; ) {
    const entry = mainlineEntries[i];

    // #1: Collapse consecutive mainline landed assistant messages sharing `mergeGroupId` into ONE node
    if (
      entry.type === "assistant_message" &&
      entry.mergeGroupId &&
      entry.mergeGroupId.trim().length > 0
    ) {
      const groupId = entry.mergeGroupId.trim();
      const groupEntries: AssistantMessageEntry[] = [entry];
      let j = i + 1;
      while (j < mainlineEntries.length) {
        const next = mainlineEntries[j];
        if (
          next.type === "assistant_message" &&
          next.mergeGroupId?.trim() === groupId &&
          Boolean(next.detached) === Boolean(entry.detached)
        ) {
          groupEntries.push(next);
          j += 1;
        } else {
          break;
        }
      }

      if (groupEntries.length >= 2) {
        const unitStartIdx = i;
        const unitEndIdx = j - 1;
        const attached: SideBranchRecord[] = [];
        for (const ge of groupEntries) {
          const list = branchesByAnchor.get(ge.id);
          if (list) attached.push(...list);
        }
        const mergedBranchIds = groupEntries
          .map((ge) => ge.summaryOfBranchId)
          .filter((id): id is string => Boolean(id));
        const landedMatchesAny = mergedBranchIds.some((id) => matchedBranchIds.has(id));

        const memberLabels = groupEntries.map((ge) => {
          const model = ge.modelLabel?.trim();
          const agentName = resolveAgentDisplayName(ge.agentId, agentNameById);
          return model || agentName;
        });
        const visibleNames =
          memberLabels.length <= 3
            ? memberLabels.join(" + ")
            : `${memberLabels.slice(0, 2).join(" + ")} + ${memberLabels.length - 2}`;
        const combinedHay = groupEntries
          .map((ge) =>
            [
              summarizeEntry(ge),
              ge.agentId ?? "",
              resolveAgentDisplayName(ge.agentId, agentNameById),
              ge.modelLabel ?? "",
            ].join(" "),
          )
          .join(" ")
          .toLowerCase();

        const hiddenByFilter = isFilteredView && attached.length === 0 && !landedMatchesAny;
        const hiddenByQuery =
          Boolean(queryLower) &&
          attached.length === 0 &&
          !landedMatchesAny &&
          !combinedHay.includes(queryLower);

        if (!hiddenByFilter && !hiddenByQuery) {
          const row = nodes.length;
          const firstPreview =
            groupEntries.map(summarizeEntry).find((p) => p.length > 0) ?? "";
          const firstEntry = groupEntries[0];
          const lastEntry = groupEntries[groupEntries.length - 1];
          const mergedAgentIds = groupEntries
            .map((ge) => ge.agentId)
            .filter((id): id is string => Boolean(id));
          const crossPageBranchIds: string[] = [];
          for (const ge of groupEntries) {
            const cp = crossPageBranchesBySummaryId.get(ge.id);
            if (cp) {
              for (const b of cp) crossPageBranchIds.push(b.branchId);
            }
          }

          nodes.push({
            id: `merge:${groupId}`,
            row,
            lane: 0,
            kind: "mainline_landed",
            label: `${messages?.turnGraphMergedPrefix ?? "Merged"} · ${visibleNames}`,
            preview: firstPreview,
            agentId: firstEntry.agentId,
            branchId: mergedBranchIds[0],
            mergeGroupId: groupId,
            mergedBranchIds,
            mergedEntryIds: groupEntries.map((ge) => ge.id),
            mergedAgentIds,
            entryId: firstEntry.id,
            resetAnchorEntryId: lastEntry.id,
            originalMainlineIndex: unitStartIdx,
            isFirstMainlineTurn: groupEntries.some((ge) => ge.id === firstActiveMainlineId),
            isLastMainlineEntry: groupEntries.some((ge) => ge.id === lastActiveMainlineId),
            landedBy: firstEntry.landedBy,
            detached: Boolean(firstEntry.detached),
            ...(crossPageBranchIds.length > 0
              ? { crossPageBranchIds, hasCrossPageContinuation: true }
              : {}),
          });

          if (prevMainRow !== null) {
            const skipped =
              prevVisibleMainlineEndIdx !== null
                ? unitStartIdx - prevVisibleMainlineEndIdx - 1
                : 0;
            edges.push(
              skipped > 0
                ? {
                    id: `main-break-${prevMainRow}-${row}`,
                    fromRow: prevMainRow,
                    fromLane: 0,
                    toRow: row,
                    toLane: 0,
                    kind: "mainlineBreak",
                    skippedTurns: skipped,
                  }
                : {
                    id: `main-${prevMainRow}-${row}`,
                    fromRow: prevMainRow,
                    fromLane: 0,
                    toRow: row,
                    toLane: 0,
                    kind: "mainline",
                  },
            );
          }
          prevMainRow = row;
          prevVisibleMainlineEndIdx = unitEndIdx;

          for (const bId of mergedBranchIds) {
            summaryRowByBranchId.set(bId, row);
          }
          for (const branch of attached) {
            const bRow = nodes.length;
            const bNode = buildBranchNode(branch, bRow);
            nodes.push(bNode);
            branchNodeById.set(branch.branchId, bNode);
            anchorRowByBranchId.set(branch.branchId, row);
          }
        }

        i = j;
        continue;
      }
    }

    const unitIdx = i;
    i += 1;

    const attached = branchesByAnchor.get(entry.id) ?? [];
    const isLandedSummary =
      entry.type === "assistant_message" && Boolean(entry.summaryOfBranchId);
    const landedMatchesBranch =
      isLandedSummary &&
      entry.type === "assistant_message" &&
      Boolean(entry.summaryOfBranchId && matchedBranchIds.has(entry.summaryOfBranchId));

    const entryPreview = summarizeEntry(entry);
    const agentName =
      entry.type === "assistant_message"
        ? resolveAgentDisplayName(entry.agentId, agentNameById)
        : "";
    const mainlineSearchHay = [
      entryPreview,
      entry.type === "assistant_message" ? entry.agentId ?? "" : "",
      agentName,
      entry.type === "assistant_message" ? entry.modelLabel ?? "" : "",
    ]
      .join(" ")
      .toLowerCase();

    if (isFilteredView && attached.length === 0 && !landedMatchesBranch) {
      continue;
    }

    if (
      queryLower &&
      attached.length === 0 &&
      !landedMatchesBranch &&
      !mainlineSearchHay.includes(queryLower)
    ) {
      continue;
    }

    const row = nodes.length;
    const singleCrossPage = crossPageBranchesBySummaryId.get(entry.id) ?? [];
    const node: TurnGraphNode = {
      id: entry.id,
      row,
      lane: 0,
      kind:
        entry.type === "user_prompt"
          ? "mainline_user"
          : isLandedSummary
            ? "mainline_landed"
            : "mainline_assistant",
      label:
        entry.type === "user_prompt"
          ? messages?.turnGraphUserLabel ?? "You"
          : entry.type === "assistant_message"
            ? isLandedSummary
              ? `${messages?.turnGraphLandedPrefix ?? "Landed"} · ${agentName}`
              : agentName || messages?.turnGraphAssistantLabel || "Assistant"
            : messages?.turnGraphAssistantLabel ?? "Assistant",
      preview: entryPreview,
      agentId: entry.type === "assistant_message" ? entry.agentId : undefined,
      branchId:
        entry.type === "assistant_message" ? entry.summaryOfBranchId : undefined,
      mergeGroupId:
        entry.type === "assistant_message" ? entry.mergeGroupId ?? null : undefined,
      entryId: entry.id,
      resetAnchorEntryId: entry.id,
      userPromptText: entry.type === "user_prompt" ? entry.text : undefined,
      originalMainlineIndex: unitIdx,
      isFirstMainlineTurn: entry.id === firstActiveMainlineId,
      isLastMainlineEntry: entry.id === lastActiveMainlineId,
      landedBy: entry.type === "assistant_message" ? entry.landedBy : undefined,
      detached: Boolean(entry.detached),
      ...(singleCrossPage.length > 0
        ? {
            crossPageBranchIds: singleCrossPage.map((b) => b.branchId),
            hasCrossPageContinuation: true,
          }
        : {}),
    };
    nodes.push(node);

    if (prevMainRow !== null) {
      const skipped =
        prevVisibleMainlineEndIdx !== null
          ? unitIdx - prevVisibleMainlineEndIdx - 1
          : 0;
      edges.push(
        skipped > 0
          ? {
              id: `main-break-${prevMainRow}-${row}`,
              fromRow: prevMainRow,
              fromLane: 0,
              toRow: row,
              toLane: 0,
              kind: "mainlineBreak",
              skippedTurns: skipped,
            }
          : {
              id: `main-${prevMainRow}-${row}`,
              fromRow: prevMainRow,
              fromLane: 0,
              toRow: row,
              toLane: 0,
              kind: "mainline",
            },
      );
    }
    prevMainRow = row;
    prevVisibleMainlineEndIdx = unitIdx;

    if (
      isLandedSummary &&
      entry.type === "assistant_message" &&
      entry.summaryOfBranchId
    ) {
      summaryRowByBranchId.set(entry.summaryOfBranchId, row);
    }

    for (const branch of attached) {
      const bRow = nodes.length;
      const bNode = buildBranchNode(branch, bRow);
      nodes.push(bNode);
      branchNodeById.set(branch.branchId, bNode);
      anchorRowByBranchId.set(branch.branchId, row);
    }
  }

  // Pass 2: Active-lane allocation so no vertical land rail crosses another branch node.
  const laneIntervals: Array<Array<{ start: number; end: number }>> = [];
  let maxLane = 0;
  let lastSharedOrphanRow: number | null = null;

  for (const node of nodes) {
    if (node.kind !== "side_branch" || !node.branchId) continue;
    const anchorRow = anchorRowByBranchId.get(node.branchId) ?? node.row;
    const summaryRow = summaryRowByBranchId.get(node.branchId);
    const isUnlandedOrphan =
      orphanGroupBranchIds.has(node.branchId) && summaryRow === undefined;

    if (isUnlandedOrphan) {
      // Share Lane 1 along a single vertical rail for unlanded earlier-history branches
      // instead of allocating O(N) colliding lanes starting at row 0.
      // Ordering invariant: orphan branches are emitted before mainline nodes in Pass 1,
      // so Lane 1 is always unoccupied during these rows.
      const assignedLane = 1;
      node.lane = assignedLane;
      if (assignedLane > maxLane) maxLane = assignedLane;
      if (laneIntervals.length === 0) {
        laneIntervals.push([]);
      }
      laneIntervals[0].push({ start: node.row - 0.35, end: node.row + 0.35 });
      const fromRow = lastSharedOrphanRow ?? anchorRow;
      const fromLane = lastSharedOrphanRow !== null ? assignedLane : 0;
      edges.push({
        id: `fork-${fromRow}-${node.row}-${node.branchId}`,
        fromRow,
        fromLane,
        toRow: node.row,
        toLane: assignedLane,
        kind: "fork",
        branchId: node.branchId,
        anchorEntryId: node.anchorEntryId,
      });
      lastSharedOrphanRow = node.row;
      continue;
    }

    const intervalStart = anchorRow + 0.1;
    const intervalEnd = Math.max(node.row, summaryRow ?? node.row) + 0.1;

    let assignedLane = -1;
    for (let i = 0; i < laneIntervals.length; i += 1) {
      const busy = laneIntervals[i].some(
        (seg) => !(intervalEnd <= seg.start || intervalStart >= seg.end),
      );
      if (!busy) {
        assignedLane = i + 1;
        laneIntervals[i].push({ start: intervalStart, end: intervalEnd });
        break;
      }
    }
    if (assignedLane < 0) {
      laneIntervals.push([{ start: intervalStart, end: intervalEnd }]);
      assignedLane = laneIntervals.length;
    }

    node.lane = assignedLane;
    if (assignedLane > maxLane) maxLane = assignedLane;

    edges.push({
      id: `fork-${anchorRow}-${node.row}-${node.branchId}`,
      fromRow: anchorRow,
      fromLane: 0,
      toRow: node.row,
      toLane: assignedLane,
      kind: "fork",
      branchId: node.branchId,
      anchorEntryId: node.anchorEntryId,
    });

    if (summaryRow !== undefined && summaryRow > node.row) {
      edges.push({
        id: `land-${node.branchId}-${summaryRow}`,
        fromRow: node.row,
        fromLane: assignedLane,
        toRow: summaryRow,
        toLane: 0,
        kind: "land",
        branchId: node.branchId,
        anchorEntryId: node.anchorEntryId,
        summaryEntryId: node.summaryEntryId,
      });
    }
  }

  return {
    nodes,
    edges,
    laneCount: maxLane + 1,
  };
}
