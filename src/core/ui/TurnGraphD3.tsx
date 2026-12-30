import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { select } from "d3-selection";
import { easeCubicOut } from "d3-ease";
import "d3-transition";
import {
  Check,
  Eye,
  FolderGit2,
  GitBranch,
  GitMerge,
  Loader2,
  Maximize2,
  Pin,
  RefreshCw,
  RotateCcw,
  Square,
  Tag,
  Trash2,
  Undo2,
  X,
} from "lucide-react";

import type {
  BranchPeekResult,
  HubNodeAgent,
  SideBranchRecord,
  TranscriptEntry,
} from "../api/types";
import { MESSAGES, type Messages } from "../i18n/messages";
import { AerospaceSelect, type AerospaceSelectOption } from "./AerospaceSelect";
import {
  branchHasAssistantReply,
  buildAgentNameMap,
  isImeComposing,
} from "./branchHelpers";
import {
  BranchInspectorDrawer,
  type BranchMetadataUpdate,
} from "./BranchInspectorDrawer";
import type { RemoteImageResolver } from "./MarkdownView";
import { ProviderGlyph } from "./ProviderGlyph";
import {
  computeTurnGraphLayout,
  type TurnGraphEdge,
  type TurnGraphFilter,
  type TurnGraphNode,
} from "./turnGraphLayout";

export type { BranchMetadataUpdate };

export interface MainlineResetTriggerOptions {
  includeAnchor?: boolean;
  prefillText?: string;
}

export interface TurnGraphD3Props {
  entries: TranscriptEntry[];
  sideBranches: SideBranchRecord[];
  mainlineEpoch?: number;
  agents?: HubNodeAgent[];
  streamingBranchIds?: ReadonlySet<string>;
  landingBranchIds?: ReadonlySet<string>;
  focusedBranchId?: string | null;
  onClearFocusedBranch?: () => void;
  hasMoreBefore?: boolean;
  activeMainlineEntryId?: string | null;
  transcriptAtBottom?: boolean;
  messages?: Messages;
  expanded?: boolean;
  onFork?: (anchorEntryId: string) => void;
  onLand?: (branchId: string, options?: { switchAdopted?: boolean }) => void;
  onLandBranches?: (
    branchIds: string[],
    options?: { switchAdopted?: boolean },
  ) => void;
  onPrune?: (branchId: string) => void;
  onRestoreBranch?: (branchId: string) => void;
  onUpdateBranch?: (branchId: string, update: BranchMetadataUpdate) => void;
  onSendBranchPrompt?: (branchId: string, prompt: string) => void;
  onCancelBranch?: (branchId: string) => void;
  onPeekBranch?: (branchId: string) => Promise<BranchPeekResult | null>;
  onResetMainline?: (
    anchorEntryId: string,
    options?: MainlineResetTriggerOptions,
  ) => void;
  onUndoReset?: () => void;
  onSelectEntry?: (entryId: string) => void;
  onInspectBranch?: (branchId: string) => void;
  onOpenTurnGraph?: (sessionId?: string, branchId?: string) => void;
  onLoadEarlier?: () => void;
  onOpenFile?: (path: string, line?: number) => void;
  imageResolver?: RemoteImageResolver;
  onOpenLightbox?: (src: string, alt: string) => void;
}

const ROW_HEIGHT = 56;
const LANE_SPACING_COMPACT = 15;
const LANE_SPACING_EXPANDED = 18;
const LEFT_PAD_COMPACT = 11;
const LEFT_PAD_EXPANDED = 14;

const FALLBACK_LANES = [
  "#f06428",
  "#38bdf8",
  "#10b981",
  "#d9a45b",
  "#a78bfa",
  "#f472b6",
];

interface ResolvedGraphTheme {
  lanes: string[];
  ring: string;
  muted: string;
  ok: string;
}

function readGraphThemeTokens(): ResolvedGraphTheme {
  if (typeof window === "undefined" || typeof document === "undefined") {
    return {
      lanes: FALLBACK_LANES,
      ring: "#171c2a",
      muted: "#687085",
      ok: "#22c55e",
    };
  }
  const styles = window.getComputedStyle(document.documentElement);
  const pick = (name: string, fallback: string) =>
    styles.getPropertyValue(name).trim() || fallback;
  return {
    lanes: FALLBACK_LANES.map((fb, idx) => pick(`--tg-lane-${idx}`, fb)),
    ring: pick("--tg-node-ring", pick("--bg-elevated", "#171c2a")),
    muted: pick("--text-muted", "#687085"),
    ok: pick("--status-ok", "#22c55e"),
  };
}

function laneX(lane: number, leftPad: number, laneSpacing: number): number {
  return leftPad + lane * laneSpacing;
}

function rowY(row: number): number {
  return row * ROW_HEIGHT + ROW_HEIGHT / 2;
}

function buildRailPath(
  d: TurnGraphEdge,
  leftPad: number,
  laneSpacing: number,
): string {
  const x1 = laneX(d.fromLane, leftPad, laneSpacing);
  const y1 = rowY(d.fromRow);
  const x2 = laneX(d.toLane, leftPad, laneSpacing);
  const y2 = rowY(d.toRow);
  if (x1 === x2) {
    return `M ${x1} ${y1} L ${x2} ${y2}`;
  }
  const dx = Math.abs(x2 - x1);
  const dy = Math.abs(y2 - y1);
  const r = Math.min(10, dx * 0.5, dy * 0.45);
  if (d.kind === "fork" && x2 > x1) {
    return `M ${x1} ${y1} L ${x2 - r} ${y1} Q ${x2} ${y1}, ${x2} ${y1 + r} L ${x2} ${y2}`;
  }
  if (d.kind === "land" && x1 > x2) {
    return `M ${x1} ${y1} L ${x1} ${y2 - r} Q ${x1} ${y2}, ${x1 - r} ${y2} L ${x2} ${y2}`;
  }
  const midY = (y1 + y2) / 2;
  return `M ${x1} ${y1} C ${x1} ${midY}, ${x2} ${midY}, ${x2} ${y2}`;
}

/**
 * Aerospace D3 SVG Turn Graph (ADR 0007):
 * - Theme-calibrated CSS tokens for Dark ("Deep Field") & Light ("Flight Manual").
 * - Crossing-free active-lane Git-rail routing with rounded-elbow SVG paths,
 *   180ms cubic-out D3 transitions, and hover ancestry highlighting.
 * - Multi-select checkboxes + additive batch landing (`Land selected (N)`),
 *   explicit secondary Replace Adopted, provider filter, Reset confirmation,
 *   and full Flight-Manual Branch Inspector Drawer.
 */
// eslint-disable-next-line complexity -- legacy turn graph view (38/30); split in follow-up refactor.
export function TurnGraphD3({
  entries,
  sideBranches,
  mainlineEpoch = 0,
  agents,
  streamingBranchIds,
  landingBranchIds,
  focusedBranchId = null,
  onClearFocusedBranch,
  hasMoreBefore = false,
  activeMainlineEntryId = null,
  transcriptAtBottom = true,
  messages: providedMessages,
  expanded = false,
  onFork,
  onLand,
  onLandBranches,
  onPrune,
  onRestoreBranch,
  onUpdateBranch,
  onSendBranchPrompt,
  onCancelBranch,
  onPeekBranch,
  onResetMainline,
  onUndoReset,
  onSelectEntry,
  onInspectBranch,
  onOpenTurnGraph,
  onLoadEarlier,
  onOpenFile,
  imageResolver,
  onOpenLightbox,
}: TurnGraphD3Props) {
  const messages = providedMessages ?? MESSAGES.en;

  const [showDetached, setShowDetached] = useState(false);
  const [filter, setFilter] = useState<TurnGraphFilter>("all");
  const [providerFilter, setProviderFilter] = useState<string>("all");
  const [query, setQuery] = useState("");
  const [selectedBranchIds, setSelectedBranchIds] = useState<Set<string>>(
    () => new Set(),
  );
  const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null);
  const [localCheckedOutId, setLocalCheckedOutId] = useState<string | null>(null);
  const [editingBranchId, setEditingBranchId] = useState<string | null>(null);
  const [titleDraft, setTitleDraft] = useState("");
  const [tagsDraft, setTagsDraft] = useState("");
  const [pendingResetNode, setPendingResetNode] = useState<TurnGraphNode | null>(
    null,
  );
  const [expandedModalOpen, setExpandedModalOpen] = useState(false);
  const [themeRevision, setThemeRevision] = useState(0);
  const [followMainline, setFollowMainline] = useState(() => !focusedBranchId);

  const svgRef = useRef<SVGSVGElement | null>(null);
  const rowsRef = useRef<HTMLDivElement | null>(null);
  const programmaticScrollRef = useRef(false);
  const programmaticTargetTopRef = useRef<number | null>(null);
  const programmaticTimerRef = useRef<number | null>(null);
  const prevFirstAnchorRef = useRef<{ id: string; row: number } | null>(null);
  const initialPositionedRef = useRef(false);
  const lastConsumedFocusIdRef = useRef<string | null>(null);

  // Re-read CSS custom properties whenever user switches theme or accent preset.
  useEffect(() => {
    if (typeof document === "undefined" || typeof MutationObserver === "undefined") {
      return;
    }
    const obs = new MutationObserver(() => {
      setThemeRevision((v) => v + 1);
    });
    obs.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-theme", "data-accent"],
    });
    return () => obs.disconnect();
  }, []);

  const themeTokens = useMemo(() => {
    void themeRevision;
    return readGraphThemeTokens();
  }, [themeRevision]);

  const agentNameById = useMemo(() => buildAgentNameMap(agents), [agents]);

  const branchById = useMemo(() => {
    const map = new Map<string, SideBranchRecord>();
    for (const b of sideBranches) map.set(b.branchId, b);
    return map;
  }, [sideBranches]);

  const providerOptions = useMemo<AerospaceSelectOption[]>(() => {
    const seen = new Set<string>();
    const opts: AerospaceSelectOption[] = [
      { value: "all", label: messages.turnGraphProviderAll },
    ];
    for (const b of sideBranches) {
      if (seen.has(b.agentProfileId)) continue;
      seen.add(b.agentProfileId);
      opts.push({
        value: b.agentProfileId,
        label: agentNameById.get(b.agentProfileId) || b.agentProfileId,
        icon: <ProviderGlyph agentId={b.agentProfileId} size={12} branded />,
      });
    }
    return opts;
  }, [agentNameById, messages.turnGraphProviderAll, sideBranches]);

  const layout = useMemo(
    () =>
      computeTurnGraphLayout(entries, sideBranches, {
        showDetached,
        filter,
        providerFilter,
        query,
        agentNameById,
        streamingBranchIds,
        messages,
        hasMoreBefore,
        focusedBranchId,
      }),
    [
      entries,
      sideBranches,
      showDetached,
      filter,
      providerFilter,
      query,
      agentNameById,
      streamingBranchIds,
      messages,
      hasMoreBefore,
      focusedBranchId,
    ],
  );

  // Keep selectedBranchIds clean against currently available non-detached branches
  useEffect(() => {
    const valid = new Set(
      sideBranches
        .filter((b) => b.status !== "detached")
        .map((b) => b.branchId),
    );
    setSelectedBranchIds((prev) => {
      let changed = false;
      const next = new Set<string>();
      for (const id of prev) {
        if (valid.has(id)) next.add(id);
        else changed = true;
      }
      return changed ? next : prev;
    });
  }, [sideBranches]);

  // If the locally checked-out branch was pruned while showDetached is false, keep drawer synced cleanly
  const localCheckedOutBranch = useMemo(
    () =>
      localCheckedOutId
        ? sideBranches.find((b) => b.branchId === localCheckedOutId) ?? null
        : null,
    [localCheckedOutId, sideBranches],
  );

  const landedAnchors = useMemo(() => {
    const set = new Set<string>();
    for (const b of sideBranches) {
      if (b.status === "landed") set.add(b.anchorEntryId);
    }
    return set;
  }, [sideBranches]);

  const unlandedVisibleBranchIds = useMemo(
    () =>
      layout.nodes
        .filter(
          (n) =>
            n.kind === "side_branch" &&
            n.status === "active" &&
            Boolean(n.branchId) &&
            branchHasAssistantReply(entries, n.branchId!),
        )
        .map((n) => n.branchId!),
    [entries, layout.nodes],
  );

  const getScrollContainer = useCallback((): HTMLElement | null => {
    const rowsEl = rowsRef.current;
    if (!rowsEl) return null;
    return rowsEl.closest<HTMLElement>(".context-body, .branch-drawer-body");
  }, []);

  const scrollRowInContainer = useCallback(
    (
      rowIndex: number,
      mode: "center" | "end",
      behavior: ScrollBehavior = "smooth",
    ) => {
      const rowsEl = rowsRef.current;
      const container = getScrollContainer();
      if (!rowsEl || !container) return;
      const rowsRect = rowsEl.getBoundingClientRect();
      const containerRect = container.getBoundingClientRect();
      const rowTopInContainer =
        container.scrollTop + (rowsRect.top - containerRect.top) + rowIndex * ROW_HEIGHT;
      const targetTop =
        mode === "end"
          ? Math.max(0, rowTopInContainer + ROW_HEIGHT - container.clientHeight + 16)
          : Math.max(
              0,
              rowTopInContainer - container.clientHeight / 2 + ROW_HEIGHT / 2,
            );
      const maxTop = Math.max(0, container.scrollHeight - container.clientHeight);
      const clamped = Math.min(maxTop, Math.max(0, targetTop));
      if (Math.abs(container.scrollTop - clamped) < 2) return;

      programmaticScrollRef.current = true;
      programmaticTargetTopRef.current = clamped;
      if (programmaticTimerRef.current !== null && typeof window !== "undefined") {
        window.clearTimeout(programmaticTimerRef.current);
      }
      if (typeof container.scrollTo === "function") {
        container.scrollTo({ top: clamped, behavior });
      } else {
        container.scrollTop = clamped;
      }
      if (typeof window !== "undefined") {
        programmaticTimerRef.current = window.setTimeout(() => {
          programmaticScrollRef.current = false;
          programmaticTargetTopRef.current = null;
          programmaticTimerRef.current = null;
        }, 420);
      } else {
        programmaticScrollRef.current = false;
        programmaticTargetTopRef.current = null;
      }
    },
    [getScrollContainer],
  );

  useEffect(() => {
    return () => {
      if (programmaticTimerRef.current !== null && typeof window !== "undefined") {
        window.clearTimeout(programmaticTimerRef.current);
      }
    };
  }, []);

  // Pause auto-follow when user manually scrolls the Graph container (wheel, touch, scrollbar, keyboard),
  // while extending/clearing programmatic smooth-scroll protection cleanly via scroll settling & scrollend.
  useEffect(() => {
    const container = getScrollContainer();
    if (!container) return;
    const clearProgrammatic = () => {
      programmaticScrollRef.current = false;
      programmaticTargetTopRef.current = null;
      if (programmaticTimerRef.current !== null && typeof window !== "undefined") {
        window.clearTimeout(programmaticTimerRef.current);
        programmaticTimerRef.current = null;
      }
    };
    const pauseOnDirectUserInput = () => {
      clearProgrammatic();
      setFollowMainline(false);
    };
    const onScroll = () => {
      if (programmaticScrollRef.current) {
        const target = programmaticTargetTopRef.current;
        if (target !== null && Math.abs(container.scrollTop - target) <= 2) {
          clearProgrammatic();
          return;
        }
        // Keep programmatic guard alive while long smooth-scroll animation frames arrive.
        if (typeof window !== "undefined") {
          if (programmaticTimerRef.current !== null) {
            window.clearTimeout(programmaticTimerRef.current);
          }
          programmaticTimerRef.current = window.setTimeout(clearProgrammatic, 160);
        }
        return;
      }
      setFollowMainline(false);
    };
    container.addEventListener("wheel", pauseOnDirectUserInput, { passive: true });
    container.addEventListener("touchmove", pauseOnDirectUserInput, { passive: true });
    container.addEventListener("scroll", onScroll, { passive: true });
    container.addEventListener("scrollend", clearProgrammatic, { passive: true });
    return () => {
      container.removeEventListener("wheel", pauseOnDirectUserInput);
      container.removeEventListener("touchmove", pauseOnDirectUserInput);
      container.removeEventListener("scroll", onScroll);
      container.removeEventListener("scrollend", clearProgrammatic);
    };
  }, [getScrollContainer, layout.nodes.length]);

  const readingAnchorNode = useMemo(() => {
    if (!activeMainlineEntryId) return null;
    return (
      layout.nodes.find(
        (n) =>
          n.entryId === activeMainlineEntryId ||
          (n.mergedEntryIds && n.mergedEntryIds.includes(activeMainlineEntryId)),
      ) ?? null
    );
  }, [activeMainlineEntryId, layout.nodes]);

  // Preserve Graph scroll position when older history is prepended above the previous anchor.
  useEffect(() => {
    const prev = prevFirstAnchorRef.current;
    if (prev && !followMainline) {
      const shifted = layout.nodes.find(
        (n) =>
          n.entryId === prev.id ||
          (n.mergedEntryIds && n.mergedEntryIds.includes(prev.id)),
      );
      if (shifted) {
        const deltaRows = shifted.row - prev.row;
        if (deltaRows > 0) {
          const container = getScrollContainer();
          if (container) {
            programmaticScrollRef.current = true;
            container.scrollTop += deltaRows * ROW_HEIGHT;
            programmaticScrollRef.current = false;
          }
        }
      }
    }
    const firstReal = layout.nodes.find(
      (n) => n.lane === 0 && n.kind !== "earlier_anchor_group" && Boolean(n.entryId),
    );
    prevFirstAnchorRef.current =
      firstReal && firstReal.entryId
        ? { id: firstReal.entryId, row: firstReal.row }
        : null;
  }, [followMainline, getScrollContainer, layout.nodes]);

  // Unified arbitration for explicit focusedBranchId navigation vs mainline auto-follow:
  // guarantees at most one scroll command per render (explicit focus always wins over follow).
  useEffect(() => {
    if (!focusedBranchId) {
      lastConsumedFocusIdRef.current = null;
    } else if (rowsRef.current && lastConsumedFocusIdRef.current !== focusedBranchId) {
      lastConsumedFocusIdRef.current = focusedBranchId;
      setFollowMainline(false);
      const targetNode = layout.nodes.find((n) => n.id === `branch:${focusedBranchId}`);
      if (targetNode && getScrollContainer()) {
        scrollRowInContainer(targetNode.row, "center", "smooth");
        return;
      }
      const targetId = `branch:${focusedBranchId}`;
      const escaped =
        typeof CSS !== "undefined" && typeof CSS.escape === "function"
          ? CSS.escape(targetId)
          : targetId.replaceAll('"', '\\"');
      const el = rowsRef.current.querySelector<HTMLElement>(
        `[data-testid="tg-row-${escaped}"]`,
      );
      if (el && typeof el.scrollIntoView === "function") {
        el.scrollIntoView({ behavior: "smooth", block: "center" });
      }
      return;
    }

    if (!followMainline || layout.nodes.length === 0) return;
    const behavior: ScrollBehavior = initialPositionedRef.current ? "smooth" : "auto";
    if (transcriptAtBottom) {
      scrollRowInContainer(layout.nodes.length - 1, "end", behavior);
      initialPositionedRef.current = true;
    } else if (readingAnchorNode) {
      scrollRowInContainer(readingAnchorNode.row, "center", behavior);
      initialPositionedRef.current = true;
    }
  }, [
    focusedBranchId,
    followMainline,
    getScrollContainer,
    layout.nodes,
    readingAnchorNode,
    scrollRowInContainer,
    transcriptAtBottom,
  ]);

  const breakBeforeRow = useMemo(() => {
    const map = new Map<number, number>();
    for (const edge of layout.edges) {
      if (edge.kind === "mainlineBreak" && (edge.skippedTurns ?? 0) > 0) {
        map.set(edge.toRow, edge.skippedTurns!);
      }
    }
    return map;
  }, [layout.edges]);

  // Ancestry highlight sets for hover interaction (ADR 0007 §6.1 + v2 merge groups)
  const hoverHighlight = useMemo(() => {
    if (!hoveredNodeId) return null;
    const node = layout.nodes.find((n) => n.id === hoveredNodeId);
    if (!node) return null;

    const nodeIds = new Set<string>([node.id]);
    const edgeIds = new Set<string>();

    if (node.kind === "side_branch" && node.branchId) {
      if (node.anchorEntryId) nodeIds.add(node.anchorEntryId);
      if (node.mergeGroupId) nodeIds.add(`merge:${node.mergeGroupId}`);
      if (node.summaryEntryId) nodeIds.add(node.summaryEntryId);
      for (const e of layout.edges) {
        if (e.branchId === node.branchId) edgeIds.add(e.id);
      }
    } else if (node.kind === "mainline_landed") {
      const targetBranchIds =
        node.mergedBranchIds && node.mergedBranchIds.length > 0
          ? node.mergedBranchIds
          : node.branchId
            ? [node.branchId]
            : [];
      const bIdSet = new Set(targetBranchIds);
      for (const bId of targetBranchIds) {
        const bNode = layout.nodes.find((n) => n.id === `branch:${bId}`);
        if (bNode) {
          nodeIds.add(bNode.id);
          if (bNode.anchorEntryId) nodeIds.add(bNode.anchorEntryId);
        }
      }
      for (const e of layout.edges) {
        if (e.branchId && bIdSet.has(e.branchId)) edgeIds.add(e.id);
      }
    } else if (node.entryId) {
      for (const other of layout.nodes) {
        if (other.kind === "side_branch" && other.anchorEntryId === node.entryId) {
          nodeIds.add(other.id);
          if (other.mergeGroupId) nodeIds.add(`merge:${other.mergeGroupId}`);
          if (other.summaryEntryId) nodeIds.add(other.summaryEntryId);
        }
      }
      for (const e of layout.edges) {
        if (e.anchorEntryId === node.entryId) edgeIds.add(e.id);
      }
    }

    return { nodeIds, edgeIds };
  }, [hoveredNodeId, layout.edges, layout.nodes]);

  const leftPad = expanded ? LEFT_PAD_EXPANDED : LEFT_PAD_COMPACT;
  const baseLaneSpacing = expanded ? LANE_SPACING_EXPANDED : LANE_SPACING_COMPACT;
  const maxRailWidth = expanded ? 220 : 108;
  const maxLaneSpan = Math.max(16, maxRailWidth - leftPad * 2 - 4);
  const laneSpacing =
    layout.laneCount > 1
      ? Math.min(baseLaneSpacing, maxLaneSpan / (layout.laneCount - 1))
      : baseLaneSpacing;
  const railWidth = Math.min(
    maxRailWidth,
    Math.max(
      34,
      Math.ceil(leftPad * 2 + Math.max(0, layout.laneCount - 1) * laneSpacing + 4),
    ),
  );
  const totalHeight = Math.max(ROW_HEIGHT, layout.nodes.length * ROW_HEIGHT);

  // D3 SVG rendering with explicit modular imports (d3-selection + d3-ease + d3-transition)
  useEffect(() => {
    const svgEl = svgRef.current;
    if (!svgEl) return;

    const svg = select(svgEl);
    svg.attr("width", railWidth).attr("height", totalHeight);

    const isJsdom =
      typeof navigator !== "undefined" && /jsdom/i.test(navigator.userAgent);
    const prefersReduced =
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const hasD3Transition = typeof svg.transition === "function";
    const useTransition = !isJsdom && !prefersReduced && hasD3Transition;

    const laneColor = (lane: number) =>
      themeTokens.lanes[lane % themeTokens.lanes.length];

    const edgeGroup = svg
      .selectAll<SVGGElement, number>("g.tg-edges")
      .data([0])
      .join("g")
      .attr("class", "tg-edges");

    const edgePaths = edgeGroup
      .selectAll<SVGPathElement, TurnGraphEdge>("path")
      .data(layout.edges, (d) => d.id)
      .join(
        (enter) =>
          enter
            .append("path")
            .attr("fill", "none")
            .attr("stroke-linecap", "round")
            .attr("stroke-linejoin", "round")
            .attr("opacity", useTransition ? 0 : 1)
            .attr("d", (d) => buildRailPath(d, leftPad, laneSpacing)),
        (update) => update,
        (exit) =>
          useTransition
            ? exit.transition().duration(140).attr("opacity", 0).remove()
            : exit.remove(),
      );

    const edgeTargetOpacity = (d: TurnGraphEdge) => {
      if (d.kind === "mainlineBreak") return hoverHighlight ? 0.35 : 0.72;
      if (!hoverHighlight) return d.kind === "mainline" ? 0.85 : 0.95;
      return hoverHighlight.edgeIds.has(d.id) ? 1 : 0.22;
    };

    const edgeStrokeWidth = (d: TurnGraphEdge) =>
      d.kind === "mainlineBreak"
        ? 1.5
        : hoverHighlight?.edgeIds.has(d.id)
          ? 2.5
          : d.kind === "mainline"
            ? 2
            : 1.75;
    const edgeDash = (d: TurnGraphEdge) =>
      d.kind === "land"
        ? "4 3"
        : d.kind === "mainlineBreak"
          ? "3 4"
          : null;
    const edgeStroke = (d: TurnGraphEdge) =>
      d.kind === "mainlineBreak"
        ? themeTokens.muted
        : laneColor(Math.max(d.fromLane, d.toLane));

    if (useTransition) {
      edgePaths
        .transition()
        .duration(180)
        .ease(easeCubicOut)
        .attr("stroke-width", edgeStrokeWidth)
        .attr("stroke-dasharray", edgeDash)
        .attr("stroke", edgeStroke)
        .attr("opacity", edgeTargetOpacity)
        .attr("d", (d) => buildRailPath(d, leftPad, laneSpacing));
    } else {
      edgePaths
        .attr("stroke-width", edgeStrokeWidth)
        .attr("stroke-dasharray", edgeDash)
        .attr("stroke", edgeStroke)
        .attr("opacity", edgeTargetOpacity)
        .attr("d", (d) => buildRailPath(d, leftPad, laneSpacing));
    }

    const nodeGroup = svg
      .selectAll<SVGGElement, number>("g.tg-nodes")
      .data([0])
      .join("g")
      .attr("class", "tg-nodes");

    const circles = nodeGroup
      .selectAll<SVGCircleElement, TurnGraphNode>("circle")
      .data(layout.nodes, (d) => d.id)
      .join(
        (enter) =>
          enter
            .append("circle")
            .attr("cx", (d) => laneX(d.lane, leftPad, laneSpacing))
            .attr("cy", (d) => rowY(d.row))
            .attr("r", useTransition ? 0 : 4.5),
        (update) => update,
        (exit) =>
          useTransition
            ? exit.transition().duration(140).attr("r", 0).remove()
            : exit.remove(),
      );

    const nodeFill = (d: TurnGraphNode) => {
      if (d.detached) return themeTokens.ring;
      if (d.kind === "mainline_landed") return themeTokens.ok;
      if (d.kind === "earlier_anchor_group") return themeTokens.muted;
      return laneColor(d.lane);
    };

    const nodeStroke = (d: TurnGraphNode) => {
      if (d.detached) return themeTokens.muted;
      if (d.pinned) return themeTokens.lanes[0];
      return themeTokens.ring;
    };

    const nodeOpacity = (d: TurnGraphNode) => {
      if (!hoverHighlight) return d.detached ? 0.6 : 1;
      return hoverHighlight.nodeIds.has(d.id) ? 1 : 0.25;
    };

    const nodeRadius = (d: TurnGraphNode) =>
      d.kind === "mainline_landed"
        ? d.mergedBranchIds && d.mergedBranchIds.length >= 2
          ? 5.8
          : 5.25
        : d.lane === 0
          ? 4.75
          : 4.5;
    const nodeStrokeWidth = (d: TurnGraphNode) =>
      d.detached || d.pinned ? 2 : 1.75;
    const nodeDash = (d: TurnGraphNode) => (d.detached ? "2 2" : null);

    if (useTransition) {
      circles
        .transition()
        .duration(180)
        .ease(easeCubicOut)
        .attr("cx", (d) => laneX(d.lane, leftPad, laneSpacing))
        .attr("cy", (d) => rowY(d.row))
        .attr("r", nodeRadius)
        .attr("fill", nodeFill)
        .attr("stroke", nodeStroke)
        .attr("stroke-width", nodeStrokeWidth)
        .attr("stroke-dasharray", nodeDash)
        .attr("opacity", nodeOpacity);
    } else {
      circles
        .attr("cx", (d) => laneX(d.lane, leftPad, laneSpacing))
        .attr("cy", (d) => rowY(d.row))
        .attr("r", nodeRadius)
        .attr("fill", nodeFill)
        .attr("stroke", nodeStroke)
        .attr("stroke-width", nodeStrokeWidth)
        .attr("stroke-dasharray", nodeDash)
        .attr("opacity", nodeOpacity);
    }
  }, [hoverHighlight, laneSpacing, layout, leftPad, railWidth, themeTokens, totalHeight]);

  const startEditing = useCallback(
    (node: TurnGraphNode) => {
      if (!node.branchId) return;
      const record = branchById.get(node.branchId);
      setEditingBranchId(node.branchId);
      setTitleDraft(record?.title ?? "");
      setTagsDraft((record?.tags ?? node.tags ?? []).join(", "));
    },
    [branchById],
  );

  const commitEditing = useCallback(() => {
    if (!editingBranchId || !onUpdateBranch) return;
    const parsedTags = tagsDraft
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    onUpdateBranch(editingBranchId, {
      title: titleDraft.trim(),
      tags: parsedTags,
    });
    setEditingBranchId(null);
  }, [editingBranchId, onUpdateBranch, tagsDraft, titleDraft]);

  const toggleSelectBranch = useCallback((branchId: string) => {
    setSelectedBranchIds((prev) => {
      const next = new Set(prev);
      if (next.has(branchId)) next.delete(branchId);
      else next.add(branchId);
      return next;
    });
  }, []);

  const handleLandSelected = useCallback(() => {
    const ordered = layout.nodes
      .filter(
        (n) =>
          n.kind === "side_branch" &&
          n.branchId &&
          selectedBranchIds.has(n.branchId),
      )
      .map((n) => n.branchId!);
    if (ordered.length === 0) return;
    if (onLandBranches) {
      onLandBranches(ordered, { switchAdopted: false });
    } else if (onLand) {
      for (const id of ordered) {
        onLand(id, { switchAdopted: false });
      }
    }
    setSelectedBranchIds(new Set());
  }, [layout.nodes, onLand, onLandBranches, selectedBranchIds]);

  const handleOpenBranch = useCallback(
    (branchId: string) => {
      if (onInspectBranch) {
        onInspectBranch(branchId);
      } else {
        setLocalCheckedOutId((cur) => (cur === branchId ? null : branchId));
      }
    },
    [onInspectBranch],
  );

  const handleRowActivate = useCallback(
    (node: TurnGraphNode) => {
      if (node.kind === "earlier_anchor_group") {
        onLoadEarlier?.();
      } else if (node.kind === "side_branch" && node.branchId) {
        handleOpenBranch(node.branchId);
      } else if (node.entryId) {
        onSelectEntry?.(node.entryId);
      }
    },
    [handleOpenBranch, onLoadEarlier, onSelectEntry],
  );

  const filterLabels: ReadonlyArray<{ id: TurnGraphFilter; label: string }> = [
    { id: "all", label: messages.turnGraphFilterAll },
    { id: "active", label: messages.turnGraphFilterActive },
    { id: "landed", label: messages.turnGraphFilterLanded },
    { id: "pinned", label: messages.turnGraphFilterPinned },
  ];

  const graphBody = (
    <div
      className={`tonal-card tg-card ${expanded ? "tg-expanded" : ""}`}
      data-testid="turn-graph-d3"
    >
      <div className="tg-header">
        <div className="tg-title-group tonal-card-title">
          <GitBranch size={12} />
          <span>{messages.turnGraphTitle}</span>
          <span className="tg-status-chip">{messages.turnGraphEpoch(mainlineEpoch)}</span>
        </div>

        <div className="tg-header-actions">
          {!followMainline && (
            <button
              type="button"
              data-testid="tg-follow-resume-btn"
              className="tg-filter-btn active"
              onClick={() => {
                onClearFocusedBranch?.();
                setFollowMainline(true);
                if (transcriptAtBottom && layout.nodes.length > 0) {
                  scrollRowInContainer(layout.nodes.length - 1, "end", "smooth");
                } else if (readingAnchorNode) {
                  scrollRowInContainer(readingAnchorNode.row, "center", "smooth");
                }
              }}
            >
              {messages.turnGraphFollowResume}
            </button>
          )}
          <button
            type="button"
            className={`tg-filter-btn ${showDetached ? "active" : ""}`}
            aria-pressed={showDetached}
            onClick={() => setShowDetached((v) => !v)}
          >
            {messages.turnGraphShowDetached}
          </button>
          {onUndoReset && (
            <button
              type="button"
              className="tg-filter-btn"
              onClick={onUndoReset}
              title={messages.turnGraphUndoResetTooltip}
            >
              {messages.turnGraphUndoReset}
            </button>
          )}
          {!expanded && (
            <button
              type="button"
              className="tg-icon-btn"
              aria-label={messages.turnGraphExpandGraph}
              title={messages.turnGraphExpandGraph}
              onClick={() => setExpandedModalOpen(true)}
            >
              <Maximize2 size={12} />
            </button>
          )}
        </div>
      </div>

      {/* Search, Status Filters & Provider Filter */}
      <div className="tg-controls">
        <div className="tg-search-row">
          <input
            type="search"
            className="tg-search"
            aria-label={messages.turnGraphSearchAria}
            placeholder={messages.turnGraphSearchPlaceholder}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>

        <div className="tg-filter-bar">
          <div
            className="tg-filter-group"
            role="group"
            aria-label={messages.turnGraphStatusFilterAria}
          >
            {filterLabels.map((item) => (
              <button
                key={item.id}
                type="button"
                className={`tg-filter-btn ${filter === item.id ? "active" : ""}`}
                aria-pressed={filter === item.id}
                onClick={() => setFilter(item.id)}
              >
                {item.label}
              </button>
            ))}
          </div>

          {providerOptions.length > 2 && (
            <AerospaceSelect
              ariaLabel={messages.turnGraphProviderFilterAria}
              value={providerFilter}
              options={providerOptions}
              variant="ghost"
              placement="bottom"
              align="right"
              onChange={setProviderFilter}
            />
          )}
        </div>
      </div>

      {/* Multi-Branch Batch Landing Bar */}
      {(selectedBranchIds.size > 0 || unlandedVisibleBranchIds.length >= 2) &&
        (onLand || onLandBranches) && (
          <div className="tg-batch-bar" data-testid="tg-batch-bar">
            <span className="tg-row-label" style={{ fontSize: 11.5 }}>
              {selectedBranchIds.size > 0
                ? messages.turnGraphLandSelected(selectedBranchIds.size)
                : messages.branchStripTitle(
                    unlandedVisibleBranchIds.length,
                    sideBranches.filter((b) => b.status === "landed").length,
                  )}
            </span>
            <div className="tg-batch-actions">
              {selectedBranchIds.size > 0 ? (
                <>
                  <button
                    type="button"
                    data-testid="tg-land-selected-btn"
                    className="tg-action-btn primary"
                    onClick={handleLandSelected}
                  >
                    <GitMerge size={11} />
                    <span>{messages.turnGraphLandSelected(selectedBranchIds.size)}</span>
                  </button>
                  <button
                    type="button"
                    className="tg-action-btn"
                    onClick={() => setSelectedBranchIds(new Set())}
                  >
                    {messages.turnGraphClearSelection}
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  className="tg-action-btn"
                  onClick={() =>
                    setSelectedBranchIds(new Set(unlandedVisibleBranchIds))
                  }
                >
                  {messages.turnGraphSelectAllUnlanded}
                </button>
              )}
            </div>
          </div>
        )}

      {/* Mainline Reset Confirmation Banner */}
      {pendingResetNode && onResetMainline && (
        <div className="tg-confirm-banner" data-testid="tg-reset-confirm">
          <div className="tg-confirm-title">
            {messages.turnGraphResetConfirmTitle}
          </div>
          <div className="tg-confirm-body">
            {pendingResetNode.kind === "mainline_user"
              ? messages.turnGraphResetUserConfirmBody
              : messages.turnGraphResetConfirmBody}
          </div>
          <div className="tg-confirm-actions">
            <button
              type="button"
              className="tg-action-btn"
              onClick={() => setPendingResetNode(null)}
            >
              {messages.cancel}
            </button>
            <button
              type="button"
              data-testid="tg-reset-confirm-btn"
              className="tg-action-btn danger"
              onClick={() => {
                const isUserPrompt = pendingResetNode.kind === "mainline_user";
                const targetAnchorId = isUserPrompt
                  ? pendingResetNode.entryId!
                  : pendingResetNode.resetAnchorEntryId ?? pendingResetNode.entryId!;
                onResetMainline(targetAnchorId, {
                  includeAnchor: isUserPrompt,
                  ...(isUserPrompt && pendingResetNode.userPromptText
                    ? { prefillText: pendingResetNode.userPromptText }
                    : {}),
                });
                setPendingResetNode(null);
              }}
            >
              {messages.turnGraphResetConfirmAction}
            </button>
          </div>
        </div>
      )}

      {/* Inline Rename & Tag Editor */}
      {editingBranchId && onUpdateBranch && (
        <div className="tg-editor" data-testid="tg-branch-editor">
          <input
            className="tg-input"
            aria-label={messages.turnGraphBranchTitlePlaceholder}
            value={titleDraft}
            onChange={(e) => setTitleDraft(e.target.value)}
            onKeyDown={(e) => {
              if (isImeComposing(e)) return;
              if (e.key === "Enter") {
                e.preventDefault();
                commitEditing();
              } else if (e.key === "Escape") {
                e.preventDefault();
                setEditingBranchId(null);
              }
            }}
            placeholder={messages.turnGraphBranchTitlePlaceholder}
          />
          <input
            className="tg-input"
            aria-label={messages.turnGraphBranchTagsPlaceholder}
            value={tagsDraft}
            onChange={(e) => setTagsDraft(e.target.value)}
            onKeyDown={(e) => {
              if (isImeComposing(e)) return;
              if (e.key === "Enter") {
                e.preventDefault();
                commitEditing();
              } else if (e.key === "Escape") {
                e.preventDefault();
                setEditingBranchId(null);
              }
            }}
            placeholder={messages.turnGraphBranchTagsPlaceholder}
          />
          <div className="tg-confirm-actions">
            <button
              type="button"
              className="tg-action-btn"
              onClick={() => setEditingBranchId(null)}
            >
              {messages.cancel}
            </button>
            <button
              type="button"
              className="tg-action-btn primary"
              onClick={commitEditing}
            >
              {messages.save}
            </button>
          </div>
        </div>
      )}

      {layout.nodes.length === 0 ? (
        <div className="tg-empty">{messages.turnGraphEmpty}</div>
      ) : (
        <div
          className="tg-graph-viewport"
          onMouseLeave={() => setHoveredNodeId(null)}
        >
          <svg
            ref={svgRef}
            width={railWidth}
            height={totalHeight}
            className="tg-svg"
            aria-label={messages.turnGraphRailAria}
          />
          <div className="tg-rows" ref={rowsRef}>
            {/* eslint-disable-next-line complexity -- legacy node row renderer (86/30); split in follow-up refactor. */}
            {layout.nodes.map((node) => {
              const hasAdoptedSibling =
                node.kind === "side_branch" &&
                node.anchorEntryId != null &&
                landedAnchors.has(node.anchorEntryId) &&
                node.status !== "landed";
              const isSelected = Boolean(
                node.branchId && selectedBranchIds.has(node.branchId),
              );
              const isCheckedOut = Boolean(
                (localCheckedOutId && localCheckedOutId === node.branchId) ||
                  (focusedBranchId && focusedBranchId === node.branchId),
              );
              const isReadingAnchor = Boolean(
                readingAnchorNode && readingAnchorNode.id === node.id,
              );
              const isDimmed = Boolean(
                hoverHighlight && !hoverHighlight.nodeIds.has(node.id),
              );
              const isLanding = Boolean(
                node.branchId && landingBranchIds?.has(node.branchId),
              );
              const visibleTag = node.tags && node.tags.length > 0 ? node.tags[0] : null;
              const extraTagCount = node.tags && node.tags.length > 1 ? node.tags.length - 1 : 0;
              const skippedTurnsBefore = breakBeforeRow.get(node.row) ?? 0;

              // #15 / #16: Hide Reset on Turn 1 U_1 and on latest tail assistant/merged entry
              const canResetNode = Boolean(
                onResetMainline &&
                  node.lane === 0 &&
                  node.entryId &&
                  !node.detached &&
                  node.kind !== "earlier_anchor_group" &&
                  !(node.kind === "mainline_user" && node.isFirstMainlineTurn) &&
                  !(
                    (node.kind === "mainline_assistant" ||
                      node.kind === "mainline_landed") &&
                    node.isLastMainlineEntry
                  ),
              );

              return (
                <div
                  key={node.id}
                  data-testid={`tg-row-${node.id}`}
                  role="button"
                  tabIndex={0}
                  aria-selected={isCheckedOut || isSelected}
                  className={`tg-row ${
                    isCheckedOut ? "active-branch" : ""
                  } ${isReadingAnchor ? "reading-anchor" : ""} ${
                    node.detached ? "detached" : ""
                  } ${isDimmed ? "dimmed" : ""} ${
                    skippedTurnsBefore > 0 ? "has-break-before" : ""
                  }`}
                  style={{ height: ROW_HEIGHT }}
                  onMouseEnter={() => setHoveredNodeId(node.id)}
                  onClick={() => handleRowActivate(node)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      handleRowActivate(node);
                    }
                  }}
                >
                  {skippedTurnsBefore > 0 && (
                    <span
                      className="tg-mainline-break-pill"
                      data-testid="tg-mainline-break"
                      aria-label={messages.turnGraphHiddenTurns(skippedTurnsBefore)}
                    >
                      ··· {messages.turnGraphHiddenTurns(skippedTurnsBefore)}
                    </span>
                  )}
                  <div className="tg-row-left">
                    {node.kind === "side_branch" &&
                      node.branchId &&
                      !node.detached &&
                      (onLand || onLandBranches) && (
                        <button
                          type="button"
                          className={`tg-check ${isSelected ? "checked" : ""}`}
                          role="checkbox"
                          aria-checked={isSelected}
                          aria-label={messages.turnGraphSelectBranchAria(node.label)}
                          onClick={(e) => {
                            e.stopPropagation();
                            toggleSelectBranch(node.branchId!);
                          }}
                        >
                          {isSelected && <Check size={10} strokeWidth={3} />}
                        </button>
                      )}

                    <div className="tg-row-content">
                      <div className="tg-row-headline">
                        {node.mergedAgentIds && node.mergedAgentIds.length >= 2 ? (
                          <span className="tg-merged-glyphs">
                            {Array.from(new Set(node.mergedAgentIds))
                              .slice(0, 3)
                              .map((agId) => (
                                <ProviderGlyph key={agId} agentId={agId} size={11.5} branded />
                              ))}
                          </span>
                        ) : (
                          node.agentId && (
                            <ProviderGlyph agentId={node.agentId} size={12} branded />
                          )
                        )}
                        <span className="tg-row-label" title={node.label}>
                          {node.label}
                        </span>
                        {node.kind === "side_branch" && (
                          <span
                            className={`tg-status-chip ${
                              node.isStreaming
                                ? "streaming"
                                : node.status === "landed"
                                  ? "landed"
                                  : ""
                            }`}
                          >
                            {node.isStreaming
                              ? messages.turnGraphStatusStreaming
                              : node.status === "landed"
                                ? messages.turnGraphStatusLanded
                                : node.status === "detached"
                                  ? messages.turnGraphStatusDetached
                                  : messages.turnGraphStatusActive}
                          </span>
                        )}
                        {node.hasCrossPageContinuation && (
                          <span
                            className="tg-status-chip tg-cross-page-chip"
                            data-testid="tg-cross-page-marker"
                            title={messages.turnGraphLoadEarlierAnchor}
                          >
                            {messages.turnGraphCrossPageMarker}
                          </span>
                        )}
                        {node.landedBy === "agent" && (
                          <span className="tg-status-chip agent-returned tg-row-extra-chip">
                            {messages.branchCardReturnedByAgent}
                          </span>
                        )}
                        {node.worktreePath && (
                          <span className="tg-tag tg-row-extra-chip" title={node.worktreePath}>
                            <FolderGit2 size={9} />
                          </span>
                        )}
                        {visibleTag && (
                          <span className="tg-tag tg-row-extra-chip">#{visibleTag}</span>
                        )}
                        {extraTagCount > 0 && (
                          <span className="tg-tag tg-row-extra-chip">+{extraTagCount}</span>
                        )}
                      </div>
                      <div className="tg-row-preview" title={node.preview}>
                        {node.preview || "…"}
                      </div>
                    </div>
                  </div>

                  <div
                    className="tg-row-actions"
                    onClick={(e) => e.stopPropagation()}
                  >
                    {node.lane === 0 &&
                      node.entryId &&
                      !node.detached &&
                      node.kind !== "earlier_anchor_group" && (
                        <div className="tg-row-secondary-actions">
                          {onFork && (
                            <button
                              type="button"
                              className="tg-icon-btn"
                              aria-label={messages.turnGraphForkTooltip}
                              title={messages.turnGraphForkTooltip}
                              onClick={() => onFork(node.entryId!)}
                            >
                              <GitBranch size={11.5} />
                            </button>
                          )}
                          {canResetNode && (
                            <button
                              type="button"
                              className="tg-icon-btn danger"
                              aria-label={messages.turnGraphResetTooltip}
                              title={messages.turnGraphResetTooltip}
                              onClick={() => setPendingResetNode(node)}
                            >
                              <RotateCcw size={11.5} />
                            </button>
                          )}
                        </div>
                      )}

                    {node.kind === "side_branch" && node.branchId && (
                      <>
                        <div className="tg-row-secondary-actions">
                          {onUpdateBranch && !node.detached && (
                            <>
                              <button
                                type="button"
                                className={`tg-icon-btn ${node.pinned ? "accent" : ""}`}
                                aria-label={
                                  node.pinned
                                    ? messages.turnGraphUnpinTooltip
                                    : messages.turnGraphPinTooltip
                                }
                                title={
                                  node.pinned
                                    ? messages.turnGraphUnpinTooltip
                                    : messages.turnGraphPinTooltip
                                }
                                onClick={() =>
                                  onUpdateBranch(node.branchId!, {
                                    pinned: !node.pinned,
                                  })
                                }
                              >
                                <Pin size={11} />
                              </button>
                              <button
                                type="button"
                                className="tg-icon-btn"
                                aria-label={messages.turnGraphRenameTagTooltip}
                                title={messages.turnGraphRenameTagTooltip}
                                onClick={() => startEditing(node)}
                              >
                                <Tag size={11} />
                              </button>
                            </>
                          )}
                          {onPeekBranch && !node.detached && (
                            <button
                              type="button"
                              className="tg-icon-btn"
                              aria-label={messages.turnGraphPeekPeers}
                              title={messages.turnGraphPeekPeers}
                              onClick={() => handleOpenBranch(node.branchId!)}
                            >
                              <Eye size={11} />
                            </button>
                          )}
                          {onPrune && node.status === "active" && (
                            <button
                              type="button"
                              className="tg-icon-btn danger"
                              aria-label={messages.turnGraphPruneTooltip}
                              title={messages.turnGraphPruneTooltip}
                              onClick={() => onPrune(node.branchId!)}
                            >
                              <Trash2 size={11} />
                            </button>
                          )}
                        </div>

                        {node.isStreaming && onCancelBranch && (
                          <button
                            type="button"
                            className="tg-icon-btn danger"
                            aria-label={messages.turnGraphCancelTurnTooltip}
                            title={messages.turnGraphCancelTurnTooltip}
                            onClick={() => onCancelBranch(node.branchId!)}
                          >
                            <Square size={9.5} fill="currentColor" />
                          </button>
                        )}

                        {node.status === "active" && onLand && (
                          <button
                            type="button"
                            className="tg-icon-btn accent"
                            disabled={isLanding}
                            aria-label={
                              isLanding
                                ? messages.branchSummarizingLand
                                : hasAdoptedSibling
                                  ? messages.turnGraphAlsoLandAction
                                  : messages.turnGraphAdoptAction
                            }
                            title={
                              isLanding
                                ? messages.branchSummarizingLand
                                : hasAdoptedSibling
                                  ? messages.turnGraphAlsoLandAction
                                  : messages.turnGraphAdoptAction
                            }
                            onClick={() =>
                              onLand(node.branchId!, { switchAdopted: false })
                            }
                          >
                            {isLanding ? (
                              <Loader2 size={11.5} className="spin-icon" />
                            ) : (
                              <GitMerge size={11.5} />
                            )}
                          </button>
                        )}

                        {node.status === "landed" &&
                          node.hasUnlandedUpdates &&
                          onLand && (
                            <button
                              type="button"
                              className="tg-icon-btn accent"
                              disabled={isLanding}
                              aria-label={messages.turnGraphRelandAction}
                              title={messages.turnGraphRelandAction}
                              onClick={() =>
                                onLand(node.branchId!, { switchAdopted: false })
                              }
                            >
                              <RefreshCw size={11} />
                            </button>
                          )}

                        {node.status === "detached" && onRestoreBranch && (
                          <button
                            type="button"
                            className="tg-icon-btn accent"
                            aria-label={messages.turnGraphRestoreTooltip}
                            title={messages.turnGraphRestoreTooltip}
                            onClick={() => onRestoreBranch(node.branchId!)}
                          >
                            <Undo2 size={11.5} />
                          </button>
                        )}
                      </>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Fallback local Branch Inspector Drawer when used standalone without parent host */}
      {!onInspectBranch && localCheckedOutBranch && (
        <BranchInspectorDrawer
          branch={localCheckedOutBranch}
          entries={entries}
          siblingBranches={sideBranches}
          agentNameById={agentNameById}
          isStreaming={Boolean(
            streamingBranchIds?.has(localCheckedOutBranch.branchId),
          )}
          isLanding={Boolean(
            landingBranchIds?.has(localCheckedOutBranch.branchId),
          )}
          messages={messages}
          onClose={() => setLocalCheckedOutId(null)}
          onLand={onLand}
          onPrune={onPrune}
          onRestoreBranch={onRestoreBranch}
          onUpdateBranch={onUpdateBranch}
          onSendBranchPrompt={onSendBranchPrompt}
          onCancelBranch={onCancelBranch}
          onPeekBranch={onPeekBranch}
          onSelectBranch={(id) => setLocalCheckedOutId(id)}
          onSelectEntry={onSelectEntry}
          onOpenTurnGraph={onOpenTurnGraph}
          onOpenFile={onOpenFile}
          imageResolver={imageResolver}
          onOpenLightbox={onOpenLightbox}
        />
      )}
    </div>
  );

  if (expandedModalOpen && !expanded && typeof document !== "undefined" && document.body) {
    return (
      <>
        {graphBody}
        {createPortal(
          <div
            className="branch-drawer-backdrop centered"
            role="presentation"
            onMouseDown={(e) => {
              if (e.target === e.currentTarget) setExpandedModalOpen(false);
            }}
          >
            <div
              className="branch-drawer wide"
              role="dialog"
              aria-modal="true"
              aria-label={messages.turnGraphTitle}
            >
              <div className="branch-drawer-header">
                <div className="branch-drawer-top">
                  <span className="branch-drawer-title">{messages.turnGraphTitle}</span>
                  <button
                    type="button"
                    className="tg-icon-btn"
                    aria-label={messages.turnGraphCloseInspector}
                    onClick={() => setExpandedModalOpen(false)}
                  >
                    <X size={15} />
                  </button>
                </div>
              </div>
              <div className="branch-drawer-body">
                <TurnGraphD3
                  entries={entries}
                  sideBranches={sideBranches}
                  mainlineEpoch={mainlineEpoch}
                  agents={agents}
                  streamingBranchIds={streamingBranchIds}
                  landingBranchIds={landingBranchIds}
                  messages={messages}
                  expanded
                  onFork={onFork}
                  onLand={onLand}
                  onLandBranches={onLandBranches}
                  onPrune={onPrune}
                  onRestoreBranch={onRestoreBranch}
                  onUpdateBranch={onUpdateBranch}
                  onSendBranchPrompt={onSendBranchPrompt}
                  onCancelBranch={onCancelBranch}
                  onPeekBranch={onPeekBranch}
                  onResetMainline={onResetMainline}
                  onUndoReset={onUndoReset}
                  onSelectEntry={(id) => {
                    onSelectEntry?.(id);
                    setExpandedModalOpen(false);
                  }}
                  onInspectBranch={onInspectBranch}
                  onOpenTurnGraph={onOpenTurnGraph}
                  focusedBranchId={focusedBranchId}
                  onClearFocusedBranch={onClearFocusedBranch}
                  hasMoreBefore={hasMoreBefore}
                  activeMainlineEntryId={activeMainlineEntryId}
                  transcriptAtBottom={transcriptAtBottom}
                  onLoadEarlier={onLoadEarlier}
                  onOpenFile={onOpenFile}
                  imageResolver={imageResolver}
                  onOpenLightbox={onOpenLightbox}
                />
              </div>
            </div>
          </div>,
          document.body,
        )}
      </>
    );
  }

  return graphBody;
}
