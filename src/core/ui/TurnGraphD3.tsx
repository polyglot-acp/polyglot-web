import { useEffect, useMemo, useRef, useState } from "react";
import * as d3 from "d3";
import { GitBranch, GitMerge, RotateCcw, Trash2 } from "lucide-react";

import type { SideBranchRecord, TranscriptEntry } from "../api/types";
import { computeTurnGraphLayout, type TurnGraphNode } from "./turnGraphLayout";

export interface TurnGraphD3Props {
  entries: TranscriptEntry[];
  sideBranches: SideBranchRecord[];
  mainlineEpoch?: number;
  onFork?: (anchorEntryId: string) => void;
  onLand?: (branchId: string) => void;
  onPrune?: (branchId: string) => void;
  onResetMainline?: (anchorEntryId: string) => void;
  onUndoReset?: () => void;
  onSelectEntry?: (entryId: string) => void;
}

const ROW_HEIGHT = 48;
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
 * Interactive D3 SVG Turn Graph V1 (ADR 0007):
 * Renders deterministic Lane-0 mainline spine and Lane 1..k cubic Bézier fork/land arcs
 * via D3 data joins alongside accessible row controls (`Fork`, `Adopt`, `Prune`, `Reset`).
 */
export function TurnGraphD3({
  entries,
  sideBranches,
  mainlineEpoch = 0,
  onFork,
  onLand,
  onPrune,
  onResetMainline,
  onUndoReset,
  onSelectEntry,
}: TurnGraphD3Props) {
  const [showDetached, setShowDetached] = useState(false);
  const svgRef = useRef<SVGSVGElement | null>(null);

  const layout = useMemo(
    () => computeTurnGraphLayout(entries, sideBranches, { showDetached }),
    [entries, sideBranches, showDetached],
  );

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

  return (
    <div className="tonal-card" data-testid="turn-graph-d3">
      <div
        className="tonal-card-title"
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 8,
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

      {layout.nodes.length === 0 ? (
        <div style={{ fontSize: 12, opacity: 0.7, padding: "12px 4px" }}>
          No mainline turns yet. Send a prompt or broadcast to multiple models.
        </div>
      ) : (
        <div
          style={{
            display: "flex",
            position: "relative",
            overflowX: "auto",
            marginTop: 6,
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
            {layout.nodes.map((node) => (
              <div
                key={node.id}
                data-testid={`tg-row-${node.id}`}
                onClick={() => node.entryId && onSelectEntry?.(node.entryId)}
                style={{
                  height: ROW_HEIGHT,
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 6,
                  padding: "0 6px",
                  opacity: node.detached ? 0.5 : 1,
                  borderBottom: "1px solid rgba(255,255,255,0.05)",
                  cursor: node.entryId ? "pointer" : "default",
                }}
              >
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div
                    style={{
                      fontSize: 11,
                      fontWeight: 600,
                      display: "flex",
                      alignItems: "center",
                      gap: 5,
                    }}
                  >
                    <span>{node.label}</span>
                    {node.status && (
                      <span className="pill mono" style={{ fontSize: 10 }}>
                        {node.status}
                      </span>
                    )}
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
                  style={{ display: "inline-flex", alignItems: "center", gap: 4 }}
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
                  {node.kind === "side_branch" &&
                    node.branchId &&
                    node.status === "active" && (
                      <>
                        {onLand && (
                          <button
                            type="button"
                            className="pill accent mono"
                            title="Adopt / Land branch onto mainline"
                            onClick={() => onLand(node.branchId!)}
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
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
