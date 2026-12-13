import type { ReactNode } from "react";

export interface AtmosphereRenderContext {
  /** Whether the Hero stage is currently active; plugins animate rapid assembly (true) and disassembly (false). */
  active: boolean;
  remoteMode: boolean;
  reducedMotion: boolean;
  /** When true (Hero idle observatory mode), center calm-scrim smoothly fades out to reveal the full star chart. */
  ambientReveal?: boolean;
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
  render(ctx: AtmosphereRenderContext): ReactNode;
}
