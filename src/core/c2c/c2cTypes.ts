import type { Dispatch, SetStateAction } from "react";

import type { PolyglotClient } from "../api/client";
import { HubRpcError } from "../api/hubSocket";
import type {
  ApprovalOutcome,
  BranchLandedBy,
  ConnectionConfig,
  HubNodeInfo,
  RemoteApprovalRequest,
  RemoteFileReadResult,
  TranscriptEntry,
} from "../api/types";
import type { Locale } from "../i18n/messages";
import {
  buildImageCacheScopeKey,
  buildPathImageCacheKey,
} from "./remoteBlobImageCache";
import {
  buildPreviewImageSrc,
  isPermissionOptionAllow,
  isPreviewableImageFile,
} from "./remoteSessionState";

export const MAX_REMOTE_ASSET_CACHE = 64;

const UNSUPPORTED_RPC_ERROR_CODES = new Set<string>([
  "unsupported_type",
  "unknown_type",
  "unsupported_in_headless_acpd",
]);

export interface CreateRemoteSessionFormInput {
  projectId?: string;
  workspacePath?: string;
  agentId?: string;
  title?: string;
}

export interface InlineImageResult {
  exists: boolean;
  src: string | null;
  resolvedPath?: string;
  byteSize?: number | null;
  mimeType?: string | null;
  error?: string | null;
}

export interface RemoteImageResolver {
  getCached?: (path: string) => InlineImageResult | undefined;
  load: (path: string) => Promise<InlineImageResult | null>;
}

export interface RemoteFilePreviewRequest {
  nodeId: string;
  path: string;
  line?: number;
  workspacePath?: string;
}

export interface UseC2CRemoteOptions {
  client: PolyglotClient | null;
  connection: ConnectionConfig | null;
  nodes: HubNodeInfo[];
  setNodes: Dispatch<SetStateAction<HubNodeInfo[]>>;
  deviceName?: string;
  locale: Locale;
  onError: (message: string | null) => void;
  onRemoteSelected: () => void;
}

export interface CredentialScopeState {
  hubUrl: string;
  token: string;
  demoMode: boolean;
  epoch: number;
  scopeKey: string;
}

export interface PendingSentImage {
  displayName: string;
  src: string;
  byteSize?: number;
  createdAt: number;
}

export interface RemoteShellInfo {
  platform?: string;
  shellName?: string;
}

export interface DemoResetUndoRecord {
  previousEpoch: number;
  nextEpoch: number;
  detachedEntryIds: string[];
  detachedBranchIds: string[];
  unlandedBranches: Array<{
    branchId: string;
    summaryEntryId: string | null;
    mergeGroupId: string | null;
    landedBy?: BranchLandedBy;
  }>;
}

/**
 * Returns true only when `landBranchesBatch` failed with a structured Hub/node
 * unsupported-RPC error code, preventing transient or entity-missing errors
 * (e.g. `Session not found` / `Branch not found`) from triggering side-effect
 * replay via sequential `landBranch`.
 */
export function isUnsupportedBatchLandError(err: unknown): boolean {
  if (!(err instanceof HubRpcError)) return false;
  return UNSUPPORTED_RPC_ERROR_CODES.has(err.code.trim().toLowerCase());
}

/**
 * Resolves demo approval decision strictly from the selected `PermissionOption`
 * structured `kind` rather than guessing from opaque `optionId` strings.
 */
export function isPermissionOutcomeApproved(
  approval: RemoteApprovalRequest,
  outcome: ApprovalOutcome,
): boolean {
  if (outcome.kind !== "permission_selected") return false;
  const selectedOption = approval.permission?.options?.find(
    (opt) => opt.optionId === outcome.optionId,
  );
  return isPermissionOptionAllow(selectedOption?.kind);
}

export function remoteAssetCacheKey(
  scopeKey: string,
  nodeId: string,
  path: string,
  workspacePath?: string,
): string {
  return buildPathImageCacheKey(scopeKey, nodeId, path, workspacePath);
}

export function nextCredentialScope(
  prev: CredentialScopeState | null,
  connection: ConnectionConfig | null,
): CredentialScopeState {
  const hubUrl = connection?.hubUrl ?? "";
  const token = connection?.token ?? "";
  const demoMode = Boolean(connection?.demoMode);
  if (
    prev &&
    prev.hubUrl === hubUrl &&
    prev.token === token &&
    prev.demoMode === demoMode
  ) {
    return prev;
  }
  const epoch = prev ? prev.epoch + 1 : 1;
  return {
    hubUrl,
    token,
    demoMode,
    epoch,
    scopeKey: buildImageCacheScopeKey(hubUrl, epoch, demoMode),
  };
}

export function detailControllerKey(
  nodeId: string,
  sessionId: string,
  entryId: string,
  traceEntryId?: string | null,
): string {
  return `${nodeId}::${sessionId}::${entryId}::${traceEntryId ?? ""}`;
}

export function extractEntryDetailTag(
  entries: readonly TranscriptEntry[],
  entryId: string,
  traceEntryId: string | null,
): string | null {
  for (const entry of entries) {
    if (entry.id !== entryId) continue;
    if (traceEntryId) {
      if (entry.type === "assistant_message" && entry.landedTrace) {
        const nested = entry.landedTrace.find((t) => t.id === traceEntryId);
        return nested?.detailTag ?? null;
      }
      return null;
    }
    if (
      entry.type === "thought" ||
      entry.type === "tool_call" ||
      entry.type === "local_shell"
    ) {
      return entry.detailTag ?? null;
    }
    return null;
  }
  return null;
}

export function toInlineImageResult(
  file: RemoteFileReadResult,
): InlineImageResult {
  const src = isPreviewableImageFile(file) ? buildPreviewImageSrc(file) : null;
  return {
    exists: Boolean(file.exists && src),
    src,
    resolvedPath: file.resolvedPath,
    byteSize: file.byteSize ?? null,
    mimeType: file.mimeType ?? null,
    error: file.error ?? null,
  };
}
