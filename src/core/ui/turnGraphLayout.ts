import type {
  BranchLandedBy,
  BranchReturnPolicy,
  BranchTurnStatus,
  SideBranchRecord,
  TranscriptEntry,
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
  status?: "active" | "landed" | "detached";
  entryId?: string;
  anchorEntryId?: string;
  summaryEntryId?: string | null;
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
}

export interface TurnGraphEdge {
  id: string;
  fromRow: number;
  fromLane: number;
  toRow: number;
  toLane: number;
  kind: "mainline" | "fork" | "land";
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
}

function summarizeEntry(entry: TranscriptEntry): string {
  switch (entry.type) {
    case "user_prompt":
    case "assistant_message":
    case "thought":
      return stripMarkdownForPreview(entry.text).slice(0, 96);
    case "tool_call":
      return `${entry.title} (${entry.status})`;
    case "local_shell":
      return `$ ${entry.command}`.slice(0, 96);
    case "provider_handoff":
      return `Switched to ${entry.toAgentName}`;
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
 * Deterministic Aerospace Git-rail layout for ADR 0007 Turn Graph:
 * - Lane 0 is always the canonical linear `main` spine.
 * - Side branches use active-lane allocation so multi-row `land` rails never
 *   pass through intermediate branch nodes on lower lanes.
 * - Off-tail or non-prompt anchored branches are preserved under a synthetic
 *   "Earlier turns" group instead of being silently dropped.
 * - Status, pinned, and provider filters hide unbranched mainline clutter.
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
  const isFilteredView =
    filter !== "all" || (providerFilter !== "" && providerFilter !== "all");

  const mainlineEntries = entries.filter(
    (e) =>
      !e.branchId &&
      (showDetached || !e.detached) &&
      (e.type === "user_prompt" || e.type === "assistant_message"),
  );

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
  const orphanBranches: SideBranchRecord[] = [];
  for (const [anchorId, list] of branchesByAnchor.entries()) {
    if (!mainlineIds.has(anchorId)) {
      orphanBranches.push(...list);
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

  // Synthetic group for branches anchored outside the loaded tail or on non-prompt entries
  if (orphanBranches.length > 0) {
    const groupRow = nodes.length;
    nodes.push({
      id: "earlier-anchors",
      row: groupRow,
      lane: 0,
      kind: "earlier_anchor_group",
      label: messages?.turnGraphEarlierTurnsGroup ?? "Branches on earlier turns",
      preview: messages?.turnGraphLoadEarlierAnchor ?? "Load earlier turns",
      detached: false,
    });
    prevMainRow = groupRow;

    for (const branch of orphanBranches) {
      const bRow = nodes.length;
      const bNode = buildBranchNode(branch, bRow);
      nodes.push(bNode);
      branchNodeById.set(branch.branchId, bNode);
      anchorRowByBranchId.set(branch.branchId, groupRow);
    }
  }

  for (const entry of mainlineEntries) {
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
      entryId: entry.id,
      landedBy: entry.type === "assistant_message" ? entry.landedBy : undefined,
      detached: Boolean(entry.detached),
    };
    nodes.push(node);

    if (prevMainRow !== null) {
      edges.push({
        id: `main-${prevMainRow}-${row}`,
        fromRow: prevMainRow,
        fromLane: 0,
        toRow: row,
        toLane: 0,
        kind: "mainline",
      });
    }
    prevMainRow = row;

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

  for (const node of nodes) {
    if (node.kind !== "side_branch" || !node.branchId) continue;
    const anchorRow = anchorRowByBranchId.get(node.branchId) ?? node.row;
    const summaryRow = summaryRowByBranchId.get(node.branchId);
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
