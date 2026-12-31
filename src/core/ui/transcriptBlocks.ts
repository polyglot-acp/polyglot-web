import {
  getEntrySubagentId,
  type AssistantMessageEntry,
  type ChildCompletionEntry,
  type CompactionEntry,
  type HostTurnMeta,
  type LocalShellEntry,
  type ProviderHandoffEntry,
  type ThoughtEntry,
  type ToolCallEntry,
  type TranscriptEntry,
  type TurnPresentation,
  type UserPromptEntry,
} from "../api/types";

/**
 * Engage `@tanstack/react-virtual` only once grouped top-level blocks exceed
 * this threshold. Because consecutive `thought` + `tool_call` runs collapse
 * into compact `trace` blocks, typical 60-entry remote tails (~15–30 blocks)
 * stay in native CSS flow with zero absolute-positioning jitter, while large
 * multi-hundred-entry transcripts virtualize smoothly.
 */
export const VIRTUALIZE_BLOCK_THRESHOLD = 48;

/**
 * Consecutive completed `tool_call` runs with at least this many entries
 * auto-fold into a single quiet summary line; runs of 1–4 render directly as
 * compact single-line rows so quick reads remain scannable with zero extra
 * clicks.
 */
export const AUTO_COLLAPSE_TOOL_RUN_THRESHOLD = 5;

export type TraceItem =
  | {
      kind: "thought";
      key: string;
      entry: ThoughtEntry;
    }
  | {
      kind: "tool_run";
      key: string;
      entries: ToolCallEntry[];
    };

export type StandaloneTranscriptEntry =
  | UserPromptEntry
  | AssistantMessageEntry
  | LocalShellEntry
  | ProviderHandoffEntry
  | CompactionEntry
  | ChildCompletionEntry;

export type TranscriptBlock =
  | {
      kind: "entry";
      key: string;
      entry: StandaloneTranscriptEntry;
    }
  | {
      kind: "merge_group";
      key: string;
      mergeGroupId: string;
      entries: AssistantMessageEntry[];
    }
  | {
      kind: "host_turn_pill";
      key: string;
      hostTurnId: string;
      turnMeta: HostTurnMeta;
      entries: TranscriptEntry[];
    }
  | {
      kind: "trace";
      key: string;
      items: TraceItem[];
    };

export function getEntryTurnMeta(entry: TranscriptEntry): HostTurnMeta | null {
  if (
    entry.type === "user_prompt" ||
    entry.type === "assistant_message" ||
    entry.type === "thought" ||
    entry.type === "tool_call"
  ) {
    return entry.turnMeta ?? null;
  }
  return null;
}

export function resolveHostTurnPresentation(
  meta: HostTurnMeta | null | undefined,
): TurnPresentation {
  if (!meta) return "bubble";
  if (meta.presentation === "bubble" || meta.presentation === "pill" || meta.presentation === "hidden") {
    return meta.presentation;
  }
  return meta.origin === "host" ? "pill" : "bubble";
}

export interface ToolDiffStats {
  added: number;
  removed: number;
}

export interface DiffPreviewLine {
  kind: "context" | "del" | "add";
  text: string;
}

export interface DiffHunkPreview {
  lines: DiffPreviewLine[];
  truncated: boolean;
  added: number;
  removed: number;
}

export interface ToolRunSummary {
  total: number;
  completed: number;
  running: number;
  failed: number;
  hasActiveOrFailed: boolean;
  kindCounts: Array<{ kind: string; count: number }>;
  totalAdded: number;
  totalRemoved: number;
}

function makeUniqueKey(base: string, seen: Set<string>): string {
  if (!seen.has(base)) {
    seen.add(base);
    return base;
  }
  let suffix = 2;
  while (seen.has(`${base}#${suffix}`)) {
    suffix += 1;
  }
  const unique = `${base}#${suffix}`;
  seen.add(unique);
  return unique;
}

/**
 * Groups consecutive agent working-trace entries (`thought` and `tool_call`)
 * into unified borderless `trace` blocks while collapsing consecutive
 * `tool_call` runs inside each trace.
 */
export interface GroupTranscriptBlocksOptions {
  /** When set, selects entries belonging strictly to this side branch instead of mainline. */
  branchId?: string | null;
  /** When set, selects entries belonging strictly to this provider subagent instead of mainline. */
  subagentId?: string | null;
  includeDetached?: boolean;
  /** When false, omits `thought` entries from grouped trace blocks (pure display-layer filter). */
  showThoughts?: boolean;
  /** When true, includes `turnMeta.presentation === "hidden"` maintenance entries. */
  includeHiddenHostTurns?: boolean;
}

export function groupTranscriptBlocks(
  entries: TranscriptEntry[],
  options?: GroupTranscriptBlocksOptions,
): TranscriptBlock[] {
  const blocks: TranscriptBlock[] = [];
  const seenBlockKeys = new Set<string>();
  const seenTraceItemKeys = new Set<string>();
  const targetBranchId = options?.branchId ?? null;
  const targetSubagentId = options?.subagentId ?? null;
  const includeDetached = options?.includeDetached ?? false;
  const showThoughts = options?.showThoughts ?? true;
  const includeHiddenHostTurns = options?.includeHiddenHostTurns ?? false;

  let currentTrace: { key: string; items: TraceItem[] } | null = null;

  const flushTrace = () => {
    if (currentTrace && currentTrace.items.length > 0) {
      blocks.push({
        kind: "trace",
        key: currentTrace.key,
        items: currentTrace.items,
      });
    }
    currentTrace = null;
  };

  const filteredEntries: TranscriptEntry[] = [];
  for (let i = 0; i < entries.length; i += 1) {
    const entry = entries[i];
    if (!includeDetached && entry.detached) {
      continue;
    }
    const turnMeta = getEntryTurnMeta(entry);
    const presentation = resolveHostTurnPresentation(turnMeta);
    if (presentation === "hidden" && !includeHiddenHostTurns) {
      continue;
    }
    if (!showThoughts && entry.type === "thought" && presentation !== "pill") {
      continue;
    }
    const entrySubagentId = getEntrySubagentId(entry);
    if (targetSubagentId) {
      if (entrySubagentId !== targetSubagentId) continue;
    } else if (entrySubagentId) {
      continue;
    }
    if (targetBranchId) {
      if (entry.branchId !== targetBranchId) continue;
    } else if (!targetSubagentId && entry.branchId) {
      continue;
    }
    filteredEntries.push(entry);
  }

  for (let i = 0; i < filteredEntries.length; i += 1) {
    const entry = filteredEntries[i];
    const turnMeta = getEntryTurnMeta(entry);
    if (!targetBranchId && turnMeta && resolveHostTurnPresentation(turnMeta) === "pill") {
      flushTrace();
      const groupId = turnMeta.hostTurnId?.trim() || entry.id || `host:${i}`;
      const grouped: TranscriptEntry[] = [entry];
      let resolvedMeta: HostTurnMeta = turnMeta;
      let j = i + 1;
      while (j < filteredEntries.length) {
        const next = filteredEntries[j];
        const nextMeta = getEntryTurnMeta(next);
        if (!nextMeta || resolveHostTurnPresentation(nextMeta) !== "pill") {
          break;
        }
        const nextGroupId = nextMeta.hostTurnId?.trim() || next.id || `host:${j}`;
        if (nextGroupId !== groupId) {
          break;
        }
        grouped.push(next);
        if (!resolvedMeta.pillMeta && nextMeta.pillMeta) {
          resolvedMeta = nextMeta;
        }
        j += 1;
      }
      blocks.push({
        kind: "host_turn_pill",
        key: makeUniqueKey(`host:${groupId}`, seenBlockKeys),
        hostTurnId: groupId,
        turnMeta: resolvedMeta,
        entries: grouped,
      });
      i = j - 1;
      continue;
    }

    if (entry.type === "thought" || entry.type === "tool_call") {
      if (!currentTrace) {
        currentTrace = {
          key: makeUniqueKey(`trace:${entry.id || i}`, seenBlockKeys),
          items: [],
        };
      }
      if (entry.type === "thought") {
        currentTrace.items.push({
          kind: "thought",
          key: makeUniqueKey(`thought:${entry.id || i}`, seenTraceItemKeys),
          entry,
        });
      } else {
        const lastItem = currentTrace.items[currentTrace.items.length - 1];
        if (lastItem && lastItem.kind === "tool_run") {
          lastItem.entries.push(entry);
        } else {
          currentTrace.items.push({
            kind: "tool_run",
            key: makeUniqueKey(`tool-run:${entry.id || i}`, seenTraceItemKeys),
            entries: [entry],
          });
        }
      }
      continue;
    }

    flushTrace();

    // #1: Group consecutive mainline assistant_message entries sharing mergeGroupId (>= 2)
    if (
      !targetBranchId &&
      entry.type === "assistant_message" &&
      entry.mergeGroupId &&
      entry.mergeGroupId.trim().length > 0
    ) {
      const groupId = entry.mergeGroupId.trim();
      const groupEntries: AssistantMessageEntry[] = [entry];
      let j = i + 1;
      while (j < filteredEntries.length) {
        const next = filteredEntries[j];
        if (
          next.type === "assistant_message" &&
          next.mergeGroupId?.trim() === groupId
        ) {
          groupEntries.push(next);
          j += 1;
        } else {
          break;
        }
      }
      if (groupEntries.length >= 2) {
        blocks.push({
          kind: "merge_group",
          key: makeUniqueKey(`merge:${groupId}`, seenBlockKeys),
          mergeGroupId: groupId,
          entries: groupEntries,
        });
        i = j - 1;
        continue;
      }
    }

    blocks.push({
      kind: "entry",
      key: makeUniqueKey(entry.id || `entry:${i}`, seenBlockKeys),
      entry,
    });
  }

  flushTrace();
  return blocks;
}

export function normalizePathSlashes(rawPath: string): string {
  return rawPath.replaceAll("\\", "/");
}

/**
 * Trims a matching workspace root prefix from an absolute file path so tool
 * rows show clean repo-relative paths instead of verbose host directories.
 */
export function toDisplayRelativePath(rawPath: string, workspacePath?: string): string {
  const normalized = normalizePathSlashes(rawPath.trim());
  if (!workspacePath) return normalized;
  const ws = normalizePathSlashes(workspacePath.trim()).replace(/\/+$/, "");
  if (!ws) return normalized;

  const prefix = `${ws}/`;
  if (normalized.startsWith(prefix)) {
    return normalized.slice(prefix.length);
  }
  // Case-insensitive drive/root match for Windows paths
  if (normalized.toLowerCase().startsWith(prefix.toLowerCase())) {
    return normalized.slice(prefix.length);
  }
  return normalized;
}

export type ToolKindTone = "neutral" | "edit" | "exec" | "danger";

export interface ToolKindDescriptor {
  label: string;
  tone: ToolKindTone;
}

export function describeToolKind(kind?: string | null): ToolKindDescriptor | null {
  if (!kind) return null;
  const k = kind.trim().toLowerCase();
  if (!k) return null;
  switch (k) {
    case "execute":
    case "terminal":
    case "shell":
      return { label: "run", tone: "exec" };
    case "search":
    case "grep":
    case "glob":
      return { label: "search", tone: "neutral" };
    case "fetch":
    case "web":
      return { label: "fetch", tone: "neutral" };
    case "edit":
    case "move":
    case "write":
      return { label: k, tone: "edit" };
    case "delete":
      return { label: "delete", tone: "danger" };
    case "read":
    case "think":
      return { label: k, tone: "neutral" };
    default:
      return { label: k.length > 12 ? k.slice(0, 12) : k, tone: "neutral" };
  }
}

export function formatToolKindLabel(kind?: string | null): string | null {
  return describeToolKind(kind)?.label ?? null;
}

export function toolKindTone(kind?: string | null): ToolKindTone {
  return describeToolKind(kind)?.tone ?? "neutral";
}

/**
 * Cleans redundant absolute workspace prefixes (and verbose "File <path>"
 * prefixes when the `read` tag already conveys file inspection) without
 * altering normal human-authored titles.
 */
export function formatToolTitle(entry: ToolCallEntry, workspacePath?: string): string {
  let raw = (entry.title || entry.toolCallId || "tool").trim();
  if (workspacePath) {
    const wsNorm = normalizePathSlashes(workspacePath.trim()).replace(/\/+$/, "");
    if (wsNorm) {
      const wsSlash = `${wsNorm}/`;
      const wsBackslash = `${wsNorm.replaceAll("/", "\\")}\\`;
      if (raw.includes(wsSlash)) {
        raw = raw.split(wsSlash).join("");
      }
      if (raw.includes(wsBackslash)) {
        raw = raw.split(wsBackslash).join("");
      }
    }
  }
  const kind = (entry.kind ?? "").trim().toLowerCase();
  if (kind === "read" && /^File\s+\S+[\\/]\S+/.test(raw)) {
    raw = raw.replace(/^File\s+/, "");
  }
  return raw;
}

function splitDiffLines(text?: string | null): string[] {
  if (!text) return [];
  const normalized = text.replace(/\r\n/g, "\n");
  const lines = normalized.split("\n");
  if (lines.length > 0 && lines[lines.length - 1] === "") {
    lines.pop();
  }
  return lines;
}

/**
 * Trims unchanged prefix/suffix lines so diff previews show the actual changed
 * hunk with compact context rather than printing unchanged lines from line 1.
 */
export function buildDiffHunkPreview(
  oldText?: string | null,
  newText?: string | null,
  maxLines = 36,
  contextLines = 2,
): DiffHunkPreview {
  const oldLines = splitDiffLines(oldText);
  const newLines = splitDiffLines(newText);

  let prefix = 0;
  const minLen = Math.min(oldLines.length, newLines.length);
  while (prefix < minLen && oldLines[prefix] === newLines[prefix]) {
    prefix += 1;
  }

  let oldEnd = oldLines.length;
  let newEnd = newLines.length;
  while (
    oldEnd > prefix &&
    newEnd > prefix &&
    oldLines[oldEnd - 1] === newLines[newEnd - 1]
  ) {
    oldEnd -= 1;
    newEnd -= 1;
  }

  const removed = oldEnd - prefix;
  const added = newEnd - prefix;

  const allPreview: DiffPreviewLine[] = [];
  const ctxBeforeStart = Math.max(0, prefix - contextLines);
  for (let i = ctxBeforeStart; i < prefix; i += 1) {
    allPreview.push({ kind: "context", text: oldLines[i] });
  }
  for (let i = prefix; i < oldEnd; i += 1) {
    allPreview.push({ kind: "del", text: oldLines[i] });
  }
  for (let i = prefix; i < newEnd; i += 1) {
    allPreview.push({ kind: "add", text: newLines[i] });
  }
  const ctxAfterEnd = Math.min(oldLines.length, oldEnd + contextLines);
  for (let i = oldEnd; i < ctxAfterEnd; i += 1) {
    allPreview.push({ kind: "context", text: oldLines[i] });
  }

  const truncated = allPreview.length > maxLines;
  return {
    lines: truncated ? allPreview.slice(0, maxLines) : allPreview,
    truncated,
    added,
    removed,
  };
}

export function computeToolDiffStats(entry: ToolCallEntry): ToolDiffStats {
  let added = 0;
  let removed = 0;
  for (const file of entry.changedFiles ?? []) {
    added += file.addedLines ?? 0;
    removed += file.removedLines ?? 0;
  }
  return { added, removed };
}

export function hasExpandableToolDetails(entry: ToolCallEntry): boolean {
  return (
    (entry.details !== undefined && entry.details.length > 0) ||
    (entry.changedFiles !== undefined && entry.changedFiles.length > 0)
  );
}

export function summarizeToolRun(entries: ToolCallEntry[]): ToolRunSummary {
  let completed = 0;
  let running = 0;
  let failed = 0;
  let totalAdded = 0;
  let totalRemoved = 0;
  const counts = new Map<string, number>();

  for (const entry of entries) {
    const status = entry.status || "pending";
    if (status === "completed") {
      completed += 1;
    } else if (status === "failed") {
      failed += 1;
    } else {
      running += 1;
    }
    const label = formatToolKindLabel(entry.kind) ?? "tool";
    counts.set(label, (counts.get(label) ?? 0) + 1);

    const delta = computeToolDiffStats(entry);
    totalAdded += delta.added;
    totalRemoved += delta.removed;
  }

  const kindCounts = Array.from(counts.entries())
    .sort((a, b) => b[1] - a[1])
    .map(([kind, count]) => ({ kind, count }));

  return {
    total: entries.length,
    completed,
    running,
    failed,
    hasActiveOrFailed: running > 0 || failed > 0,
    kindCounts,
    totalAdded,
    totalRemoved,
  };
}

export function estimateBlockHeight(block: TranscriptBlock | undefined): number {
  if (!block) return 96;
  if (block.kind === "trace") {
    let h = 6;
    for (const item of block.items) {
      if (item.kind === "thought") {
        h += item.entry.completedAt ? 28 : 96;
      } else {
        const summary = summarizeToolRun(item.entries);
        const autoCollapsed =
          item.entries.length >= AUTO_COLLAPSE_TOOL_RUN_THRESHOLD &&
          !summary.hasActiveOrFailed;
        h += autoCollapsed ? 30 : Math.min(item.entries.length, 8) * 30;
      }
    }
    return Math.max(32, h);
  }

  if (block.kind === "host_turn_pill") {
    return 42;
  }

  if (block.kind === "merge_group") {
    const longest = block.entries.reduce(
      (max, e) => Math.max(max, e.text?.length ?? 0),
      0,
    );
    return 116 + Math.min(460, Math.ceil(longest / 54) * 22);
  }

  const { entry } = block;
  switch (entry.type) {
    case "user_prompt":
      return 52 + Math.min(200, Math.ceil((entry.text?.length ?? 0) / 72) * 22);
    case "assistant_message":
      return 64 + Math.min(480, Math.ceil((entry.text?.length ?? 0) / 68) * 24);
    case "local_shell":
      return 48;
    case "provider_handoff":
      return 28;
    case "compaction":
      return entry.summary ? 52 : 34;
    case "child_completion":
      return entry.summary || entry.error ? 52 : 36;
  }
}

/**
 * Live DOM height reader for `@tanstack/react-virtual`.
 *
 * Unlike `@tanstack/virtual-core@3.14`'s default `measureElement` (which
 * returns a stale `itemSizeCache` value whenever `entry` is undefined), this
 * always reads live element dimensions and rounds up to prevent sub-pixel
 * card overlap.
 */
export function measureVirtualElement(
  element: Element,
  entry?: ResizeObserverEntry,
): number {
  const borderBox = entry?.borderBoxSize?.[0];
  if (borderBox && borderBox.blockSize > 0) {
    return Math.ceil(borderBox.blockSize);
  }
  const rect = element.getBoundingClientRect();
  if (rect.height > 0) {
    return Math.ceil(rect.height);
  }
  return Math.ceil((element as HTMLElement).offsetHeight || 0);
}
