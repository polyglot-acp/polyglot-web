import type { AtmospherePlugin } from "../types";

export const minimalHaloPlugin: AtmospherePlugin = {
  id: "minimal-halo",
  label: { zh: "微光氛围", en: "Minimal Glow" },
  description: {
    zh: "仅保留柔和的径向光晕，纯净克制",
    en: "Soft ambient radial glow only, zero geometric lines",
  },
  render: ({ active, remoteMode }) => (
    <div
      className={`aero-atmosphere ${remoteMode ? "remote-mode" : ""} ${
        active ? "is-active" : "is-inactive"
      }`}
      aria-hidden="true"
    >
      <div className={`aero-atmosphere-halo ${remoteMode ? "remote-mode" : ""}`} />
    </div>
  ),
};
