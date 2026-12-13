export interface SupernovaCompassMarkProps {
  size?: number;
  remoteMode?: boolean;
  className?: string;
}

/**
 * Polyglot signature Supernova-Compass brand emblem — 1:1 vector port of
 * `SupernovaCompassMark` from `polyglot-client/app/lib/ui/design/polyglot_icons.dart`:
 * fine Kapton-gold orbital ring, 4-point accent star (transitions smoothly to
 * remote cyan when targeting a remote node), and orbiting satellite beacon at -45°.
 */
export function SupernovaCompassMark({
  size = 38,
  remoteMode = false,
  className = "",
}: SupernovaCompassMarkProps) {
  const starColor = remoteMode ? "var(--remote-accent)" : "var(--accent-primary)";
  const ringColor = remoteMode ? "var(--remote-accent)" : "var(--accent-secondary)";
  const satColor = remoteMode ? "var(--remote-accent)" : "var(--accent-secondary)";

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 36 36"
      fill="none"
      aria-hidden="true"
      className={`supernova-compass-mark ${remoteMode ? "remote" : ""} ${className}`.trim()}
    >
      {/* Fine orbital ring (r = 0.42 * 36 = 15.12) */}
      <circle
        cx="18"
        cy="18"
        r="15.12"
        stroke={ringColor}
        strokeOpacity="0.48"
        strokeWidth="1.15"
        className="supernova-compass-ring"
      />

      {/* 4-point supernova star (outer = 10.8, inner = 2.34) */}
      <path
        d="M 18 7.2 L 20.34 15.66 L 28.8 18 L 20.34 20.34 L 18 28.8 L 15.66 20.34 L 7.2 18 L 15.66 15.66 Z"
        fill={starColor}
        className="supernova-compass-star"
      />

      {/* Orbiting satellite dot at -45 deg (cx = 28.69, cy = 7.31, r = 2.16) */}
      <g className="supernova-compass-orbit">
        <circle cx="28.69" cy="7.31" r="2.16" fill={satColor} />
      </g>
    </svg>
  );
}
