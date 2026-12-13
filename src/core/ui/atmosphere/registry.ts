import { keplerOrbitalPlugin } from "./plugins/KeplerOrbitalPlugin";
import { minimalHaloPlugin } from "./plugins/MinimalHaloPlugin";
import { noneAtmospherePlugin } from "./plugins/NonePlugin";
import type { AtmospherePlugin } from "./types";

export const DEFAULT_ATMOSPHERE_PLUGIN_ID = keplerOrbitalPlugin.id;

/**
 * Pluggable empty-state atmosphere registry.
 *
 * Mirrors `PreviewPluginRegistry`: built-in plugins register at module load and
 * third-party / extension plugins can register dynamically at runtime without
 * modifying `HeroStage` or `SettingsView`.
 */
export class AtmosphereRegistry {
  private readonly plugins = new Map<string, AtmospherePlugin>();

  register(plugin: AtmospherePlugin): void {
    this.plugins.set(plugin.id, plugin);
  }

  unregister(id: string): boolean {
    return this.plugins.delete(id);
  }

  get(id: string): AtmospherePlugin | undefined {
    return this.plugins.get(id);
  }

  list(): AtmospherePlugin[] {
    return Array.from(this.plugins.values());
  }

  resolve(id: string | null | undefined): AtmospherePlugin {
    if (id) {
      const exact = this.plugins.get(id);
      if (exact) return exact;
    }
    return (
      this.plugins.get(DEFAULT_ATMOSPHERE_PLUGIN_ID) ??
      this.list()[0] ??
      noneAtmospherePlugin
    );
  }
}

export const atmosphereRegistry = new AtmosphereRegistry();
atmosphereRegistry.register(keplerOrbitalPlugin);
atmosphereRegistry.register(minimalHaloPlugin);
atmosphereRegistry.register(noneAtmospherePlugin);
