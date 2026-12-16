import type { SideBranchRecord, TranscriptEntry } from "../api/types";

export type TurnGraphFilter = "all" | "active" | "landed" | "pinned";

export interface TurnGraphNode {
  id: string;
  row: number;
  lane: number;
  kind: "mainline_user" | "mainline_assistant" | "mainline_landed" | "side_branch";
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
  detached: boolean;
}

export interface TurnGraphEdge {
  id: string;
  fromRow: number;
  fromLane: number;
  toRow: number;
  toLane: number;
  kind: "mainline" | "fork" | "land";
}

export interface TurnGraphLayout {
  nodes: TurnGraphNode[];
  edges: TurnGraphEdge[];
  laneCount: number;
}

function summarizeEntry(entry: TranscriptEntry): string {
  switch (entry.type) {
    case "user_prompt":
    case "assistant_message":
    case "thought":
      return entry.text.trim().replace(/\s+/g, " ").slice(0, 96);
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
  filter: TurnGraphFilter,
  queryLower: string,
): boolean {
  if (filter === "active" && branch.status !== "active") return false;
  if (filter === "landed" && branch.status !== "landed") return false;
  if (filter === "pinned" && !branch.pinned) return false;
  if (!queryLower) return true;
  const hay = [
    branch.title ?? "",
    branch.agentProfileId,
    ...(branch.tags ?? []),
    preview,
  ]
    .join(" ")
    .toLowerCase();
  return hay.includes(queryLower);
}

/**
 * Shared deterministic Git-rail layout for ADR 0007 Turn Graph (Web D3 & Flutter):
 * - Lane 0 is always the canonical linear `main` spine.
 * - Attached side branches occupy Lanes 1..k immediately below their anchor entry.
 * - Cubic Bézier fork edges connect `(anchorRow, 0) -> (branchRow, lane)`.
 * - Squash-return edges connect `(branchRow, lane) -> (summaryRow, 0)`.
 */
export function computeTurnGraphLayout(
  entries: TranscriptEntry[],
  sideBranches: SideBranchRecord[],
  options: {
    showDetached?: boolean;
    filter?: TurnGraphFilter;
    query?: string;
  } = {},
): TurnGraphLayout {
  const showDetached = options.showDetached ?? false;
  const filter = options.filter ?? "all";
  const queryLower = (options.query ?? "").trim().toLowerCase();
  const nodes: TurnGraphNode[] = [];
  const edges: TurnGraphEdge[] = [];

  const mainlineEntries = entries.filter(
    (e) =>
      !e.branchId &&
      (showDetached || !e.detached) &&
      (e.type === "user_prompt" || e.type === "assistant_message"),
  );

  const branchPreviewById = new Map<string, string>();
  const branchTurnCountById = new Map<string, number>();
  for (const entry of entries) {
    if (!entry.branchId) continue;
    if (!showDetached && entry.detached) continue;
    if (entry.type === "assistant_message") {
      branchTurnCountById.set(
        entry.branchId,
        (branchTurnCountById.get(entry.branchId) ?? 0) + 1,
      );
      if (entry.text.trim()) {
        branchPreviewById.set(entry.branchId, summarizeEntry(entry));
      }
    }
  }

  const branchesByAnchor = new Map<string, SideBranchRecord[]>();
  for (const branch of sideBranches) {
    if (!showDetached && branch.status === "detached") continue;
    const preview = branchPreviewById.get(branch.branchId) ?? "";
    if (!matchesBranchFilter(branch, preview, filter, queryLower)) continue;
    const list = branchesByAnchor.get(branch.anchorEntryId) ?? [];
    list.push(branch);
    branchesByAnchor.set(branch.anchorEntryId, list);
  }

  const branchNodeById = new Map<string, TurnGraphNode>();
  let maxLane = 0;
  let prevMainRow: number | null = null;

  for (const entry of mainlineEntries) {
    const attached = branchesByAnchor.get(entry.id) ?? [];
    const entryPreview = summarizeEntry(entry);
    if (
      queryLower &&
      attached.length === 0 &&
      !entryPreview.toLowerCase().includes(queryLower)
    ) {
      continue;
    }

    const row = nodes.length;
    const isLanded =
      entry.type === "assistant_message" && Boolean(entry.summaryOfBranchId);
    const node: TurnGraphNode = {
      id: entry.id,
      row,
      lane: 0,
      kind:
        entry.type === "user_prompt"
          ? "mainline_user"
          : isLanded
            ? "mainline_landed"
            : "mainline_assistant",
      label:
        entry.type === "user_prompt"
          ? "User"
          : entry.type === "assistant_message"
            ? isLanded
              ? `Landed · ${entry.agentId ?? "agent"}`
              : entry.agentId ?? "Assistant"
            : "Assistant",
      preview: entryPreview,
      agentId: entry.type === "assistant_message" ? entry.agentId : undefined,
      branchId:
        entry.type === "assistant_message" ? entry.summaryOfBranchId : undefined,
      entryId: entry.id,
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

    if (isLanded && entry.type === "assistant_message" && entry.summaryOfBranchId) {
      const src = branchNodeById.get(entry.summaryOfBranchId);
      if (src) {
        edges.push({
          id: `land-${src.branchId}-${row}`,
          fromRow: src.row,
          fromLane: src.lane,
          toRow: row,
          toLane: 0,
          kind: "land",
        });
      }
    }

    attached.forEach((branch, idx) => {
      const lane = idx + 1;
      if (lane > maxLane) maxLane = lane;
      const bRow = nodes.length;
      const bNode: TurnGraphNode = {
        id: `branch:${branch.branchId}`,
        row: bRow,
        lane,
        kind: "side_branch",
        label: branch.title?.trim() || `${branch.agentProfileId} branch`,
        preview:
          branchPreviewById.get(branch.branchId) ??
          (branch.status === "active" ? "Streaming…" : branch.status),
        agentId: branch.agentProfileId,
        branchId: branch.branchId,
        status: branch.status,
        anchorEntryId: branch.anchorEntryId,
        summaryEntryId: branch.summaryEntryId,
        pinned: Boolean(branch.pinned),
        tags: branch.tags ?? [],
        turnCount: branchTurnCountById.get(branch.branchId) ?? 0,
        detached: branch.status === "detached",
      };
      nodes.push(bNode);
      branchNodeById.set(branch.branchId, bNode);
      edges.push({
        id: `fork-${row}-${bRow}-${branch.branchId}`,
        fromRow: row,
        fromLane: 0,
        toRow: bRow,
        toLane: lane,
        kind: "fork",
      });
    });
  }

  return {
    nodes,
    edges,
    laneCount: maxLane + 1,
  };
}
