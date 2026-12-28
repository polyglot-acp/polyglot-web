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

const AGENT_ID_ALIASES: Record<string, string[]> = {
  antigravity: ["agy"],
  agy: ["antigravity"],
  "claude-code": ["claude"],
  claude: ["claude-code"],
};

export function buildAgentNameMap(agents?: HubNodeAgent[]): Map<string, string> {
  const map = new Map<string, string>();
  if (!Array.isArray(agents)) return map;
  for (const agent of agents) {
    if (!agent.id) continue;
    const display = agent.name?.trim() || agent.id;
    map.set(agent.id, display);
    const aliases = AGENT_ID_ALIASES[agent.id.toLowerCase()];
    if (aliases) {
      for (const alias of aliases) {
        if (!map.has(alias)) map.set(alias, display);
      }
    }
  }
  return map;
}

export function resolveAgentDisplayName(
  agentId: string | null | undefined,
  agentNameById?: ReadonlyMap<string, string>,
): string {
  if (!agentId) return "Agent";
  const direct = agentNameById?.get(agentId);
  if (direct) return direct;
  const aliases = AGENT_ID_ALIASES[agentId.toLowerCase()];
  if (aliases && agentNameById) {
    for (const alias of aliases) {
      const hit = agentNameById.get(alias);
      if (hit) return hit;
    }
  }
  return agentId;
}

export function stripMarkdownForPreview(raw: string): string {
  return raw
    .replace(/```[\s\S]*?```/g, " [code] ")
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/(^|\n)\s{0,3}#{1,6}\s+/g, "$1")
    .replace(/(^|\n)\s{0,3}>\s?/g, "$1")
    .replace(/(^|\n)\s*[-*+]\s+/g, "$1")
    .replace(/[`*_~]+/g, "")
    .replace(/\s+/g, " ")
    .trim();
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

function parseMaybeJsonObject(raw: unknown): Record<string, unknown> | null {
  if (!raw) return null;
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed.startsWith("{")) return null;
    try {
      const parsed = JSON.parse(trimmed) as unknown;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      return null;
    }
    return null;
  }
  if (typeof raw === "object" && !Array.isArray(raw)) {
    return raw as Record<string, unknown>;
  }
  return null;
}

const NESTED_WRAPPER_KEYS = new Set([
  "arguments",
  "input",
  "params",
  "payload",
  "args",
  "data",
  "result",
]);

function collectUnwrappedPayload(
  obj: Record<string, unknown>,
  depth: number,
  out: Record<string, unknown>,
): void {
  if (depth > 4) return;
  for (const [k, v] of Object.entries(obj)) {
    const lower = k.toLowerCase();
    if (NESTED_WRAPPER_KEYS.has(lower)) {
      const nested = parseMaybeJsonObject(v);
      if (nested) {
        collectUnwrappedPayload(nested, depth + 1, out);
      }
    } else if (lower === "content" && Array.isArray(v)) {
      for (const item of v) {
        const itemObj = parseMaybeJsonObject(item);
        if (!itemObj) continue;
        for (const [ck, cv] of Object.entries(itemObj)) {
          if (ck.toLowerCase() === "text") {
            const parsedText = parseMaybeJsonObject(cv);
            if (parsedText) {
              collectUnwrappedPayload(parsedText, depth + 1, out);
            }
          }
        }
      }
    }
  }
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined) {
      out[k] = v;
    }
  }
}

/**
 * Unwraps MCP tool payloads that may nest parameters under `arguments`,
 * `Arguments`, `input`, `params`, `payload`, `args`, `data`, `result`, or
 * MCP `content[].text` JSON blocks (as plain objects or JSON-encoded strings).
 */
export function unwrapToolPayload(raw: unknown): Record<string, unknown> | null {
  if (Array.isArray(raw)) {
    const out: Record<string, unknown> = {};
    collectUnwrappedPayload({ content: raw }, 0, out);
    delete out.content;
    return Object.keys(out).length > 0 ? out : null;
  }
  const top = parseMaybeJsonObject(raw);
  if (!top) return null;
  const out: Record<string, unknown> = {};
  collectUnwrappedPayload(top, 0, out);
  return out;
}

function pickNonEmptyString(
  obj: Record<string, unknown> | null,
  keys: readonly string[],
): string | undefined {
  if (!obj) return undefined;
  for (const key of keys) {
    const val = obj[key];
    if (typeof val === "string" && val.trim().length > 0) {
      return val.trim();
    }
  }
  const lowerWanted = new Set(keys.map((k) => k.toLowerCase()));
  for (const [k, val] of Object.entries(obj)) {
    if (
      lowerWanted.has(k.toLowerCase()) &&
      typeof val === "string" &&
      val.trim().length > 0
    ) {
      return val.trim();
    }
  }
  return undefined;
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
  const rawInput = unwrapToolPayload(entry.rawInput);
  const rawOutput = unwrapToolPayload(entry.rawOutput);
  const titleNormalized = normalizeMcpToolName(entry.title || "");
  const fallbackToolName = normalizeMcpToolName(
    pickNonEmptyString(rawInput, ["toolName", "tool_name"]) ?? "",
  );
  const normalized =
    titleNormalized.includes("branch_") || !fallbackToolName
      ? titleNormalized
      : fallbackToolName;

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
    const readBranchId =
      pickNonEmptyString(rawInput, [
        "readBranchId",
        "read_branch_id",
        "targetBranchId",
        "target_branch_id",
        "peerBranchId",
        "peer_branch_id",
      ]) ??
      pickNonEmptyString(rawOutput, [
        "readBranchId",
        "read_branch_id",
        "targetBranchId",
        "target_branch_id",
        "peerBranchId",
        "peer_branch_id",
      ]);
    const branchId =
      pickNonEmptyString(rawInput, ["branchId", "branch_id"]) ??
      pickNonEmptyString(rawOutput, ["branchId", "branch_id"]);
    const targetSessionId =
      pickNonEmptyString(rawInput, ["targetSessionId", "target_session_id", "sessionId", "session_id"]) ??
      pickNonEmptyString(rawOutput, ["targetSessionId", "target_session_id", "sessionId", "session_id"]);

    const effectiveBranchId = readBranchId ?? branchId;
    const targetParts: string[] = [];
    if (targetSessionId) targetParts.push(targetSessionId);
    if (readBranchId) targetParts.push(readBranchId);
    else if (branchId) targetParts.push(branchId);
    const targetLabel = targetParts.length > 0 ? targetParts.join(" · ") : undefined;

    return {
      kind: "peek",
      summary: targetLabel
        ? messages.branchToolPeekTargetLabel(targetLabel)
        : messages.branchToolPeekLabel,
      branchId: effectiveBranchId,
      readBranchId,
      targetSessionId,
      targetLabel,
    };
  }
  if (normalized.includes("polyglot_branch_return") || normalized === "branch_return") {
    const branchId =
      pickNonEmptyString(rawInput, ["branchId", "branch_id"]) ??
      pickNonEmptyString(rawOutput, ["branchId", "branch_id"]);
    const targetSessionId =
      pickNonEmptyString(rawInput, ["sessionId", "session_id"]) ??
      pickNonEmptyString(rawOutput, ["sessionId", "session_id"]);
    return {
      kind: "return",
      summary: messages.branchToolReturnLabel,
      branchId,
      targetSessionId,
    };
  }
  return null;
}
