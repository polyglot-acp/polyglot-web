import type {
  ComposerWorkflowModeId,
  RemoteCommandSummary,
  RemoteSkillSummary,
  ShellHighlightSpan,
} from "../api/types";
import type { Locale } from "../i18n/messages";

export interface WorkflowModeMeta {
  id: ComposerWorkflowModeId;
  slashName: ComposerWorkflowModeId;
  label: string;
  subtitle: string;
  hintText: string;
  crossProvider: boolean;
}

export const WORKFLOW_MODES: Record<ComposerWorkflowModeId, WorkflowModeMeta> = {
  goal: {
    id: "goal",
    slashName: "goal",
    label: "Goal mode",
    subtitle: "Runs autonomously",
    hintText: "Describe the autonomous goal to run until verified complete…",
    crossProvider: true,
  },
  plan: {
    id: "plan",
    slashName: "plan",
    label: "Plan mode",
    subtitle: "Drafts checklist",
    hintText: "Describe the task to plan before making edits…",
    crossProvider: true,
  },
  browser: {
    id: "browser",
    slashName: "browser",
    label: "Browser",
    subtitle: "Web session",
    hintText: "Describe the web page or live UI task to automate…",
    crossProvider: false,
  },
  schedule: {
    id: "schedule",
    slashName: "schedule",
    label: "Schedule",
    subtitle: "Recurring task",
    hintText: "Specify cadence & task (e.g. every weekday at 9am…)…",
    crossProvider: false,
  },
  teamwork: {
    id: "teamwork",
    slashName: "teamwork",
    label: "Teamwork",
    subtitle: "Multi-agent",
    hintText: "Describe the project to coordinate across agents…",
    crossProvider: false,
  },
  boost: {
    id: "boost",
    slashName: "boost",
    label: "Boost",
    subtitle: "Deep reasoning",
    hintText: "Describe the complex problem for deep multi-angle analysis…",
    crossProvider: false,
  },
};

export function workflowModeFromName(raw: string): WorkflowModeMeta | null {
  const norm = raw.trim().toLowerCase() as ComposerWorkflowModeId;
  return WORKFLOW_MODES[norm] ?? null;
}

export type SlashCommandSectionId = "workflows" | "universal" | "skills";

export type SlashCommandOrigin =
  | "providerNative"
  | "polyglotUniversal"
  | "skillNative"
  | "skillCompat";

export type UniversalCommandActionId = "new" | "usage" | "preview" | "export" | "theme";

export interface SlashCommandEntry {
  id: string;
  name: string;
  section: SlashCommandSectionId;
  origin: SlashCommandOrigin;
  description: string;
  footerHint: string;
  argHint?: string;
  badgeLabel?: string;
  workflowMode?: WorkflowModeMeta;
  universalActionId?: UniversalCommandActionId;
  keywords?: string[];
}

export interface SlashCommandSectionGroup {
  section: SlashCommandSectionId;
  headerLabel: string;
  entries: SlashCommandEntry[];
  startIndex: number;
}

export interface SlashCommandCatalogResult {
  entries: SlashCommandEntry[];
  sections: SlashCommandSectionGroup[];
}

const SECTION_LABELS: Record<SlashCommandSectionId, string> = {
  workflows: "BUILT-IN WORKFLOWS",
  universal: "POLYGLOT UNIVERSAL COMMANDS",
  skills: "SKILLS HUB · CROSS-PROVIDER",
};

const BUILTIN_WORKFLOW_NAMES = new Set<string>([
  "goal",
  "plan",
  "review",
  "review-branch",
  "review-commit",
  "compact",
  "status",
  "mcp",
  "skills",
  "rename",
  "logout",
  "browser",
  "schedule",
  "teamwork",
  "boost",
  "swarm",
  "grill-me",
  "learn",
  "loop",
  "deep-research",
  "design",
  "execute-plan",
  "workflow",
  "code-review",
  "always-approve",
  "session-info",
  "context",
  "memory",
  "flush",
  "dream",
  "feedback",
]);

function getUniversalCommands(locale: Locale, isRemote: boolean): SlashCommandEntry[] {
  const zh = locale === "zh";
  const list: SlashCommandEntry[] = [
    {
      id: "univ:new",
      name: "new",
      section: "universal",
      origin: "polyglotUniversal",
      description: zh ? "开启一个全新的空白会话" : "Start a fresh session",
      badgeLabel: "Polyglot",
      universalActionId: "new",
      footerHint: zh
        ? "回到工作台起始页或发起新会话，保留历史记录。"
        : "Starts a clean thread while keeping previous sessions saved.",
      keywords: ["clear", "reset", "fresh", "session"],
    },
    {
      id: "univ:usage",
      name: "usage",
      section: "universal",
      origin: "polyglotUniversal",
      description: zh ? "打开上下文与用量监控面板 (⌘J)" : "Open Context & Usage panel (⌘J)",
      badgeLabel: "Polyglot",
      universalActionId: "usage",
      footerHint: zh
        ? "查看当前会话的上下文窗口占用、节点状态与 Token 用量。"
        : "Inspect live context window usage, node status, and token telemetry.",
      keywords: ["quota", "tokens", "limits", "context"],
    },
    {
      id: "univ:export",
      name: "export",
      section: "universal",
      origin: "polyglotUniversal",
      description: zh ? "导出当前对话为 Markdown (.md)" : "Export this thread to Markdown (.md)",
      badgeLabel: "Polyglot",
      universalActionId: "export",
      footerHint: zh
        ? "把当前对话记录打包下载为标准 GitHub Flavored Markdown 文件。"
        : "Downloads the active transcript as a clean GitHub-Flavored Markdown file.",
      keywords: ["markdown", "save", "download", "share"],
    },
    {
      id: "univ:theme",
      name: "theme",
      section: "universal",
      origin: "polyglotUniversal",
      description: zh ? "快速切换深色 / 浅色主题" : "Toggle Dark / Light theme",
      badgeLabel: "Polyglot",
      universalActionId: "theme",
      footerHint: zh
        ? "一键在深色与浅色外观之间无缝切换。"
        : "Instantly toggles between Dark and Light appearance.",
      keywords: ["dark", "light", "appearance", "color"],
    },
  ];
  if (isRemote) {
    list.splice(1, 0, {
      id: "univ:preview",
      name: "preview",
      section: "universal",
      origin: "polyglotUniversal",
      argHint: "<path>",
      description: zh ? "从远程桌面打开并预览文件" : "Open & preview a remote Desktop file",
      badgeLabel: "Polyglot",
      universalActionId: "preview",
      footerHint: zh
        ? "通过 C2C `node.file.read` 在右侧抽屉预览远程源码、Markdown 或图片。"
        : "Streams a file from the active Desktop node into the side FilePreviewDrawer.",
      keywords: ["file", "open", "read", "diff", "image"],
    });
  }
  return list;
}

function fuzzyScore(entry: SlashCommandEntry, rawQuery: string): number {
  const q = rawQuery.trim().toLowerCase();
  if (!q) return 100;
  const name = entry.name.toLowerCase();
  if (name === q) return 1000;
  if (name.startsWith(q)) return 600 - (name.length - q.length);
  if (name.includes(q)) return 320;
  const desc = entry.description.toLowerCase();
  if (desc.includes(q)) return 180;
  if (entry.keywords?.some((k) => k.toLowerCase().includes(q))) return 150;
  // Ordered subsequence match
  let qi = 0;
  for (let i = 0; i < name.length && qi < q.length; i++) {
    if (name[i] === q[qi]) qi++;
  }
  if (qi === q.length) return 120;
  return 0;
}

// eslint-disable-next-line complexity -- legacy slash catalog builder (45/30); split in follow-up refactor.
export function buildSlashCommandCatalog(input: {
  query: string;
  agentName: string;
  commands: RemoteCommandSummary[];
  skills: RemoteSkillSummary[];
  isRemote: boolean;
  locale: Locale;
}): SlashCommandCatalogResult {
  const workflowEntries: SlashCommandEntry[] = [];
  const skillEntries: SlashCommandEntry[] = [];
  const seenWorkflows = new Set<string>();
  const seenSkillSlugs = new Set<string>();

  const skillsBySlug = new Map<string, RemoteSkillSummary>();
  for (const s of input.skills) {
    skillsBySlug.set(s.slug.toLowerCase(), s);
  }

  // 1. Provider-advertised commands from Desktop `node.skills.list`
  for (const cmd of input.commands) {
    const raw = cmd.name.trim();
    if (!raw) continue;
    const isCodexSkill = raw.startsWith("$");
    const clean = raw.replace(/^[$\/]+/, "");
    const key = clean.toLowerCase();
    const matchedSkill = skillsBySlug.get(key);
    const wfMode = workflowModeFromName(key);

    if (!isCodexSkill && (wfMode || BUILTIN_WORKFLOW_NAMES.has(key) || !matchedSkill)) {
      if (seenWorkflows.has(key)) continue;
      seenWorkflows.add(key);
      workflowEntries.push({
        id: `wf:${key}`,
        name: clean,
        section: "workflows",
        origin: "providerNative",
        description: cmd.description || wfMode?.subtitle || `Run /${clean}`,
        argHint: cmd.inputHint ?? undefined,
        badgeLabel: wfMode ? wfMode.label : input.agentName,
        workflowMode: wfMode ?? undefined,
        footerHint:
          wfMode?.hintText || cmd.description || `Invokes /${clean} on ${input.agentName}.`,
      });
    } else {
      if (seenSkillSlugs.has(key)) continue;
      seenSkillSlugs.add(key);
      skillEntries.push({
        id: `skill:${key}`,
        name: clean,
        section: "skills",
        origin: "skillNative",
        description: matchedSkill?.description || cmd.description || `Invoke skill /${clean}`,
        argHint: matchedSkill?.argumentHint ?? cmd.inputHint ?? undefined,
        badgeLabel: matchedSkill?.sourceId || input.agentName,
        footerHint: matchedSkill?.description || cmd.description || `Invokes skill /${clean}.`,
        keywords: matchedSkill?.tags,
      });
    }
  }

  // 2. Always guarantee cross-provider `/goal` & `/plan` workflow modes
  for (const guaranteed of [WORKFLOW_MODES.goal, WORKFLOW_MODES.plan]) {
    if (!seenWorkflows.has(guaranteed.slashName)) {
      seenWorkflows.add(guaranteed.slashName);
      workflowEntries.unshift({
        id: `wf:${guaranteed.slashName}`,
        name: guaranteed.slashName,
        section: "workflows",
        origin: "providerNative",
        description: guaranteed.subtitle,
        argHint: guaranteed.slashName === "goal" ? "<goal>" : "<task>",
        badgeLabel: guaranteed.label,
        workflowMode: guaranteed,
        footerHint: guaranteed.hintText,
      });
    }
  }

  // 3. Remaining cross-provider Skills Hub entries
  for (const skill of input.skills) {
    const key = skill.slug.toLowerCase();
    if (seenSkillSlugs.has(key) || seenWorkflows.has(key)) continue;
    seenSkillSlugs.add(key);
    skillEntries.push({
      id: `skill:${key}`,
      name: skill.slug,
      section: "skills",
      origin: "skillCompat",
      description: skill.description || skill.name,
      argHint: skill.argumentHint ?? undefined,
      badgeLabel: skill.sourceId || "hub",
      footerHint: skill.description || `Skill: ${skill.name}`,
      keywords: [skill.name, ...(skill.tags ?? [])],
    });
  }

  const universalEntries = getUniversalCommands(input.locale, input.isRemote);

  const buckets: Array<[SlashCommandSectionId, SlashCommandEntry[]]> = [
    ["workflows", workflowEntries],
    ["universal", universalEntries],
    ["skills", skillEntries],
  ];

  const entries: SlashCommandEntry[] = [];
  const sections: SlashCommandSectionGroup[] = [];

  for (const [sectionId, rawList] of buckets) {
    const scored = rawList
      .map((entry) => ({ entry, score: fuzzyScore(entry, input.query) }))
      .filter((x) => x.score > 0);
    if (input.query.trim()) {
      scored.sort((a, b) => b.score - a.score);
    }
    const filtered = scored.map((x) => x.entry);
    if (filtered.length === 0) continue;
    const startIndex = entries.length;
    entries.push(...filtered);
    sections.push({
      section: sectionId,
      headerLabel: SECTION_LABELS[sectionId],
      entries: filtered,
      startIndex,
    });
  }

  return { entries, sections };
}

export interface MentionMatchToken {
  start: number;
  end: number;
  query: string;
}

/**
 * Extracts an active `@query` mention ending at [cursorOffset], ignoring email
 * addresses (requires start of text or whitespace/bracket before `@`).
 */
export function extractActiveMentionToken(
  text: string,
  cursorOffset: number,
): MentionMatchToken | null {
  const safeCursor = Math.max(0, Math.min(cursorOffset, text.length));
  const before = text.slice(0, safeCursor);
  const atIdx = before.lastIndexOf("@");
  if (atIdx < 0) return null;
  if (atIdx > 0 && !/[\s([{,;:!?]/.test(before[atIdx - 1])) {
    return null;
  }
  const query = before.slice(atIdx + 1);
  if (/\s/.test(query)) return null;
  return { start: atIdx, end: safeCursor, query };
}

export interface ShellStyledSegment {
  text: string;
  color?: string;
  background?: string;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  faint?: boolean;
}

const TERMINAL_COLOR_MAP: Record<string, string> = {
  green: "var(--status-ok)",
  brightgreen: "var(--status-ok)",
  red: "var(--status-danger)",
  brightred: "var(--status-danger)",
  yellow: "var(--status-warn)",
  brightyellow: "var(--status-warn)",
  cyan: "#38bdf8",
  brightcyan: "#38bdf8",
  blue: "var(--accent-secondary)",
  brightblue: "#60a5fa",
  magenta: "#c084fc",
  brightmagenta: "#e879f9",
  black: "var(--text-muted)",
  brightblack: "var(--text-muted)",
  gray: "var(--text-muted)",
  grey: "var(--text-muted)",
  white: "var(--text-primary)",
  brightwhite: "var(--text-primary)",
};

function mapTerminalColor(raw?: string | null): string | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  if (trimmed.startsWith("#")) return trimmed;
  const named = TERMINAL_COLOR_MAP[trimmed.toLowerCase()];
  if (named) return named;
  // Basic 256-color heuristics (e.g. 242 = muted comment gray)
  const num = Number(trimmed);
  if (Number.isInteger(num) && num >= 232 && num <= 255) {
    return "var(--text-muted)";
  }
  return undefined;
}

/**
 * Slices [text] into non-overlapping styled spans for the synchronized shell
 * syntax-highlight overlay behind the `!` / `!!` composer textarea.
 */
export function buildShellHighlightedSegments(
  text: string,
  spans: ShellHighlightSpan[],
): ShellStyledSegment[] {
  if (!text) return [];
  if (!spans || spans.length === 0) return [{ text }];

  const valid = spans
    .filter((s) => s.end > s.start && s.start < text.length && s.end > 0)
    .map((s) => ({
      ...s,
      start: Math.max(0, s.start),
      end: Math.min(text.length, s.end),
    }))
    .sort((a, b) => a.start - b.start);

  const out: ShellStyledSegment[] = [];
  let cursor = 0;
  for (const span of valid) {
    if (span.start < cursor) continue;
    if (span.start > cursor) {
      out.push({ text: text.slice(cursor, span.start) });
    }
    out.push({
      text: text.slice(span.start, span.end),
      color: mapTerminalColor(span.fg),
      background: mapTerminalColor(span.bg),
      bold: span.bold,
      italic: span.italic,
      underline: span.underline,
      faint: span.faint,
    });
    cursor = span.end;
  }
  if (cursor < text.length) {
    out.push({ text: text.slice(cursor) });
  }
  return out;
}
