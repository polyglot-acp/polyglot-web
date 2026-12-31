import {
  getEntrySubagentId,
  type BackgroundTaskKind,
  type BackgroundTaskRecord,
  type BackgroundTaskStatus,
  type BranchDisposedPayload,
  type CatalogPageCursor,
  type ChildCompletionEntry,
  type DeltaOp,
  type HubNodeAgent,
  type HubNodeInfo,
  type NodeInventoryPayload,
  type OrchestrationChildCompletedEvent,
  type QueuedPromptItem,
  type RemoteApprovalRequest,
  type RemoteCommandSummary,
  type RemoteConfigOption,
  type RemoteConfigOptionChoice,
  type RemoteFileReadResult,
  type RemoteSessionHeader,
  type RemoteSessionSnapshot,
  type RemoteSessionState,
  type SessionDeltaPayload,
  type SideBranchRecord,
  type SteerPhase,
  type SubagentRecord,
  type ToolCallKind,
  type TranscriptEntry,
} from "../api/types";
import {
  utf8ByteLength,
  validateApprovalRequested,
  validateCatalogDelta,
  validateCatalogEntriesPage,
  validateCatalogSnapshot,
} from "../api/catalogProtocol";
import {
  mergeProseByteSlice,
  type ProseSliceBuffer,
} from "./detailReassembler";

const STORAGE_NODE_AGENTS_CACHE = "polyglot_web_node_agents_cache_v1";
const MAX_CACHED_NODES = 12;

export function normalizeAgentDescriptor(raw: HubNodeAgent): HubNodeAgent {
  const normalizedConfig = Array.isArray(raw.configOptions)
    ? normalizeConfigOptions(raw.configOptions)
    : undefined;

  let normalizedByModel: Record<string, RemoteConfigOption[]> | undefined;
  if (raw.modelConfigOptions && typeof raw.modelConfigOptions === "object") {
    normalizedByModel = {};
    for (const [modelId, opts] of Object.entries(raw.modelConfigOptions)) {
      const key = modelId.trim();
      if (!key) continue;
      normalizedByModel[key] = Array.isArray(opts) ? normalizeConfigOptions(opts) : [];
    }
  }

  const normalizedCommands: RemoteCommandSummary[] | undefined = Array.isArray(raw.availableCommands)
    ? raw.availableCommands
        .filter((c): c is RemoteCommandSummary => Boolean(c && typeof c.name === "string" && c.name.trim()))
        .map((c) => ({
          name: c.name.trim(),
          description: typeof c.description === "string" ? c.description : "",
        }))
    : undefined;

  return {
    ...raw,
    ...(normalizedConfig !== undefined ? { configOptions: normalizedConfig } : {}),
    ...(normalizedByModel !== undefined ? { modelConfigOptions: normalizedByModel } : {}),
    ...(normalizedCommands !== undefined ? { availableCommands: normalizedCommands } : {}),
  };
}

function mergeAgentDescriptors(
  prevAgents: HubNodeAgent[] | undefined,
  incomingAgents: HubNodeAgent[],
): HubNodeAgent[] {
  const prevById = new Map<string, HubNodeAgent>();
  for (const a of prevAgents ?? []) {
    prevById.set(a.id, a);
  }
  return incomingAgents.map((raw) => {
    const normalized = normalizeAgentDescriptor(raw);
    const prev = prevById.get(normalized.id);
    if (!prev) return normalized;
    const hasIncomingConfig =
      Array.isArray(normalized.configOptions) && normalized.configOptions.length > 0;
    const hasIncomingByModel =
      normalized.modelConfigOptions !== undefined &&
      Object.keys(normalized.modelConfigOptions).length > 0;
    const hasIncomingCommands =
      Array.isArray(normalized.availableCommands) && normalized.availableCommands.length > 0;
    return {
      ...normalized,
      tierLabel: normalized.tierLabel ?? prev.tierLabel,
      configOptions: hasIncomingConfig ? normalized.configOptions : prev.configOptions,
      modelConfigOptions: hasIncomingByModel
        ? normalized.modelConfigOptions
        : prev.modelConfigOptions,
      availableCommands: hasIncomingCommands
        ? normalized.availableCommands
        : prev.availableCommands,
      supportsNativeSteer: normalized.supportsNativeSteer ?? prev.supportsNativeSteer,
    };
  });
}

function readAgentsCacheMap(): Record<string, HubNodeAgent[]> {
  if (typeof localStorage === "undefined") return {};
  try {
    const raw = localStorage.getItem(STORAGE_NODE_AGENTS_CACHE);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const out: Record<string, HubNodeAgent[]> = {};
    for (const [nodeId, list] of Object.entries(parsed as Record<string, unknown>)) {
      if (nodeId && Array.isArray(list)) {
        out[nodeId] = (list as HubNodeAgent[]).map(normalizeAgentDescriptor);
      }
    }
    return out;
  } catch {
    return {};
  }
}

function writeAgentsCacheMap(map: Record<string, HubNodeAgent[]>): void {
  if (typeof localStorage === "undefined") return;
  try {
    const entries = Object.entries(map).slice(-MAX_CACHED_NODES);
    localStorage.setItem(STORAGE_NODE_AGENTS_CACHE, JSON.stringify(Object.fromEntries(entries)));
  } catch {
    // Ignore storage quota / privacy mode errors.
  }
}

export function loadCachedNodeAgents(nodeId: string): HubNodeAgent[] | undefined {
  const map = readAgentsCacheMap();
  return map[nodeId];
}

export function saveCachedNodeAgents(nodeId: string, agents: HubNodeAgent[]): void {
  if (!nodeId || agents.length === 0) return;
  const map = readAgentsCacheMap();
  const normalized = mergeAgentDescriptors(map[nodeId], agents);
  // Re-insert key at end to maintain recency ordering under MAX_CACHED_NODES cap.
  delete map[nodeId];
  map[nodeId] = normalized;
  writeAgentsCacheMap(map);
}

export function hydrateNodesWithAgentCache(nodes: HubNodeInfo[]): HubNodeInfo[] {
  const cache = readAgentsCacheMap();
  let cacheMutated = false;

  const hydrated = nodes.map((node) => {
    const cached = cache[node.nodeId];
    if (Array.isArray(node.agents) && node.agents.length > 0) {
      const merged = mergeAgentDescriptors(cached, node.agents);
      if (merged.some((a) => (a.configOptions?.length ?? 0) > 0)) {
        delete cache[node.nodeId];
        cache[node.nodeId] = merged;
        cacheMutated = true;
      }
      return { ...node, agents: merged };
    }
    if (cached && cached.length > 0) {
      return { ...node, agents: cached };
    }
    return node;
  });

  if (cacheMutated) {
    writeAgentsCacheMap(cache);
  }
  return hydrated;
}

/**
 * Backfills an agent's cached `configOptions` (and per-model thought slot in
 * `modelConfigOptions`) when a live `session.snapshot` or provider switch
 * returns concrete ACP options.
 */
export function backfillNodeAgentCapabilities(
  nodes: HubNodeInfo[],
  nodeId: string,
  agentId: string | undefined,
  configOptions: RemoteConfigOption[],
): HubNodeInfo[] {
  if (!nodeId || !agentId || configOptions.length === 0) return nodes;
  const normalized = normalizeConfigOptions(configOptions);
  if (normalized.length === 0) return nodes;

  const slots = resolveRemoteConfigSlots(normalized);
  const currentModelId = slots.model?.currentValue?.trim() || "";

  let updatedNodeAgents: HubNodeAgent[] | null = null;
  const nextNodes = nodes.map((node) => {
    if (node.nodeId !== nodeId) return node;
    const existingAgents = node.agents ?? [];
    const idx = existingAgents.findIndex((a) => a.id === agentId);
    const applyPatch = (agent: HubNodeAgent): HubNodeAgent => {
      const nextByModel = { ...(agent.modelConfigOptions ?? {}) };
      if (currentModelId) {
        nextByModel[currentModelId] = slots.thought ? [slots.thought] : [];
      }
      return {
        ...agent,
        configOptions: normalized,
        modelConfigOptions: nextByModel,
      };
    };

    const nextAgents =
      idx >= 0
        ? existingAgents.map((a, i) => (i === idx ? applyPatch(a) : a))
        : [...existingAgents, applyPatch({ id: agentId, name: agentId, installed: true })];
    updatedNodeAgents = nextAgents;
    return { ...node, agents: nextAgents };
  });

  if (updatedNodeAgents) {
    saveCachedNodeAgents(nodeId, updatedNodeAgents);
  }
  return nextNodes;
}

export function remoteSessionKey(nodeId: string, sessionId: string): string {
  return `${nodeId}::${sessionId}`;
}

export type CanonicalSessionStatus =
  | "idle"
  | "running"
  | "connecting"
  | "needs_permission"
  | "completed"
  | "stopped"
  | "cancelled"
  | "error";

/**
 * Canonical `SessionStatus` normalizer shared across transcript, sidebar,
 * knowledge store, and inventory reconciliation. Returns `null` when status is
 * omitted or unrecognized so callers distinguish absent status from settled.
 */
export function normalizeSessionStatus(
  status?: string | null,
): CanonicalSessionStatus | null {
  if (typeof status !== "string") return null;
  const key = status.trim().toLowerCase();
  switch (key) {
    case "idle":
      return "idle";
    case "running":
      return "running";
    case "connecting":
      return "connecting";
    case "needs_permission":
    case "needspermission":
      return "needs_permission";
    case "completed":
      return "completed";
    case "stopped":
      return "stopped";
    case "cancelled":
    case "canceled":
      return "cancelled";
    case "error":
      return "error";
    default:
      return null;
  }
}

export function isNeedsPermissionSessionStatus(status?: string | null): boolean {
  return normalizeSessionStatus(status) === "needs_permission";
}

export function isActiveTurnSessionStatus(status?: string | null): boolean {
  const normalized = normalizeSessionStatus(status);
  return normalized === "running" || normalized === "connecting";
}

export function isRunningSessionStatus(status?: string | null): boolean {
  const normalized = normalizeSessionStatus(status);
  return (
    normalized === "running" ||
    normalized === "connecting" ||
    normalized === "needs_permission"
  );
}

export function isSettledSessionStatus(status?: string | null): boolean {
  const normalized = normalizeSessionStatus(status);
  return (
    normalized === "idle" ||
    normalized === "completed" ||
    normalized === "stopped" ||
    normalized === "cancelled" ||
    normalized === "error"
  );
}

const ALLOW_PERMISSION_OPTION_KINDS = new Set<string>([
  "allow_once",
  "allow_always",
  "allow",
]);

const REJECT_PERMISSION_OPTION_KINDS = new Set<string>([
  "reject_once",
  "reject_always",
  "reject",
  "cancel",
  "deny",
]);

export function isPermissionOptionAllow(kind?: string | null): boolean {
  if (typeof kind !== "string") return false;
  return ALLOW_PERMISSION_OPTION_KINDS.has(kind.trim().toLowerCase());
}

export function isPermissionOptionReject(kind?: string | null): boolean {
  if (typeof kind !== "string") return false;
  return REJECT_PERMISSION_OPTION_KINDS.has(kind.trim().toLowerCase());
}

/**
 * Merges a Hub `node.presence` broadcast into the current node list while
 * preserving per-node inventory fields (projects, sessions, agents) that
 * presence frames intentionally omit.
 */
export function mergeNodePresence(
  existing: HubNodeInfo[],
  incoming: HubNodeInfo[],
): HubNodeInfo[] {
  const byId = new Map<string, HubNodeInfo>();
  for (const node of existing) {
    byId.set(node.nodeId, node);
  }

  const next: HubNodeInfo[] = [];
  for (const entry of incoming) {
    if (entry.online === false) continue;
    const prev = byId.get(entry.nodeId);
    const mergedAgents = Array.isArray(entry.agents)
      ? mergeAgentDescriptors(prev?.agents, entry.agents)
      : prev?.agents;
    next.push({
      ...prev,
      ...entry,
      online: true,
      agents: mergedAgents,
      projects: entry.projects ?? prev?.projects,
      sessions: entry.sessions ?? prev?.sessions,
      arch: entry.arch ?? prev?.arch,
      appVersion: entry.appVersion ?? prev?.appVersion,
      activeWorkspacePath: entry.activeWorkspacePath ?? prev?.activeWorkspacePath,
      activeSessionId: entry.activeSessionId ?? prev?.activeSessionId,
    });
  }
  return next;
}

/**
 * Applies a realtime `node.inventory` push onto the current node list.
 * Preserves older paginated sessions when incoming `sessions` is a capped slice
 * (`hasMoreSessions === true`) and preserves cached `agents` when omitted.
 */
export function applyNodeInventory(
  existing: HubNodeInfo[],
  inventory: NodeInventoryPayload,
): HubNodeInfo[] {
  const nodeId = inventory.nodeId?.trim();
  if (!nodeId) return existing;

  const stampedSessions = Array.isArray(inventory.sessions)
    ? inventory.sessions.map((s) => ({ ...s, nodeId: s.nodeId || nodeId }))
    : undefined;

  let found = false;
  const updated = existing.map((node) => {
    if (node.nodeId !== nodeId) return node;
    found = true;

    let nextSessions: RemoteSessionHeader[];
    if (stampedSessions) {
      const prevSessions = node.sessions ?? [];
      const prevById = new Map(prevSessions.map((s) => [s.id, s]));
      const mergedIncoming = stampedSessions.map((incoming) => {
        const prev = prevById.get(incoming.id);
        if (
          prev &&
          prev.title &&
          !isPlaceholderTitle(prev.title, incoming.id) &&
          isPlaceholderTitle(incoming.title, incoming.id)
        ) {
          return { ...incoming, title: prev.title };
        }
        return incoming;
      });
      if (inventory.hasMoreSessions === true && prevSessions.length > mergedIncoming.length) {
        const incomingIds = new Set(mergedIncoming.map((s) => s.id));
        const olderTail = prevSessions.filter((s) => !incomingIds.has(s.id));
        nextSessions = [...mergedIncoming, ...olderTail];
      } else {
        nextSessions = mergedIncoming;
      }
    } else {
      nextSessions = node.sessions ?? [];
    }

    const totalCount =
      typeof inventory.totalSessionCount === "number"
        ? Math.max(inventory.totalSessionCount, nextSessions.length)
        : Math.max(node.totalSessionCount ?? 0, nextSessions.length);
    const hasMoreSessions =
      inventory.hasMoreSessions !== undefined
        ? inventory.hasMoreSessions && nextSessions.length < totalCount
        : totalCount > nextSessions.length;
    const nextAgents = Array.isArray(inventory.agents)
      ? mergeAgentDescriptors(node.agents, inventory.agents)
      : node.agents;
    return {
      ...node,
      online: true,
      projects: Array.isArray(inventory.projects) ? inventory.projects : node.projects,
      sessions: nextSessions,
      agents: nextAgents,
      activeWorkspacePath:
        inventory.activeWorkspacePath !== undefined
          ? inventory.activeWorkspacePath
          : node.activeWorkspacePath,
      activeSessionId:
        inventory.activeSessionId !== undefined
          ? inventory.activeSessionId
          : node.activeSessionId,
      activeSessionCount: totalCount,
      totalSessionCount: totalCount,
      hasMoreSessions,
      runningSessionCount: nextSessions.filter((s) => isRunningSessionStatus(s.status)).length,
    };
  });

  if (found) return updated;

  const sessions = stampedSessions ?? [];
  const totalCount =
    typeof inventory.totalSessionCount === "number"
      ? Math.max(inventory.totalSessionCount, sessions.length)
      : sessions.length;
  const cachedAgents = loadCachedNodeAgents(nodeId);
  const initialAgents = Array.isArray(inventory.agents)
    ? mergeAgentDescriptors(cachedAgents, inventory.agents)
    : cachedAgents ?? [];
  return [
    ...updated,
    {
      nodeId,
      name: nodeId,
      online: true,
      projects: Array.isArray(inventory.projects) ? inventory.projects : [],
      sessions,
      agents: initialAgents,
      activeWorkspacePath: inventory.activeWorkspacePath,
      activeSessionId: inventory.activeSessionId,
      activeSessionCount: totalCount,
      totalSessionCount: totalCount,
      hasMoreSessions: Boolean(inventory.hasMoreSessions) || totalCount > sessions.length,
      runningSessionCount: sessions.filter((s) => isRunningSessionStatus(s.status)).length,
    },
  ];
}

export function upsertNodeSessionHeader(
  existing: HubNodeInfo[],
  nodeId: string,
  header: RemoteSessionHeader,
): HubNodeInfo[] {
  return existing.map((node) => {
    if (node.nodeId !== nodeId) return node;
    const currentSessions = node.sessions ?? [];
    const idx = currentSessions.findIndex((s) => s.id === header.id);
    const merged: RemoteSessionHeader =
      idx >= 0
        ? { ...currentSessions[idx], ...header, nodeId }
        : { ...header, nodeId };
    const nextSessions =
      idx >= 0
        ? currentSessions.map((s, i) => (i === idx ? merged : s))
        : [merged, ...currentSessions];
    return {
      ...node,
      sessions: nextSessions,
      activeSessionCount: nextSessions.length,
      runningSessionCount: nextSessions.filter((s) => isRunningSessionStatus(s.status)).length,
    };
  });
}

export function isPlaceholderTitle(title: string | null | undefined, sessionId: string): boolean {
  const trimmed = (title ?? "").trim();
  if (!trimmed) return true;
  if (trimmed === sessionId) return true;
  const lower = trimmed.toLowerCase();
  return (
    lower === "new session" ||
    lower === "new desktop session" ||
    lower === "new conversation" ||
    lower === "untitled" ||
    lower === "untitled session" ||
    lower === "session" ||
    lower === "新建会话"
  );
}

export function isActiveMainlineEntry(entry: TranscriptEntry): boolean {
  return !entry.branchId && !getEntrySubagentId(entry) && !entry.detached;
}

export function normalizeSubagentRecords(raw: unknown): SubagentRecord[] {
  if (!Array.isArray(raw)) return [];
  const out: SubagentRecord[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    const id = typeof rec.id === "string" ? rec.id.trim() : "";
    if (!id) continue;
    const rawStatus = typeof rec.status === "string" ? rec.status.toLowerCase() : "idle";
    const status =
      rawStatus === "running" ||
      rawStatus === "idle" ||
      rawStatus === "completed" ||
      rawStatus === "failed" ||
      rawStatus === "cancelled"
        ? rawStatus
        : "idle";
    out.push({
      id,
      title: typeof rec.title === "string" && rec.title.trim() ? rec.title : null,
      description:
        typeof rec.description === "string" && rec.description.trim()
          ? rec.description
          : null,
      status,
      parentToolCallId:
        typeof rec.parentToolCallId === "string" && rec.parentToolCallId.trim()
          ? rec.parentToolCallId
          : null,
      cwd: typeof rec.cwd === "string" && rec.cwd.trim() ? rec.cwd : null,
      startedAt: typeof rec.startedAt === "string" ? rec.startedAt : null,
      completedAt: typeof rec.completedAt === "string" ? rec.completedAt : null,
      entryCount:
        typeof rec.entryCount === "number" && Number.isFinite(rec.entryCount) && rec.entryCount >= 0
          ? Math.floor(rec.entryCount)
          : 0,
    });
  }
  return out;
}

export function countActiveBranches(sideBranches?: SideBranchRecord[]): number {
  if (!Array.isArray(sideBranches)) return 0;
  let count = 0;
  for (const branch of sideBranches) {
    if (branch.status === "active") count += 1;
  }
  return count;
}

export function getStreamingBranchIds(
  entries: TranscriptEntry[],
  sideBranches?: SideBranchRecord[],
): Set<string> {
  const streaming = new Set<string>();
  if (Array.isArray(sideBranches)) {
    for (const branch of sideBranches) {
      if (branch.status !== "detached" && branch.turnStatus === "running") {
        streaming.add(branch.branchId);
      }
    }
  }
  for (const entry of entries) {
    if (!entry.branchId || entry.detached) continue;
    if (
      (entry.type === "assistant_message" && Boolean(entry.isStreaming)) ||
      (entry.type === "thought" && !entry.completedAt)
    ) {
      streaming.add(entry.branchId);
    }
  }
  return streaming;
}

/**
 * Mirrors Desktop `SessionSnapshot.displayTitle`: derives a clean single-line
 * title from the first active mainline `user_prompt` entry when no custom/auto
 * title exists yet.
 */
export function deriveFallbackTitle(entries: TranscriptEntry[]): string | undefined {
  for (const entry of entries) {
    if (!isActiveMainlineEntry(entry)) continue;
    if (entry.type === "user_prompt" && typeof entry.text === "string") {
      const firstLine = entry.text
        .trim()
        .split(/\r?\n/)[0]
        ?.trim();
      if (firstLine) {
        return firstLine.length <= 72 ? firstLine : `${firstLine.slice(0, 72)}…`;
      }
    }
  }
  return undefined;
}

/**
 * Normalizes ACP wire `configOptions` (handling both flat choice arrays and
 * nested group `{ name, options: [...] }` structures emitted by ACP providers).
 */
export function normalizeConfigOptions(raw: unknown): RemoteConfigOption[] {
  if (!Array.isArray(raw)) return [];
  const result: RemoteConfigOption[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const obj = item as Record<string, unknown>;
    const id = typeof obj.id === "string" ? obj.id.trim() : "";
    if (!id) continue;
    const name = typeof obj.name === "string" && obj.name.trim() ? obj.name.trim() : id;
    const category = typeof obj.category === "string" ? obj.category : null;
    const description = typeof obj.description === "string" ? obj.description : null;
    const type = typeof obj.type === "string" ? obj.type : "select";
    const currentValue =
      obj.currentValue !== undefined && obj.currentValue !== null
        ? String(obj.currentValue)
        : "";

    const choices: RemoteConfigOptionChoice[] = [];
    if (Array.isArray(obj.options)) {
      for (const rawOpt of obj.options) {
        if (!rawOpt || typeof rawOpt !== "object") continue;
        const optObj = rawOpt as Record<string, unknown>;
        if (Array.isArray(optObj.options)) {
          const groupName =
            (typeof optObj.name === "string" && optObj.name) ||
            (typeof optObj.group === "string" && optObj.group) ||
            null;
          for (const nested of optObj.options) {
            if (!nested || typeof nested !== "object") continue;
            const nObj = nested as Record<string, unknown>;
            const val =
              nObj.value !== undefined && nObj.value !== null ? String(nObj.value) : "";
            if (!val) continue;
            choices.push({
              value: val,
              name: typeof nObj.name === "string" && nObj.name.trim() ? nObj.name : val,
              description: typeof nObj.description === "string" ? nObj.description : null,
              group: groupName,
            });
          }
        } else {
          const val =
            optObj.value !== undefined && optObj.value !== null ? String(optObj.value) : "";
          if (!val) continue;
          choices.push({
            value: val,
            name: typeof optObj.name === "string" && optObj.name.trim() ? optObj.name : val,
            description: typeof optObj.description === "string" ? optObj.description : null,
            group: typeof optObj.group === "string" ? optObj.group : null,
          });
        }
      }
    }

    result.push({
      id,
      name,
      category,
      description,
      type,
      currentValue,
      options: choices,
    });
  }
  return result;
}

export type ConfigOptionSlot =
  | "model"
  | "thought"
  | "speed"
  | "mode"
  | "collaboration"
  | "other";

const EFFORT_RANK: Record<string, number> = {
  off: 0,
  none: 0,
  disabled: 0,
  "0": 0,
  minimal: 1,
  min: 1,
  low: 2,
  fast: 2,
  light: 2,
  medium: 3,
  med: 3,
  moderate: 3,
  balanced: 3,
  default: 3,
  normal: 3,
  high: 4,
  deep: 4,
  thorough: 4,
  xhigh: 5,
  extra_high: 5,
  max: 5,
  maximum: 5,
};

function effortRank(raw: string): number | null {
  const key = raw.trim().toLowerCase().replace(/[\s-]+/g, "_");
  return key in EFFORT_RANK ? EFFORT_RANK[key] : null;
}

/**
 * Exact 1:1 mirror of Desktop `AgentAdapter.findOptionForSlot` so secondary
 * ACP options (`speed`, `collaboration_mode`, duplicate thought aliases) never
 * explode the Composer toolbar with duplicate or unlabeled pills.
 */
export function classifyConfigOptionSlot(opt: RemoteConfigOption): ConfigOptionSlot {
  const cat = (opt.category ?? "").toLowerCase().trim();
  const id = opt.id.toLowerCase().trim();
  if (cat === "model" || id === "model") return "model";
  if (
    cat === "thought_level" ||
    id === "thought_level" ||
    id === "reasoning_effort" ||
    id === "thinking_level"
  ) {
    return "thought";
  }
  if (cat === "speed" || id === "fast-mode" || id === "fast_mode" || id === "speed") {
    return "speed";
  }
  if (cat === "mode" || id === "mode") return "mode";
  if (
    cat === "collaboration_mode" ||
    cat === "_collaboration_mode" ||
    id === "collaboration_mode"
  ) {
    return "collaboration";
  }
  return "other";
}

export interface ResolvedRemoteConfigSlots {
  model: RemoteConfigOption | null;
  thought: RemoteConfigOption | null;
  speed: RemoteConfigOption | null;
  mode: RemoteConfigOption | null;
  collaboration: RemoteConfigOption | null;
  extras: RemoteConfigOption[];
}

function sortThoughtChoicesAscending(opt: RemoteConfigOption): RemoteConfigOption {
  if (opt.options.length < 2) return opt;
  const ranks = opt.options.map((c) => effortRank(c.value) ?? effortRank(c.name));
  if (ranks.some((r) => r === null)) return opt;
  const sorted = opt.options
    .map((choice, idx) => ({ choice, rank: ranks[idx]! }))
    .sort((a, b) => a.rank - b.rank)
    .map((entry) => entry.choice);
  return { ...opt, options: sorted };
}

/**
 * Deduplicates and partitions raw ACP `configOptions` into Desktop's exact
 * Composer slots (at most one `model`, one `thought`, one `mode` on the primary
 * single-row bar, with `speed` folded into Thought and `collaboration` folded
 * into Mode).
 */
export function resolveRemoteConfigSlots(
  configOptions: RemoteConfigOption[],
): ResolvedRemoteConfigSlots {
  let model: RemoteConfigOption | null = null;
  let thought: RemoteConfigOption | null = null;
  let speed: RemoteConfigOption | null = null;
  let mode: RemoteConfigOption | null = null;
  let collaboration: RemoteConfigOption | null = null;
  const extras: RemoteConfigOption[] = [];

  for (const opt of configOptions) {
    if (opt.options.length === 0) continue;
    const slot = classifyConfigOptionSlot(opt);
    if (slot === "model") {
      if (!model) model = opt;
    } else if (slot === "thought") {
      if (!thought) thought = sortThoughtChoicesAscending(opt);
    } else if (slot === "speed") {
      if (!speed) speed = opt;
    } else if (slot === "mode") {
      if (!mode) mode = opt;
    } else if (slot === "collaboration") {
      if (!collaboration) collaboration = opt;
    } else {
      extras.push(opt);
    }
  }

  return { model, thought, speed, mode, collaboration, extras };
}

export const BYPASS_PERMISSIONS_MODE_ID = "bypass-permissions";

export interface DraftConfigOverrides {
  modelId?: string | null;
  thoughtLevel?: string | null;
  modeId?: string | null;
  extras?: Readonly<Record<string, string>>;
}

/**
 * Projects an advertised `HubNodeAgent`'s base `configOptions` plus any
 * per-model `modelConfigOptions[modelId]` overrides and local Hero draft
 * selections into concrete `RemoteConfigOption[]` ready for `<Composer>`.
 */
export function projectAgentConfigOptions(
  agent: HubNodeAgent | null | undefined,
  overrides?: DraftConfigOverrides,
): RemoteConfigOption[] {
  const base = Array.isArray(agent?.configOptions)
    ? normalizeConfigOptions(agent.configOptions)
    : [];
  if (base.length === 0) return [];

  const modelOpt = base.find((o) => classifyConfigOptionSlot(o) === "model") ?? null;
  const preferredModel = overrides?.modelId?.trim() || "";
  const effectiveModelId =
    preferredModel &&
    (!modelOpt ||
      modelOpt.options.length === 0 ||
      modelOpt.options.some((c) => c.value === preferredModel))
      ? preferredModel
      : modelOpt?.currentValue || modelOpt?.options[0]?.value || "";

  let working = base.slice();
  const byModel = agent?.modelConfigOptions;
  if (
    effectiveModelId &&
    byModel &&
    Object.prototype.hasOwnProperty.call(byModel, effectiveModelId)
  ) {
    const modelOverrides = normalizeConfigOptions(byModel[effectiveModelId]);
    const overrideThought =
      modelOverrides.find((o) => classifyConfigOptionSlot(o) === "thought") ?? null;
    const overrideById = new Map(modelOverrides.map((o) => [o.id, o]));

    working = working
      .map((opt) => {
        const slot = classifyConfigOptionSlot(opt);
        if (slot === "thought") {
          return overrideThought;
        }
        return overrideById.get(opt.id) ?? opt;
      })
      .filter((opt): opt is RemoteConfigOption => opt !== null);

    // Append any model-specific option not already present in base.
    const presentIds = new Set(working.map((o) => o.id));
    for (const extra of modelOverrides) {
      const slot = classifyConfigOptionSlot(extra);
      if (slot === "thought" && working.some((o) => classifyConfigOptionSlot(o) === "thought")) {
        continue;
      }
      if (!presentIds.has(extra.id)) {
        working.push(extra);
      }
    }
  }

  return working.map((opt) => {
    const slot = classifyConfigOptionSlot(opt);
    if (slot === "model" && effectiveModelId) {
      return { ...opt, currentValue: effectiveModelId };
    }
    if (slot === "thought") {
      const desired = overrides?.thoughtLevel?.trim() || "";
      if (desired && opt.options.some((c) => c.value === desired)) {
        return { ...opt, currentValue: desired };
      }
      if (!opt.options.some((c) => c.value === opt.currentValue) && opt.options[0]) {
        return { ...opt, currentValue: opt.options[0].value };
      }
      return opt;
    }
    if (slot === "mode") {
      const desired = overrides?.modeId?.trim() || "";
      if (desired === BYPASS_PERMISSIONS_MODE_ID) {
        return { ...opt, currentValue: BYPASS_PERMISSIONS_MODE_ID };
      }
      if (desired && opt.options.some((c) => c.value === desired)) {
        return { ...opt, currentValue: desired };
      }
      return opt;
    }
    const extraVal = overrides?.extras?.[opt.id];
    if (extraVal && opt.options.some((c) => c.value === extraVal)) {
      return { ...opt, currentValue: extraVal };
    }
    return opt;
  });
}

function syncBypassModeInConfigOptions(
  configOptions: RemoteConfigOption[],
  currentModeId?: string | null,
): RemoteConfigOption[] {
  if (currentModeId !== BYPASS_PERMISSIONS_MODE_ID) {
    return configOptions;
  }
  let matched = false;
  const updated = configOptions.map((opt) => {
    if (classifyConfigOptionSlot(opt) === "mode") {
      matched = true;
      return { ...opt, currentValue: BYPASS_PERMISSIONS_MODE_ID };
    }
    return opt;
  });
  return matched ? updated : configOptions;
}

export function extractHeaderConfigSummary(
  configOptions: RemoteConfigOption[],
): Partial<RemoteSessionHeader> {
  const slots = resolveRemoteConfigSlots(configOptions);
  const patch: Partial<RemoteSessionHeader> = {};
  if (slots.model && slots.model.currentValue) {
    const label =
      slots.model.options.find((c) => c.value === slots.model!.currentValue)?.name ??
      slots.model.currentValue;
    patch.currentModelId = slots.model.currentValue;
    patch.currentModelLabel = label || slots.model.currentValue;
  }
  if (slots.thought && slots.thought.currentValue) {
    const label =
      slots.thought.options.find((c) => c.value === slots.thought!.currentValue)?.name ??
      slots.thought.currentValue;
    patch.currentThoughtLevelLabel = label || slots.thought.currentValue;
  }
  if (slots.mode && slots.mode.currentValue) {
    patch.currentModeId = slots.mode.currentValue;
  }
  return patch;
}

/**
 * Applies a fresh `node.inventory` session header onto a cached remote session
 * state so topbar titles, agent IDs, and model/effort badges stay in sync even
 * when updated on Desktop or via another connected client.
 */
function hasOpenStreamingEntries(entries: TranscriptEntry[]): boolean {
  return entries.some(
    (entry) =>
      isActiveMainlineEntry(entry) &&
      ((entry.type === "assistant_message" && Boolean(entry.isStreaming)) ||
        (entry.type === "thought" && !entry.completedAt)),
  );
}

/**
 * Detects when a `node.inventory` update indicates the cached remote transcript
 * missed live deltas (either the remote entry count advanced ahead of what we
 * have received, or the session settled to `idle`/`error` while local mainline
 * entries are still marked streaming).
 */
export function shouldResyncFromInventory(
  state: RemoteSessionState,
  incoming: RemoteSessionHeader,
): boolean {
  if (state.loading) return false;
  const activeMainlineCount = state.entries.filter(isActiveMainlineEntry).length;
  const knownCount = Math.max(state.totalEntryCount ?? 0, activeMainlineCount);
  if (typeof incoming.entryCount === "number" && incoming.entryCount > knownCount) {
    return true;
  }
  if (
    isSettledSessionStatus(incoming.status) &&
    state.pendingApprovals.length === 0 &&
    hasOpenStreamingEntries(state.entries)
  ) {
    return true;
  }
  return false;
}

/**
 * Detects a non-contiguous jump in incoming `session.delta` sequence numbers
 * (e.g. after Hub backpressure dropped an intermediate delta frame).
 */
export function hasDeltaSeqGap(currentSeq: number, deltaSeq?: number): boolean {
  return currentSeq > 0 && typeof deltaSeq === "number" && deltaSeq > currentSeq + 1;
}

function settleOpenStreamingEntries(entries: TranscriptEntry[]): TranscriptEntry[] {
  let mutated = false;
  let nowIso: string | null = null;
  const next = entries.map((entry) => {
    if (!isActiveMainlineEntry(entry)) return entry;
    if (entry.type === "assistant_message" && entry.isStreaming) {
      mutated = true;
      return { ...entry, isStreaming: false };
    }
    if (entry.type === "thought" && !entry.completedAt) {
      mutated = true;
      nowIso ??= new Date().toISOString();
      return { ...entry, completedAt: nowIso };
    }
    return entry;
  });
  return mutated ? next : entries;
}

function normalizeStringMap(raw: unknown): Record<string, string> | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const out: Record<string, string> = {};
  let hasAny = false;
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    const key = k.trim();
    if (key && typeof v === "string" && v.length > 0) {
      out[key] = v;
      hasAny = true;
    }
  }
  return hasAny ? out : undefined;
}

function normalizeSteerPhase(raw: unknown): SteerPhase {
  if (raw === "awaiting_tool_boundary" || raw === "cancelling") {
    return raw;
  }
  return "idle";
}

function normalizeBackgroundTasks(raw: unknown): BackgroundTaskRecord[] {
  if (!Array.isArray(raw)) return [];
  const validKinds = new Set<BackgroundTaskKind>([
    "timer",
    "cron",
    "daemon",
    "monitor",
    "subagent",
    "terminal",
    "tool_call",
    "other",
  ]);
  const validStatuses = new Set<BackgroundTaskStatus>([
    "running",
    "completed",
    "failed",
    "stopped",
    "cancelled",
  ]);
  const out: BackgroundTaskRecord[] = [];
  for (let i = 0; i < raw.length; i += 1) {
    const item = raw[i];
    if (!item || typeof item !== "object") continue;
    const obj = item as Record<string, unknown>;
    const id = typeof obj.id === "string" && obj.id.trim() ? obj.id.trim() : `bg_${i}`;
    const rawKind = typeof obj.kind === "string" ? obj.kind.trim().toLowerCase() : "other";
    const kind: BackgroundTaskKind = validKinds.has(rawKind as BackgroundTaskKind)
      ? (rawKind as BackgroundTaskKind)
      : "other";
    const rawStatus = typeof obj.status === "string" ? obj.status.trim().toLowerCase() : "";
    const status: BackgroundTaskStatus = !rawStatus
      ? "running"
      : validStatuses.has(rawStatus as BackgroundTaskStatus)
        ? (rawStatus as BackgroundTaskStatus)
        : "stopped";
    out.push({
      id,
      kind,
      title: typeof obj.title === "string" && obj.title.trim() ? obj.title.trim() : id,
      status,
      ...(typeof obj.toolCallId === "string" ? { toolCallId: obj.toolCallId } : {}),
      ...(typeof obj.startedAt === "string" ? { startedAt: obj.startedAt } : {}),
      ...(typeof obj.endedAt === "string" ? { endedAt: obj.endedAt } : {}),
    });
  }
  return out;
}

function normalizeQueuedPrompts(raw: unknown): QueuedPromptItem[] {
  if (!Array.isArray(raw)) return [];
  const out: QueuedPromptItem[] = [];
  for (let i = 0; i < raw.length; i += 1) {
    const item = raw[i];
    if (!item || typeof item !== "object") continue;
    const obj = item as Record<string, unknown>;
    const id = typeof obj.id === "string" && obj.id.trim() ? obj.id.trim() : `q_${i}`;
    const text =
      typeof obj.text === "string"
        ? obj.text
        : typeof obj.prompt === "string"
          ? obj.prompt
          : "";
    if (!text.trim() && !Array.isArray(obj.attachments) && !obj.workflowModeName) {
      continue;
    }
    const configOverrides = normalizeStringMap(obj.configOverrides);
    const restoreConfigAfterTurn = normalizeStringMap(obj.restoreConfigAfterTurn);
    out.push({
      id,
      text,
      ...(Array.isArray(obj.attachments)
        ? { attachments: obj.attachments as QueuedPromptItem["attachments"] }
        : {}),
      ...(typeof obj.workflowModeName === "string"
        ? { workflowModeName: obj.workflowModeName }
        : {}),
      ...(typeof obj.senderDeviceName === "string"
        ? { senderDeviceName: obj.senderDeviceName }
        : {}),
      ...(typeof obj.sourceSessionId === "string"
        ? { sourceSessionId: obj.sourceSessionId }
        : {}),
      ...(typeof obj.sourceSessionTitle === "string"
        ? { sourceSessionTitle: obj.sourceSessionTitle }
        : {}),
      ...(typeof obj.isChildCompletionNotification === "boolean"
        ? { isChildCompletionNotification: obj.isChildCompletionNotification }
        : {}),
      ...(configOverrides ? { configOverrides } : {}),
      ...(restoreConfigAfterTurn ? { restoreConfigAfterTurn } : {}),
      ...(typeof obj.createdAt === "string" ? { createdAt: obj.createdAt } : {}),
      ...(typeof obj.createdAtMs === "number" ? { createdAtMs: obj.createdAtMs } : {}),
    });
  }
  return out;
}

export function mergeNodeInventoryIntoSessionState(
  state: RemoteSessionState,
  incoming: RemoteSessionHeader,
): RemoteSessionState {
  const nextCustomTitle =
    incoming.customTitle !== undefined ? incoming.customTitle : state.header.customTitle;
  const incomingTitle = incoming.title?.trim();
  const nextTitle =
    incomingTitle && !isPlaceholderTitle(incomingTitle, state.sessionId)
      ? incomingTitle
      : state.header.title || incomingTitle || state.sessionId;

  const nextModeId = incoming.currentModeId ?? state.header.currentModeId;
  const nextConfigOptions =
    incoming.currentModeId !== undefined && incoming.currentModeId !== state.header.currentModeId
      ? state.configOptions.map((opt) =>
          classifyConfigOptionSlot(opt) === "mode"
            ? { ...opt, currentValue: incoming.currentModeId! }
            : opt,
        )
      : state.configOptions;

  const settledEntries =
    isSettledSessionStatus(incoming.status) && state.pendingApprovals.length === 0
      ? settleOpenStreamingEntries(state.entries)
      : state.entries;

  return {
    ...state,
    entries: settledEntries,
    configOptions: nextConfigOptions,
    header: {
      ...state.header,
      ...incoming,
      id: state.sessionId,
      nodeId: state.nodeId,
      title: nextTitle,
      customTitle: nextCustomTitle,
      currentModelId: incoming.currentModelId ?? state.header.currentModelId,
      currentModelLabel: incoming.currentModelLabel ?? state.header.currentModelLabel,
      currentThoughtLevelLabel:
        incoming.currentThoughtLevelLabel ?? state.header.currentThoughtLevelLabel,
      currentModeId: nextModeId,
    },
  };
}

export function createInitialRemoteSessionState(
  nodeId: string,
  sessionId: string,
  seedHeader?: RemoteSessionHeader,
): RemoteSessionState {
  return {
    nodeId,
    sessionId,
    header: {
      id: sessionId,
      nodeId,
      title: seedHeader?.customTitle || seedHeader?.title || sessionId,
      ...seedHeader,
    },
    seq: 0,
    entries: [],
    configOptions: [],
    pendingApprovals: [],
    queuedPrompts: [],
    isQueuePaused: false,
    queuePauseReason: null,
    steerPhase: "idle",
    steerBuffer: [],
    backgroundTasks: [],
    transientChildCompletions: [],
    mainlineEpoch: seedHeader?.mainlineEpoch ?? 0,
    sideBranches: [],
    branchHandles: [],
    subagents: [],
    plan: [],
    loading: true,
  };
}

function mergePendingApprovals(
  existing: RemoteApprovalRequest[],
  incoming: RemoteApprovalRequest[],
): RemoteApprovalRequest[] {
  const byId = new Map<string, RemoteApprovalRequest>();
  for (const item of existing) {
    byId.set(item.approvalId, item);
  }
  for (const item of incoming) {
    byId.set(item.approvalId, item);
  }
  return Array.from(byId.values());
}

function applyProseSliceToEntry(
  entry: TranscriptEntry,
  buffers: Record<string, ProseSliceBuffer>,
): TranscriptEntry {
  if (
    (entry.type === "user_prompt" || entry.type === "assistant_message") &&
    entry.textSlice &&
    !entry.textSlice.isComplete
  ) {
    const merged = mergeProseByteSlice(
      buffers[entry.id],
      entry.text,
      entry.textSlice,
    );
    buffers[entry.id] = merged.buffer;
    return {
      ...entry,
      text: merged.text,
      textSlice: {
        offsetBytes: merged.isComplete
          ? 0
          : (merged.buffer.spans[0]?.offset ?? entry.textSlice.offsetBytes),
        lengthBytes: merged.buffer.spans.reduce((s, sp) => s + sp.bytes.length, 0),
        totalBytes: merged.buffer.totalBytes,
        isComplete: merged.isComplete,
      },
    };
  }
  if (
    (entry.type === "compaction" || entry.type === "child_completion") &&
    entry.summarySlice &&
    typeof entry.summary === "string" &&
    !entry.summarySlice.isComplete
  ) {
    const merged = mergeProseByteSlice(
      buffers[entry.id],
      entry.summary,
      entry.summarySlice,
    );
    buffers[entry.id] = merged.buffer;
    return {
      ...entry,
      summary: merged.text,
      summarySlice: {
        offsetBytes: merged.isComplete
          ? 0
          : (merged.buffer.spans[0]?.offset ?? entry.summarySlice.offsetBytes),
        lengthBytes: merged.buffer.spans.reduce((s, sp) => s + sp.bytes.length, 0),
        totalBytes: merged.buffer.totalBytes,
        isComplete: merged.isComplete,
      },
    };
  }
  return entry;
}

export function applySessionSnapshot(
  current: RemoteSessionState | undefined,
  nodeId: string,
  rawSnapshot: RemoteSessionSnapshot,
  options?: { preValidated?: boolean },
): RemoteSessionState {
  const snapshot = options?.preValidated
    ? rawSnapshot
    : validateCatalogSnapshot(rawSnapshot);
  const sessionId = snapshot.header?.id || current?.sessionId || "";

  // ADR 0007 §4.7: Pending approvals arrive as individual `approval.requested`
  // frames. Retain any already-received pending approvals whose approvalId is
  // listed in `snapshot.pendingApprovalIds`.
  const activeApprovalIds = new Set(snapshot.pendingApprovalIds);
  const pendingApprovals = (current?.pendingApprovals ?? []).filter((appr) =>
    activeApprovalIds.has(appr.approvalId),
  );

  const rawConfigOptions = Array.isArray(snapshot.configOptions)
    ? normalizeConfigOptions(snapshot.configOptions)
    : current?.configOptions ?? [];
  const isBypassActive = snapshot.header?.currentModeId === BYPASS_PERMISSIONS_MODE_ID;
  const configOptions = isBypassActive
    ? syncBypassModeInConfigOptions(rawConfigOptions, BYPASS_PERMISSIONS_MODE_ID)
    : rawConfigOptions;
  const proseSlicesByEntryId: Record<string, ProseSliceBuffer> = {};
  const rawEntries = snapshot.entries.map((entry) =>
    applyProseSliceToEntry(entry, proseSlicesByEntryId),
  );
  const configSummary = extractHeaderConfigSummary(configOptions);
  const mergedHeader: RemoteSessionHeader = {
    ...(current?.header ?? { id: sessionId }),
    ...snapshot.header,
    ...configSummary,
    ...(isBypassActive ? { currentModeId: BYPASS_PERMISSIONS_MODE_ID } : {}),
    id: sessionId,
    nodeId,
  };
  const entries = isSettledSessionStatus(mergedHeader.status)
    ? settleOpenStreamingEntries(rawEntries)
    : rawEntries;
  const queuedPrompts = Array.isArray(snapshot.queuedPrompts)
    ? normalizeQueuedPrompts(snapshot.queuedPrompts)
    : current?.loading
      ? current.queuedPrompts
      : [];
  const isQueuePaused =
    typeof snapshot.isQueuePaused === "boolean"
      ? snapshot.isQueuePaused
      : current?.loading
        ? current.isQueuePaused
        : false;
  const queuePauseReason =
    snapshot.queuePauseReason !== undefined
      ? snapshot.queuePauseReason
      : current?.loading
        ? current.queuePauseReason ?? null
        : null;
  const steerPhase =
    snapshot.steerPhase !== undefined
      ? normalizeSteerPhase(snapshot.steerPhase)
      : current?.loading
        ? current.steerPhase
        : "idle";
  const steerBuffer = Array.isArray(snapshot.steerBuffer)
    ? normalizeQueuedPrompts(snapshot.steerBuffer)
    : current?.loading
      ? current.steerBuffer
      : [];
  const backgroundTasks = Array.isArray(snapshot.backgroundTasks)
    ? normalizeBackgroundTasks(snapshot.backgroundTasks)
    : current?.loading
      ? current.backgroundTasks
      : [];
  mergedHeader.queuedPromptCount = countVisibleQueuedPrompts(queuedPrompts);
  if (
    !mergedHeader.customTitle &&
    isPlaceholderTitle(mergedHeader.title, sessionId)
  ) {
    const derived = deriveFallbackTitle(entries);
    if (derived) {
      mergedHeader.title = derived;
    }
  }

  const sideBranches = Array.isArray(snapshot.sideBranches)
    ? snapshot.sideBranches
    : current?.sideBranches ?? [];
  if (Array.isArray(snapshot.sideBranches)) {
    mergedHeader.activeBranchCount = countActiveBranches(sideBranches);
  }

  const activeMainlineCount = entries.filter(isActiveMainlineEntry).length;
  const totalEntryCount = Math.max(snapshot.totalEntryCount, activeMainlineCount);

  return {
    nodeId,
    sessionId,
    header: mergedHeader,
    seq: snapshot.seq,
    entries,
    totalEntryCount,
    hasMoreBefore: snapshot.hasMoreBefore,
    nextBeforeCursor: snapshot.nextBeforeCursor,
    pendingApprovalIds: snapshot.pendingApprovalIds,
    touchedFiles: Array.isArray(snapshot.touchedFiles)
      ? snapshot.touchedFiles
      : current?.touchedFiles,
    proseSlicesByEntryId,
    loadingMoreBefore: false,
    configOptions,
    pendingApprovals,
    queuedPrompts,
    isQueuePaused,
    queuePauseReason,
    steerPhase,
    steerBuffer,
    backgroundTasks,
    transientChildCompletions: filterUncoveredTransientCompletions(
      entries,
      current?.transientChildCompletions,
    ),
    mainlineEpoch:
      typeof snapshot.mainlineEpoch === "number"
        ? snapshot.mainlineEpoch
        : typeof mergedHeader.mainlineEpoch === "number"
          ? mergedHeader.mainlineEpoch
          : current?.mainlineEpoch ?? 0,
    sideBranches,
    branchHandles: Array.isArray(snapshot.branchHandles)
      ? snapshot.branchHandles
      : current?.branchHandles ?? [],
    subagents: Array.isArray(snapshot.subagents)
      ? normalizeSubagentRecords(snapshot.subagents)
      : [],
    plan: Array.isArray(snapshot.plan) ? snapshot.plan : current?.plan ?? [],
    usage: snapshot.usage ?? current?.usage,
    error: snapshot.error ?? null,
    loading: false,
    subscribeTimedOut: false,
  };
}

export function prependRemoteEntriesPage(
  state: RemoteSessionState,
  rawPage: {
    sessionId?: string;
    entries: TranscriptEntry[];
    totalEntryCount: number;
    hasMoreBefore: boolean;
    nextBeforeCursor: CatalogPageCursor | null;
  },
  options?: { preValidated?: boolean },
): RemoteSessionState {
  const page = options?.preValidated
    ? {
        sessionId: rawPage.sessionId || state.sessionId,
        entries: rawPage.entries,
        totalEntryCount: rawPage.totalEntryCount,
        hasMoreBefore: rawPage.hasMoreBefore,
        nextBeforeCursor: rawPage.nextBeforeCursor,
      }
    : validateCatalogEntriesPage({
        sessionId: rawPage.sessionId || state.sessionId,
        entries: rawPage.entries,
        totalEntryCount: rawPage.totalEntryCount,
        hasMoreBefore: rawPage.hasMoreBefore,
        nextBeforeCursor: rawPage.nextBeforeCursor,
      });

  const proseSlicesByEntryId: Record<string, ProseSliceBuffer> = {
    ...(state.proseSlicesByEntryId ?? {}),
  };

  // Clone existing entries so sliced entries split across consecutive reverse
  // pages merge their UTF-8 byte spans in-place without duplicates or loss.
  const nextExisting = state.entries.slice();
  const existingIndexById = new Map<string, number>();
  nextExisting.forEach((entry, idx) => {
    existingIndexById.set(entry.id, idx);
  });

  const freshOlder: TranscriptEntry[] = [];
  const freshIndexById = new Map<string, number>();

  for (const incoming of page.entries) {
    const existingIdx = existingIndexById.get(incoming.id);
    if (existingIdx !== undefined) {
      const currentEntry = nextExisting[existingIdx];
      nextExisting[existingIdx] = mergeSplitProseEntry(
        currentEntry,
        incoming,
        proseSlicesByEntryId,
      );
      continue;
    }

    const freshIdx = freshIndexById.get(incoming.id);
    if (freshIdx !== undefined) {
      freshOlder[freshIdx] = mergeSplitProseEntry(
        freshOlder[freshIdx],
        incoming,
        proseSlicesByEntryId,
      );
      continue;
    }

    const processed = applyProseSliceToEntry(incoming, proseSlicesByEntryId);
    freshIndexById.set(processed.id, freshOlder.length);
    freshOlder.push(processed);
  }

  const merged = [...freshOlder, ...nextExisting];
  return {
    ...state,
    entries: merged,
    proseSlicesByEntryId,
    transientChildCompletions: filterUncoveredTransientCompletions(
      merged,
      state.transientChildCompletions,
    ),
    totalEntryCount: Math.max(page.totalEntryCount, merged.length),
    hasMoreBefore: page.hasMoreBefore,
    nextBeforeCursor: page.nextBeforeCursor,
    loadingMoreBefore: false,
    loadMoreError: null,
  };
}

function mergeSplitProseEntry(
  existing: TranscriptEntry,
  incoming: TranscriptEntry,
  buffers: Record<string, ProseSliceBuffer>,
): TranscriptEntry {
  if (
    (existing.type === "user_prompt" && incoming.type === "user_prompt") ||
    (existing.type === "assistant_message" &&
      incoming.type === "assistant_message")
  ) {
    const incomingSlice = incoming.textSlice;
    if (!incomingSlice) return existing;

    // Seed buffer with existing text slice if not already buffered.
    if (!buffers[existing.id] && existing.textSlice) {
      const seeded = mergeProseByteSlice(
        undefined,
        existing.text,
        existing.textSlice,
      );
      buffers[existing.id] = seeded.buffer;
    }
    const merged = mergeProseByteSlice(
      buffers[existing.id],
      incoming.text,
      incomingSlice,
    );
    buffers[existing.id] = merged.buffer;
    return {
      ...existing,
      text: merged.text,
      textSlice: {
        offsetBytes: merged.isComplete
          ? 0
          : (merged.buffer.spans[0]?.offset ?? incomingSlice.offsetBytes),
        lengthBytes: merged.buffer.spans.reduce((s, sp) => s + sp.bytes.length, 0),
        totalBytes: merged.buffer.totalBytes,
        isComplete: merged.isComplete,
      },
    };
  }

  if (
    ((existing.type === "compaction" && incoming.type === "compaction") ||
      (existing.type === "child_completion" &&
        incoming.type === "child_completion")) &&
    incoming.summarySlice &&
    typeof incoming.summary === "string"
  ) {
    if (
      !buffers[existing.id] &&
      existing.summarySlice &&
      typeof existing.summary === "string"
    ) {
      const seeded = mergeProseByteSlice(
        undefined,
        existing.summary,
        existing.summarySlice,
      );
      buffers[existing.id] = seeded.buffer;
    }
    const merged = mergeProseByteSlice(
      buffers[existing.id],
      incoming.summary,
      incoming.summarySlice,
    );
    buffers[existing.id] = merged.buffer;
    return {
      ...existing,
      summary: merged.text,
      summarySlice: {
        offsetBytes: merged.isComplete
          ? 0
          : (merged.buffer.spans[0]?.offset ?? incoming.summarySlice.offsetBytes),
        lengthBytes: merged.buffer.spans.reduce((s, sp) => s + sp.bytes.length, 0),
        totalBytes: merged.buffer.totalBytes,
        isComplete: merged.isComplete,
      },
    };
  }

  return existing;
}

function applySingleDeltaOp(state: RemoteSessionState, op: DeltaOp): RemoteSessionState {
  switch (op.op) {
    case "entry_append": {
      if (!op.entry) return state;
      const idx = state.entries.findIndex((e) => e.id === op.entry!.id);
      const nextEntries =
        idx >= 0
          ? state.entries.map((e, i) => (i === idx ? op.entry! : e))
          : [...state.entries, op.entry];
      const isMainline = isActiveMainlineEntry(op.entry);
      let nextHeader = state.header;
      if (
        isMainline &&
        op.entry.type === "user_prompt" &&
        !state.header.customTitle &&
        isPlaceholderTitle(state.header.title, state.sessionId)
      ) {
        const derived = deriveFallbackTitle(nextEntries);
        if (derived) {
          nextHeader = { ...nextHeader, title: derived };
        }
      } else if (isMainline && op.entry.type === "provider_handoff") {
        nextHeader = {
          ...nextHeader,
          agentId: op.entry.toAgentId || nextHeader.agentId,
          ...(op.entry.toModelLabel ? { currentModelLabel: op.entry.toModelLabel } : {}),
        };
      }
      const prevMainlineCount = state.entries.filter(isActiveMainlineEntry).length;
      const nextMainlineCount = nextEntries.filter(isActiveMainlineEntry).length;
      const prevTotal = state.totalEntryCount ?? prevMainlineCount;
      const nextTransient =
        op.entry.type === "child_completion"
          ? filterUncoveredTransientCompletions(nextEntries, state.transientChildCompletions)
          : state.transientChildCompletions;
      return {
        ...state,
        header: nextHeader,
        entries: nextEntries,
        transientChildCompletions: nextTransient,
        totalEntryCount:
          isMainline && idx < 0
            ? Math.max(prevTotal + 1, nextMainlineCount)
            : Math.max(prevTotal, nextMainlineCount),
      };
    }

    case "entry_update": {
      if (!op.entry) return state;
      const targetId = op.entryId || op.entry.id;
      const idx = state.entries.findIndex((e) => e.id === targetId);
      const nextEntries =
        idx >= 0
          ? state.entries.map((e, i) => (i === idx ? op.entry! : e))
          : [...state.entries, op.entry];
      const nextTransient =
        op.entry.type === "child_completion"
          ? filterUncoveredTransientCompletions(nextEntries, state.transientChildCompletions)
          : state.transientChildCompletions;
      return {
        ...state,
        entries: nextEntries,
        transientChildCompletions: nextTransient,
      };
    }

    case "text_append": {
      if (!op.entryId) return state;
      const chunk = op.delta ?? "";
      const idx = state.entries.findIndex((e) => e.id === op.entryId);
      if (idx < 0) return state;

      const existing = state.entries[idx];
      if (existing.type !== "assistant_message") {
        return state;
      }

      const nextText = `${existing.text}${chunk}`;
      const nextEntries = state.entries.slice();
      let nextBuffers = state.proseSlicesByEntryId;
      let nextTextSlice = existing.textSlice;

      // R6: If this streaming assistant_message arrived as a tail prose slice
      // (`textSlice.isComplete === false`), append live UTF-8 bytes into its
      // slice buffer so subsequent reverse pagination never overwrites streamed chunks.
      const existingBuf = state.proseSlicesByEntryId?.[existing.id];
      if (
        chunk.length > 0 &&
        (existingBuf || (existing.textSlice && !existing.textSlice.isComplete))
      ) {
        const chunkBytes = utf8ByteLength(chunk);
        const seedBuf =
          existingBuf ??
          (existing.textSlice
            ? mergeProseByteSlice(undefined, existing.text, existing.textSlice).buffer
            : undefined);
        const tailOffset = seedBuf?.totalBytes ?? existing.textSlice?.totalBytes ?? 0;
        const merged = mergeProseByteSlice(seedBuf, chunk, {
          offsetBytes: tailOffset,
          lengthBytes: chunkBytes,
          totalBytes: tailOffset + chunkBytes,
          isComplete: false,
        });
        nextBuffers = {
          ...(state.proseSlicesByEntryId ?? {}),
          [existing.id]: merged.buffer,
        };
        nextTextSlice = {
          offsetBytes: merged.isComplete
            ? 0
            : (merged.buffer.spans[0]?.offset ?? existing.textSlice?.offsetBytes ?? 0),
          lengthBytes: merged.buffer.spans.reduce((s, sp) => s + sp.bytes.length, 0),
          totalBytes: merged.buffer.totalBytes,
          isComplete: merged.isComplete,
        };
      }

      nextEntries[idx] = {
        ...existing,
        text: nextText,
        ...(nextTextSlice ? { textSlice: nextTextSlice } : {}),
        isStreaming: op.isStreaming ?? existing.isStreaming,
      };
      return {
        ...state,
        entries: nextEntries,
        ...(nextBuffers !== state.proseSlicesByEntryId
          ? { proseSlicesByEntryId: nextBuffers }
          : {}),
      };
    }

    case "entry_finalize": {
      if (!op.entryId) return state;
      const idx = state.entries.findIndex((e) => e.id === op.entryId);
      if (idx < 0) return state;

      const existing = state.entries[idx];
      let updated: TranscriptEntry = existing;
      if (existing.type === "assistant_message") {
        updated = {
          ...existing,
          isStreaming: op.isStreaming ?? false,
          turnUsage: op.turnUsage !== undefined ? op.turnUsage : existing.turnUsage,
          turnDurationMs:
            op.turnDurationMs !== undefined ? op.turnDurationMs : existing.turnDurationMs,
        };
      } else if (existing.type === "thought") {
        updated = {
          ...existing,
          completedAt: op.completedAt ?? new Date().toISOString(),
          durationMs:
            op.durationMs !== undefined ? op.durationMs : existing.durationMs,
        };
      } else if (existing.type === "local_shell") {
        updated = {
          ...existing,
          isRunning: false,
          exitCode: op.exitCode !== undefined ? op.exitCode : existing.exitCode,
          durationMs: op.durationMs !== undefined ? op.durationMs : existing.durationMs,
        };
      } else {
        return state;
      }

      const nextEntries = state.entries.slice();
      nextEntries[idx] = updated;
      return { ...state, entries: nextEntries };
    }

    case "tool_call_patch": {
      const idx = state.entries.findIndex(
        (e) =>
          (op.entryId && e.id === op.entryId) ||
          (op.toolCallId && e.type === "tool_call" && e.toolCallId === op.toolCallId),
      );
      if (idx < 0) return state;
      const existing = state.entries[idx];
      if (existing.type !== "tool_call") return state;

      const nextEntries = state.entries.slice();
      nextEntries[idx] = {
        ...existing,
        title: op.title ?? existing.title,
        kind: (op.kind !== undefined ? op.kind : existing.kind) as ToolCallKind,
        status: (op.status ?? existing.status) as typeof existing.status,
        durationMs:
          op.durationMs !== undefined ? op.durationMs : existing.durationMs,
        changedFiles: Array.isArray(op.changedFiles)
          ? op.changedFiles
          : existing.changedFiles,
        details: Array.isArray(op.details) ? op.details : existing.details,
        detailTag: op.detailTag ?? existing.detailTag,
        toolName: op.toolName !== undefined ? op.toolName : existing.toolName,
        portal: op.portal !== undefined ? op.portal : existing.portal,
      };
      return { ...state, entries: nextEntries };
    }

    case "thought_patch": {
      if (!op.entryId) return state;
      const idx = state.entries.findIndex((e) => e.id === op.entryId);
      if (idx < 0) return state;
      const existing = state.entries[idx];
      if (existing.type !== "thought") return state;

      const nextEntries = state.entries.slice();
      nextEntries[idx] = {
        ...existing,
        completedAt:
          op.completedAt !== undefined ? op.completedAt : existing.completedAt,
        durationMs:
          op.durationMs !== undefined ? op.durationMs : existing.durationMs,
        details: Array.isArray(op.details) ? op.details : existing.details,
        detailTag: op.detailTag ?? existing.detailTag,
      };
      return { ...state, entries: nextEntries };
    }

    case "local_shell_patch": {
      if (!op.entryId) return state;
      const idx = state.entries.findIndex((e) => e.id === op.entryId);
      if (idx < 0) return state;
      const existing = state.entries[idx];
      if (existing.type !== "local_shell") return state;

      const nextEntries = state.entries.slice();
      nextEntries[idx] = {
        ...existing,
        exitCode: op.exitCode !== undefined ? op.exitCode : existing.exitCode,
        isRunning:
          typeof op.isRunning === "boolean" ? op.isRunning : existing.isRunning,
        durationMs:
          op.durationMs !== undefined ? op.durationMs : existing.durationMs,
        details: Array.isArray(op.details) ? op.details : existing.details,
        detailTag: op.detailTag ?? existing.detailTag,
      };
      return { ...state, entries: nextEntries };
    }

    case "status_update": {
      const nextStatus = op.status ?? state.header.status;
      const normalizedNextStatus = normalizeSessionStatus(nextStatus);
      const nextActivity = op.activityState ?? state.header.activityState;
      const nextTitle =
        typeof op.title === "string" && op.title.trim().length > 0
          ? op.title.trim()
          : state.header.title;
      const nextError =
        op.error !== undefined
          ? op.error
          : normalizedNextStatus === "error" && op.detail
            ? { message: op.detail }
            : normalizedNextStatus === "running" || normalizedNextStatus === "idle"
              ? null
              : state.error;
      const nextEntries = isSettledSessionStatus(nextStatus)
        ? settleOpenStreamingEntries(state.entries)
        : state.entries;
      const nextSubagents =
        normalizedNextStatus === "error" && (state.subagents?.length ?? 0) > 0
          ? state.subagents!.map((s) =>
              s.status === "running" ? { ...s, status: "failed" as const } : s,
            )
          : state.subagents;
      return {
        ...state,
        entries: nextEntries,
        subagents: nextSubagents,
        header: {
          ...state.header,
          status: nextStatus,
          activityState: nextActivity,
          title: nextTitle,
        },
        error: nextError,
      };
    }

    case "queue_replace": {
      const nextQueue = normalizeQueuedPrompts(op.queuedPrompts);
      const nextPaused =
        typeof op.isPaused === "boolean"
          ? op.isPaused
          : typeof op.isQueuePaused === "boolean"
            ? op.isQueuePaused
            : state.isQueuePaused;
      const nextReason =
        op.pauseReason !== undefined
          ? op.pauseReason
          : op.queuePauseReason !== undefined
            ? op.queuePauseReason
            : nextPaused
              ? state.queuePauseReason ?? null
              : null;
      return {
        ...state,
        queuedPrompts: nextQueue,
        isQueuePaused: nextPaused,
        queuePauseReason: nextReason,
        header: {
          ...state.header,
          queuedPromptCount: countVisibleQueuedPrompts(nextQueue),
        },
      };
    }

    case "steer_state_update": {
      return {
        ...state,
        steerPhase: normalizeSteerPhase(op.phase),
        steerBuffer: normalizeQueuedPrompts(op.bufferedPrompts),
      };
    }

    case "background_tasks_replace": {
      return {
        ...state,
        backgroundTasks: normalizeBackgroundTasks(op.tasks),
      };
    }

    case "side_branches_replace": {
      const nextBranches = Array.isArray(op.sideBranches)
        ? op.sideBranches
        : state.sideBranches ?? [];
      return {
        ...state,
        sideBranches: nextBranches,
        header: {
          ...state.header,
          activeBranchCount: countActiveBranches(nextBranches),
        },
      };
    }

    case "branch_handles_replace": {
      return {
        ...state,
        branchHandles: Array.isArray(op.branchHandles)
          ? op.branchHandles
          : state.branchHandles ?? [],
      };
    }

    case "subagents_replace": {
      return {
        ...state,
        subagents: Array.isArray(op.subagents)
          ? normalizeSubagentRecords(op.subagents)
          : state.subagents ?? [],
      };
    }

    case "mainline_reset": {
      const prevEpoch = state.mainlineEpoch ?? 0;
      const nextEpoch = typeof op.mainlineEpoch === "number" ? op.mainlineEpoch : prevEpoch;
      const detachedEntries = new Set(op.detachedEntryIds ?? []);
      const detachedBranches = new Set(op.detachedBranchIds ?? []);
      const unlandedBranches = new Set(op.unlandedBranchIds ?? []);

      // #14: Defensively catch any surviving landed branch whose summaryEntryId was detached
      for (const b of state.sideBranches ?? []) {
        if (
          !detachedBranches.has(b.branchId) &&
          b.status === "landed" &&
          b.summaryEntryId &&
          detachedEntries.has(b.summaryEntryId)
        ) {
          unlandedBranches.add(b.branchId);
        }
      }

      // #15: Clean no-op guard
      if (
        detachedEntries.size === 0 &&
        detachedBranches.size === 0 &&
        unlandedBranches.size === 0 &&
        nextEpoch === prevEpoch
      ) {
        return state;
      }

      const nextBranches = (state.sideBranches ?? []).map((b) => {
        if (detachedBranches.has(b.branchId)) {
          return { ...b, status: "detached" as const, detachedAtEpoch: nextEpoch };
        }
        if (unlandedBranches.has(b.branchId)) {
          return {
            ...b,
            status: "active" as const,
            summaryEntryId: null,
            mergeGroupId: null,
            landedBy: undefined,
            hasUnlandedUpdates: false,
          };
        }
        return b;
      });
      const nextHandles = (state.branchHandles ?? []).map((h) =>
        h.status === "active" &&
        (h.mainlineEpoch < nextEpoch || detachedBranches.has(h.branchId))
          ? { ...h, status: "invalidated" as const }
          : h,
      );
      return {
        ...state,
        mainlineEpoch: nextEpoch,
        header: {
          ...state.header,
          mainlineEpoch: nextEpoch,
          activeBranchCount: countActiveBranches(nextBranches),
        },
        entries: state.entries.map((e) =>
          detachedEntries.has(e.id) ? { ...e, detached: true, detachedAtEpoch: nextEpoch } : e,
        ),
        sideBranches: nextBranches,
        branchHandles: nextHandles,
      };
    }

    case "mainline_undo_reset": {
      const nextEpoch = typeof op.mainlineEpoch === "number" ? op.mainlineEpoch : state.mainlineEpoch ?? 0;
      const restoredEntries = new Set(op.restoredEntryIds ?? []);
      const restoredBranches = new Set(op.restoredBranchIds ?? []);
      const nextEntries = state.entries.map((e) =>
        restoredEntries.has(e.id) ? { ...e, detached: false, detachedAtEpoch: null } : e,
      );

      // #14: Re-link any surviving active branch whose mainline landed summary was just restored
      const restoredSummaryByBranchId = new Map<
        string,
        Extract<TranscriptEntry, { type: "assistant_message" }>
      >();
      for (const e of nextEntries) {
        if (
          restoredEntries.has(e.id) &&
          !e.branchId &&
          !e.detached &&
          e.type === "assistant_message" &&
          e.summaryOfBranchId
        ) {
          restoredSummaryByBranchId.set(e.summaryOfBranchId, e);
        }
      }

      const nextBranches = (state.sideBranches ?? []).map((b) => {
        if (restoredBranches.has(b.branchId)) {
          return {
            ...b,
            status: b.summaryEntryId ? ("landed" as const) : ("active" as const),
            detachedAtEpoch: null,
          };
        }
        const restoredSummary = restoredSummaryByBranchId.get(b.branchId);
        if (b.status === "active" && restoredSummary) {
          return {
            ...b,
            status: "landed" as const,
            summaryEntryId: restoredSummary.id,
            mergeGroupId: restoredSummary.mergeGroupId ?? b.mergeGroupId ?? null,
            landedBy: restoredSummary.landedBy ?? b.landedBy,
          };
        }
        return b;
      });
      return {
        ...state,
        mainlineEpoch: nextEpoch,
        header: {
          ...state.header,
          mainlineEpoch: nextEpoch,
          activeBranchCount: countActiveBranches(nextBranches),
        },
        entries: nextEntries,
        sideBranches: nextBranches,
        transientChildCompletions: filterUncoveredTransientCompletions(
          nextEntries,
          state.transientChildCompletions,
        ),
      };
    }

    case "title_update":
    case "session_meta_update": {
      const nextTitle =
        typeof op.title === "string" && op.title.trim().length > 0
          ? op.title.trim()
          : state.header.title;
      return {
        ...state,
        header: {
          ...state.header,
          title: nextTitle,
          ...(op.customTitle !== undefined ? { customTitle: op.customTitle } : {}),
          agentId: op.agentId ?? state.header.agentId,
          updatedAt: op.updatedAt ?? state.header.updatedAt,
        },
      };
    }

    case "config_options_replace": {
      if (!Array.isArray(op.configOptions)) return state;
      const rawNextOpts = normalizeConfigOptions(op.configOptions);
      const preserveBypass =
        state.header.currentModeId === BYPASS_PERMISSIONS_MODE_ID;
      const nextOpts = preserveBypass
        ? syncBypassModeInConfigOptions(rawNextOpts, BYPASS_PERMISSIONS_MODE_ID)
        : rawNextOpts;
      const summary = extractHeaderConfigSummary(nextOpts);
      return {
        ...state,
        configOptions: nextOpts,
        header: {
          ...state.header,
          ...summary,
          ...(preserveBypass ? { currentModeId: BYPASS_PERMISSIONS_MODE_ID } : {}),
        },
      };
    }

    case "plan_replace": {
      if (!Array.isArray(op.entries)) return state;
      return { ...state, plan: op.entries };
    }

    case "usage_update": {
      if (!op.usage) return state;
      return { ...state, usage: op.usage };
    }

    default:
      return state;
  }
}

export function applySessionDelta(
  current: RemoteSessionState,
  rawDelta: SessionDeltaPayload,
  options?: { preValidated?: boolean },
): RemoteSessionState {
  const delta = options?.preValidated
    ? rawDelta
    : validateCatalogDelta(rawDelta);
  if (delta.seq > 0 && delta.seq <= current.seq) {
    return current;
  }

  let next: RemoteSessionState = { ...current, loading: false };
  for (const op of delta.ops) {
    next = applySingleDeltaOp(next, op);
  }
  if (delta.seq > next.seq) {
    next = { ...next, seq: delta.seq };
  }
  return next;
}

export function applyApprovalRequested(
  current: RemoteSessionState,
  rawApproval: RemoteApprovalRequest,
  options?: { preValidated?: boolean },
): RemoteSessionState {
  const approval = options?.preValidated
    ? rawApproval
    : validateApprovalRequested(rawApproval);
  const pendingApprovals = mergePendingApprovals(current.pendingApprovals, [approval]);
  const pendingApprovalIds = Array.from(
    new Set([...(current.pendingApprovalIds ?? []), approval.approvalId]),
  );
  return {
    ...current,
    pendingApprovals,
    pendingApprovalIds,
    header: {
      ...current.header,
      status: "needs_permission",
      activityState: "needs_permission",
      hasPendingPermission: approval.kind === "permission" || current.header.hasPendingPermission,
      hasPendingQuestion: approval.kind === "question" || current.header.hasPendingQuestion,
    },
  };
}

export function applyApprovalResolved(
  current: RemoteSessionState,
  approvalId: string,
): RemoteSessionState {
  const pendingApprovals = current.pendingApprovals.filter(
    (item) => item.approvalId !== approvalId,
  );
  const stillPending = pendingApprovals.length > 0;
  const wasWaiting = isNeedsPermissionSessionStatus(current.header.status);

  return {
    ...current,
    pendingApprovals,
    header: {
      ...current.header,
      status: !stillPending && wasWaiting ? "running" : current.header.status,
      activityState:
        !stillPending && current.header.activityState === "needs_permission"
          ? "working"
          : current.header.activityState,
      hasPendingPermission: pendingApprovals.some((a) => a.kind === "permission"),
      hasPendingQuestion: pendingApprovals.some((a) => a.kind === "question"),
    },
  };
}

export function applyBranchDisposed(
  state: RemoteSessionState,
  disposed: BranchDisposedPayload,
): RemoteSessionState {
  const handles = state.branchHandles ?? [];
  let changed = false;
  const nextHandles = handles.map((handle) => {
    if (
      handle.branchId === disposed.branchId &&
      (!disposed.agentProfileId || handle.agentProfileId === disposed.agentProfileId) &&
      handle.status !== "disposed"
    ) {
      changed = true;
      return { ...handle, status: "disposed" as const };
    }
    return handle;
  });
  const branches = state.sideBranches ?? [];
  let branchChanged = false;
  const nextBranches = branches.map((b) => {
    if (b.branchId === disposed.branchId && b.turnStatus === "running") {
      branchChanged = true;
      return { ...b, turnStatus: "idle" as const };
    }
    return b;
  });
  if (!changed && !branchChanged) return state;
  return {
    ...state,
    ...(changed ? { branchHandles: nextHandles } : {}),
    ...(branchChanged ? { sideBranches: nextBranches } : {}),
  };
}

const CHILD_COMPLETION_DEDUPE_WINDOW_MS = 15_000;
const MAX_TRANSIENT_CHILD_COMPLETIONS = 20;

function timestampsMatchWithinWindow(
  a?: string | null,
  b?: string | null,
): boolean | null {
  const ta = a?.trim() ?? "";
  const tb = b?.trim() ?? "";
  if (!ta || !tb) return null;
  if (ta === tb) return true;
  const pa = Date.parse(ta);
  const pb = Date.parse(tb);
  if (Number.isFinite(pa) && Number.isFinite(pb)) {
    return Math.abs(pa - pb) <= CHILD_COMPLETION_DEDUPE_WINDOW_MS;
  }
  return null;
}

function countVisibleQueuedPrompts(prompts: QueuedPromptItem[]): number {
  let count = 0;
  for (const item of prompts) {
    if (!item.isChildCompletionNotification) {
      count += 1;
    }
  }
  return count;
}

function normalizeChildCompletionDetail(text?: string | null): string {
  return (text ?? "").trim();
}

function getEntryChildCompletionDetail(entry: ChildCompletionEntry): string {
  return normalizeChildCompletionDetail(
    entry.status === "failed"
      ? entry.error || entry.summary
      : entry.summary || entry.error,
  );
}

function shortDetailHash(text: string): string {
  let h = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36);
}

/**
 * Returns true when an active mainline persisted `type: "child_completion"` entry
 * in `entries` already represents the given transient `orchestration.child_completed`
 * event, ensuring persisted entries and transient pushes never render duplicates.
 */
export function isChildCompletionCoveredByEntries(
  entries: TranscriptEntry[],
  event: OrchestrationChildCompletedEvent,
): boolean {
  const eventDetail = normalizeChildCompletionDetail(event.summary);
  const eventMs = event.completedAt?.trim() ? Date.parse(event.completedAt.trim()) : Number.NaN;

  for (const entry of entries) {
    if (entry.type !== "child_completion" || !isActiveMainlineEntry(entry)) {
      continue;
    }
    if (entry.childSessionId !== event.childSessionId) continue;
    if (entry.status !== event.status) continue;
    if (
      event.sourceNodeId &&
      entry.sourceNodeId &&
      entry.sourceNodeId !== event.sourceNodeId
    ) {
      continue;
    }

    const entryDetail = getEntryChildCompletionDetail(entry);
    if (entryDetail && eventDetail && entryDetail !== eventDetail) {
      continue;
    }

    const tsMatch = timestampsMatchWithinWindow(entry.timestamp, event.completedAt);
    if (tsMatch === true) return true;

    if (entryDetail && eventDetail && entryDetail === eventDetail) {
      if (tsMatch === null) return true;
      const entryMs = entry.timestamp?.trim() ? Date.parse(entry.timestamp.trim()) : Number.NaN;
      if (
        Number.isFinite(entryMs) &&
        Number.isFinite(eventMs) &&
        entryMs >= eventMs - CHILD_COMPLETION_DEDUPE_WINDOW_MS
      ) {
        return true;
      }
      continue;
    }

    if (!entryDetail && !eventDetail && tsMatch === null) {
      return true;
    }
  }
  return false;
}

function isSameTransientChildCompletion(
  a: OrchestrationChildCompletedEvent,
  b: OrchestrationChildCompletedEvent,
): boolean {
  if (a.childSessionId !== b.childSessionId || a.status !== b.status) return false;
  if (a.sourceNodeId && b.sourceNodeId && a.sourceNodeId !== b.sourceNodeId) {
    return false;
  }
  const detailA = normalizeChildCompletionDetail(a.summary);
  const detailB = normalizeChildCompletionDetail(b.summary);
  if (detailA && detailB && detailA !== detailB) {
    return false;
  }
  const tsMatch = timestampsMatchWithinWindow(a.completedAt, b.completedAt);
  if (tsMatch !== null) return tsMatch;
  return a.sourceNodeId === b.sourceNodeId && detailA === detailB;
}

function filterUncoveredTransientCompletions(
  entries: TranscriptEntry[],
  transient?: OrchestrationChildCompletedEvent[],
): OrchestrationChildCompletedEvent[] {
  if (!transient || transient.length === 0) return transient ?? [];
  const filtered = transient.filter(
    (ev) => !isChildCompletionCoveredByEntries(entries, ev),
  );
  return filtered.length === transient.length ? transient : filtered;
}

/**
 * Returns only transient `orchestration.child_completed` notifications that are
 * not already represented by a persisted `type: "child_completion"` transcript entry.
 */
export function getUnpersistedChildCompletions(
  entries: TranscriptEntry[],
  transient?: OrchestrationChildCompletedEvent[],
): OrchestrationChildCompletedEvent[] {
  return filterUncoveredTransientCompletions(entries, transient);
}

/**
 * Projects an unpersisted transient `orchestration.child_completed` event onto
 * the canonical `ChildCompletionEntry` shape so UI renderers share one component.
 */
export function toTransientChildCompletionEntry(
  event: OrchestrationChildCompletedEvent,
): ChildCompletionEntry {
  const trimmedSummary = normalizeChildCompletionDetail(event.summary);
  const detailSuffix = trimmedSummary ? `_${shortDetailHash(trimmedSummary)}` : "";
  return {
    type: "child_completion",
    id: `transient_child_completion_${event.sourceNodeId || "unknown"}_${event.childSessionId}_${event.status}_${event.completedAt || "notime"}${detailSuffix}`,
    timestamp: event.completedAt,
    childSessionId: event.childSessionId,
    childTitle: event.childTitle ?? null,
    sourceNodeId: event.sourceNodeId,
    status: event.status,
    summary: event.status === "failed" ? null : trimmedSummary || null,
    error: event.status === "failed" ? trimmedSummary || null : null,
  };
}

/**
 * Records a transient `orchestration.child_completed` push onto a parent session
 * state unless a persisted `child_completion` entry or identical transient notice
 * already covers it.
 */
export function applyChildCompletedEvent(
  state: RemoteSessionState,
  event: OrchestrationChildCompletedEvent,
): RemoteSessionState {
  if (isChildCompletionCoveredByEntries(state.entries, event)) {
    return state;
  }
  const existing = state.transientChildCompletions ?? [];
  if (existing.some((item) => isSameTransientChildCompletion(item, event))) {
    return state;
  }
  const next = [...existing, event].slice(-MAX_TRANSIENT_CHILD_COMPLETIONS);
  return {
    ...state,
    transientChildCompletions: next,
  };
}

const IMAGE_EXT_RE = /\.(?:png|jpe?g|gif|webp|avif|bmp|ico|svg)$/i;

export function isPreviewableImageFile(file: RemoteFileReadResult): boolean {
  if (!file.exists) return false;
  const mime = (file.mimeType ?? "").toLowerCase();
  if (mime.startsWith("image/")) {
    return Boolean(file.base64Bytes || (mime === "image/svg+xml" && file.text));
  }
  const lower = (file.resolvedPath || file.path).toLowerCase();
  if (lower.endsWith(".svg") && file.text) {
    return true;
  }
  return Boolean(file.base64Bytes) && IMAGE_EXT_RE.test(lower);
}

export function buildPreviewImageSrc(file: RemoteFileReadResult): string | null {
  if (!file.exists) return null;
  const lower = (file.resolvedPath || file.path).toLowerCase();
  const mime =
    file.mimeType ||
    (lower.endsWith(".svg")
      ? "image/svg+xml"
      : lower.endsWith(".jpg") || lower.endsWith(".jpeg")
        ? "image/jpeg"
        : lower.endsWith(".webp")
          ? "image/webp"
          : lower.endsWith(".gif")
            ? "image/gif"
            : "image/png");
  if (file.base64Bytes) {
    return `data:${mime};base64,${file.base64Bytes}`;
  }
  if (mime.toLowerCase() === "image/svg+xml" && file.text) {
    return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(file.text)}`;
  }
  return null;
}
