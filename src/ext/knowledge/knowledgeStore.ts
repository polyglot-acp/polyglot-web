import type { HubNodeInfo, RemoteSessionHeader } from "../../core/api/types";
import {
  KNOWLEDGE_GUARDRAILS,
  sourceAnchorSessionKey,
  type CurationActor,
  type CurationOp,
  type CurationPatch,
  type FolderPolicy,
  type KnowledgeCard,
  type KnowledgeEdge,
  type KnowledgeSnapshot,
  type SessionOverlay,
  type SourceAnchor,
  type TagAlias,
  type TagEntry,
  type TopicFolder,
} from "./types";

export const INBOX_FOLDER_ID = "__inbox__" as const;

export type KnowledgeSyncStatus = "idle" | "syncing" | "synced" | "offline" | "error";

export type TimeBucketId = "today" | "week" | "month" | "earlier";

export const TIME_BUCKET_ORDER: readonly TimeBucketId[] = [
  "today",
  "week",
  "month",
  "earlier",
] as const;

export interface KnowledgeState {
  authorityNodeId: string | null;
  rev: number;
  hydrated: boolean;
  syncStatus: KnowledgeSyncStatus;
  lastSyncedAtMs: number | null;
  lastError: string | null;
  foldersById: Record<string, TopicFolder>;
  tagsById: Record<string, TagEntry>;
  aliasesByNorm: Record<string, TagAlias>;
  overlaysBySessionKey: Record<string, SessionOverlay>;
  cardsById: Record<string, KnowledgeCard>;
  edgesById: Record<string, KnowledgeEdge>;
}

export type KnowledgeAction =
  | { type: "RESET" }
  | {
      type: "SET_SYNC_STATUS";
      status: KnowledgeSyncStatus;
      authorityNodeId?: string | null;
      error?: string | null;
    }
  | {
      type: "APPLY_SNAPSHOT";
      snapshot: KnowledgeSnapshot;
      syncedAtMs?: number;
    }
  | {
      type: "APPLY_PATCHES";
      patches: CurationPatch[];
      currentRev?: number;
      syncedAtMs?: number;
    }
  | {
      type: "APPLY_OPTIMISTIC_PATCH";
      patch: CurationPatch;
    };

export interface KnowledgeSessionItem {
  sessionKey: string;
  nodeId: string;
  nodeLabel: string;
  sessionId: string;
  title: string;
  agentId?: string;
  status?: string;
  hasPendingApproval: boolean;
  isLive: boolean;
  isOnlineNode: boolean;
  folderId: string | null;
  folderName: string | null;
  topicTags: string[];
  digestSummary: string | null;
  userPinned: boolean;
  updatedAtMs: number;
  overlay: SessionOverlay | null;
  remoteHeader: RemoteSessionHeader | null;
}

export interface TimeWindowGroup {
  bucket: TimeBucketId;
  items: KnowledgeSessionItem[];
}

export interface TopicFolderGroup {
  folder: TopicFolder | null;
  folderId: string;
  name: string;
  isInbox: boolean;
  items: KnowledgeSessionItem[];
}

export interface KnowledgeFilterOptions {
  folderId?: string | null;
  tagOrAlias?: string | null;
  query?: string;
}

// ============================================================================
// Tag Normalization & Alias Folding (1:1 parity with polyglot_core)
// ============================================================================

/**
 * Normalizes a raw tag label or ID into canonical slug form:
 * trims whitespace, strips leading `#` or `tag-` prefix, lowercases,
 * and collapses whitespace/underscores/slashes into `-`.
 */
export function normalizeTagName(raw: string): string {
  let s = raw.trim();
  while (s.startsWith("#")) {
    s = s.slice(1).trim();
  }
  if (s.toLowerCase().startsWith("tag-") && s.length > 4) {
    s = s.slice(4);
  }
  s = s.toLowerCase();
  s = s.replace(/[\s_/]+/g, "-");
  s = s.replace(/-{2,}/g, "-");
  s = s.replace(/^-+|-+$/g, "");
  return s;
}

export function canonicalTagIdFor(rawOrNormalized: string): string {
  const norm = normalizeTagName(rawOrNormalized);
  return norm ? `tag-${norm}` : "";
}

export function sanitizeDigestSummary(raw: string): string {
  const singleLine = raw.replace(/\s+/g, " ").trim();
  if (singleLine.length <= KNOWLEDGE_GUARDRAILS.maxDigestSummaryChars) {
    return singleLine;
  }
  return `${singleLine.slice(0, KNOWLEDGE_GUARDRAILS.maxDigestSummaryChars - 1)}…`;
}

/**
 * Resolves any tag name, `#tag`, canonical ID, or retired alias transparently
 * through `aliasesByNorm` with cycle protection.
 */
export function resolveTagToCanonicalId(
  rawTagOrId: string,
  tagsById: Readonly<Record<string, TagEntry>>,
  aliasesByNorm: Readonly<Record<string, TagAlias>>,
): string {
  const trimmed = rawTagOrId.trim();
  if (!trimmed) return "";

  let candidateId = tagsById[trimmed] ? trimmed : canonicalTagIdFor(trimmed);
  let norm = normalizeTagName(trimmed);
  if (!norm) return "";

  const visited = new Set<string>();
  while (!visited.has(norm)) {
    visited.add(norm);
    const alias = aliasesByNorm[norm];
    if (!alias) break;
    candidateId = alias.canonicalTagId;
    const targetTag = tagsById[candidateId];
    norm = targetTag
      ? normalizeTagName(targetTag.canonicalName)
      : normalizeTagName(candidateId);
  }

  return candidateId;
}

export function resolveAndCapTags(
  rawTags: Iterable<string>,
  tagsById: Readonly<Record<string, TagEntry>>,
  aliasesByNorm: Readonly<Record<string, TagAlias>>,
  maxCount: number = KNOWLEDGE_GUARDRAILS.maxTagsPerItem,
): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of rawTags) {
    const resolved = resolveTagToCanonicalId(raw, tagsById, aliasesByNorm);
    if (!resolved || seen.has(resolved)) continue;
    seen.add(resolved);
    out.push(resolved);
    if (out.length >= maxCount) break;
  }
  return out;
}

/**
 * Human-readable tag pill text (never exposes raw `tag-` prefix).
 */
export function getTagDisplayLabel(
  tagId: string,
  tagsById: Readonly<Record<string, TagEntry>>,
): string {
  const entry = tagsById[tagId];
  if (entry?.canonicalName) return entry.canonicalName;
  return normalizeTagName(tagId) || tagId;
}

// ============================================================================
// Pure Reducer & Patch Application
// ============================================================================

export function createInitialKnowledgeState(): KnowledgeState {
  return {
    authorityNodeId: null,
    rev: 0,
    hydrated: false,
    syncStatus: "idle",
    lastSyncedAtMs: null,
    lastError: null,
    foldersById: {},
    tagsById: {},
    aliasesByNorm: {},
    overlaysBySessionKey: {},
    cardsById: {},
    edgesById: {},
  };
}

function isHumanActor(actor: CurationActor): boolean {
  return actor === "user";
}

function listEquals(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function mergeAnchors(
  existing: readonly SourceAnchor[],
  incoming: readonly SourceAnchor[],
): SourceAnchor[] {
  const byKey = new Map<string, SourceAnchor>();
  for (const anchor of [...existing, ...incoming]) {
    const key = anchor.entryId
      ? `${sourceAnchorSessionKey(anchor)}::${anchor.entryId}`
      : sourceAnchorSessionKey(anchor);
    if (!byKey.has(key)) {
      byKey.set(key, anchor);
    }
  }
  return Array.from(byKey.values());
}

interface MutableKnowledgeDraft {
  foldersById: Record<string, TopicFolder>;
  tagsById: Record<string, TagEntry>;
  aliasesByNorm: Record<string, TagAlias>;
  overlaysBySessionKey: Record<string, SessionOverlay>;
  cardsById: Record<string, KnowledgeCard>;
  edgesById: Record<string, KnowledgeEdge>;
}

function ensureResolvedTags(
  draft: MutableKnowledgeDraft,
  rawTags: Iterable<string>,
  nowMs: number,
  maxCount: number = KNOWLEDGE_GUARDRAILS.maxTagsPerItem,
): string[] {
  const resolved = resolveAndCapTags(
    rawTags,
    draft.tagsById,
    draft.aliasesByNorm,
    maxCount,
  );
  for (const tagId of resolved) {
    const existing = draft.tagsById[tagId];
    if (!existing) {
      draft.tagsById[tagId] = {
        id: tagId,
        canonicalName: normalizeTagName(tagId),
        usageCount: 0,
        lastUsedAtMs: nowMs,
        status: "active",
      };
    } else {
      draft.tagsById[tagId] = {
        ...existing,
        lastUsedAtMs: Math.max(existing.lastUsedAtMs, nowMs),
        status: "active",
      };
    }
  }
  return resolved;
}

function recomputeTagUsageCounts(draft: MutableKnowledgeDraft): void {
  const counts = new Map<string, number>();
  for (const overlay of Object.values(draft.overlaysBySessionKey)) {
    for (const tagId of overlay.topicTags) {
      counts.set(tagId, (counts.get(tagId) ?? 0) + 1);
    }
  }
  for (const card of Object.values(draft.cardsById)) {
    if (card.deletedAtMs != null) continue;
    for (const tagId of card.topicTags) {
      counts.set(tagId, (counts.get(tagId) ?? 0) + 1);
    }
  }
  for (const [tagId, tag] of Object.entries(draft.tagsById)) {
    const usageCount = counts.get(tagId) ?? 0;
    if (tag.usageCount !== usageCount) {
      draft.tagsById[tagId] = { ...tag, usageCount };
    }
  }
}

function applySingleOp(
  draft: MutableKnowledgeDraft,
  op: CurationOp,
  actor: CurationActor,
  nowMs: number,
): void {
  switch (op.op) {
    case "upsert_folder": {
      const folderId = (op.folderId ?? op.id ?? "").trim();
      if (!folderId) return;
      const existing = draft.foldersById[folderId];
      const name = typeof op.name === "string" ? op.name.trim() : undefined;

      if (!existing) {
        if (!name) return;
        const activeCount = Object.values(draft.foldersById).filter(
          (f) => f.archivedAtMs == null && f.policy.retention !== "archived",
        ).length;
        if (!isHumanActor(actor) && activeCount >= KNOWLEDGE_GUARDRAILS.activeFolderSoftCap) {
          return;
        }
        const policy: FolderPolicy = op.policy ?? {
          scope: op.scope ?? "isolated",
          retention: op.retention ?? "active",
          autoFile: op.autoFile ?? true,
          radarEligible: op.radarEligible ?? false,
        };
        const anchorTags = ensureResolvedTags(draft, op.anchorTags ?? [], nowMs, 16);
        draft.foldersById[folderId] = {
          id: folderId,
          name,
          icon: op.icon ?? null,
          colorToken: op.colorToken ?? null,
          policy,
          anchorTags,
          userPinned: isHumanActor(actor) ? Boolean(op.userPinned) : false,
          sortOrder: typeof op.sortOrder === "number" ? op.sortOrder : activeCount,
          createdAtMs: nowMs,
          updatedAtMs: nowMs,
          archivedAtMs: null,
        };
        return;
      }

      const mergedAnchors = op.anchorTags
        ? ensureResolvedTags(draft, [...existing.anchorTags, ...op.anchorTags], nowMs, 16)
        : existing.anchorTags;

      if (existing.userPinned && !isHumanActor(actor)) {
        draft.foldersById[folderId] = {
          ...existing,
          anchorTags: mergedAnchors,
          updatedAtMs: nowMs,
        };
        return;
      }

      const nextPolicy: FolderPolicy = op.policy
        ? op.policy
        : {
            scope: op.scope ?? existing.policy.scope,
            retention: op.retention ?? existing.policy.retention,
            autoFile: op.autoFile ?? existing.policy.autoFile,
            radarEligible: op.radarEligible ?? existing.policy.radarEligible,
          };

      draft.foldersById[folderId] = {
        ...existing,
        name: name || existing.name,
        icon: op.icon !== undefined ? op.icon : existing.icon,
        colorToken: op.colorToken !== undefined ? op.colorToken : existing.colorToken,
        policy: nextPolicy,
        anchorTags: mergedAnchors,
        userPinned: isHumanActor(actor)
          ? (op.userPinned ?? existing.userPinned)
          : existing.userPinned,
        sortOrder: typeof op.sortOrder === "number" ? op.sortOrder : existing.sortOrder,
        updatedAtMs: nowMs,
      };
      return;
    }

    case "archive_folder": {
      const folderId = (op.folderId ?? op.id ?? "").trim();
      const existing = draft.foldersById[folderId];
      if (!existing) return;
      if (existing.userPinned && !isHumanActor(actor)) return;
      draft.foldersById[folderId] = {
        ...existing,
        policy: { ...existing.policy, retention: "archived" },
        archivedAtMs: nowMs,
        updatedAtMs: nowMs,
      };
      return;
    }

    case "file_session": {
      const anchor: SourceAnchor = op.anchor
        ? op.anchor
        : {
            nodeId: op.sourceNodeId ?? "",
            sessionId: op.sessionId ?? "",
            entryId: null,
          };
      if (!anchor.sessionId.trim()) return;
      const key = sourceAnchorSessionKey(anchor);
      const existing = draft.overlaysBySessionKey[key];
      const lockedByUser = Boolean(existing?.userPinned) && !isHumanActor(actor);

      let nextFolderId = existing?.folderId ?? null;
      if (!lockedByUser && "folderId" in op) {
        const candidate = typeof op.folderId === "string" ? op.folderId.trim() : "";
        nextFolderId = candidate.length > 0 ? candidate : null;
      }

      const rawTags = op.tags ?? op.topicTags ?? [];
      const proposedNewTags = (op.proposeNewTags ?? []).slice(
        0,
        KNOWLEDGE_GUARDRAILS.maxNewTagProposalsPerCall,
      );
      const replaceTags = isHumanActor(actor) && Boolean(op.replaceTags);
      const combined = [
        ...(!replaceTags && existing ? existing.topicTags : []),
        ...rawTags,
        ...proposedNewTags,
      ];
      const nextTags = ensureResolvedTags(draft, combined, nowMs);

      let nextDigest = existing?.digestSummary ?? null;
      if ("digestSummary" in op) {
        const rawDigest = op.digestSummary;
        nextDigest =
          typeof rawDigest === "string" && rawDigest.trim().length > 0
            ? sanitizeDigestSummary(rawDigest)
            : null;
      }

      let nextPinned = existing?.userPinned ?? false;
      if (typeof op.userPinned === "boolean") {
        if (isHumanActor(actor)) {
          nextPinned = op.userPinned;
        }
      }

      draft.overlaysBySessionKey[key] = {
        anchor: { nodeId: anchor.nodeId, sessionId: anchor.sessionId, entryId: anchor.entryId ?? null },
        folderId: nextFolderId,
        topicTags: nextTags,
        digestSummary: nextDigest,
        userPinned: nextPinned,
        updatedBy: lockedByUser ? (existing?.updatedBy ?? actor) : actor,
        updatedAtMs: nowMs,
      };
      return;
    }

    case "add_session_tags": {
      if (!op.anchor?.sessionId?.trim()) return;
      const key = sourceAnchorSessionKey(op.anchor);
      const existing = draft.overlaysBySessionKey[key];
      const merged = ensureResolvedTags(
        draft,
        [...(existing?.topicTags ?? []), ...(op.tags ?? [])],
        nowMs,
      );
      draft.overlaysBySessionKey[key] = existing
        ? { ...existing, topicTags: merged, updatedAtMs: nowMs }
        : {
            anchor: op.anchor,
            folderId: null,
            topicTags: merged,
            digestSummary: null,
            userPinned: false,
            updatedBy: actor,
            updatedAtMs: nowMs,
          };
      return;
    }

    case "remove_session_tags": {
      if (!op.anchor?.sessionId?.trim()) return;
      const key = sourceAnchorSessionKey(op.anchor);
      const existing = draft.overlaysBySessionKey[key];
      if (!existing) return;
      const toRemove = new Set(
        (op.tags ?? []).map((t) =>
          resolveTagToCanonicalId(t, draft.tagsById, draft.aliasesByNorm),
        ),
      );
      draft.overlaysBySessionKey[key] = {
        ...existing,
        topicTags: existing.topicTags.filter((t) => !toRemove.has(t)),
        updatedAtMs: nowMs,
      };
      return;
    }

    case "upsert_tag": {
      const rawName = op.canonicalName ?? op.name ?? "";
      if (!rawName.trim()) return;
      ensureResolvedTags(draft, [rawName], nowMs);
      return;
    }

    case "merge_tag_alias": {
      const aliasNorm = normalizeTagName(op.aliasNormalized ?? "");
      const canonicalTagId = (op.canonicalTagId ?? "").trim();
      if (!aliasNorm || !canonicalTagId) return;
      const aliasTagId = canonicalTagIdFor(aliasNorm);
      if (aliasTagId === canonicalTagId) return;

      const canonicalTag = draft.tagsById[canonicalTagId];
      if (!canonicalTag) {
        draft.tagsById[canonicalTagId] = {
          id: canonicalTagId,
          canonicalName: normalizeTagName(canonicalTagId),
          usageCount: 0,
          lastUsedAtMs: nowMs,
          status: "active",
        };
      } else if (canonicalTag.status === "pruned") {
        draft.tagsById[canonicalTagId] = { ...canonicalTag, status: "active" };
      }

      draft.aliasesByNorm[aliasNorm] = {
        aliasNormalized: aliasNorm,
        canonicalTagId,
        createdAtMs: nowMs,
        reason: op.reason ?? null,
      };

      const oldTag = draft.tagsById[aliasTagId];
      if (oldTag && oldTag.id !== canonicalTagId) {
        draft.tagsById[aliasTagId] = { ...oldTag, status: "pruned" };
      }

      // Fold references across overlays, folders, and cards transparently
      for (const [key, overlay] of Object.entries(draft.overlaysBySessionKey)) {
        const folded = resolveAndCapTags(
          overlay.topicTags,
          draft.tagsById,
          draft.aliasesByNorm,
        );
        if (!listEquals(folded, overlay.topicTags)) {
          draft.overlaysBySessionKey[key] = { ...overlay, topicTags: folded };
        }
      }
      for (const [fId, folder] of Object.entries(draft.foldersById)) {
        const folded = resolveAndCapTags(
          folder.anchorTags,
          draft.tagsById,
          draft.aliasesByNorm,
          16,
        );
        if (!listEquals(folded, folder.anchorTags)) {
          draft.foldersById[fId] = { ...folder, anchorTags: folded };
        }
      }
      for (const [cId, card] of Object.entries(draft.cardsById)) {
        const folded = resolveAndCapTags(
          card.topicTags,
          draft.tagsById,
          draft.aliasesByNorm,
        );
        if (!listEquals(folded, card.topicTags)) {
          draft.cardsById[cId] = { ...card, topicTags: folded };
        }
      }
      return;
    }

    case "prune_tag": {
      const tagId = (op.tagId ?? op.id ?? "").trim();
      const existing = draft.tagsById[tagId];
      if (!existing || existing.status === "pruned") return;
      draft.tagsById[tagId] = { ...existing, status: "pruned" };
      return;
    }

    case "upsert_card": {
      const incoming = (op.card ?? op) as unknown as Partial<KnowledgeCard>;
      if (
        !incoming.id?.trim() ||
        !incoming.title?.trim() ||
        !Array.isArray(incoming.anchors) ||
        incoming.anchors.length === 0
      ) {
        return;
      }
      const existing = draft.cardsById[incoming.id];
      if (existing && existing.userPinned && !isHumanActor(actor)) {
        draft.cardsById[incoming.id] = {
          ...existing,
          anchors: mergeAnchors(existing.anchors, incoming.anchors),
          topicTags: ensureResolvedTags(
            draft,
            [...existing.topicTags, ...(incoming.topicTags ?? [])],
            nowMs,
          ),
          updatedAtMs: nowMs,
        };
        return;
      }
      draft.cardsById[incoming.id] = {
        id: incoming.id,
        folderId: incoming.folderId ?? existing?.folderId ?? null,
        title: incoming.title,
        summary: incoming.summary ?? existing?.summary ?? "",
        entities: Array.isArray(incoming.entities) ? incoming.entities : (existing?.entities ?? []),
        topicTags: ensureResolvedTags(
          draft,
          [...(existing?.topicTags ?? []), ...(incoming.topicTags ?? [])],
          nowMs,
        ),
        anchors: existing
          ? mergeAnchors(existing.anchors, incoming.anchors)
          : incoming.anchors,
        scope: incoming.scope ?? existing?.scope ?? null,
        userPinned: isHumanActor(actor)
          ? Boolean(incoming.userPinned)
          : (existing?.userPinned ?? false),
        createdAtMs: existing?.createdAtMs ?? incoming.createdAtMs ?? nowMs,
        updatedAtMs: nowMs,
        deletedAtMs: null,
      };
      return;
    }

    case "delete_card": {
      const cardId = (op.cardId ?? op.id ?? "").trim();
      const existing = draft.cardsById[cardId];
      if (!existing || existing.deletedAtMs != null) return;
      if (existing.userPinned && !isHumanActor(actor)) return;
      draft.cardsById[cardId] = { ...existing, deletedAtMs: nowMs, updatedAtMs: nowMs };
      return;
    }

    case "upsert_edge": {
      const incoming = (op.edge ?? op) as unknown as Partial<KnowledgeEdge>;
      if (!incoming.id?.trim() || !incoming.fromId?.trim() || !incoming.toId?.trim()) return;
      draft.edgesById[incoming.id] = {
        id: incoming.id,
        fromId: incoming.fromId,
        toId: incoming.toId,
        kind: incoming.kind ?? "related_to",
        scope: incoming.scope ?? null,
        createdBy: actor,
        createdAtMs: incoming.createdAtMs && incoming.createdAtMs > 0 ? incoming.createdAtMs : nowMs,
        deletedAtMs: null,
      };
      return;
    }

    case "delete_edge": {
      const edgeId = (op.edgeId ?? op.id ?? "").trim();
      const existing = draft.edgesById[edgeId];
      if (!existing || existing.deletedAtMs != null) return;
      draft.edgesById[edgeId] = { ...existing, deletedAtMs: nowMs };
      return;
    }
  }
}

function applyPatchToDraft(draft: MutableKnowledgeDraft, patch: CurationPatch): void {
  const nowMs = patch.createdAtMs > 0 ? patch.createdAtMs : Date.now();
  for (const op of patch.ops) {
    applySingleOp(draft, op, patch.actor, nowMs);
  }
  recomputeTagUsageCounts(draft);
}

export function applyKnowledgeSnapshot(
  state: KnowledgeState,
  snapshot: KnowledgeSnapshot,
  syncedAtMs: number = Date.now(),
): KnowledgeState {
  const foldersById: Record<string, TopicFolder> = {};
  for (const folder of snapshot.folders) {
    foldersById[folder.id] = folder;
  }
  const tagsById: Record<string, TagEntry> = {};
  for (const tag of snapshot.tags) {
    tagsById[tag.id] = tag;
  }
  const aliasesByNorm: Record<string, TagAlias> = {};
  for (const alias of snapshot.aliases) {
    aliasesByNorm[normalizeTagName(alias.aliasNormalized)] = alias;
  }
  const overlaysBySessionKey: Record<string, SessionOverlay> = {};
  for (const overlay of snapshot.overlays) {
    overlaysBySessionKey[sourceAnchorSessionKey(overlay.anchor)] = overlay;
  }
  const cardsById: Record<string, KnowledgeCard> = {};
  for (const card of snapshot.cards ?? []) {
    cardsById[card.id] = card;
  }
  const edgesById: Record<string, KnowledgeEdge> = {};
  for (const edge of snapshot.edges ?? []) {
    edgesById[edge.id] = edge;
  }

  return {
    ...state,
    authorityNodeId: snapshot.authorityNodeId || state.authorityNodeId,
    rev: snapshot.rev,
    hydrated: true,
    syncStatus: "synced",
    lastSyncedAtMs: syncedAtMs,
    lastError: null,
    foldersById,
    tagsById,
    aliasesByNorm,
    overlaysBySessionKey,
    cardsById,
    edgesById,
  };
}

export function applyKnowledgePatches(
  state: KnowledgeState,
  patches: readonly CurationPatch[],
  opts?: { currentRev?: number; syncedAtMs?: number; advanceRev?: boolean },
): KnowledgeState {
  const draft: MutableKnowledgeDraft = {
    foldersById: { ...state.foldersById },
    tagsById: { ...state.tagsById },
    aliasesByNorm: { ...state.aliasesByNorm },
    overlaysBySessionKey: { ...state.overlaysBySessionKey },
    cardsById: { ...state.cardsById },
    edgesById: { ...state.edgesById },
  };

  let nextRev = state.rev;
  const advanceRev = opts?.advanceRev ?? true;

  for (const patch of patches) {
    if (advanceRev && typeof patch.rev === "number" && patch.rev <= nextRev) {
      continue;
    }
    applyPatchToDraft(draft, patch);
    if (advanceRev && typeof patch.rev === "number") {
      nextRev = Math.max(nextRev, patch.rev);
    }
  }

  if (advanceRev && typeof opts?.currentRev === "number") {
    nextRev = Math.max(nextRev, opts.currentRev);
  }

  return {
    ...state,
    ...draft,
    rev: nextRev,
    hydrated: true,
    syncStatus: advanceRev ? "synced" : state.syncStatus,
    lastSyncedAtMs: opts?.syncedAtMs ?? state.lastSyncedAtMs,
    lastError: advanceRev ? null : state.lastError,
  };
}

export function knowledgeReducer(
  state: KnowledgeState,
  action: KnowledgeAction,
): KnowledgeState {
  switch (action.type) {
    case "RESET":
      return createInitialKnowledgeState();
    case "SET_SYNC_STATUS":
      return {
        ...state,
        syncStatus: action.status,
        authorityNodeId:
          action.authorityNodeId !== undefined
            ? action.authorityNodeId
            : state.authorityNodeId,
        lastError: action.error !== undefined ? action.error : state.lastError,
      };
    case "APPLY_SNAPSHOT":
      return applyKnowledgeSnapshot(state, action.snapshot, action.syncedAtMs);
    case "APPLY_PATCHES":
      return applyKnowledgePatches(state, action.patches, {
        currentRev: action.currentRev,
        syncedAtMs: action.syncedAtMs,
        advanceRev: true,
      });
    case "APPLY_OPTIMISTIC_PATCH":
      return applyKnowledgePatches(state, [action.patch], {
        advanceRev: false,
      });
  }
}

// ============================================================================
// Selectors, Filtering, Sorting & Dynamic Time Grouping
// ============================================================================

export function selectPrimaryAuthorityNode(nodes: readonly HubNodeInfo[]): HubNodeInfo | null {
  const onlineNodes = nodes.filter((n) => n.online !== false && n.status !== "offline");
  if (onlineNodes.length === 0) return null;
  // Prefer persistent desktop/host nodes over ephemeral cloud workers.
  const desktopHost = onlineNodes.find(
    (n) => n.kind !== "worker" && n.kind !== "cloud_worker",
  );
  return desktopHost ?? onlineNodes[0] ?? null;
}

export function selectActiveFolders(state: KnowledgeState): TopicFolder[] {
  return Object.values(state.foldersById)
    .filter((f) => f.archivedAtMs == null && f.policy.retention !== "archived")
    .sort((a, b) => {
      if (a.userPinned !== b.userPinned) return a.userPinned ? -1 : 1;
      if (a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder;
      return a.name.localeCompare(b.name);
    });
}

export function selectActiveTags(state: KnowledgeState): TagEntry[] {
  return Object.values(state.tagsById)
    .filter((t) => t.status !== "pruned")
    .sort((a, b) => {
      if (b.usageCount !== a.usageCount) return b.usageCount - a.usageCount;
      if (b.lastUsedAtMs !== a.lastUsedAtMs) return b.lastUsedAtMs - a.lastUsedAtMs;
      return a.canonicalName.localeCompare(b.canonicalName);
    });
}

function parseTimestampMs(iso?: string | null): number {
  if (!iso) return 0;
  const parsed = Date.parse(iso);
  return Number.isFinite(parsed) ? parsed : 0;
}

function friendlySessionTitle(
  header: RemoteSessionHeader | null,
  overlay: SessionOverlay | null,
): string {
  const raw = header?.customTitle?.trim() || header?.title?.trim();
  if (raw) return raw;
  const digest = overlay?.digestSummary?.trim();
  if (digest) {
    return digest.length > 52 ? `${digest.slice(0, 51)}…` : digest;
  }
  return "Untitled session";
}

function friendlyNodeLabel(node: HubNodeInfo | undefined, nodeId: string): string {
  const name = node?.name?.trim();
  if (name) return name;
  // Avoid leaking cryptic raw device IDs when possible.
  const cleaned = nodeId
    .replace(/^dev[_-]/i, "")
    .replace(/^node[_-]/i, "")
    .replace(/[_-]+/g, " ")
    .trim();
  if (!cleaned) return "Device";
  return cleaned.replace(/\b\w/g, (c) => c.toUpperCase());
}

/**
 * Projects live remote node sessions + cross-node overlays into a single
 * Dual-Glanceable session list with zero raw IDs in user-facing labels.
 */
export function buildKnowledgeSessionItems(
  state: KnowledgeState,
  nodes: readonly HubNodeInfo[],
): KnowledgeSessionItem[] {
  const nodeById = new Map<string, HubNodeInfo>();
  const headerByKey = new Map<string, { node: HubNodeInfo; header: RemoteSessionHeader }>();

  for (const node of nodes) {
    nodeById.set(node.nodeId, node);
    for (const sess of node.sessions ?? []) {
      const nodeId = sess.nodeId || node.nodeId;
      const key = sourceAnchorSessionKey({ nodeId, sessionId: sess.id });
      headerByKey.set(key, { node, header: { ...sess, nodeId } });
    }
  }

  const allKeys = new Set<string>([
    ...headerByKey.keys(),
    ...Object.keys(state.overlaysBySessionKey),
  ]);

  const items: KnowledgeSessionItem[] = [];
  for (const key of allKeys) {
    const remoteEntry = headerByKey.get(key) ?? null;
    const overlay = state.overlaysBySessionKey[key] ?? null;

    const nodeId = remoteEntry?.header.nodeId ?? overlay?.anchor.nodeId ?? "";
    const sessionId = remoteEntry?.header.id ?? overlay?.anchor.sessionId ?? "";
    if (!sessionId) continue;

    const node = remoteEntry?.node ?? nodeById.get(nodeId);
    const header = remoteEntry?.header ?? null;

    const folderId = overlay?.folderId ?? null;
    const folder = folderId ? state.foldersById[folderId] : undefined;
    const activeFolder =
      folder && folder.archivedAtMs == null && folder.policy.retention !== "archived"
        ? folder
        : null;

    const headerUpdatedMs = Math.max(
      parseTimestampMs(header?.updatedAt),
      parseTimestampMs(header?.createdAt),
    );
    const updatedAtMs = Math.max(headerUpdatedMs, overlay?.updatedAtMs ?? 0);

    const hasPendingApproval = Boolean(
      header?.hasPendingPermission ||
        header?.hasPendingQuestion ||
        header?.status === "needs_permission" ||
        header?.status === "needsPermission",
    );
    const isLive = header?.status === "running" || header?.status === "connecting";

    items.push({
      sessionKey: key,
      nodeId,
      nodeLabel: friendlyNodeLabel(node, nodeId),
      sessionId,
      title: friendlySessionTitle(header, overlay),
      agentId: header?.agentId,
      status: header?.status,
      hasPendingApproval,
      isLive,
      isOnlineNode: Boolean(node && node.online !== false && node.status !== "offline"),
      folderId: activeFolder ? activeFolder.id : null,
      folderName: activeFolder ? activeFolder.name : null,
      topicTags: overlay?.topicTags ?? [],
      digestSummary: overlay?.digestSummary ?? null,
      userPinned: Boolean(overlay?.userPinned),
      updatedAtMs,
      overlay,
      remoteHeader: header,
    });
  }

  return sortKnowledgeSessions(items);
}

export function sortKnowledgeSessions(
  items: readonly KnowledgeSessionItem[],
): KnowledgeSessionItem[] {
  return [...items].sort((a, b) => {
    if (a.userPinned !== b.userPinned) return a.userPinned ? -1 : 1;
    if (b.updatedAtMs !== a.updatedAtMs) return b.updatedAtMs - a.updatedAtMs;
    return a.title.localeCompare(b.title);
  });
}

export function filterKnowledgeSessions(
  items: readonly KnowledgeSessionItem[],
  state: KnowledgeState,
  filters: KnowledgeFilterOptions,
): KnowledgeSessionItem[] {
  const folderId = filters.folderId ?? null;
  const resolvedTagId = filters.tagOrAlias?.trim()
    ? resolveTagToCanonicalId(filters.tagOrAlias, state.tagsById, state.aliasesByNorm)
    : null;
  const query = (filters.query ?? "").trim().toLowerCase();
  const queryResolvedTag = query
    ? resolveTagToCanonicalId(query, state.tagsById, state.aliasesByNorm)
    : "";

  return items.filter((item) => {
    if (folderId === INBOX_FOLDER_ID) {
      if (item.folderId !== null) return false;
    } else if (folderId) {
      if (item.folderId !== folderId) return false;
    }

    if (resolvedTagId) {
      const itemFoldedTags = item.topicTags.map((t) =>
        resolveTagToCanonicalId(t, state.tagsById, state.aliasesByNorm),
      );
      if (!itemFoldedTags.includes(resolvedTagId)) return false;
    }

    if (query) {
      const tagMatch = item.topicTags.some((t) => {
        const label = getTagDisplayLabel(t, state.tagsById).toLowerCase();
        const canonical = resolveTagToCanonicalId(t, state.tagsById, state.aliasesByNorm);
        return label.includes(query) || (queryResolvedTag !== "" && canonical === queryResolvedTag);
      });
      const textMatch =
        item.title.toLowerCase().includes(query) ||
        (item.digestSummary ?? "").toLowerCase().includes(query) ||
        (item.folderName ?? "").toLowerCase().includes(query) ||
        item.nodeLabel.toLowerCase().includes(query) ||
        (item.agentId ?? "").toLowerCase().includes(query);
      if (!tagMatch && !textMatch) return false;
    }

    return true;
  });
}

const DAY_MS = 86_400_000;

/**
 * Classifies a UTC epoch timestamp (ms) into `today | week | month | earlier`
 * relative to local calendar day boundaries at `nowMs`.
 */
export function classifyTimeBucket(timestampMs: number, nowMs: number = Date.now()): TimeBucketId {
  if (!Number.isFinite(timestampMs) || timestampMs <= 0) {
    return "earlier";
  }
  const nowDate = new Date(nowMs);
  const startOfTodayMs = new Date(
    nowDate.getFullYear(),
    nowDate.getMonth(),
    nowDate.getDate(),
  ).getTime();

  if (timestampMs >= startOfTodayMs) {
    return "today";
  }
  if (timestampMs >= startOfTodayMs - 6 * DAY_MS) {
    return "week";
  }
  if (timestampMs >= startOfTodayMs - 29 * DAY_MS) {
    return "month";
  }
  return "earlier";
}

export function groupSessionsByTimeWindow(
  items: readonly KnowledgeSessionItem[],
  nowMs: number = Date.now(),
): TimeWindowGroup[] {
  const buckets = new Map<TimeBucketId, KnowledgeSessionItem[]>();
  for (const bucketId of TIME_BUCKET_ORDER) {
    buckets.set(bucketId, []);
  }
  for (const item of items) {
    const bucketId = classifyTimeBucket(item.updatedAtMs, nowMs);
    buckets.get(bucketId)!.push(item);
  }
  const groups: TimeWindowGroup[] = [];
  for (const bucketId of TIME_BUCKET_ORDER) {
    const bucketItems = buckets.get(bucketId)!;
    if (bucketItems.length > 0) {
      groups.push({
        bucket: bucketId,
        items: sortKnowledgeSessions(bucketItems),
      });
    }
  }
  return groups;
}

export function groupSessionsByTopicFolder(
  items: readonly KnowledgeSessionItem[],
  state: KnowledgeState,
  opts?: { includeEmptyFolders?: boolean; inboxLabel?: string },
): TopicFolderGroup[] {
  const activeFolders = selectActiveFolders(state);
  const byFolderId = new Map<string, KnowledgeSessionItem[]>();
  for (const folder of activeFolders) {
    byFolderId.set(folder.id, []);
  }
  const inboxItems: KnowledgeSessionItem[] = [];

  for (const item of items) {
    if (item.folderId && byFolderId.has(item.folderId)) {
      byFolderId.get(item.folderId)!.push(item);
    } else {
      inboxItems.push(item);
    }
  }

  const groups: TopicFolderGroup[] = [];
  for (const folder of activeFolders) {
    const folderItems = sortKnowledgeSessions(byFolderId.get(folder.id) ?? []);
    if (folderItems.length > 0 || opts?.includeEmptyFolders !== false) {
      groups.push({
        folder,
        folderId: folder.id,
        name: folder.name,
        isInbox: false,
        items: folderItems,
      });
    }
  }

  if (inboxItems.length > 0 || groups.length === 0) {
    groups.push({
      folder: null,
      folderId: INBOX_FOLDER_ID,
      name: opts?.inboxLabel ?? "Inbox",
      isInbox: true,
      items: sortKnowledgeSessions(inboxItems),
    });
  }

  return groups;
}
