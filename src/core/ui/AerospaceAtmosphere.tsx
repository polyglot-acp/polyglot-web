import { useEffect, useState } from "react";

import {
  atmosphereRegistry,
  DEFAULT_ATMOSPHERE_PLUGIN_ID,
} from "./atmosphere/registry";

export interface AerospaceAtmosphereProps {
  active?: boolean;
  remoteMode?: boolean;
  pluginId?: string;
  ambientReveal?: boolean;
  options?: Readonly<Record<string, string>>;
}

/**
 * Pluggable empty-state atmosphere host.
 *
 * Mounted persistently on `.main-stage` so plugins can choreograph rapid
 * assembly/disassembly transitions when entering or leaving the Hero view
 * without losing canvas continuity.
 */
export function AerospaceAtmosphere({
  active = true,
  remoteMode = false,
  pluginId = DEFAULT_ATMOSPHERE_PLUGIN_ID,
  ambientReveal = false,
  options,
}: AerospaceAtmosphereProps) {
  const [reducedMotion, setReducedMotion] = useState<boolean>(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
      return false;
    }
    return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  });

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
      return;
    }
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const onChange = () => setReducedMotion(mq.matches);
    mq.addEventListener?.("change", onChange);
    return () => mq.removeEventListener?.("change", onChange);
  }, []);

  const plugin = atmosphereRegistry.resolve(pluginId);
  return <>{plugin.render({ active, remoteMode, reducedMotion, ambientReveal, options })}</>;
}
