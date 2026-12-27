/**
 * Polyglot Unified Knowledge & Session Taxonomy Protocol v1 (ADR 0016 Stage 1).
 *
 * Strictly aligned with `polyglot-acpd/spec/knowledge-v1.schema.json` and
 * `polyglot_core/lib/src/knowledge/knowledge_engine.dart`.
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

export type CurationOp =
  | UpsertFolderOp
  | ArchiveFolderOp
  | FileSessionOp
  | AddSessionTagsOp
  | RemoveSessionTagsOp
  | UpsertTagOp
  | MergeTagAliasOp
  | PruneTagOp;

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
  generatedAtMs: number;
}

export interface KnowledgeSnapshotResponse {
  ok: boolean;
  snapshot: KnowledgeSnapshot;
}

export interface KnowledgePatchesResponse {
  ok: boolean;
  currentRev: number;
  patches: CurationPatch[];
  requiresSnapshot: boolean;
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

/**
 * Canonical session key matching `SourceAnchor.sessionKey` in `polyglot_core`.
 */
export function sourceAnchorSessionKey(
  anchor: Pick<SourceAnchor, "nodeId" | "sessionId">,
): string {
  return `${anchor.nodeId}::${anchor.sessionId}`;
}
