import type { KeyboardEvent } from "react";

import type {
  HubNodeAgent,
  SideBranchRecord,
  ToolCallEntry,
  TranscriptEntry,
} from "../api/types";
import {
  buildAgentNameMap,
  resolveAgentDisplayName,
  stripMarkdownForPreview,
} from "../c2c/branchDisplay";
import type { Messages } from "../i18n/messages";

export { buildAgentNameMap, resolveAgentDisplayName, stripMarkdownForPreview };

export function isImeComposing(e: KeyboardEvent): boolean {
  return Boolean(e.nativeEvent.isComposing || e.keyCode === 229);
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

/**
 * Positive canonical `AgentAuthStatus` allow-set matching both `polyglot-acpd`
 * (`signed_in` / `unknown`) and Desktop (`signedIn` / `unknown`), failing closed
 * on `not_signed_in`, `notSignedIn`, and any unrecognized failure state.
 */
const AVAILABLE_AGENT_AUTH_STATUSES = new Set<string>([
  "",
  "signed_in",
  "signedin",
  "unknown",
]);

export function isAgentAvailable(agent: HubNodeAgent): boolean {
  if (agent.installed === false) return false;
  const auth = (agent.authStatus ?? "").trim().toLowerCase();
  return AVAILABLE_AGENT_AUTH_STATUSES.has(auth);
}

export function isBranchMultiTurnOrLong(
  entries: TranscriptEntry[],
  branchId: string,
  inlineMaxChars = 2000,
): boolean {
  let assistantTurns = 0;
  let latestLen = 0;
  for (const e of entries) {
    if (e.branchId !== branchId || e.detached) continue;
    if (e.type === "assistant_message" && e.text.trim().length > 0) {
      assistantTurns += 1;
      latestLen = e.text.length;
    }
  }
  return assistantTurns > 1 || latestLen > inlineMaxChars;
}

/**
 * Returns true when the given side branch has executed at least one
 * non-detached logical turn step (`assistant_message` with non-empty text,
 * `thought`, or `tool_call`) eligible to be landed onto mainline (ADR 0003 §2.3).
 */
export function branchHasAssistantReply(
  entries: readonly TranscriptEntry[],
  branchId: string,
): boolean {
  for (const e of entries) {
    if (e.branchId !== branchId || e.detached) continue;
    if (
      (e.type === "assistant_message" && e.text.trim().length > 0) ||
      e.type === "thought" ||
      e.type === "tool_call"
    ) {
      return true;
    }
  }
  return false;
}

export interface BranchMcpToolMeta {
  kind: "fanout" | "peek" | "return";
  summary: string;
  branchId?: string;
  readBranchId?: string;
  targetSessionId?: string;
  targetLabel?: string;
  targetCount?: number;
}

/**
 * Projects branch-related MCP tool calls strictly from canonical catalog
 * `entry.portal` metadata without reading heavy `rawInput`/`rawOutput`
 * payloads (ADR 0007 §4.2).
 */
export function describeBranchMcpTool(
  entry: ToolCallEntry,
  messages: Messages,
): BranchMcpToolMeta | null {
  const portal = entry.portal;
  if (!portal) return null;
  if (portal.action === "branch_fanout") {
    const targetCount =
      Array.isArray(portal.branches) && portal.branches.length > 0
        ? portal.branches.length
        : 2;
    return {
      kind: "fanout",
      summary: messages.branchToolFanoutLabel(Math.max(1, targetCount)),
      targetCount,
    };
  }
  if (portal.action === "branch_peek") {
    const targetParts: string[] = [];
    if (portal.targetSessionId) targetParts.push(portal.targetSessionId);
    if (portal.branchId) targetParts.push(portal.branchId);
    const targetLabel =
      targetParts.length > 0 ? targetParts.join(" · ") : undefined;
    return {
      kind: "peek",
      summary: targetLabel
        ? messages.branchToolPeekTargetLabel(targetLabel)
        : messages.branchToolPeekLabel,
      branchId: portal.branchId ?? undefined,
      readBranchId: portal.branchId ?? undefined,
      targetSessionId: portal.targetSessionId ?? undefined,
      targetLabel,
    };
  }
  if (portal.action === "branch_return") {
    return {
      kind: "return",
      summary: messages.branchToolReturnLabel,
      branchId: portal.branchId ?? undefined,
      targetSessionId: portal.targetSessionId ?? undefined,
    };
  }
  return null;
}
