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

export interface ProviderBadgeMeta {
  id: string;
  label: string;
  brandColor: string;
  defaultModel: string;
  suggestedModels: readonly string[];
}

/** Fixed-brand provider metadata (never recolored by user accent switches). */
export const PROVIDER_CATALOG: readonly ProviderBadgeMeta[] = [
  {
    id: "gemini",
    label: "Gemini",
    brandColor: "#4285F4",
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
    brandColor: "#10A37F",
    defaultModel: "gpt-5-mini",
    suggestedModels: ["gpt-5-mini", "gpt-5", "gpt-4.1-mini"],
  },
  {
    id: "anthropic",
    label: "Anthropic",
    brandColor: "#D97757",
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
