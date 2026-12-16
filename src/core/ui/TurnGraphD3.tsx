import { useEffect, useMemo, useRef, useState } from "react";
import * as d3 from "d3";
import {
  GitBranch,
  GitMerge,
  Pin,
  RotateCcw,
  Send,
  Tag,
  Trash2,
  Undo2,
} from "lucide-react";

import type { SideBranchRecord, TranscriptEntry } from "../api/types";
import {
  computeTurnGraphLayout,
  type TurnGraphFilter,
  type TurnGraphNode,
} from "./turnGraphLayout";

export interface BranchMetadataUpdate {
  title?: string;
  pinned?: boolean;
  tags?: string[];
}

export interface TurnGraphD3Props {
  entries: TranscriptEntry[];
  sideBranches: SideBranchRecord[];
  mainlineEpoch?: number;
  onFork?: (anchorEntryId: string) => void;
  onLand?: (branchId: string, options?: { switchAdopted?: boolean }) => void;
  onPrune?: (branchId: string) => void;
  onRestoreBranch?: (branchId: string) => void;
  onUpdateBranch?: (branchId: string, update: BranchMetadataUpdate) => void;
  onSendBranchPrompt?: (branchId: string, prompt: string) => void;
  onResetMainline?: (anchorEntryId: string) => void;
  onUndoReset?: () => void;
  onSelectEntry?: (entryId: string) => void;
}

const ROW_HEIGHT = 52;
const LANE_SPACING = 20;
const LEFT_PAD = 14;
const LANE_COLORS = ["#60a5fa", "#c084fc", "#34d399", "#fbbf24", "#f472b6"];

function laneX(lane: number): number {
  return LEFT_PAD + lane * LANE_SPACING;
}

function rowY(row: number): number {
  return row * ROW_HEIGHT + ROW_HEIGHT / 2;
}

/**
 * Interactive D3 SVG Turn Graph (ADR 0007 M2 + M3 Full CRUD):
 * - Deterministic Lane-0 mainline spine + Lane 1..k cubic Bézier fork/land arcs via D3.
 * - Search + status/pinned filtering + Detached toggle.
 * - Inline branch checkout drawer for multi-turn follow-ups (`onSendBranchPrompt`).
 * - Rename / Pin / Tag curation (`onUpdateBranch`), Switch-Adopted (`onLand`),
 *   Prune & Undo-Restore (`onPrune` / `onRestoreBranch`), and Mainline Reset + Undo.
 */
export function TurnGraphD3({
  entries,
  sideBranches,
  mainlineEpoch = 0,
  onFork,
  onLand,
  onPrune,
  onRestoreBranch,
  onUpdateBranch,
  onSendBranchPrompt,
  onResetMainline,
  onUndoReset,
  onSelectEntry,
}: TurnGraphD3Props) {
  const [showDetached, setShowDetached] = useState(false);
  const [filter, setFilter] = useState<TurnGraphFilter>("all");
  const [query, setQuery] = useState("");
  const [checkedOutBranchId, setCheckedOutBranchId] = useState<string | null>(
    null,
  );
  const [followupDraft, setFollowupDraft] = useState("");
  const [editingBranchId, setEditingBranchId] = useState<string | null>(null);
  const [titleDraft, setTitleDraft] = useState("");
  const [tagsDraft, setTagsDraft] = useState("");
  const svgRef = useRef<SVGSVGElement | null>(null);

  const layout = useMemo(
    () =>
      computeTurnGraphLayout(entries, sideBranches, {
        showDetached,
        filter,
        query,
      }),
    [entries, sideBranches, showDetached, filter, query],
  );

  const landedAnchors = useMemo(() => {
    const set = new Set<string>();
    for (const b of sideBranches) {
      if (b.status === "landed") set.add(b.anchorEntryId);
    }
    return set;
  }, [sideBranches]);

  const checkedOutBranch = useMemo(
    () => sideBranches.find((b) => b.branchId === checkedOutBranchId) ?? null,
    [sideBranches, checkedOutBranchId],
  );

  const checkedOutEntries = useMemo(() => {
    if (!checkedOutBranchId) return [];
    return entries.filter(
      (e) => e.branchId === checkedOutBranchId && (showDetached || !e.detached),
    );
  }, [entries, checkedOutBranchId, showDetached]);

  const railWidth = Math.max(40, LEFT_PAD * 2 + layout.laneCount * LANE_SPACING);
  const totalHeight = Math.max(ROW_HEIGHT, layout.nodes.length * ROW_HEIGHT);

  useEffect(() => {
    const svgEl = svgRef.current;
    if (!svgEl) return;

    const svg = d3.select(svgEl);
    svg.attr("width", railWidth).attr("height", totalHeight);

    const edgeGroup = svg
      .selectAll<SVGGElement, number>("g.tg-edges")
      .data([0])
      .join("g")
      .attr("class", "tg-edges");

    edgeGroup
      .selectAll<SVGPathElement, (typeof layout.edges)[number]>("path")
      .data(layout.edges, (d) => d.id)
      .join("path")
      .attr("fill", "none")
      .attr("stroke-width", (d) => (d.kind === "mainline" ? 2 : 1.75))
      .attr("stroke-dasharray", (d) => (d.kind === "land" ? "4 3" : null))
      .attr("stroke", (d) => {
        const lane = Math.max(d.fromLane, d.toLane);
        return LANE_COLORS[lane % LANE_COLORS.length];
      })
      .attr("d", (d) => {
        const x1 = laneX(d.fromLane);
        const y1 = rowY(d.fromRow);
        const x2 = laneX(d.toLane);
        const y2 = rowY(d.toRow);
        if (x1 === x2) return `M ${x1} ${y1} L ${x2} ${y2}`;
        const midY = (y1 + y2) / 2;
        return `M ${x1} ${y1} C ${x1} ${midY}, ${x2} ${midY}, ${x2} ${y2}`;
      });

    const nodeGroup = svg
      .selectAll<SVGGElement, number>("g.tg-nodes")
      .data([0])
      .join("g")
      .attr("class", "tg-nodes");

    nodeGroup
      .selectAll<SVGCircleElement, TurnGraphNode>("circle")
      .data(layout.nodes, (d) => d.id)
      .join("circle")
      .attr("cx", (d) => laneX(d.lane))
      .attr("cy", (d) => rowY(d.row))
      .attr("r", (d) => (d.lane === 0 ? 5 : 4.5))
      .attr("fill", (d) =>
        d.detached ? "#64748b" : LANE_COLORS[d.lane % LANE_COLORS.length],
      )
      .attr("stroke", "#0f172a")
      .attr("stroke-width", 1.5);
  }, [layout, railWidth, totalHeight]);

  const startEditing = (node: TurnGraphNode) => {
    if (!node.branchId) return;
    setEditingBranchId(node.branchId);
    setTitleDraft(node.label);
    setTagsDraft((node.tags ?? []).join(", "));
  };

  const commitEditing = () => {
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
  };

  const submitFollowup = () => {
    if (!checkedOutBranchId || !onSendBranchPrompt) return;
    const text = followupDraft.trim();
    if (!text) return;
    onSendBranchPrompt(checkedOutBranchId, text);
    setFollowupDraft("");
  };

  return (
    <div className="tonal-card" data-testid="turn-graph-d3">
      <div
        className="tonal-card-title"
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 8,
          flexWrap: "wrap",
        }}
      >
        <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
          <GitBranch size={12} />
          Turn Graph · Epoch #{mainlineEpoch}
        </span>
        <div style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
          <label
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 4,
              fontSize: 11,
              cursor: "pointer",
            }}
          >
            <input
              type="checkbox"
              checked={showDetached}
              onChange={(e) => setShowDetached(e.target.checked)}
            />
            Detached
          </label>
          {onUndoReset && (
            <button
              type="button"
              className="pill mono"
              onClick={onUndoReset}
              title="Undo last mainline reset"
            >
              Undo
            </button>
          )}
        </div>
      </div>

      {/* M3 Filter & Search Bar */}
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          gap: 6,
          marginTop: 8,
          marginBottom: 8,
        }}
      >
        <input
          type="search"
          aria-label="Filter turns and branches"
          placeholder="Filter by text, agent, or tag…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          style={{
            width: "100%",
            fontSize: 11,
            padding: "5px 8px",
            borderRadius: 6,
            border: "1px solid rgba(255,255,255,0.12)",
            background: "rgba(15,23,42,0.45)",
            color: "inherit",
          }}
        />
        <div style={{ display: "flex", gap: 4, flexWrap: "wrap" }}>
          {(["all", "active", "landed", "pinned"] as const).map((f) => (
            <button
              key={f}
              type="button"
              className={`pill mono ${filter === f ? "accent" : ""}`}
              style={{ fontSize: 10 }}
              onClick={() => setFilter(f)}
            >
              {f}
            </button>
          ))}
        </div>
      </div>

      {/* Inline Rename & Tag Editor */}
      {editingBranchId && onUpdateBranch && (
        <div
          data-testid="tg-branch-editor"
          style={{
            padding: 8,
            marginBottom: 8,
            borderRadius: 8,
            border: "1px solid rgba(255,255,255,0.12)",
            display: "flex",
            flexDirection: "column",
            gap: 6,
          }}
        >
          <input
            aria-label="Branch title"
            value={titleDraft}
            onChange={(e) => setTitleDraft(e.target.value)}
            placeholder="Branch title"
            style={{ fontSize: 11, padding: "4px 6px" }}
          />
          <input
            aria-label="Branch tags"
            value={tagsDraft}
            onChange={(e) => setTagsDraft(e.target.value)}
            placeholder="Tags (comma-separated)"
            style={{ fontSize: 11, padding: "4px 6px" }}
          />
          <div style={{ display: "flex", gap: 6, justifyContent: "flex-end" }}>
            <button
              type="button"
              className="pill mono"
              onClick={() => setEditingBranchId(null)}
            >
              Cancel
            </button>
            <button
              type="button"
              className="pill accent mono"
              onClick={commitEditing}
            >
              Save
            </button>
          </div>
        </div>
      )}

      {layout.nodes.length === 0 ? (
        <div style={{ fontSize: 12, opacity: 0.7, padding: "12px 4px" }}>
          No matching turns or side branches.
        </div>
      ) : (
        <div
          style={{
            display: "flex",
            position: "relative",
            overflowX: "auto",
            marginTop: 4,
          }}
        >
          <svg
            ref={svgRef}
            width={railWidth}
            height={totalHeight}
            style={{ flexShrink: 0, display: "block" }}
            aria-label="Turn Graph Git Rail"
          />
          <div style={{ flex: 1, minWidth: 0 }}>
            {layout.nodes.map((node) => {
              const hasAdoptedSibling =
                node.kind === "side_branch" &&
                node.anchorEntryId != null &&
                landedAnchors.has(node.anchorEntryId) &&
                node.status !== "landed";

              return (
                <div
                  key={node.id}
                  data-testid={`tg-row-${node.id}`}
                  onClick={() => {
                    if (node.kind === "side_branch" && node.branchId) {
                      setCheckedOutBranchId((cur) =>
                        cur === node.branchId ? null : node.branchId!,
                      );
                    } else if (node.entryId) {
                      onSelectEntry?.(node.entryId);
                    }
                  }}
                  style={{
                    height: ROW_HEIGHT,
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 6,
                    padding: "0 6px",
                    opacity: node.detached ? 0.5 : 1,
                    borderBottom: "1px solid rgba(255,255,255,0.05)",
                    background:
                      checkedOutBranchId && checkedOutBranchId === node.branchId
                        ? "rgba(96,165,250,0.12)"
                        : undefined,
                    cursor: "pointer",
                  }}
                >
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div
                      style={{
                        fontSize: 11,
                        fontWeight: 600,
                        display: "flex",
                        alignItems: "center",
                        gap: 4,
                        flexWrap: "wrap",
                      }}
                    >
                      <span>{node.label}</span>
                      {node.status && (
                        <span className="pill mono" style={{ fontSize: 10 }}>
                          {node.status}
                        </span>
                      )}
                      {node.tags?.map((tag) => (
                        <span
                          key={tag}
                          className="pill mono"
                          style={{ fontSize: 9, opacity: 0.85 }}
                        >
                          #{tag}
                        </span>
                      ))}
                    </div>
                    <div
                      style={{
                        fontSize: 11,
                        opacity: 0.72,
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                        whiteSpace: "nowrap",
                      }}
                    >
                      {node.preview || "…"}
                    </div>
                  </div>

                  <div
                    style={{ display: "inline-flex", alignItems: "center", gap: 3 }}
                    onClick={(e) => e.stopPropagation()}
                  >
                    {node.lane === 0 && node.entryId && !node.detached && (
                      <>
                        {onFork && (
                          <button
                            type="button"
                            className="pill mono"
                            title="Fork side branch from this turn"
                            onClick={() => onFork(node.entryId!)}
                          >
                            <GitBranch size={10} />
                          </button>
                        )}
                        {onResetMainline && (
                          <button
                            type="button"
                            className="pill mono"
                            title="Reset mainline to this anchor"
                            onClick={() => onResetMainline(node.entryId!)}
                          >
                            <RotateCcw size={10} />
                          </button>
                        )}
                      </>
                    )}
                    {node.kind === "side_branch" && node.branchId && (
                      <>
                        {onUpdateBranch && !node.detached && (
                          <>
                            <button
                              type="button"
                              className={`pill mono ${node.pinned ? "accent" : ""}`}
                              title={node.pinned ? "Unpin branch" : "Pin branch"}
                              onClick={() =>
                                onUpdateBranch(node.branchId!, {
                                  pinned: !node.pinned,
                                })
                              }
                            >
                              <Pin size={10} />
                            </button>
                            <button
                              type="button"
                              className="pill mono"
                              title="Rename & tag branch"
                              onClick={() => startEditing(node)}
                            >
                              <Tag size={10} />
                            </button>
                          </>
                        )}
                        {node.status === "active" && (
                          <>
                            {onLand && (
                              <button
                                type="button"
                                className="pill accent mono"
                                title={
                                  hasAdoptedSibling
                                    ? "Switch adopted reply to this branch"
                                    : "Adopt / Land branch onto mainline"
                                }
                                onClick={() =>
                                  onLand(node.branchId!, {
                                    switchAdopted: hasAdoptedSibling,
                                  })
                                }
                              >
                                <GitMerge size={10} />
                              </button>
                            )}
                            {onPrune && (
                              <button
                                type="button"
                                className="pill mono"
                                title="Prune side branch"
                                onClick={() => onPrune(node.branchId!)}
                              >
                                <Trash2 size={10} />
                              </button>
                            )}
                          </>
                        )}
                        {node.status === "detached" && onRestoreBranch && (
                          <button
                            type="button"
                            className="pill accent mono"
                            title="Restore pruned side branch"
                            onClick={() => onRestoreBranch(node.branchId!)}
                          >
                            <Undo2 size={10} />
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

      {/* M3 Checked-Out Side Branch Inspector & Multi-Turn Follow-up */}
      {checkedOutBranch && (
        <div
          data-testid="tg-branch-checkout"
          style={{
            marginTop: 10,
            padding: 8,
            borderRadius: 8,
            border: "1px solid rgba(96,165,250,0.35)",
            background: "rgba(15,23,42,0.5)",
          }}
        >
          <div
            style={{
              fontSize: 11,
              fontWeight: 600,
              marginBottom: 6,
              display: "flex",
              justifyContent: "space-between",
            }}
          >
            <span>
              Branch: {checkedOutBranch.title || checkedOutBranch.agentProfileId} (
              {checkedOutEntries.length} entries)
            </span>
            <button
              type="button"
              className="pill mono"
              onClick={() => setCheckedOutBranchId(null)}
            >
              Close
            </button>
          </div>
          <div
            style={{
              maxHeight: 140,
              overflowY: "auto",
              display: "flex",
              flexDirection: "column",
              gap: 4,
              marginBottom: 6,
            }}
          >
            {checkedOutEntries.map((e) =>
              e.type === "thought" ? (
                <details
                  key={e.id}
                  style={{
                    fontSize: 11,
                    padding: "3px 6px",
                    borderRadius: 6,
                    background: "rgba(255,255,255,0.03)",
                    color: "var(--text-muted, #94a3b8)",
                  }}
                >
                  <summary style={{ cursor: "pointer", userSelect: "none" }}>
                    Thought
                  </summary>
                  <div style={{ marginTop: 4, whiteSpace: "pre-wrap" }}>{e.text}</div>
                </details>
              ) : (
                <div
                  key={e.id}
                  style={{
                    fontSize: 11,
                    padding: "4px 6px",
                    borderRadius: 6,
                    background: "rgba(255,255,255,0.04)",
                  }}
                >
                  <strong>{e.type === "user_prompt" ? "You" : checkedOutBranch.agentProfileId}:</strong>{" "}
                  {"text" in e ? e.text : e.type}
                </div>
              ),
            )}
          </div>
          {onSendBranchPrompt && checkedOutBranch.status !== "detached" && (
            <div style={{ display: "flex", gap: 4 }}>
              <input
                aria-label="Branch follow-up prompt"
                value={followupDraft}
                onChange={(e) => setFollowupDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") submitFollowup();
                }}
                placeholder="Send follow-up inside this side branch…"
                style={{
                  flex: 1,
                  fontSize: 11,
                  padding: "5px 8px",
                  borderRadius: 6,
                  border: "1px solid rgba(255,255,255,0.14)",
                  background: "rgba(15,23,42,0.7)",
                  color: "inherit",
                }}
              />
              <button
                type="button"
                className="pill accent mono"
                title="Send branch follow-up"
                onClick={submitFollowup}
              >
                <Send size={11} />
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
