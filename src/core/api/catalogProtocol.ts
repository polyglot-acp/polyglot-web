/**
 * Strict ADR 0007 Catalog/Detail/Approval wire validators (zero legacy fallback).
 *
 * Lives under `core/api/` so `HubSocket` validates inbound wire frames once at
 * the transport ingress boundary without importing upward from `core/c2c/`.
 */

import type {
  CatalogPageCursor,
  DeltaOp,
  DetailKind,
  DetailPageCursor,
  DetailPageItem,
  DetailPartSummary,
  DiffTextSlice,
  RemoteApprovalRequest,
  RemoteEntriesPageResult,
  RemoteSessionSnapshot,
  SessionDeltaPayload,
  SessionEntryDetailResult,
  TextByteSlice,
  ToolFileChangeSummary,
  TranscriptEntry,
} from "./types";

const utf8Encoder = new TextEncoder();

export function utf8ByteLength(text: string): number {
  return utf8Encoder.encode(text).length;
}

export class CatalogProtocolError extends Error {
  readonly code = "invalid_payload";

  constructor(message: string) {
    super(message);
    this.name = "CatalogProtocolError";
  }
}

const VALID_DETAIL_KINDS = new Set<DetailKind>([
  "tool_input",
  "tool_output",
  "diff",
  "terminal",
  "thought",
  "shell_stdout",
  "shell_stderr",
  "image",
]);

const VALID_TOOL_CALL_KINDS = new Set([
  "read",
  "edit",
  "delete",
  "move",
  "search",
  "execute",
  "think",
  "fetch",
  "switch_mode",
  "other",
]);

const FORBIDDEN_SNAPSHOT_FIELDS = [
  "consolidatedDiffs",
  "pendingApproval",
  "pendingApprovals",
  "oldestSeq",
] as const;

const FORBIDDEN_TOOL_CALL_FIELDS = [
  "rawInput",
  "rawOutput",
  "content",
  "locations",
  "diffFiles",
  "output",
  "terminalOutputDelta",
] as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function assertInteger(value: unknown, label: string, min = 0): number {
  if (
    typeof value !== "number" ||
    !Number.isInteger(value) ||
    value < min
  ) {
    throw new CatalogProtocolError(
      `Expected integer >= ${min} for ${label}, got ${String(value)}`,
    );
  }
  return value;
}

function assertNonEmptyString(value: unknown, label: string): string {
  if (typeof value !== "string" || value.length === 0) {
    throw new CatalogProtocolError(`Expected non-empty string for ${label}`);
  }
  return value;
}

function assertString(value: unknown, label: string): string {
  if (typeof value !== "string") {
    throw new CatalogProtocolError(`Expected string for ${label}`);
  }
  return value;
}

function assertBoolean(value: unknown, label: string): boolean {
  if (typeof value !== "boolean") {
    throw new CatalogProtocolError(`Expected boolean for ${label}`);
  }
  return value;
}

function assertNoForbiddenFields(
  obj: Record<string, unknown>,
  fields: readonly string[],
  context: string,
): void {
  for (const field of fields) {
    if (field in obj && obj[field] !== undefined) {
      throw new CatalogProtocolError(
        `Forbidden legacy wire field "${field}" in ${context}`,
      );
    }
  }
}

export function validateTextByteSlice(
  raw: unknown,
  label: string,
): TextByteSlice {
  if (!isRecord(raw)) {
    throw new CatalogProtocolError(`Expected TextByteSlice object for ${label}`);
  }
  const offsetBytes = assertInteger(raw.offsetBytes, `${label}.offsetBytes`, 0);
  const lengthBytes = assertInteger(raw.lengthBytes, `${label}.lengthBytes`, 0);
  const totalBytes = assertInteger(raw.totalBytes, `${label}.totalBytes`, 0);
  const isComplete = assertBoolean(raw.isComplete, `${label}.isComplete`);
  return { offsetBytes, lengthBytes, totalBytes, isComplete };
}

export function validateDiffTextSlice(
  raw: unknown,
  label: string,
): DiffTextSlice {
  if (!isRecord(raw)) {
    throw new CatalogProtocolError(`Expected DiffTextSlice object for ${label}`);
  }
  if (raw.section !== "old" && raw.section !== "new") {
    throw new CatalogProtocolError(
      `Invalid DiffTextSlice.section in ${label}: ${String(raw.section)}`,
    );
  }
  return {
    section: raw.section,
    offsetBytes: assertInteger(raw.offsetBytes, `${label}.offsetBytes`, 0),
    lengthBytes: assertInteger(raw.lengthBytes, `${label}.lengthBytes`, 0),
    totalOldBytes: assertInteger(raw.totalOldBytes, `${label}.totalOldBytes`, 0),
    totalNewBytes: assertInteger(raw.totalNewBytes, `${label}.totalNewBytes`, 0),
    isComplete: assertBoolean(raw.isComplete, `${label}.isComplete`),
  };
}

export function validateCatalogPageCursor(
  raw: unknown,
  label: string,
): CatalogPageCursor | null {
  if (raw === null) return null;
  if (!isRecord(raw)) {
    throw new CatalogProtocolError(
      `Expected CatalogPageCursor or null for ${label}`,
    );
  }
  const entrySeq = assertInteger(raw.entrySeq, `${label}.entrySeq`, 0);
  const textEndByte =
    raw.textEndByte === null
      ? null
      : assertInteger(raw.textEndByte, `${label}.textEndByte`, 0);
  return { entrySeq, textEndByte };
}

export function validateDetailPageCursor(
  raw: unknown,
  label: string,
): DetailPageCursor | null {
  if (raw === null) return null;
  if (!isRecord(raw)) {
    throw new CatalogProtocolError(
      `Expected DetailPageCursor or null for ${label}`,
    );
  }
  return {
    partIndex: assertInteger(raw.partIndex, `${label}.partIndex`, 0),
    partGeneration: assertNonEmptyString(
      raw.partGeneration,
      `${label}.partGeneration`,
    ),
    byteOffset: assertInteger(raw.byteOffset, `${label}.byteOffset`, 0),
  };
}

function validateDetailSummaries(
  raw: unknown,
  label: string,
): DetailPartSummary[] {
  if (!Array.isArray(raw)) {
    throw new CatalogProtocolError(`Expected details array for ${label}`);
  }
  return raw.map((item, idx) => {
    if (!isRecord(item)) {
      throw new CatalogProtocolError(`Invalid DetailPartSummary at ${label}[${idx}]`);
    }
    if (
      typeof item.kind !== "string" ||
      !VALID_DETAIL_KINDS.has(item.kind as DetailKind)
    ) {
      throw new CatalogProtocolError(
        `Invalid DetailKind at ${label}[${idx}]: ${String(item.kind)}`,
      );
    }
    return {
      kind: item.kind as DetailKind,
      byteSize: assertInteger(item.byteSize, `${label}[${idx}].byteSize`, 0),
      count: assertInteger(item.count, `${label}[${idx}].count`, 0),
    };
  });
}

function validateChangedFiles(
  raw: unknown,
  label: string,
): ToolFileChangeSummary[] {
  if (!Array.isArray(raw)) {
    throw new CatalogProtocolError(`Expected changedFiles array for ${label}`);
  }
  return raw.map((item, idx) => {
    if (!isRecord(item)) {
      throw new CatalogProtocolError(
        `Invalid ToolFileChangeSummary at ${label}[${idx}]`,
      );
    }
    return {
      path: assertString(item.path, `${label}[${idx}].path`),
      addedLines: assertInteger(item.addedLines, `${label}[${idx}].addedLines`, 0),
      removedLines: assertInteger(
        item.removedLines,
        `${label}[${idx}].removedLines`,
        0,
      ),
      isDeleted: assertBoolean(item.isDeleted, `${label}[${idx}].isDeleted`),
    };
  });
}

const VALID_SUBAGENT_STATUSES = new Set([
  "running",
  "idle",
  "completed",
  "failed",
  "cancelled",
]);

function validateSubagentRecords(raw: unknown, label: string): void {
  if (!Array.isArray(raw)) {
    throw new CatalogProtocolError(`Expected subagents array for ${label}`);
  }
  raw.forEach((item, idx) => {
    if (!isRecord(item)) {
      throw new CatalogProtocolError(`Invalid SubagentRecord at ${label}[${idx}]`);
    }
    assertNonEmptyString(item.id, `${label}[${idx}].id`);
    if (
      item.status !== undefined &&
      item.status !== null &&
      (typeof item.status !== "string" || !VALID_SUBAGENT_STATUSES.has(item.status))
    ) {
      throw new CatalogProtocolError(
        `Invalid SubagentStatus "${String(item.status)}" at ${label}[${idx}].status`,
      );
    }
    if (item.entryCount !== undefined) {
      assertInteger(item.entryCount, `${label}[${idx}].entryCount`, 0);
    }
  });
}

function validateAttachmentsNoBase64(raw: unknown, label: string): void {
  if (raw === undefined || raw === null) return;
  if (!Array.isArray(raw)) {
    throw new CatalogProtocolError(`Expected attachments array in ${label}`);
  }
  for (let i = 0; i < raw.length; i += 1) {
    const att = raw[i];
    if (isRecord(att) && "bytesBase64" in att && att.bytesBase64 !== undefined) {
      throw new CatalogProtocolError(
        `Forbidden legacy wire field "bytesBase64" in ${label}[${i}]`,
      );
    }
  }
}

export function validateCatalogEntry(
  raw: unknown,
  label = "entry",
): TranscriptEntry {
  if (!isRecord(raw)) {
    throw new CatalogProtocolError(`Expected CatalogEntry object for ${label}`);
  }
  const type = assertNonEmptyString(raw.type, `${label}.type`);
  assertNonEmptyString(raw.id, `${label}.id`);
  assertInteger(raw.seq, `${label}.seq`, 0);
  assertString(raw.timestamp, `${label}.timestamp`);

  switch (type) {
    case "user_prompt": {
      assertString(raw.text, `${label}.text`);
      validateTextByteSlice(raw.textSlice, `${label}.textSlice`);
      validateAttachmentsNoBase64(raw.attachments, `${label}.attachments`);
      return raw as unknown as TranscriptEntry;
    }
    case "assistant_message": {
      assertString(raw.text, `${label}.text`);
      validateTextByteSlice(raw.textSlice, `${label}.textSlice`);
      assertBoolean(raw.isStreaming, `${label}.isStreaming`);
      if (raw.landedTrace !== undefined) {
        if (!Array.isArray(raw.landedTrace)) {
          throw new CatalogProtocolError(
            `Expected landedTrace array in ${label}`,
          );
        }
        raw.landedTrace.forEach((trace, idx) => {
          const validated = validateCatalogEntry(
            trace,
            `${label}.landedTrace[${idx}]`,
          );
          if (validated.type !== "thought" && validated.type !== "tool_call") {
            throw new CatalogProtocolError(
              `Invalid landedTrace entry type "${validated.type}" in ${label}`,
            );
          }
        });
      }
      return raw as unknown as TranscriptEntry;
    }
    case "thought": {
      assertNoForbiddenFields(raw, ["text"], `${label}(thought)`);
      assertString(raw.startedAt, `${label}.startedAt`);
      if (raw.completedAt !== null && typeof raw.completedAt !== "string") {
        throw new CatalogProtocolError(
          `Expected string or null for ${label}.completedAt`,
        );
      }
      if (raw.durationMs !== null) {
        assertInteger(raw.durationMs, `${label}.durationMs`, 0);
      }
      validateDetailSummaries(raw.details, `${label}.details`);
      assertNonEmptyString(raw.detailTag, `${label}.detailTag`);
      return raw as unknown as TranscriptEntry;
    }
    case "tool_call": {
      assertNoForbiddenFields(
        raw,
        FORBIDDEN_TOOL_CALL_FIELDS,
        `${label}(tool_call)`,
      );
      assertNonEmptyString(raw.toolCallId, `${label}.toolCallId`);
      assertString(raw.title, `${label}.title`);
      if (typeof raw.kind !== "string" || !VALID_TOOL_CALL_KINDS.has(raw.kind)) {
        throw new CatalogProtocolError(
          `Invalid ToolCallKind "${String(raw.kind)}" in ${label}`,
        );
      }
      assertNonEmptyString(raw.status, `${label}.status`);
      if (raw.durationMs !== null) {
        assertInteger(raw.durationMs, `${label}.durationMs`, 0);
      }
      validateChangedFiles(raw.changedFiles, `${label}.changedFiles`);
      validateDetailSummaries(raw.details, `${label}.details`);
      assertNonEmptyString(raw.detailTag, `${label}.detailTag`);
      return raw as unknown as TranscriptEntry;
    }
    case "local_shell": {
      assertNoForbiddenFields(raw, ["stdout", "stderr"], `${label}(local_shell)`);
      assertString(raw.command, `${label}.command`);
      assertString(raw.workingDirectory, `${label}.workingDirectory`);
      if (raw.exitCode !== null && typeof raw.exitCode !== "number") {
        throw new CatalogProtocolError(
          `Expected number or null for ${label}.exitCode`,
        );
      }
      assertBoolean(raw.isRunning, `${label}.isRunning`);
      if (raw.durationMs !== null) {
        assertInteger(raw.durationMs, `${label}.durationMs`, 0);
      }
      assertBoolean(raw.sharedWithAgent, `${label}.sharedWithAgent`);
      assertBoolean(raw.contextDelivered, `${label}.contextDelivered`);
      validateDetailSummaries(raw.details, `${label}.details`);
      assertNonEmptyString(raw.detailTag, `${label}.detailTag`);
      return raw as unknown as TranscriptEntry;
    }
    case "provider_handoff": {
      assertString(raw.fromAgentId, `${label}.fromAgentId`);
      assertString(raw.toAgentId, `${label}.toAgentId`);
      assertString(raw.toAgentName, `${label}.toAgentName`);
      return raw as unknown as TranscriptEntry;
    }
    case "compaction": {
      assertNonEmptyString(raw.status, `${label}.status`);
      if (raw.summarySlice !== undefined && raw.summarySlice !== null) {
        validateTextByteSlice(raw.summarySlice, `${label}.summarySlice`);
      }
      return raw as unknown as TranscriptEntry;
    }
    case "child_completion": {
      assertNonEmptyString(raw.childSessionId, `${label}.childSessionId`);
      assertNonEmptyString(raw.sourceNodeId, `${label}.sourceNodeId`);
      assertNonEmptyString(raw.status, `${label}.status`);
      if (raw.summarySlice !== undefined && raw.summarySlice !== null) {
        validateTextByteSlice(raw.summarySlice, `${label}.summarySlice`);
      }
      return raw as unknown as TranscriptEntry;
    }
    default:
      throw new CatalogProtocolError(
        `Unknown CatalogEntry type "${type}" in ${label}`,
      );
  }
}

export function validateCatalogSnapshot(raw: unknown): RemoteSessionSnapshot {
  if (!isRecord(raw)) {
    throw new CatalogProtocolError("SessionSnapshot must be an object");
  }
  assertNoForbiddenFields(raw, FORBIDDEN_SNAPSHOT_FIELDS, "session.snapshot");
  if (!isRecord(raw.header)) {
    throw new CatalogProtocolError("session.snapshot missing required header");
  }
  assertInteger(raw.seq, "session.snapshot.seq", 0);
  if (!Array.isArray(raw.entries)) {
    throw new CatalogProtocolError("session.snapshot missing required entries");
  }
  assertInteger(raw.totalEntryCount, "session.snapshot.totalEntryCount", 0);
  assertBoolean(raw.hasMoreBefore, "session.snapshot.hasMoreBefore");
  validateCatalogPageCursor(
    raw.nextBeforeCursor,
    "session.snapshot.nextBeforeCursor",
  );
  if (
    !Array.isArray(raw.pendingApprovalIds) ||
    !raw.pendingApprovalIds.every((id) => typeof id === "string")
  ) {
    throw new CatalogProtocolError(
      "session.snapshot missing required pendingApprovalIds string[]",
    );
  }
  raw.entries.forEach((entry, idx) =>
    validateCatalogEntry(entry, `session.snapshot.entries[${idx}]`),
  );
  if (Array.isArray(raw.queuedPrompts)) {
    raw.queuedPrompts.forEach((q, idx) => {
      if (isRecord(q)) {
        validateAttachmentsNoBase64(
          q.attachments,
          `session.snapshot.queuedPrompts[${idx}].attachments`,
        );
      }
    });
  }
  if (Array.isArray(raw.steerBuffer)) {
    raw.steerBuffer.forEach((q, idx) => {
      if (isRecord(q)) {
        validateAttachmentsNoBase64(
          q.attachments,
          `session.snapshot.steerBuffer[${idx}].attachments`,
        );
      }
    });
  }
  if (raw.subagents !== undefined) {
    validateSubagentRecords(raw.subagents, "session.snapshot.subagents");
  }
  return raw as unknown as RemoteSessionSnapshot;
}

export function validateCatalogEntriesPage(
  raw: unknown,
): RemoteEntriesPageResult {
  if (!isRecord(raw)) {
    throw new CatalogProtocolError("SessionEntriesPageResult must be an object");
  }
  assertNoForbiddenFields(raw, ["oldestSeq"], "session.entries.page.result");
  assertNonEmptyString(raw.sessionId, "session.entries.page.result.sessionId");
  if (!Array.isArray(raw.entries)) {
    throw new CatalogProtocolError(
      "session.entries.page.result missing entries array",
    );
  }
  assertInteger(
    raw.totalEntryCount,
    "session.entries.page.result.totalEntryCount",
    0,
  );
  assertBoolean(
    raw.hasMoreBefore,
    "session.entries.page.result.hasMoreBefore",
  );
  validateCatalogPageCursor(
    raw.nextBeforeCursor,
    "session.entries.page.result.nextBeforeCursor",
  );
  raw.entries.forEach((entry, idx) =>
    validateCatalogEntry(entry, `session.entries.page.result.entries[${idx}]`),
  );
  return raw as unknown as RemoteEntriesPageResult;
}

export function validateCatalogDelta(raw: unknown): SessionDeltaPayload {
  if (!isRecord(raw)) {
    throw new CatalogProtocolError("SessionDelta must be an object");
  }
  assertNonEmptyString(raw.sessionId, "session.delta.sessionId");
  assertInteger(raw.seq, "session.delta.seq", 0);
  if (!Array.isArray(raw.ops)) {
    throw new CatalogProtocolError("session.delta missing ops array");
  }
  raw.ops.forEach((opRaw, idx) => {
    validateCatalogDeltaOp(opRaw, `session.delta.ops[${idx}]`);
  });
  return raw as unknown as SessionDeltaPayload;
}

function validateCatalogDeltaOp(raw: unknown, label: string): DeltaOp {
  if (!isRecord(raw)) {
    throw new CatalogProtocolError(`Expected DeltaOp object for ${label}`);
  }
  const op = assertNonEmptyString(raw.op, `${label}.op`);
  switch (op) {
    case "entry_append":
      validateCatalogEntry(raw.entry, `${label}.entry`);
      break;
    case "entry_update":
      assertNonEmptyString(raw.entryId, `${label}.entryId`);
      validateCatalogEntry(raw.entry, `${label}.entry`);
      break;
    case "text_append":
      assertNonEmptyString(raw.entryId, `${label}.entryId`);
      if (raw.field !== "text") {
        throw new CatalogProtocolError(
          `Forbidden text_append field "${String(raw.field)}" in ${label}; only "text" is allowed`,
        );
      }
      assertString(raw.delta, `${label}.delta`);
      break;
    case "tool_call_patch":
      assertNoForbiddenFields(raw, FORBIDDEN_TOOL_CALL_FIELDS, label);
      assertNonEmptyString(raw.entryId, `${label}.entryId`);
      assertNonEmptyString(raw.toolCallId, `${label}.toolCallId`);
      assertNonEmptyString(raw.detailTag, `${label}.detailTag`);
      if (raw.changedFiles !== undefined) {
        validateChangedFiles(raw.changedFiles, `${label}.changedFiles`);
      }
      if (raw.details !== undefined) {
        validateDetailSummaries(raw.details, `${label}.details`);
      }
      break;
    case "thought_patch":
      assertNoForbiddenFields(raw, ["text"], label);
      assertNonEmptyString(raw.entryId, `${label}.entryId`);
      validateDetailSummaries(raw.details, `${label}.details`);
      assertNonEmptyString(raw.detailTag, `${label}.detailTag`);
      break;
    case "local_shell_patch":
      assertNoForbiddenFields(raw, ["stdout", "stderr"], label);
      assertNonEmptyString(raw.entryId, `${label}.entryId`);
      validateDetailSummaries(raw.details, `${label}.details`);
      assertNonEmptyString(raw.detailTag, `${label}.detailTag`);
      break;
    case "queue_replace":
      if (Array.isArray(raw.queuedPrompts)) {
        raw.queuedPrompts.forEach((q, idx) => {
          if (isRecord(q)) {
            validateAttachmentsNoBase64(
              q.attachments,
              `${label}.queuedPrompts[${idx}].attachments`,
            );
          }
        });
      }
      break;
    case "steer_state_update":
      if (Array.isArray(raw.bufferedPrompts)) {
        raw.bufferedPrompts.forEach((q, idx) => {
          if (isRecord(q)) {
            validateAttachmentsNoBase64(
              q.attachments,
              `${label}.bufferedPrompts[${idx}].attachments`,
            );
          }
        });
      }
      break;
    case "subagents_replace":
      validateSubagentRecords(raw.subagents, `${label}.subagents`);
      break;
    default:
      break;
  }
  return raw as unknown as DeltaOp;
}

export function validateDetailPageItem(
  raw: unknown,
  label = "item",
): DetailPageItem {
  if (!isRecord(raw)) {
    throw new CatalogProtocolError(`Expected DetailPageItem object for ${label}`);
  }
  const kind = assertNonEmptyString(raw.kind, `${label}.kind`) as DetailKind;
  if (!VALID_DETAIL_KINDS.has(kind)) {
    throw new CatalogProtocolError(`Unknown DetailPageItem kind "${kind}"`);
  }
  assertInteger(raw.partIndex, `${label}.partIndex`, 0);
  assertNonEmptyString(raw.partGeneration, `${label}.partGeneration`);
  assertBoolean(raw.replaced, `${label}.replaced`);

  switch (kind) {
    case "tool_input":
      assertString(raw.data, `${label}.data`);
      validateTextByteSlice(raw.slice, `${label}.slice`);
      break;
    case "tool_output":
      assertString(raw.data, `${label}.data`);
      validateTextByteSlice(raw.slice, `${label}.slice`);
      break;
    case "diff":
      assertString(raw.path, `${label}.path`);
      assertBoolean(raw.isDeleted, `${label}.isDeleted`);
      assertInteger(raw.addedLines, `${label}.addedLines`, 0);
      assertInteger(raw.removedLines, `${label}.removedLines`, 0);
      if (raw.oldText !== null && typeof raw.oldText !== "string") {
        throw new CatalogProtocolError(`Invalid oldText in ${label}`);
      }
      assertString(raw.newText, `${label}.newText`);
      validateDiffTextSlice(raw.slice, `${label}.slice`);
      break;
    case "terminal":
      assertString(raw.terminalId, `${label}.terminalId`);
      assertString(raw.output, `${label}.output`);
      validateTextByteSlice(raw.slice, `${label}.slice`);
      break;
    case "thought":
      assertString(raw.text, `${label}.text`);
      validateTextByteSlice(raw.slice, `${label}.slice`);
      break;
    case "shell_stdout":
    case "shell_stderr":
      assertString(raw.data, `${label}.data`);
      validateTextByteSlice(raw.slice, `${label}.slice`);
      break;
    case "image":
      assertNoForbiddenFields(raw, ["data", "bytesBase64"], label);
      assertNonEmptyString(raw.assetId, `${label}.assetId`);
      assertNonEmptyString(raw.mimeType, `${label}.mimeType`);
      assertInteger(raw.byteSize, `${label}.byteSize`, 0);
      if (!isRecord(raw.source) || raw.source.kind !== "entry_asset") {
        throw new CatalogProtocolError(
          `Expected entry_asset source on image item in ${label}`,
        );
      }
      assertNonEmptyString(raw.source.sessionId, `${label}.source.sessionId`);
      assertNonEmptyString(raw.source.entryId, `${label}.source.entryId`);
      assertNonEmptyString(raw.source.assetId, `${label}.source.assetId`);
      break;
  }
  return raw as unknown as DetailPageItem;
}

export function validateDetailResult(raw: unknown): SessionEntryDetailResult {
  if (!isRecord(raw)) {
    throw new CatalogProtocolError("SessionEntryDetailResult must be an object");
  }
  assertNonEmptyString(raw.sessionId, "detail.result.sessionId");
  if (!isRecord(raw.target)) {
    throw new CatalogProtocolError("detail.result missing target");
  }
  if (raw.target.kind === "entry") {
    assertNonEmptyString(raw.target.entryId, "detail.result.target.entryId");
  } else if (raw.target.kind === "approval") {
    assertNonEmptyString(
      raw.target.approvalId,
      "detail.result.target.approvalId",
    );
  } else {
    throw new CatalogProtocolError(
      `Invalid detail.result.target.kind: ${String(raw.target.kind)}`,
    );
  }
  assertNonEmptyString(raw.detailTag, "detail.result.detailTag");
  assertBoolean(raw.notModified, "detail.result.notModified");
  assertBoolean(raw.resetToStart, "detail.result.resetToStart");
  if (!Array.isArray(raw.items)) {
    throw new CatalogProtocolError("detail.result missing items array");
  }
  raw.items.forEach((item, idx) =>
    validateDetailPageItem(item, `detail.result.items[${idx}]`),
  );
  assertBoolean(raw.hasMore, "detail.result.hasMore");
  validateDetailPageCursor(raw.nextCursor, "detail.result.nextCursor");
  return raw as unknown as SessionEntryDetailResult;
}

export function validateApprovalRequested(
  raw: unknown,
): RemoteApprovalRequest {
  if (!isRecord(raw)) {
    throw new CatalogProtocolError("ApprovalRequestedEvent must be an object");
  }
  assertNonEmptyString(raw.approvalId, "approval.requested.approvalId");
  assertNonEmptyString(raw.sessionId, "approval.requested.sessionId");
  const kind = assertNonEmptyString(raw.kind, "approval.requested.kind");
  assertNonEmptyString(raw.receivedAt, "approval.requested.receivedAt");

  if (kind === "permission") {
    if (!isRecord(raw.permission)) {
      throw new CatalogProtocolError(
        "approval.requested(permission) missing permission payload",
      );
    }
    assertNoForbiddenFields(
      raw.permission,
      ["toolCall"],
      "approval.requested.permission",
    );
    if (!Array.isArray(raw.permission.options)) {
      throw new CatalogProtocolError(
        "approval.requested.permission missing options",
      );
    }
    validateChangedFiles(
      raw.permission.changedFiles,
      "approval.requested.permission.changedFiles",
    );
    validateDetailSummaries(
      raw.permission.details,
      "approval.requested.permission.details",
    );
    if (!Array.isArray(raw.permission.inlineDetail)) {
      throw new CatalogProtocolError(
        "approval.requested.permission missing inlineDetail array",
      );
    }
    raw.permission.inlineDetail.forEach((item, idx) =>
      validateDetailPageItem(
        item,
        `approval.requested.permission.inlineDetail[${idx}]`,
      ),
    );
    assertBoolean(
      raw.permission.hasMoreDetail,
      "approval.requested.permission.hasMoreDetail",
    );
    validateDetailPageCursor(
      raw.permission.nextDetailCursor,
      "approval.requested.permission.nextDetailCursor",
    );
    assertInteger(
      raw.permission.totalDetailBytes,
      "approval.requested.permission.totalDetailBytes",
      0,
    );
  } else if (kind === "cross_session_dispatch") {
    if (!isRecord(raw.crossSessionDispatch)) {
      throw new CatalogProtocolError(
        "approval.requested(cross_session_dispatch) missing payload",
      );
    }
    const d = raw.crossSessionDispatch;
    assertNonEmptyString(d.id, "crossSessionDispatch.id");
    assertString(d.targetSessionTitle, "crossSessionDispatch.targetSessionTitle");
    assertString(d.prompt, "crossSessionDispatch.prompt");
    validateTextByteSlice(d.promptSlice, "crossSessionDispatch.promptSlice");
    assertBoolean(d.hasMoreDetail, "crossSessionDispatch.hasMoreDetail");
    validateDetailPageCursor(
      d.nextDetailCursor,
      "crossSessionDispatch.nextDetailCursor",
    );
    assertInteger(d.totalDetailBytes, "crossSessionDispatch.totalDetailBytes", 0);
  }
  return raw as unknown as RemoteApprovalRequest;
}
