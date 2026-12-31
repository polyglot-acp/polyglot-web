import type { Dispatch, SetStateAction } from "react";

import type { PolyglotClient } from "../api/client";
import { HubRpcError } from "../api/hubSocket";
import type {
  ApprovalOutcome,
  ConnectionConfig,
  HubNodeInfo,
  RemoteApprovalRequest,
  RemoteFileReadResult,
} from "../api/types";
import type { Locale } from "../i18n/messages";
import {
  buildPreviewImageSrc,
  isPermissionOptionAllow,
  isPreviewableImageFile,
} from "./remoteSessionState";

const UNSUPPORTED_RPC_ERROR_CODES = new Set<string>([
  "unsupported_type",
  "unknown_type",
  "unsupported_in_headless_acpd",
]);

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
