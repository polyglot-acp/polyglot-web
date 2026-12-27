/**
 * Polyglot Unified Knowledge & Session Taxonomy Protocol v1 (ADR 0016).
 *
 * Strictly aligned with `polyglot-acpd/spec/knowledge-v1.schema.json`.
 */

export const KNOWLEDGE_SCHEMA_VERSION = 1 as const;

export const KNOWLEDGE_GUARDRAILS = {
  maxTagsPerItem: 5,
  maxNewTagProposalsPerCall: 2,
  activeFolderSoftCap: 24,
  maxDigestSummaryChars: 140,
} as const;

export const KNOWLEDGE_MESSAGE_TYPES = [
  "knowledge.snapshot.req",
  "knowledge.snapshot.res",
  "knowledge.patches.req",
  "knowledge.patches.res",
  "knowledge.patch.commit.req",
  "knowledge.patch.commit.res",
  "knowledge.changed",
] as const;

export type KnowledgeMessageType = (typeof KNOWLEDGE_MESSAGE_TYPES)[number];

export type CurationActor = "user" | "agent" | "librarian";

export type FolderScope = "isolated" | "personalMesh";

export type RetentionState = "active" | "parked" | "archived";

export type TagStatus = "active" | "pruned";

export type KnowledgeEdgeKind =
  | "belongs_to_moc"
  | "related_to"
  | "supersedes"
  | "contradicts";

export const CURATION_OP_KINDS = [
  "upsert_folder",
  "archive_folder",
  "file_session",
  "add_session_tags",
  "remove_session_tags",
  "upsert_tag",
  "merge_tag_alias",
  "prune_tag",
  "upsert_card",
  "delete_card",
  "upsert_edge",
  "delete_edge",
] as const;

export type CurationOpKind = (typeof CURATION_OP_KINDS)[number];

export interface SourceAnchor {
  nodeId: string;
  sessionId: string;
  entryId?: string | null;
}

export interface FolderPolicy {
  scope: FolderScope;
  retention: RetentionState;
  autoFile: boolean;
  radarEligible: boolean;
}

export interface TopicFolder {
  id: string;
  name: string;
  icon?: string | null;
  colorToken?: string | null;
  policy: FolderPolicy;
  anchorTags: string[];
  userPinned: boolean;
  sortOrder: number;
  createdAtMs: number;
  updatedAtMs: number;
  archivedAtMs?: number | null;
}

export interface TagEntry {
  id: string;
  canonicalName: string;
  usageCount: number;
  lastUsedAtMs: number;
  status: TagStatus;
}

export interface TagAlias {
  aliasNormalized: string;
  canonicalTagId: string;
  createdAtMs: number;
  reason?: string | null;
}

export interface SessionOverlay {
  anchor: SourceAnchor;
  folderId?: string | null;
  topicTags: string[];
  digestSummary?: string | null;
  userPinned: boolean;
  updatedBy: CurationActor;
  updatedAtMs: number;
}

export interface KnowledgeCard {
  id: string;
  folderId?: string | null;
  title: string;
  summary: string;
  entities: string[];
  topicTags: string[];
  anchors: SourceAnchor[];
  scope?: string | null;
  userPinned: boolean;
  createdAtMs: number;
  updatedAtMs: number;
  deletedAtMs?: number | null;
}

export interface KnowledgeEdge {
  id: string;
  fromId: string;
  toId: string;
  kind: KnowledgeEdgeKind;
  scope?: string | null;
  createdBy: CurationActor;
  createdAtMs: number;
  deletedAtMs?: number | null;
}

export interface UpsertFolderOp {
  op: "upsert_folder";
  id?: string;
  folderId?: string;
  name?: string;
  icon?: string | null;
  colorToken?: string | null;
  policy?: FolderPolicy;
  scope?: FolderScope;
  retention?: RetentionState;
  autoFile?: boolean;
  radarEligible?: boolean;
  anchorTags?: string[];
  userPinned?: boolean;
  sortOrder?: number;
}

export interface ArchiveFolderOp {
  op: "archive_folder";
  id?: string;
  folderId?: string;
}

export interface FileSessionOp {
  op: "file_session";
  anchor?: SourceAnchor;
  sourceNodeId?: string;
  sessionId?: string;
  folderId?: string | null;
  tags?: string[];
  topicTags?: string[];
  proposeNewTags?: string[];
  replaceTags?: boolean;
  digestSummary?: string | null;
  userPinned?: boolean;
}

export interface AddSessionTagsOp {
  op: "add_session_tags";
  anchor: SourceAnchor;
  tags: string[];
}

export interface RemoveSessionTagsOp {
  op: "remove_session_tags";
  anchor: SourceAnchor;
  tags: string[];
}

export interface UpsertTagOp {
  op: "upsert_tag";
  canonicalName?: string;
  name?: string;
}

export interface MergeTagAliasOp {
  op: "merge_tag_alias";
  aliasNormalized: string;
  canonicalTagId: string;
  reason?: string | null;
}

export interface PruneTagOp {
  op: "prune_tag";
  tagId?: string;
  id?: string;
}

export interface UpsertCardOp {
  op: "upsert_card";
  card?: KnowledgeCard;
  [key: string]: unknown;
}

export interface DeleteCardOp {
  op: "delete_card";
  cardId?: string;
  id?: string;
}

export interface UpsertEdgeOp {
  op: "upsert_edge";
  edge?: KnowledgeEdge;
  [key: string]: unknown;
}

export interface DeleteEdgeOp {
  op: "delete_edge";
  edgeId?: string;
  id?: string;
}

export type CurationOp =
  | UpsertFolderOp
  | ArchiveFolderOp
  | FileSessionOp
  | AddSessionTagsOp
  | RemoveSessionTagsOp
  | UpsertTagOp
  | MergeTagAliasOp
  | PruneTagOp
  | UpsertCardOp
  | DeleteCardOp
  | UpsertEdgeOp
  | DeleteEdgeOp;

export interface CurationPatch {
  patchId: string;
  clientOpId: string;
  rev?: number | null;
  baseRev: number;
  expectedRev?: number | null;
  actor: CurationActor;
  deviceId: string;
  ops: CurationOp[];
  reason?: string | null;
  revertsPatchId?: string | null;
  createdAtMs: number;
}

export interface KnowledgeSnapshot {
  schemaVersion: 1;
  rev: number;
  authorityNodeId: string;
  folders: TopicFolder[];
  tags: TagEntry[];
  aliases: TagAlias[];
  overlays: SessionOverlay[];
  cards?: KnowledgeCard[];
  edges?: KnowledgeEdge[];
  generatedAtMs: number;
}

export interface KnowledgeSnapshotRequest {
  nodeId?: string;
  includePruned?: boolean;
  includeArchived?: boolean;
}

export interface KnowledgeSnapshotResponse {
  ok: boolean;
  snapshot: KnowledgeSnapshot;
}

export interface KnowledgePatchesRequest {
  nodeId?: string;
  afterRev: number;
  limit?: number;
}

export interface KnowledgePatchesResponse {
  ok: boolean;
  currentRev: number;
  patches: CurationPatch[];
  requiresSnapshot: boolean;
}

export interface KnowledgePatchCommitRequest {
  nodeId?: string;
  patch: CurationPatch;
}

export interface KnowledgePatchCommitResponse {
  ok: boolean;
  rev: number;
  duplicate: boolean;
  appliedOpCount: number;
  skippedOpCount?: number;
  conflictCode?: string | null;
  error?: string | null;
}

export interface KnowledgeChangedEvent {
  authorityNodeId: string;
  rev: number;
}

export interface KnowledgeWireEnvelopeBase<
  TType extends KnowledgeMessageType,
  TPayload,
> {
  version: 1;
  id: string;
  type: TType;
  timestamp: string;
  nodeId?: string;
  correlationId?: string;
  payload: TPayload;
}

export type KnowledgeSnapshotRequestEnvelope = KnowledgeWireEnvelopeBase<
  "knowledge.snapshot.req",
  KnowledgeSnapshotRequest
>;

export type KnowledgeSnapshotResponseEnvelope = KnowledgeWireEnvelopeBase<
  "knowledge.snapshot.res",
  KnowledgeSnapshotResponse
>;

export type KnowledgePatchesRequestEnvelope = KnowledgeWireEnvelopeBase<
  "knowledge.patches.req",
  KnowledgePatchesRequest
>;

export type KnowledgePatchesResponseEnvelope = KnowledgeWireEnvelopeBase<
  "knowledge.patches.res",
  KnowledgePatchesResponse
>;

export type KnowledgePatchCommitRequestEnvelope = KnowledgeWireEnvelopeBase<
  "knowledge.patch.commit.req",
  KnowledgePatchCommitRequest
>;

export type KnowledgePatchCommitResponseEnvelope = KnowledgeWireEnvelopeBase<
  "knowledge.patch.commit.res",
  KnowledgePatchCommitResponse
>;

export type KnowledgeChangedEnvelope = KnowledgeWireEnvelopeBase<
  "knowledge.changed",
  KnowledgeChangedEvent
>;

export type KnowledgeWireEnvelope =
  | KnowledgeSnapshotRequestEnvelope
  | KnowledgeSnapshotResponseEnvelope
  | KnowledgePatchesRequestEnvelope
  | KnowledgePatchesResponseEnvelope
  | KnowledgePatchCommitRequestEnvelope
  | KnowledgePatchCommitResponseEnvelope
  | KnowledgeChangedEnvelope;

const MESSAGE_TYPE_SET = new Set<string>(KNOWLEDGE_MESSAGE_TYPES);

export function isKnowledgeMessageType(value: unknown): value is KnowledgeMessageType {
  return typeof value === "string" && MESSAGE_TYPE_SET.has(value);
}

/**
 * Canonical session key matching `SourceAnchor.sessionKey` in `polyglot_core`.
 */
export function sourceAnchorSessionKey(anchor: Pick<SourceAnchor, "nodeId" | "sessionId">): string {
  return `${anchor.nodeId}::${anchor.sessionId}`;
}

/**
 * Validates and narrows an unknown parsed JSON object into a typed `KnowledgeWireEnvelope`.
 * Returns `null` when the object does not conform to the v1 envelope header contract.
 */
export function parseKnowledgeWireEnvelope(raw: unknown): KnowledgeWireEnvelope | null {
  if (!raw || typeof raw !== "object") return null;
  const rec = raw as Record<string, unknown>;
  if (rec.version !== KNOWLEDGE_SCHEMA_VERSION) return null;
  if (typeof rec.id !== "string" || rec.id.length === 0) return null;
  if (!isKnowledgeMessageType(rec.type)) return null;
  if (typeof rec.timestamp !== "string" || rec.timestamp.length === 0) return null;
  if (!rec.payload || typeof rec.payload !== "object") return null;

  const payload = rec.payload as Record<string, unknown>;
  switch (rec.type) {
    case "knowledge.snapshot.req":
      return rec as unknown as KnowledgeSnapshotRequestEnvelope;
    case "knowledge.snapshot.res":
      if (typeof payload.ok !== "boolean" || !payload.snapshot || typeof payload.snapshot !== "object") {
        return null;
      }
      return rec as unknown as KnowledgeSnapshotResponseEnvelope;
    case "knowledge.patches.req":
      if (typeof payload.afterRev !== "number" || payload.afterRev < 0) return null;
      return rec as unknown as KnowledgePatchesRequestEnvelope;
    case "knowledge.patches.res":
      if (
        typeof payload.ok !== "boolean" ||
        typeof payload.currentRev !== "number" ||
        typeof payload.requiresSnapshot !== "boolean" ||
        !Array.isArray(payload.patches)
      ) {
        return null;
      }
      return rec as unknown as KnowledgePatchesResponseEnvelope;
    case "knowledge.patch.commit.req":
      if (!payload.patch || typeof payload.patch !== "object") return null;
      return rec as unknown as KnowledgePatchCommitRequestEnvelope;
    case "knowledge.patch.commit.res":
      if (
        typeof payload.ok !== "boolean" ||
        typeof payload.rev !== "number" ||
        typeof payload.duplicate !== "boolean" ||
        typeof payload.appliedOpCount !== "number"
      ) {
        return null;
      }
      return rec as unknown as KnowledgePatchCommitResponseEnvelope;
    case "knowledge.changed":
      if (
        typeof payload.authorityNodeId !== "string" ||
        payload.authorityNodeId.length === 0 ||
        typeof payload.rev !== "number" ||
        payload.rev < 0
      ) {
        return null;
      }
      return rec as unknown as KnowledgeChangedEnvelope;
  }
}
