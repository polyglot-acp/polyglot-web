const STARS: ReadonlyArray<{
  x: number;
  y: number;
  r: number;
  o: number;
  gold?: boolean;
}> = [
  { x: 11, y: 15, r: 1.1, o: 0.42 },
  { x: 21, y: 24, r: 0.9, o: 0.26 },
  { x: 29, y: 11, r: 1.35, o: 0.54, gold: true },
  { x: 37, y: 18, r: 0.85, o: 0.24 },
  { x: 65, y: 10, r: 0.9, o: 0.28 },
  { x: 74, y: 13, r: 1.2, o: 0.48, gold: true },
  { x: 84, y: 21, r: 0.9, o: 0.3 },
  { x: 91, y: 14, r: 1.1, o: 0.36 },
  { x: 15, y: 74, r: 0.9, o: 0.22 },
  { x: 87, y: 71, r: 1.1, o: 0.28, gold: true },
];

/**
 * Calm, zero-CPU Aerospace Empty-State backdrop mirroring Desktop
 * `EmptyStateAtmosphere`: soft horizon radial halo, dashed Kapton-gold
 * orbital arc with live telemetry marker, and pinpoint deep-field stars.
 */
export function AerospaceAtmosphere() {
  return (
    <div className="aero-atmosphere" aria-hidden="true">
      <div className="aero-atmosphere-halo" />
      <svg
        className="aero-atmosphere-svg"
        viewBox="0 0 1200 720"
        preserveAspectRatio="xMidYMid slice"
      >
        <path
          d="M 100 270 Q 600 25 1100 228"
          fill="none"
          stroke="var(--accent-secondary)"
          strokeWidth="1"
          strokeDasharray="3 7"
          className="aero-orbital-arc"
        />
        <circle cx="772" cy="160" r="2.8" fill="var(--accent-primary)" className="aero-orbital-dot" />
        <circle cx="772" cy="160" r="7.5" fill="var(--accent-primary)" opacity="0.16" />

        <g className="aero-starfield">
          {STARS.map((s, idx) => (
            <circle
              key={idx}
              cx={s.x * 12}
              cy={s.y * 7.2}
              r={s.r}
              fill={s.gold ? "var(--accent-secondary)" : "var(--text-primary)"}
              opacity={s.o}
            />
          ))}
        </g>
      </svg>
    </div>
  );
}
