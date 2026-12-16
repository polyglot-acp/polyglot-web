import type { KeyboardEvent } from "react";

import type {
  HubNodeAgent,
  SideBranchRecord,
  ToolCallEntry,
  TranscriptEntry,
} from "../api/types";
import type { Messages } from "../i18n/messages";

export function isImeComposing(e: KeyboardEvent): boolean {
  return Boolean(e.nativeEvent.isComposing || e.keyCode === 229);
}

export function buildAgentNameMap(agents?: HubNodeAgent[]): Map<string, string> {
  const map = new Map<string, string>();
  if (!Array.isArray(agents)) return map;
  for (const agent of agents) {
    if (agent.id) {
      map.set(agent.id, agent.name?.trim() || agent.id);
    }
  }
  return map;
}

export function resolveAgentDisplayName(
  agentId: string | null | undefined,
  agentNameById?: ReadonlyMap<string, string>,
): string {
  if (!agentId) return "Agent";
  return agentNameById?.get(agentId) || agentId;
}

export function resolveBranchDisplayLabel(
  branch: Pick<SideBranchRecord, "title" | "agentProfileId">,
  agentNameById?: ReadonlyMap<string, string>,
  messages?: Messages,
): string {
  const custom = branch.title?.trim();
  if (custom) return custom;
  const agentName = resolveAgentDisplayName(branch.agentProfileId, agentNameById);
  return messages
    ? messages.turnGraphBranchFallbackLabel(agentName)
    : `${agentName} branch`;
}

/**
 * Counts active mainline user turns occurring strictly after `anchorEntryId`
 * so the Branch Inspector can display a `[+N mainline turns]` staleness hint.
 */
export function countMainlineTurnsAfterAnchor(
  entries: TranscriptEntry[],
  anchorEntryId: string,
): number {
  const anchorIdx = entries.findIndex((e) => e.id === anchorEntryId);
  if (anchorIdx < 0) return 0;
  let turns = 0;
  for (let i = anchorIdx + 1; i < entries.length; i += 1) {
    const e = entries[i];
    if (!e.branchId && !e.detached && e.type === "user_prompt") {
      turns += 1;
    }
  }
  return turns;
}

export interface BranchMcpToolMeta {
  kind: "fanout" | "peek" | "return";
  summary: string;
  branchId?: string;
  targetCount?: number;
}

function normalizeMcpToolName(raw: string): string {
  const lower = raw.trim().toLowerCase();
  const segments = lower.split(/(?:__|::|\/|\.)/);
  return segments[segments.length - 1] || lower;
}

export function describeBranchMcpTool(
  entry: ToolCallEntry,
  messages: Messages,
): BranchMcpToolMeta | null {
  const normalized = normalizeMcpToolName(entry.title || "");
  const rawInput =
    entry.rawInput && typeof entry.rawInput === "object"
      ? (entry.rawInput as Record<string, unknown>)
      : null;
  const rawOutput =
    entry.rawOutput && typeof entry.rawOutput === "object"
      ? (entry.rawOutput as Record<string, unknown>)
      : null;

  if (normalized.includes("polyglot_branch_fanout") || normalized === "branch_fanout") {
    const targets = Array.isArray(rawInput?.targets)
      ? rawInput.targets.length
      : Array.isArray(rawOutput?.branches)
        ? rawOutput.branches.length
        : 2;
    return {
      kind: "fanout",
      summary: messages.branchToolFanoutLabel(Math.max(1, targets)),
      targetCount: targets,
    };
  }
  if (normalized.includes("polyglot_branch_peek") || normalized === "branch_peek") {
    const branchId =
      typeof rawInput?.branchId === "string"
        ? rawInput.branchId
        : undefined;
    return {
      kind: "peek",
      summary: messages.branchToolPeekLabel,
      branchId,
    };
  }
  if (normalized.includes("polyglot_branch_return") || normalized === "branch_return") {
    const branchId =
      typeof rawInput?.branchId === "string"
        ? rawInput.branchId
        : typeof rawOutput?.branchId === "string"
          ? rawOutput.branchId
          : undefined;
    return {
      kind: "return",
      summary: messages.branchToolReturnLabel,
      branchId,
    };
  }
  return null;
}
