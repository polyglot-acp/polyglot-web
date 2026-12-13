const STARS: ReadonlyArray<{
  x: number;
  y: number;
  r: number;
  o: number;
  gold?: boolean;
  delay: number;
  dur: number;
}> = [
  { x: 11, y: 15, r: 1.1, o: 0.42, delay: 0.2, dur: 5.4 },
  { x: 21, y: 24, r: 0.9, o: 0.28, delay: 1.8, dur: 6.2 },
  { x: 29, y: 11, r: 1.35, o: 0.54, gold: true, delay: 0.7, dur: 4.8 },
  { x: 37, y: 18, r: 0.85, o: 0.24, delay: 2.6, dur: 6.6 },
  { x: 52, y: 9, r: 0.95, o: 0.32, delay: 1.1, dur: 5.9 },
  { x: 65, y: 10, r: 0.9, o: 0.28, delay: 3.1, dur: 5.2 },
  { x: 74, y: 13, r: 1.25, o: 0.5, gold: true, delay: 0.4, dur: 4.6 },
  { x: 84, y: 21, r: 0.9, o: 0.3, delay: 2.1, dur: 6.0 },
  { x: 91, y: 14, r: 1.1, o: 0.38, delay: 1.4, dur: 5.5 },
  { x: 15, y: 74, r: 0.9, o: 0.24, delay: 2.9, dur: 6.4 },
  { x: 87, y: 71, r: 1.15, o: 0.32, gold: true, delay: 0.9, dur: 5.1 },
];

export interface AerospaceAtmosphereProps {
  remoteMode?: boolean;
}

/**
 * Calm, GPU-composited Aerospace Empty-State backdrop mirroring Desktop
 * `EmptyStateAtmosphere`: breathing horizon radial halo, dashed orbital arc
 * with live radar-pinging telemetry beacon, and gently twinkling deep-field
 * stars. Cross-fades seamlessly into Deep Space Cyan when targeting a remote
 * C2C Desktop Node.
 */
export function AerospaceAtmosphere({ remoteMode = false }: AerospaceAtmosphereProps) {
  const markerFill = remoteMode ? "var(--remote-accent)" : "var(--accent-primary)";
  const arcStroke = remoteMode ? "var(--remote-accent)" : "var(--accent-secondary)";
  return (
    <div
      className={`aero-atmosphere ${remoteMode ? "remote-mode" : ""}`}
      aria-hidden="true"
    >
      <div className={`aero-atmosphere-halo ${remoteMode ? "remote-mode" : ""}`} />
      <svg
        className="aero-atmosphere-svg"
        viewBox="0 0 1200 720"
        preserveAspectRatio="xMidYMid slice"
      >
        {/* Subtle secondary outer orbital ring for depth */}
        <path
          d="M 40 320 Q 600 68 1160 280"
          fill="none"
          stroke={arcStroke}
          strokeWidth="0.75"
          strokeDasharray="2 11"
          className="aero-orbital-arc-secondary"
        />
        {/* Primary horizon orbital arc */}
        <path
          d="M 100 270 Q 600 25 1100 228"
          fill="none"
          stroke={arcStroke}
          strokeWidth="1.05"
          strokeDasharray="3 7"
          className="aero-orbital-arc"
        />

        {/* Live telemetry planet beacon with expanding radar ping */}
        <g className="aero-beacon-group">
          <circle
            cx="772"
            cy="160"
            r="11"
            fill="none"
            stroke={markerFill}
            strokeWidth="1"
            className="aero-beacon-ping"
          />
          <circle
            cx="772"
            cy="160"
            r="7.5"
            fill={markerFill}
            className="aero-beacon-glow"
          />
          <circle
            cx="772"
            cy="160"
            r="2.9"
            fill={markerFill}
            className="aero-orbital-dot"
          />
        </g>

        <g className="aero-starfield">
          {STARS.map((s, idx) => (
            <circle
              key={idx}
              cx={s.x * 12}
              cy={s.y * 7.2}
              r={s.r}
              fill={s.gold ? arcStroke : "var(--text-primary)"}
              className="aero-star-twinkle"
              style={{
                opacity: s.o,
                animationDelay: `${s.delay}s`,
                animationDuration: `${s.dur}s`,
              }}
            />
          ))}
        </g>
      </svg>
    </div>
  );
}
