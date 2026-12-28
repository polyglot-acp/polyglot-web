export type ThemeMode = "system" | "dark" | "light";
export type ResolvedTheme = "dark" | "light";
export type AccentId = "supernova" | "kapton" | "orbit" | "ion" | "nebula";

export interface AccentPreset {
  id: AccentId;
  name: string;
  reference: string;
  darkColor: string;
  lightColor: string;
}

export const ACCENT_PRESETS: readonly AccentPreset[] = [
  {
    id: "supernova",
    name: "Supernova",
    reference: "NASA PMS 185 · International Orange",
    darkColor: "#F06428",
    lightColor: "#D94E18",
  },
  {
    id: "kapton",
    name: "Kapton Gold",
    reference: "Spacecraft MLI thermal foil · Artemis ochre",
    darkColor: "#D9A45B",
    lightColor: "#B57E28",
  },
  {
    id: "orbit",
    name: "NASA Orbit",
    reference: "NASA Pantone 286 · Orbital Cobalt",
    darkColor: "#4B8BF5",
    lightColor: "#1B56C4",
  },
  {
    id: "ion",
    name: "Ion Cyan",
    reference: "Hall-effect thruster plasma cyan",
    darkColor: "#38BDF8",
    lightColor: "#0277BD",
  },
  {
    id: "nebula",
    name: "Nebula Violet",
    reference: "Deep-space ultraviolet telemetry",
    darkColor: "#9B7BFF",
    lightColor: "#6B46E5",
  },
];

export type ProviderBrandKind =
  | "antigravity"
  | "codex"
  | "grok"
  | "claude"
  | "gemini"
  | "custom";

export interface ProviderBrandMeta {
  kind: ProviderBrandKind;
  defaultAgentId: string;
  label: string;
  darkColor: string;
  lightColor: string;
}

/** Single source of truth for fixed provider brand metadata & palette tokens. */
export const PROVIDER_BRAND_META: Readonly<Record<ProviderBrandKind, ProviderBrandMeta>> = {
  antigravity: {
    kind: "antigravity",
    defaultAgentId: "agy",
    label: "Antigravity",
    darkColor: "#F05A28",
    lightColor: "#DF4619",
  },
  codex: {
    kind: "codex",
    defaultAgentId: "codex",
    label: "Codex",
    darkColor: "#10A37F",
    lightColor: "#0E8A6C",
  },
  grok: {
    kind: "grok",
    defaultAgentId: "grok",
    label: "Grok",
    darkColor: "#E6E8EE",
    lightColor: "#1B1D24",
  },
  claude: {
    kind: "claude",
    defaultAgentId: "claude",
    label: "Claude",
    darkColor: "#D97757",
    lightColor: "#C45D3E",
  },
  gemini: {
    kind: "gemini",
    defaultAgentId: "gemini",
    label: "Gemini",
    darkColor: "#4B8BF5",
    lightColor: "#1B56C4",
  },
  custom: {
    kind: "custom",
    defaultAgentId: "custom",
    label: "Custom",
    darkColor: "var(--text-secondary)",
    lightColor: "var(--text-secondary)",
  },
};

/**
 * Resolves a provider brand kind, preferring the structured wire `providerKind`
 * whenever it names a concrete provider in `PROVIDER_BRAND_META` (falling back
 * to `agentOrProviderId` heuristics when `providerKind` is absent or `"custom"`).
 */
export function detectProviderBrand(
  agentOrProviderId?: string | null,
  providerKind?: string | null,
): ProviderBrandKind {
  const wire = (providerKind ?? "").toLowerCase().trim();
  if (
    wire &&
    wire !== "custom" &&
    Object.prototype.hasOwnProperty.call(PROVIDER_BRAND_META, wire)
  ) {
    return wire as ProviderBrandKind;
  }
  const raw = (agentOrProviderId ?? "").toLowerCase().trim();
  if (!raw) return "custom";
  if (raw === "agy" || raw.includes("antigravity")) return "antigravity";
  if (raw.includes("codex") || raw.includes("openai") || raw.includes("gpt")) return "codex";
  if (raw.includes("grok") || raw.includes("xai")) return "grok";
  if (raw.includes("claude") || raw.includes("anthropic")) return "claude";
  if (raw.includes("gemini") || raw.includes("google")) return "gemini";
  return "custom";
}

export function providerBrandColor(
  agentOrProviderId?: string | null,
  theme: ResolvedTheme = "dark",
  providerKind?: string | null,
): string {
  const meta = PROVIDER_BRAND_META[detectProviderBrand(agentOrProviderId, providerKind)];
  return theme === "dark" ? meta.darkColor : meta.lightColor;
}

/** Fallback remote node agent presets when a node has not published an inventory yet. */
export const DEFAULT_REMOTE_PROVIDERS: readonly ProviderBrandMeta[] = [
  PROVIDER_BRAND_META.antigravity,
  PROVIDER_BRAND_META.codex,
  PROVIDER_BRAND_META.grok,
];

export interface ProviderBadgeMeta {
  id: string;
  label: string;
  description: string;
  brandColor: string;
  defaultModel: string;
  suggestedModels: readonly string[];
}

/** Fixed-brand cloud provider metadata derived from `PROVIDER_BRAND_META`. */
export const PROVIDER_CATALOG: readonly ProviderBadgeMeta[] = [
  {
    id: "gemini",
    label: "Gemini",
    description: "Gemini 4 Hydrogen / Flash",
    brandColor: PROVIDER_BRAND_META.gemini.darkColor,
    defaultModel: "gemini-4-hydrogen",
    suggestedModels: [
      "gemini-4-hydrogen",
      "gemini-4-neon",
      "gemini-4-argon",
      "gemini-3.8-flash",
      "gemini-3.5-flash-lite",
    ],
  },
  {
    id: "openai",
    label: "OpenAI",
    description: "GPT-5 / Codex",
    brandColor: PROVIDER_BRAND_META.codex.darkColor,
    defaultModel: "gpt-5-mini",
    suggestedModels: ["gpt-5-mini", "gpt-5", "gpt-4.1-mini"],
  },
  {
    id: "anthropic",
    label: "Anthropic",
    description: "Claude Sonnet / Opus",
    brandColor: PROVIDER_BRAND_META.claude.darkColor,
    defaultModel: "claude-sonnet-4-6",
    suggestedModels: ["claude-sonnet-4-6", "claude-opus-4-6", "claude-haiku-4-5"],
  },
];

export function resolveTheme(mode: ThemeMode): ResolvedTheme {
  if (mode === "dark" || mode === "light") return mode;
  if (typeof window !== "undefined" && window.matchMedia) {
    return window.matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark";
  }
  return "dark";
}

export function applyThemeToDocument(mode: ThemeMode, accent: AccentId): ResolvedTheme {
  const resolved = resolveTheme(mode);
  if (typeof document !== "undefined") {
    const root = document.documentElement;
    const themeChanged = Boolean(root.dataset.theme && root.dataset.theme !== resolved);
    if (themeChanged) {
      root.classList.add("theme-switching");
    }
    root.dataset.theme = resolved;
    root.dataset.accent = accent;
    root.style.colorScheme = resolved;
    if (themeChanged && typeof window !== "undefined") {
      // Flush styles once without transitions so buttons & surfaces flip in unison.
      void root.offsetHeight;
      window.requestAnimationFrame(() => {
        root.classList.remove("theme-switching");
      });
    }
  }
  return resolved;
}
