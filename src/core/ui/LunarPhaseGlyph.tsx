import type { RemoteConfigOptionChoice } from "../api/types";

/**
 * Programmatically maps any ACP reasoning effort choice list to a continuous
 * lunar phase in `[0.0, 1.0]` matching `polyglot-client/aerospace_icons.dart`:
 * - `0.0` = New Moon (empty orbital ring for `off` / `none`)
 * - `~0.25` = Waxing Crescent (`low` / `minimal`)
 * - `0.50` = First Quarter (`medium`)
 * - `~0.75` = Waxing Gibbous (`high`)
 * - `1.0` = Full Moon (`xhigh` / maximum)
 */
export function lunarPhaseForChoice(
  options: RemoteConfigOptionChoice[],
  currentValue: string,
): number {
  if (options.length === 0) return 0.5;
  const val = currentValue.toLowerCase().trim();
  if (val === "off" || val === "none" || val === "disabled" || val === "0") {
    return 0.0;
  }

  const hasZero = options.some((o) => {
    const v = o.value.toLowerCase().trim();
    return v === "off" || v === "none" || v === "disabled" || v === "0";
  });

  if (hasZero) {
    const active = options.filter((o) => {
      const v = o.value.toLowerCase().trim();
      return v !== "off" && v !== "none" && v !== "disabled" && v !== "0";
    });
    const idx = active.findIndex((o) => o.value === currentValue);
    if (idx < 0 || active.length === 0) return 0.5;
    if (active.length === 1) return 1.0;
    return (idx + 1) / active.length;
  }

  const idx = options.findIndex((o) => o.value === currentValue);
  if (idx < 0) return 0.5;
  if (options.length === 1) return 1.0;
  return 0.22 + (idx / (options.length - 1)) * 0.78;
}

export interface LunarPhaseGlyphProps {
  phase: number;
  size?: number;
  className?: string;
}

/**
 * Celestial silver/ivory lunar phase glyph rendered in authentic moonlight
 * tones (independent of UI accent color), mirroring Desktop `LunarPhaseIcon`.
 */
export function LunarPhaseGlyph({
  phase,
  size = 13,
  className = "",
}: LunarPhaseGlyphProps) {
  const p = Math.max(0, Math.min(1, phase));
  const r = 6.2;
  const cx = 8;
  const cy = 8;

  // Build illuminated right-side lunar terminator path
  let litPath: string | null = null;
  if (p >= 0.98) {
    litPath = `M ${cx} ${cy - r} A ${r} ${r} 0 1 1 ${cx} ${cy + r} A ${r} ${r} 0 1 1 ${cx} ${cy - r} Z`;
  } else if (p > 0.02) {
    // rx goes from r (crescent at p->0) through 0 (quarter at p=0.5) to r (gibbous at p->1)
    const rx = Math.abs(1 - 2 * p) * r;
    const innerSweep = p < 0.5 ? 0 : 1;
    litPath = `M ${cx} ${cy - r} A ${r} ${r} 0 0 1 ${cx} ${cy + r} A ${rx.toFixed(2)} ${r} 0 0 ${innerSweep} ${cx} ${cy - r} Z`;
  }

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      aria-hidden="true"
      className={`lunar-phase-glyph ${className}`}
    >
      <circle
        cx={cx}
        cy={cy}
        r={r}
        fill="none"
        stroke="var(--lunar-track)"
        strokeWidth="1.25"
        opacity="0.72"
      />
      {litPath && <path d={litPath} fill="var(--lunar-lit)" />}
    </svg>
  );
}
