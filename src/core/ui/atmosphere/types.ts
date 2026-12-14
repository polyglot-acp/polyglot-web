import type { ReactNode } from "react";

export interface AtmospherePluginOptionChoice {
  readonly value: string;
  readonly label: { readonly zh: string; readonly en: string };
}

export interface AtmospherePluginOption {
  readonly key: string;
  readonly label: { readonly zh: string; readonly en: string };
  readonly defaultValue: string;
  readonly choices: ReadonlyArray<AtmospherePluginOptionChoice>;
}

export interface AtmosphereRenderContext {
  /** Whether the Hero stage is currently active; plugins animate rapid assembly (true) and disassembly (false). */
  active: boolean;
  remoteMode: boolean;
  reducedMotion: boolean;
  /** When true (Hero idle observatory mode), center calm-scrim smoothly fades out to reveal the full star chart. */
  ambientReveal?: boolean;
  /** Plugin-declared option values persisted by the host (key -> choice value). */
  options?: Readonly<Record<string, string>>;
}

/**
 * Pluggable empty-state atmosphere backdrop contract.
 *
 * New backdrops (orbital mechanics, minimal glow, topographic contours, custom
 * user shaders/canvases) register against `atmosphereRegistry` without coupling
 * `HeroStage` or `SettingsView` to concrete implementations.
 */
export interface AtmospherePlugin {
  readonly id: string;
  readonly label: { readonly zh: string; readonly en: string };
  readonly description: { readonly zh: string; readonly en: string };
  readonly options?: ReadonlyArray<AtmospherePluginOption>;
  render(ctx: AtmosphereRenderContext): ReactNode;
}
