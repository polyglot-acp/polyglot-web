import { useEffect, useRef } from "react";

import {
  ASTRO_PLATE,
  ASTRO_VIEWBOX_H,
  ASTRO_VIEWBOX_W,
  AU_LIGHT_TIME_SEC,
  CISLUNAR_DAYS_PER_REAL_SEC,
  CISLUNAR_INITIAL_SIM_DAYS,
  CISLUNAR_PLATE,
  computeJulianDate,
  computeLunarPhaseFraction,
  decodeTelemetryText,
  EARTH_MARS_DAYS_PER_REAL_SEC,
  EARTH_MARS_INITIAL_SIM_DAYS,
  evaluateCislunarProbeAtDays,
  evaluateCislunarSystemAtDays,
  evaluateEarthMarsSystemAtDays,
  evaluateKeplerPoint,
  formatLightTime,
  unprojectPointerToOrbitalPlane,
  type OrbitalCamera,
  type OrbitalComplexity,
  type OrbitalSystemId,
  type Point2D,
  type Point3D,
} from "../../astrodynamics";
import type { AtmospherePlugin, AtmospherePluginOption } from "../types";

interface TelemetryTarget {
  id: string;
  screenX: number;
  screenY: number;
  title: string;
  subtitle: string;
  isPrimary?: boolean;
}

type Rgb = [number, number, number];

interface Palette {
  isDark: boolean;
  darkMix: number;
  primaryRgb: Rgb;
  orbitalRgb: Rgb;
  textPrimaryRgb: Rgb;
  textMutedRgb: Rgb;
  bgBaseRgb: Rgb;
}

const DEG_TO_RAD = Math.PI / 180;
const FONT_TITLE = `400 8.5px "Silkscreen", "JetBrains Mono", monospace`;
const FONT_SUB = `400 7.5px "Silkscreen", "JetBrains Mono", monospace`;

const EARTH_MARS_CYCLE_STD = [
  "probe",
  "earth",
  "mars",
  "l4",
  "apoapsis",
  "periapsis",
  "star:polaris",
  "star:navi",
];
const EARTH_MARS_CYCLE_RICH = [
  "probe",
  "earth",
  "mars",
  "l4",
  "l5",
  "asc_node",
  "dso:m31",
  "periapsis",
  "apoapsis",
  "star:polaris",
  "dso:m51",
];
const CISLUNAR_CYCLE_STD = [
  "probe",
  "moon",
  "perilune",
  "tli",
  "em_l1",
  "star:polaris",
  "star:navi",
];
const CISLUNAR_CYCLE_RICH = [
  "probe",
  "gateway",
  "moon",
  "em_l2",
  "em_l4",
  "em_l5",
  "perilune",
  "tli",
  "dso:m31",
  "star:polaris",
  "dso:m81",
];

// ============================================================================
// Precomputed Zero-Allocation Static Geometry Buffers (computed once at load)
// ============================================================================

const {
  focus: PLATE_FOCUS,
  r1: PLATE_R1,
  r2: PLATE_R2,
  rVenus: PLATE_R_VENUS,
  eccentricity: PLATE_E,
  semiLatusRectum: PLATE_P,
  omegaDeg: PLATE_OMEGA,
} = ASTRO_PLATE;

function buildCircleBuffer(radius: number, startDeg: number, dir: 1 | -1): Float32Array {
  const buf = new Float32Array(361 * 2);
  for (let step = 0; step <= 360; step++) {
    const rad = (startDeg + dir * step) * DEG_TO_RAD;
    buf[step * 2] = radius * Math.cos(rad);
    buf[step * 2 + 1] = radius * Math.sin(rad);
  }
  return buf;
}

function packPoints2D(pts: ReadonlyArray<Point2D>): Float32Array {
  const buf = new Float32Array(pts.length * 2);
  for (let i = 0; i < pts.length; i++) {
    buf[i * 2] = pts[i].x;
    buf[i * 2 + 1] = pts[i].y;
  }
  return buf;
}

function packPoints3D(pts: ReadonlyArray<Point3D>): Float32Array {
  const buf = new Float32Array(pts.length * 3);
  for (let i = 0; i < pts.length; i++) {
    buf[i * 3] = pts[i].x;
    buf[i * 3 + 1] = pts[i].y;
    buf[i * 3 + 2] = pts[i].z;
  }
  return buf;
}

// Earth-Mars buffers
const R1_RING_XY = buildCircleBuffer(PLATE_R1, PLATE_OMEGA, 1);
const R2_RING_XY = buildCircleBuffer(PLATE_R2, PLATE_OMEGA + 180, -1);
const VENUS_RING_XY = buildCircleBuffer(PLATE_R_VENUS, 0, 1);
const INCLINED_RING_XYZ = packPoints3D(ASTRO_PLATE.inclinedRing3D);

const TRANSFER_XY = new Float32Array(181 * 2);
for (let nu = 0; nu <= 180; nu++) {
  const pt = evaluateKeplerPoint(PLATE_FOCUS, PLATE_P, PLATE_E, PLATE_OMEGA, nu);
  TRANSFER_XY[nu * 2] = pt.x - PLATE_FOCUS.x;
  TRANSFER_XY[nu * 2 + 1] = pt.y - PLATE_FOCUS.y;
}
const RETURN_STEPS = 120;
const RETURN_XY = new Float32Array((RETURN_STEPS + 1) * 2);
for (let i = 0; i <= RETURN_STEPS; i++) {
  const nu = 180 + i * 1.5;
  const pt = evaluateKeplerPoint(PLATE_FOCUS, PLATE_P, PLATE_E, PLATE_OMEGA, nu);
  RETURN_XY[i * 2] = pt.x - PLATE_FOCUS.x;
  RETURN_XY[i * 2 + 1] = pt.y - PLATE_FOCUS.y;
}

// Cislunar buffers
const CIS_LEO_RING_XY = buildCircleBuffer(CISLUNAR_PLATE.rLeo, CISLUNAR_PLATE.moonAngleDeg + 180, 1);
const CIS_MOON_RING_XY = buildCircleBuffer(CISLUNAR_PLATE.rMoon, CISLUNAR_PLATE.moonAngleDeg, -1);
const CIS_OUTBOUND_XY = packPoints2D(CISLUNAR_PLATE.freeReturnOutbound);
const CIS_INBOUND_XY = packPoints2D(CISLUNAR_PLATE.freeReturnInbound);
const CIS_DRO_XY = packPoints2D(CISLUNAR_PLATE.droPoints);
const CIS_ROCHE_EARTH_XY = packPoints2D(CISLUNAR_PLATE.rocheEarthLobe);
const CIS_ROCHE_MOON_XY = packPoints2D(CISLUNAR_PLATE.rocheMoonLobe);
const CIS_NRHO_XYZ = packPoints3D(CISLUNAR_PLATE.nrhoPoints3D);

interface StaticTick {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  angleFromStart: number;
}

function buildTicksByTier(
  ticks: ReadonlyArray<{ x1: number; y1: number; x2: number; y2: number; tier: string; angleDeg: number }>,
  focusX: number,
  focusY: number,
  startDeg: number,
): readonly [StaticTick[], StaticTick[], StaticTick[]] {
  const out: [StaticTick[], StaticTick[], StaticTick[]] = [[], [], []];
  for (const t of ticks) {
    const tierIdx = t.tier === "major" ? 2 : t.tier === "medium" ? 1 : 0;
    out[tierIdx].push({
      x1: t.x1 - focusX,
      y1: t.y1 - focusY,
      x2: t.x2 - focusX,
      y2: t.y2 - focusY,
      angleFromStart: (((startDeg - t.angleDeg) % 360) + 360) % 360,
    });
  }
  return out;
}

const EM_TICKS_BY_TIER = buildTicksByTier(
  ASTRO_PLATE.protractorTicks,
  PLATE_FOCUS.x,
  PLATE_FOCUS.y,
  PLATE_OMEGA + 180,
);
const CIS_TICKS_BY_TIER = buildTicksByTier(
  CISLUNAR_PLATE.protractorTicks,
  0,
  0,
  CISLUNAR_PLATE.moonAngleDeg,
);

// Equal-area Keplerian wedge spans (periapsis +-11 deg vs apoapsis +-4.85 deg -> same area!)
const PERI_SECTOR_POINTS: Point2D[] = [];
for (let nu = -11; nu <= 11; nu += 2) {
  const pt = evaluateKeplerPoint(PLATE_FOCUS, PLATE_P, PLATE_E, PLATE_OMEGA, (nu + 360) % 360);
  PERI_SECTOR_POINTS.push({ x: pt.x - PLATE_FOCUS.x, y: pt.y - PLATE_FOCUS.y });
}
const APO_SECTOR_POINTS: Point2D[] = [];
for (let nu = 175.15; nu <= 184.85; nu += 1.2) {
  const pt = evaluateKeplerPoint(PLATE_FOCUS, PLATE_P, PLATE_E, PLATE_OMEGA, nu);
  APO_SECTOR_POINTS.push({ x: pt.x - PLATE_FOCUS.x, y: pt.y - PLATE_FOCUS.y });
}

// ============================================================================
// Pure Math & Color Utilities
// ============================================================================

function clamp01(v: number): number {
  return v <= 0 ? 0 : v >= 1 ? 1 : v;
}

function easeOutCubic(t: number): number {
  const c = clamp01(t);
  const inv = 1 - c;
  return 1 - inv * inv * inv;
}

function stageProgress(p: number, start: number, end: number): number {
  if (end <= start) return p >= end ? 1 : 0;
  return easeOutCubic((p - start) / (end - start));
}

function rgbCss(c: Rgb): string {
  return `rgb(${Math.round(c[0])},${Math.round(c[1])},${Math.round(c[2])})`;
}

function lerpRgb(cur: Rgb, dst: Rgb, t: number): number {
  const d0 = dst[0] - cur[0];
  const d1 = dst[1] - cur[1];
  const d2 = dst[2] - cur[2];
  cur[0] += d0 * t;
  cur[1] += d1 * t;
  cur[2] += d2 * t;
  return Math.abs(d0) + Math.abs(d1) + Math.abs(d2);
}

function clonePalette(p: Palette): Palette {
  return {
    isDark: p.isDark,
    darkMix: p.darkMix,
    primaryRgb: [...p.primaryRgb],
    orbitalRgb: [...p.orbitalRgb],
    textPrimaryRgb: [...p.textPrimaryRgb],
    textMutedRgb: [...p.textMutedRgb],
    bgBaseRgb: [...p.bgBaseRgb],
  };
}

function parseColorRgb(color: string, fallback: Rgb): Rgb {
  const c = color.trim();
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(c);
  if (hex) {
    const h = hex[1];
    if (h.length === 3) {
      return [
        parseInt(h[0] + h[0], 16),
        parseInt(h[1] + h[1], 16),
        parseInt(h[2] + h[2], 16),
      ];
    }
    return [
      parseInt(h.slice(0, 2), 16),
      parseInt(h.slice(2, 4), 16),
      parseInt(h.slice(4, 6), 16),
    ];
  }
  const rgb = /rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)/i.exec(c);
  if (rgb) {
    return [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])];
  }
  return fallback;
}

function readPalette(remoteMode: boolean): Palette {
  const root = document.documentElement;
  const style = getComputedStyle(root);
  const isDark = root.getAttribute("data-theme") !== "light";
  const accentPrimary = style.getPropertyValue("--accent-primary").trim() || "#f06428";
  const accentSecondary = style.getPropertyValue("--accent-secondary").trim() || "#d9a45b";
  const remoteAccent =
    style.getPropertyValue("--remote-accent").trim() || (isDark ? "#38bdf8" : "#0284c7");
  const textPrimary =
    style.getPropertyValue("--text-primary").trim() || (isDark ? "#edf0f7" : "#181a24");
  const textMuted =
    style.getPropertyValue("--text-muted").trim() || (isDark ? "#6b7285" : "#6b7080");
  const bgBase =
    style.getPropertyValue("--bg-base").trim() || (isDark ? "#0d0f16" : "#f7f5f0");

  const primaryStr = remoteMode ? remoteAccent : accentPrimary;
  const orbitalStr = remoteMode ? remoteAccent : accentSecondary;

  return {
    isDark,
    darkMix: isDark ? 1 : 0,
    primaryRgb: parseColorRgb(primaryStr, [240, 100, 40]),
    orbitalRgb: parseColorRgb(orbitalStr, [217, 164, 91]),
    textPrimaryRgb: parseColorRgb(textPrimary, isDark ? [237, 240, 247] : [24, 26, 36]),
    textMutedRgb: parseColorRgb(textMuted, isDark ? [107, 114, 133] : [107, 112, 128]),
    bgBaseRgb: parseColorRgb(bgBase, isDark ? [13, 15, 22] : [247, 245, 240]),
  };
}

function heroCalmWeight(x: number, y: number, w: number, h: number, revealMix: number): number {
  if (revealMix >= 0.995) return 1.0;
  const cx = w * 0.5;
  const cy = h * 0.47;
  const rx = Math.min(365, w * 0.34);
  const ry = Math.min(205, h * 0.3);
  const nx = (x - cx) / Math.max(1, rx);
  const ny = (y - cy) / Math.max(1, ry);
  const d = Math.hypot(nx, ny);
  let base = 1.0;
  if (d <= 0.48) {
    base = 0.25;
  } else if (d < 1.25) {
    const t = (d - 0.48) / (1.25 - 0.48);
    base = 0.25 + 0.75 * (t * t * (3 - 2 * t));
  }
  return base + (1.0 - base) * revealMix;
}

// ============================================================================
// High-Performance DPR-Native Canvas Component (2 Systems x 2 Complexities)
// ============================================================================

function KeplerOrbitalCanvas({
  active,
  remoteMode,
  reducedMotion,
  ambientReveal = false,
  system = "earth-mars",
  complexity = "standard",
}: {
  active: boolean;
  remoteMode: boolean;
  reducedMotion: boolean;
  ambientReveal?: boolean;
  system?: OrbitalSystemId;
  complexity?: OrbitalComplexity;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const activeRef = useRef(active);
  const remoteModeRef = useRef(remoteMode);
  const ambientRevealRef = useRef(ambientReveal);
  const systemRef = useRef<OrbitalSystemId>(system);
  const complexityRef = useRef<OrbitalComplexity>(complexity);
  const targetPaletteRef = useRef<Palette | null>(null);
  const wakeLoopRef = useRef<(() => void) | null>(null);
  const forceStaticRepaintRef = useRef<(() => void) | null>(null);

  activeRef.current = active;
  remoteModeRef.current = remoteMode;
  ambientRevealRef.current = ambientReveal;
  systemRef.current = system;
  complexityRef.current = complexity;

  useEffect(() => {
    if (typeof window === "undefined") return;
    targetPaletteRef.current = readPalette(remoteMode);
    if (reducedMotion) {
      forceStaticRepaintRef.current?.();
    } else {
      wakeLoopRef.current?.();
    }
  }, [active, remoteMode, ambientReveal, reducedMotion, system, complexity]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || typeof window === "undefined") return;
    if (typeof navigator !== "undefined" && /jsdom/i.test(navigator.userAgent)) return;
    const ctx = canvas.getContext("2d", { alpha: true });
    if (!ctx) return;

    let cssW = 0;
    let cssH = 0;
    let scaleX = 1;
    let scaleY = 1;
    let pendingCssW = 0;
    let pendingCssH = 0;
    let pendingBackingW = 0;
    let pendingBackingH = 0;
    let needsResize = false;

    const initialPal = readPalette(remoteModeRef.current);
    targetPaletteRef.current = initialPal;
    const curPalette = clonePalette(initialPal);
    let revealMix = ambientRevealRef.current ? 1 : 0;
    let richMix = complexityRef.current === "rich" ? 1 : 0;
    let lastSystem: OrbitalSystemId = systemRef.current;
    let assembly = reducedMotion ? (activeRef.current ? 1 : 0) : activeRef.current ? 0.04 : 0;
    let wasActive = activeRef.current;

    let pointerActive = false;
    let pointerScreenX = 0;
    let pointerScreenY = 0;
    let lastPointerMoveAt = 0;
    let targetNormX = 0;
    let targetNormY = 0;
    let normX = 0;
    let normY = 0;

    // Single unified physical simulation clock (in simulated Earth days) per system
    const jdStartBase = computeJulianDate(Date.now());
    let earthMarsSimDays = EARTH_MARS_INITIAL_SIM_DAYS;
    let cislunarSimDays = CISLUNAR_INITIAL_SIM_DAYS;
    let lastRenderAt = performance.now();

    let lockedId = "probe";
    let lockAcquiredAt = lastRenderAt;
    let autoCycleIndex = 0;
    let lastAutoSwitchAt = lastRenderAt;
    let rafId = 0;

    let cachedHaloGrad: CanvasGradient | null = null;
    let cachedHaloKey = "";
    let cachedScrimGrad: CanvasGradient | null = null;
    let cachedScrimKey = "";

    const targets: TelemetryTarget[] = [];

    const queueBackingSize = (
      rectW: number,
      rectH: number,
      physW?: number,
      physH?: number,
    ) => {
      if (rectW <= 0 || rectH <= 0) return;
      const dpr = window.devicePixelRatio || 1;
      const backingW = Math.max(1, Math.round(physW ?? rectW * dpr));
      const backingH = Math.max(1, Math.round(physH ?? rectH * dpr));
      if (
        backingW === pendingBackingW &&
        backingH === pendingBackingH &&
        Math.abs(rectW - pendingCssW) < 0.25 &&
        Math.abs(rectH - pendingCssH) < 0.25
      ) {
        return;
      }
      pendingCssW = rectW;
      pendingCssH = rectH;
      pendingBackingW = backingW;
      pendingBackingH = backingH;
      needsResize = true;
    };

    const syncFromRect = () => {
      const rect = canvas.getBoundingClientRect();
      queueBackingSize(rect.width, rect.height);
    };

    syncFromRect();

    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined") {
      ro = new ResizeObserver((entries) => {
        const entry = entries[0];
        if (!entry) return;
        const rect = canvas.getBoundingClientRect();
        const dpBox = entry.devicePixelContentBoxSize?.[0];
        if (dpBox && dpBox.inlineSize > 0 && dpBox.blockSize > 0) {
          queueBackingSize(rect.width, rect.height, dpBox.inlineSize, dpBox.blockSize);
        } else {
          queueBackingSize(rect.width, rect.height);
        }
        if (reducedMotion) renderFrame(performance.now(), 0);
      });
      try {
        ro.observe(canvas, { box: "device-pixel-content-box" });
      } catch {
        ro.observe(canvas);
      }
    }

    const mo = new MutationObserver(() => {
      targetPaletteRef.current = readPalette(remoteModeRef.current);
      if (reducedMotion) renderFrame(performance.now(), 0);
    });
    mo.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-theme", "data-accent"],
    });

    const onPointerMove = (e: PointerEvent) => {
      if (e.pointerType === "touch") return;
      const rect = canvas.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      pointerScreenX = e.clientX - rect.left;
      pointerScreenY = e.clientY - rect.top;
      pointerActive =
        pointerScreenX >= 0 &&
        pointerScreenX <= rect.width &&
        pointerScreenY >= 0 &&
        pointerScreenY <= rect.height;
      targetNormX = Math.max(-1, Math.min(1, (pointerScreenX / rect.width - 0.5) * 2));
      targetNormY = Math.max(-1, Math.min(1, (pointerScreenY / rect.height - 0.5) * 2));
      lastPointerMoveAt = performance.now();
    };

    const onPointerLeave = () => {
      pointerActive = false;
      targetNormX = 0;
      targetNormY = 0;
      lastPointerMoveAt = performance.now();
    };

    window.addEventListener("pointermove", onPointerMove, { passive: true });
    document.addEventListener("pointerleave", onPointerLeave, { passive: true });
    window.addEventListener("blur", onPointerLeave);

    const drawReticleAndTelemetry = (
      target: TelemetryTarget,
      now: number,
      pal: Palette,
      isUserHovered: boolean,
      telemetryAlpha: number,
    ) => {
      if (telemetryAlpha <= 0.01) return;
      const elapsed = now - lockAcquiredAt;
      const decodeProgress = reducedMotion ? 1 : Math.min(1, elapsed / 280);
      const frameSeed = Math.floor(now / 36);

      const flickerWave = reducedMotion
        ? 1
        : 0.9 +
          0.1 *
            (0.62 * Math.sin(now * 0.0085) + 0.38 * Math.sin(now * 0.031 + 1.4));
      const baseAlpha = (pal.isDark ? 0.72 : 0.82) * flickerWave * telemetryAlpha;
      const accentColor = rgbCss(target.isPrimary ? pal.primaryRgb : pal.orbitalRgb);
      const textPrimaryStr = rgbCss(pal.textPrimaryRgb);

      const b = isUserHovered ? 9 : 7.5;
      const leg = 3.5;
      const bx = Math.round(target.screenX) + 0.5;
      const by = Math.round(target.screenY) + 0.5;

      ctx.strokeStyle = accentColor;
      ctx.lineWidth = 1;
      ctx.lineCap = "square";
      ctx.lineJoin = "miter";
      ctx.globalAlpha = Math.min(0.9, baseAlpha * (isUserHovered ? 1.15 : 0.88));

      ctx.beginPath();
      ctx.moveTo(bx - b, by - b + leg);
      ctx.lineTo(bx - b, by - b);
      ctx.lineTo(bx - b + leg, by - b);

      ctx.moveTo(bx + b - leg, by - b);
      ctx.lineTo(bx + b, by - b);
      ctx.lineTo(bx + b, by - b + leg);

      ctx.moveTo(bx - b, by + b - leg);
      ctx.lineTo(bx - b, by + b);
      ctx.lineTo(bx - b + leg, by + b);

      ctx.moveTo(bx + b - leg, by + b);
      ctx.lineTo(bx + b, by + b);
      ctx.lineTo(bx + b, by + b - leg);
      ctx.stroke();

      const isCompactViewport = cssW < 540;
      const marginGuard = isCompactViewport ? 148 : 176;
      const isRightSide = target.screenX >= cssW * 0.5;
      const placeLeft = isRightSide
        ? target.screenX > cssW - marginGuard
        : target.screenX > marginGuard;
      const nearComposerBand =
        target.screenY > cssH * 0.42 && target.screenY < cssH * 0.64;
      const placeBelow = target.screenY < 86;
      const dirX = placeLeft ? -1 : 1;
      const dirY = placeBelow ? 1 : -1;

      const legDiag = isCompactViewport ? 12 : 18;
      const legVert = isCompactViewport ? 10 : nearComposerBand && placeLeft ? 28 : 14;
      const legHoriz = isCompactViewport ? 10 : 14;
      const elbowX = Math.round(bx + dirX * legDiag) + 0.5;
      const elbowY = Math.round(by + dirY * legVert) + 0.5;
      const railEndX = Math.round(elbowX + dirX * legHoriz) + 0.5;

      ctx.globalAlpha = baseAlpha * 0.66;
      ctx.beginPath();
      ctx.moveTo(bx + dirX * (b + 2), by + dirY * 3);
      ctx.lineTo(elbowX, elbowY);
      ctx.lineTo(railEndX, elbowY);
      ctx.stroke();

      const decodedTitle = decodeTelemetryText(target.title, decodeProgress, frameSeed);
      const decodedSub = decodeTelemetryText(
        target.subtitle,
        Math.max(0, (decodeProgress - 0.14) / 0.86),
        frameSeed + 19,
      );
      const cursorOn = !reducedMotion && Math.floor(now / 460) % 2 === 0;

      const cursorW = 5;
      const cursorH = 7;
      const cursorGap = 4;
      const textX = Math.round(railEndX + dirX * 6);
      const textY = Math.round(elbowY - 3);

      ctx.textAlign = placeLeft ? "right" : "left";
      ctx.textBaseline = "alphabetic";

      ctx.font = FONT_TITLE;
      ctx.fillStyle = accentColor;
      ctx.globalAlpha = Math.min(0.94, baseAlpha * 1.12);
      const titleX = placeLeft ? textX - (cursorW + cursorGap) : textX;
      ctx.fillText(decodedTitle, titleX, textY);

      if (cursorOn) {
        const cursorX = placeLeft
          ? textX - cursorW
          : Math.round(titleX + ctx.measureText(decodedTitle).width + cursorGap);
        ctx.fillRect(cursorX, textY - cursorH, cursorW, cursorH);
      }

      ctx.font = FONT_SUB;
      ctx.fillStyle = textPrimaryStr;
      ctx.globalAlpha = baseAlpha * (pal.isDark ? 0.66 : 0.76);
      ctx.fillText(decodedSub, textX, textY + 12);
    };

    let isHighActivity = true;

    // eslint-disable-next-line complexity -- legacy canvas render loop (238/30); split in follow-up refactor.
    const renderFrame = (now: number, dtSec: number) => {
      if (needsResize && pendingBackingW > 0 && pendingBackingH > 0) {
        needsResize = false;
        if (canvas.width !== pendingBackingW || canvas.height !== pendingBackingH) {
          canvas.width = pendingBackingW;
          canvas.height = pendingBackingH;
        }
        cssW = pendingCssW;
        cssH = pendingCssH;
        scaleX = pendingBackingW / cssW;
        scaleY = pendingBackingH / cssH;
        cachedHaloKey = "";
        cachedScrimKey = "";
      }
      if (cssW <= 1 || cssH <= 1) return;

      const wantActive = activeRef.current;
      const curSystem = systemRef.current;
      const wantRich = complexityRef.current === "rich" ? 1 : 0;

      if (curSystem !== lastSystem) {
        lastSystem = curSystem;
        autoCycleIndex = 0;
        lockedId = "probe";
        lockAcquiredAt = now + 120;
        if (!reducedMotion && wantActive) {
          assembly = Math.min(assembly, 0.14);
        }
      }

      if (wantActive && !wasActive) {
        lockAcquiredAt = now + 180;
      }
      wasActive = wantActive;

      if (reducedMotion) {
        assembly = wantActive ? 1 : 0;
        richMix = wantRich;
      } else if (dtSec > 0) {
        const targetAsm = wantActive ? 1 : 0;
        const speed = wantActive ? 2.25 : 3.45;
        if (assembly < targetAsm) {
          assembly = Math.min(1, assembly + dtSec * speed);
        } else if (assembly > targetAsm) {
          assembly = Math.max(0, assembly - dtSec * speed);
        }
        const richT = 1 - Math.exp(-dtSec * 4.5);
        richMix += (wantRich - richMix) * richT;
        if (Math.abs(wantRich - richMix) < 0.002) richMix = wantRich;
      }

      ctx.setTransform(scaleX, 0, 0, scaleY, 0, 0);
      ctx.clearRect(0, 0, cssW, cssH);

      if (assembly <= 0.001) {
        isHighActivity = false;
        return;
      }

      const starsP = stageProgress(assembly, 0.0, 0.38);
      const ringsP = stageProgress(assembly, 0.08, 0.68);
      const conicP = stageProgress(assembly, 0.32, 0.86);
      const nodesP = stageProgress(assembly, 0.48, 0.92);
      const telemetryP = stageProgress(assembly, 0.64, 1.0);
      const reticleP = stageProgress(assembly, 0.02, 0.42);
      const easedAsm = easeOutCubic(assembly);
      const assemblyScale = wantActive
        ? 0.94 + 0.06 * easedAsm
        : 1.0 + 0.055 * (1 - easedAsm);
      const entryTiltBoost = (1 - easedAsm) * (wantActive ? 14 : -12);

      const dstPal = targetPaletteRef.current ?? curPalette;
      const colorT = reducedMotion || dtSec === 0 ? 1 : 1 - Math.exp(-dtSec * 9.5);
      const colorDelta =
        lerpRgb(curPalette.primaryRgb, dstPal.primaryRgb, colorT) +
        lerpRgb(curPalette.orbitalRgb, dstPal.orbitalRgb, colorT) +
        lerpRgb(curPalette.textPrimaryRgb, dstPal.textPrimaryRgb, colorT) +
        lerpRgb(curPalette.textMutedRgb, dstPal.textMutedRgb, colorT) +
        lerpRgb(curPalette.bgBaseRgb, dstPal.bgBaseRgb, colorT);
      curPalette.darkMix += (dstPal.darkMix - curPalette.darkMix) * colorT;
      curPalette.isDark = dstPal.isDark;

      const targetReveal = ambientRevealRef.current && wantActive ? 1 : 0;
      const revealDelta = Math.abs(targetReveal - revealMix);
      const revealRate = targetReveal > revealMix ? 1.45 : 7.5;
      const revealT = reducedMotion || dtSec === 0 ? 1 : 1 - Math.exp(-dtSec * revealRate);
      revealMix += (targetReveal - revealMix) * revealT;

      const lerp = reducedMotion ? 1 : 1 - Math.exp(-dtSec * 6.5);
      const camDelta = Math.abs(targetNormX - normX) + Math.abs(targetNormY - normY);
      normX += (targetNormX - normX) * lerp;
      normY += (targetNormY - normY) * lerp;

      isHighActivity =
        (assembly > 0.001 && assembly < 0.999) ||
        Math.abs(wantRich - richMix) > 0.005 ||
        colorDelta > 1.5 ||
        revealDelta > 0.005 ||
        camDelta > 0.004 ||
        now - lastPointerMoveAt < 550 ||
        now - lockAcquiredAt < 340;

      const pal = curPalette;
      const primaryColor = rgbCss(pal.primaryRgb);
      const orbitalColor = rgbCss(pal.orbitalRgb);
      const textPrimaryColor = rgbCss(pal.textPrimaryRgb);
      const textMutedColor = rgbCss(pal.textMutedRgb);
      const bgBaseColor = rgbCss(pal.bgBaseRgb);

      // Step ONE unified physical simulation clock per system (zero per-body fudge factors!)
      if (!reducedMotion && dtSec > 0) {
        if (curSystem === "earth-mars") {
          earthMarsSimDays += dtSec * EARTH_MARS_DAYS_PER_REAL_SEC;
        } else {
          cislunarSimDays += dtSec * CISLUNAR_DAYS_PER_REAL_SEC;
        }
      }

      ctx.lineJoin = "round";
      ctx.lineCap = "round";
      ctx.setLineDash([]);
      ctx.lineDashOffset = 0;

      const scaleFit = Math.max(cssW / ASTRO_VIEWBOX_W, cssH / ASTRO_VIEWBOX_H);
      const offsetX = (cssW - ASTRO_VIEWBOX_W * scaleFit) * 0.5;
      const offsetY = (cssH - ASTRO_VIEWBOX_H * scaleFit) * 0.5;

      const pitchDeg = 25 + normY * 11.5 + entryTiltBoost;
      const yawDeg = -normX * 14.5;
      const focusScreenX = cssW * 0.5;
      const focusScreenY = cssW < 560 ? cssH * 0.52 : cssH * 0.54;
      const baseOrbitScale =
        cssW < 560
          ? Math.min(cssW / 760, cssH / 680)
          : Math.min(cssW / 910, cssH / 660);
      const orbitScale = baseOrbitScale * assemblyScale;

      const pitchRad = pitchDeg * DEG_TO_RAD;
      const yawRad = yawDeg * DEG_TO_RAD;
      const cy = Math.cos(yawRad);
      const sy = Math.sin(yawRad);
      const cp = Math.cos(pitchRad);
      const sp = Math.sin(pitchRad);
      const focalLen = 2100;

      const projX = (ox: number, oy: number, oz = 0): number => {
        const x = ox * orbitScale;
        const y = oy * orbitScale;
        const z = oz * orbitScale;
        const x1 = x * cy + z * sy;
        const z1 = -x * sy + z * cy;
        const z2 = y * sp + z1 * cp;
        const denom = focalLen - z2 > 240 ? focalLen - z2 : 240;
        return focusScreenX + x1 * (focalLen / denom);
      };
      const projY = (ox: number, oy: number, oz = 0): number => {
        const x = ox * orbitScale;
        const y = oy * orbitScale;
        const z = oz * orbitScale;
        const z1 = -x * sy + z * cy;
        const y2 = y * cp - z1 * sp;
        const z2 = y * sp + z1 * cp;
        const denom = focalLen - z2 > 240 ? focalLen - z2 : 240;
        return focusScreenY + y2 * (focalLen / denom);
      };

      const traceFloat32Ring = (buf: Float32Array, count: number, close: boolean) => {
        if (count < 2) return;
        ctx.beginPath();
        for (let i = 0; i < count; i++) {
          const ox = buf[i * 2] * orbitScale;
          const oy = buf[i * 2 + 1] * orbitScale;
          const x1 = ox * cy;
          const z1 = -ox * sy;
          const y2 = oy * cp - z1 * sp;
          const z2 = oy * sp + z1 * cp;
          const s = focalLen / (focalLen - z2 > 240 ? focalLen - z2 : 240);
          const sx = focusScreenX + x1 * s;
          const sy2 = focusScreenY + y2 * s;
          if (i === 0) ctx.moveTo(sx, sy2);
          else ctx.lineTo(sx, sy2);
        }
        if (close) ctx.closePath();
        ctx.stroke();
      };

      const traceFloat32Ring3D = (buf: Float32Array, count: number, close: boolean) => {
        if (count < 2) return;
        ctx.beginPath();
        for (let i = 0; i < count; i++) {
          const ox = buf[i * 3] * orbitScale;
          const oy = buf[i * 3 + 1] * orbitScale;
          const oz = buf[i * 3 + 2] * orbitScale;
          const x1 = ox * cy + oz * sy;
          const z1 = -ox * sy + oz * cy;
          const y2 = oy * cp - z1 * sp;
          const z2 = oy * sp + z1 * cp;
          const s = focalLen / (focalLen - z2 > 240 ? focalLen - z2 : 240);
          const sx = focusScreenX + x1 * s;
          const sy2 = focusScreenY + y2 * s;
          if (i === 0) ctx.moveTo(sx, sy2);
          else ctx.lineTo(sx, sy2);
        }
        if (close) ctx.closePath();
        ctx.stroke();
      };

      const traceFloat32RingRotated = (
        buf: Float32Array,
        count: number,
        close: boolean,
        cosR: number,
        sinR: number,
      ) => {
        if (count < 2) return;
        ctx.beginPath();
        for (let i = 0; i < count; i++) {
          const bx = buf[i * 2];
          const by = buf[i * 2 + 1];
          const ox = (bx * cosR - by * sinR) * orbitScale;
          const oy = (bx * sinR + by * cosR) * orbitScale;
          const x1 = ox * cy;
          const z1 = -ox * sy;
          const y2 = oy * cp - z1 * sp;
          const z2 = oy * sp + z1 * cp;
          const s = focalLen / (focalLen - z2 > 240 ? focalLen - z2 : 240);
          const sx = focusScreenX + x1 * s;
          const sy2 = focusScreenY + y2 * s;
          if (i === 0) ctx.moveTo(sx, sy2);
          else ctx.lineTo(sx, sy2);
        }
        if (close) ctx.closePath();
        ctx.stroke();
      };

      const traceFloat32Ring3DRotated = (
        buf: Float32Array,
        count: number,
        close: boolean,
        cosR: number,
        sinR: number,
      ) => {
        if (count < 2) return;
        ctx.beginPath();
        for (let i = 0; i < count; i++) {
          const bx = buf[i * 3];
          const by = buf[i * 3 + 1];
          const ox = (bx * cosR - by * sinR) * orbitScale;
          const oy = (bx * sinR + by * cosR) * orbitScale;
          const oz = buf[i * 3 + 2] * orbitScale;
          const x1 = ox * cy + oz * sy;
          const z1 = -ox * sy + oz * cy;
          const y2 = oy * cp - z1 * sp;
          const z2 = oy * sp + z1 * cp;
          const s = focalLen / (focalLen - z2 > 240 ? focalLen - z2 : 240);
          const sx = focusScreenX + x1 * s;
          const sy2 = focusScreenY + y2 * s;
          if (i === 0) ctx.moveTo(sx, sy2);
          else ctx.lineTo(sx, sy2);
        }
        if (close) ctx.closePath();
        ctx.stroke();
      };

      // 1. Cached ambient focal glow
      const haloKey = `${Math.round(cssW)}:${Math.round(cssH)}:${primaryColor}:${orbitalColor}`;
      if (haloKey !== cachedHaloKey || !cachedHaloGrad) {
        const g = ctx.createRadialGradient(
          focusScreenX,
          focusScreenY,
          0,
          focusScreenX,
          focusScreenY,
          Math.max(240, Math.min(540, cssW * 0.4)),
        );
        g.addColorStop(0, primaryColor);
        g.addColorStop(0.45, orbitalColor);
        g.addColorStop(1, "transparent");
        cachedHaloGrad = g;
        cachedHaloKey = haloKey;
      }
      ctx.globalAlpha = (pal.isDark ? 0.08 : 0.042) * ringsP;
      ctx.fillStyle = cachedHaloGrad;
      ctx.fillRect(0, 0, cssW, cssH);

      targets.length = 0;
      const nowSec = now * 0.001;

      // 2. Plane 0: Conformal J2000 Starfield (+ Rich Graticule, Extended Stars, Messier DSOs)
      const starShiftX = -normX * 10;
      const starShiftY = -normY * 7;

      if (richMix > 0.01 && starsP > 0.02) {
        const gratAlpha =
          (pal.isDark ? 0.045 : 0.055) * (0.75 + 0.5 * revealMix) * richMix * starsP;
        const poleX = offsetX + ASTRO_PLATE.graticule.pole.x * scaleFit + starShiftX;
        const poleY = offsetY + ASTRO_PLATE.graticule.pole.y * scaleFit + starShiftY;
        ctx.strokeStyle = textPrimaryColor;
        ctx.lineWidth = 0.7;
        ctx.setLineDash([2, 6]);
        ctx.globalAlpha = gratAlpha;

        ctx.beginPath();
        for (const ring of ASTRO_PLATE.graticule.declinationRings) {
          const rPx = ring.radius * scaleFit;
          ctx.moveTo(poleX + rPx, poleY);
          ctx.arc(poleX, poleY, rPx, 0, Math.PI * 2);
        }
        const maxRad = Math.hypot(cssW, cssH) * 1.1;
        for (const mer of ASTRO_PLATE.graticule.raMeridians) {
          ctx.moveTo(poleX + Math.cos(mer.thetaRad) * 28, poleY - Math.sin(mer.thetaRad) * 28);
          ctx.lineTo(poleX + Math.cos(mer.thetaRad) * maxRad, poleY - Math.sin(mer.thetaRad) * maxRad);
        }
        ctx.stroke();
        ctx.setLineDash([]);
      }

      if (starsP > 0.02) {
        ctx.strokeStyle = textPrimaryColor;
        ctx.lineWidth = 0.8;
        ctx.globalAlpha = (pal.isDark ? 0.095 : 0.075) * stageProgress(assembly, 0.16, 0.52);
        ctx.beginPath();
        for (const seg of ASTRO_PLATE.asterisms) {
          ctx.moveTo(offsetX + seg.from.x * scaleFit + starShiftX, offsetY + seg.from.y * scaleFit + starShiftY);
          ctx.lineTo(offsetX + seg.to.x * scaleFit + starShiftX, offsetY + seg.to.y * scaleFit + starShiftY);
        }
        ctx.stroke();

        if (richMix > 0.01) {
          ctx.lineWidth = 0.7;
          ctx.globalAlpha =
            (pal.isDark ? 0.068 : 0.06) * stageProgress(assembly, 0.2, 0.58) * richMix;
          ctx.beginPath();
          for (const seg of ASTRO_PLATE.richAsterisms) {
            ctx.moveTo(offsetX + seg.from.x * scaleFit + starShiftX, offsetY + seg.from.y * scaleFit + starShiftY);
            ctx.lineTo(offsetX + seg.to.x * scaleFit + starShiftX, offsetY + seg.to.y * scaleFit + starShiftY);
          }
          ctx.stroke();
        }
      }

      const starBaseScale = pal.isDark ? 1.0 : 0.38;
      const drawStarList = (
        list: typeof ASTRO_PLATE.stars,
        alphaScale: number,
        addTargets: boolean,
      ) => {
        const len = list.length;
        for (let si = 0; si < len; si++) {
          const s = list[si];
          const px = offsetX + s.x * scaleFit + starShiftX;
          const py = offsetY + s.y * scaleFit + starShiftY;
          if (px < 8 || px > cssW - 8 || py < 8 || py > cssH - 8) continue;

          const staggerStart = (si / len) * 0.24;
          const starLocalP = stageProgress(assembly, staggerStart, staggerStart + 0.22);
          if (starLocalP <= 0.01) continue;

          const calm = heroCalmWeight(px, py, cssW, cssH, revealMix);
          const twinkle = reducedMotion
            ? 1
            : 0.78 + 0.22 * Math.sin(nowSec * ((Math.PI * 2) / s.twinkleDur) + s.twinkleDelay);

          ctx.fillStyle = s.warm ? orbitalColor : textPrimaryColor;
          ctx.globalAlpha = s.opacity * starBaseScale * calm * twinkle * starLocalP * alphaScale;
          ctx.beginPath();
          ctx.arc(px, py, s.radius * (0.45 + 0.55 * starLocalP), 0, Math.PI * 2);
          ctx.fill();

          if (addTargets) {
            targets.push({
              id: `star:${s.id}`,
              screenX: px,
              screenY: py,
              title: `* ${s.name} / ${s.designation}`,
              subtitle: `${s.catalogTag} / ${s.raText} ${s.decText} / M${s.mag.toFixed(2)}`,
            });
          }
        }
      };

      drawStarList(ASTRO_PLATE.stars, 1.0, true);
      if (richMix > 0.01) {
        drawStarList(ASTRO_PLATE.richStars, richMix * 0.92, richMix > 0.4);

        // Messier / NGC Deep-Sky Object glyphs
        for (const dso of ASTRO_PLATE.messierObjects) {
          const px = offsetX + dso.x * scaleFit + starShiftX;
          const py = offsetY + dso.y * scaleFit + starShiftY;
          if (px < 18 || px > cssW - 18 || py < 18 || py > cssH - 18) continue;
          const calm = heroCalmWeight(px, py, cssW, cssH, revealMix);
          const dsoAlpha = (pal.isDark ? 0.34 : 0.42) * calm * richMix * starsP;
          if (dsoAlpha <= 0.01) continue;

          ctx.save();
          ctx.translate(px, py);
          ctx.strokeStyle = dso.kind === "galaxy" ? orbitalColor : textPrimaryColor;
          ctx.lineWidth = 0.85;
          ctx.globalAlpha = dsoAlpha;

          if (dso.kind === "galaxy") {
            ctx.rotate(dso.angleDeg * DEG_TO_RAD);
            ctx.setLineDash([2.2, 2.2]);
            ctx.beginPath();
            ctx.ellipse(0, 0, 5.2, 2.3, 0, 0, Math.PI * 2);
            ctx.stroke();
            ctx.setLineDash([]);
          } else if (dso.kind === "cluster") {
            ctx.setLineDash([1.5, 2.5]);
            ctx.beginPath();
            ctx.arc(0, 0, 4.2, 0, Math.PI * 2);
            ctx.stroke();
            ctx.setLineDash([]);
          } else {
            ctx.beginPath();
            ctx.arc(0, 0, 3.3, 0, Math.PI * 2);
            ctx.moveTo(-6, 0);
            ctx.lineTo(-3.3, 0);
            ctx.moveTo(3.3, 0);
            ctx.lineTo(6, 0);
            ctx.moveTo(0, -6);
            ctx.lineTo(0, -3.3);
            ctx.moveTo(0, 3.3);
            ctx.lineTo(0, 6);
            ctx.stroke();
          }
          ctx.restore();

          if (richMix > 0.4) {
            targets.push({
              id: `dso:${dso.id}`,
              screenX: px,
              screenY: py,
              title: `DSO ${dso.catalogId} / ${dso.name}`,
              subtitle: `J2000 / ${dso.raText} ${dso.decText} / ${dso.distanceText}`,
            });
          }
        }
      }

      const f1x = focusScreenX;
      const f1y = focusScreenY;

      // Helper for Hero calm scrim (placed between background curves and foreground nodes)
      const drawHeroCalmScrim = () => {
        const scrimMult = (1 - revealMix) * ringsP;
        if (scrimMult <= 0.01) return;
        const scrimBucket = Math.round(scrimMult * 40);
        const scrimKey = `${Math.round(cssW)}:${Math.round(cssH)}:${bgBaseColor}:${scrimBucket}`;
        if (scrimKey !== cachedScrimKey || !cachedScrimGrad) {
          const [br, bg, bb] = pal.bgBaseRgb;
          const rInt = Math.round(br);
          const gInt = Math.round(bg);
          const bInt = Math.round(bb);
          const scrimCx = cssW * 0.5;
          const scrimCy = cssH * 0.46;
          const scrimR = Math.min(390, Math.max(240, cssW * 0.34));
          const g = ctx.createRadialGradient(scrimCx, scrimCy, 20, scrimCx, scrimCy, scrimR);
          g.addColorStop(0, `rgba(${rInt},${gInt},${bInt},${(pal.isDark ? 0.68 : 0.62) * scrimMult})`);
          g.addColorStop(0.58, `rgba(${rInt},${gInt},${bInt},${(pal.isDark ? 0.34 : 0.28) * scrimMult})`);
          g.addColorStop(1, `rgba(${rInt},${gInt},${bInt},0)`);
          cachedScrimGrad = g;
          cachedScrimKey = scrimKey;
        }
        ctx.globalAlpha = 1;
        ctx.fillStyle = cachedScrimGrad;
        ctx.fillRect(0, 0, cssW, cssH);
      };

      const drawDiamond = (sx: number, sy2: number, dSize: number, alpha: number, color = orbitalColor) => {
        ctx.fillStyle = bgBaseColor;
        ctx.strokeStyle = color;
        ctx.lineWidth = 1.15;
        ctx.globalAlpha = alpha;
        ctx.beginPath();
        ctx.moveTo(sx, sy2 - dSize);
        ctx.lineTo(sx + dSize, sy2);
        ctx.lineTo(sx, sy2 + dSize);
        ctx.lineTo(sx - dSize, sy2);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      };

      const drawVelocityArrowAndProbe = (
        px: number,
        py: number,
        tipX: number,
        tipY: number,
        alphaScale: number,
        pingScale = 1.0,
        arrowAlphaScale = 1.0,
      ) => {
        if (alphaScale <= 0.02) return;
        const effArrow = alphaScale * arrowAlphaScale;
        if (effArrow > 0.02) {
          const sdx = tipX - px;
          const sdy = tipY - py;
          const slen = Math.hypot(sdx, sdy) || 1;
          const stx = sdx / slen;
          const sty = sdy / slen;
          const snx = -sty;
          const sny = stx;
          const headScale = 0.5 + 0.5 * arrowAlphaScale;

          ctx.strokeStyle = primaryColor;
          ctx.lineWidth = 1.2;
          ctx.globalAlpha = 0.84 * effArrow;
          ctx.beginPath();
          ctx.moveTo(px, py);
          ctx.lineTo(tipX, tipY);
          ctx.moveTo(
            tipX - stx * 5.2 * headScale + snx * 2.6 * headScale,
            tipY - sty * 5.2 * headScale + sny * 2.6 * headScale,
          );
          ctx.lineTo(tipX, tipY);
          ctx.lineTo(
            tipX - stx * 5.2 * headScale - snx * 2.6 * headScale,
            tipY - sty * 5.2 * headScale - sny * 2.6 * headScale,
          );
          ctx.stroke();
        }

        const pingPhase = reducedMotion ? 0.25 : (nowSec % 3.2) / 3.2;
        ctx.strokeStyle = primaryColor;
        ctx.lineWidth = 1.0;
        ctx.globalAlpha = (1 - pingPhase) * (pal.isDark ? 0.45 : 0.52) * alphaScale;
        ctx.beginPath();
        ctx.arc(px, py, (4 + pingPhase * 15) * pingScale, 0, Math.PI * 2);
        ctx.stroke();

        const dotScale = 0.65 + 0.35 * alphaScale;
        ctx.fillStyle = primaryColor;
        ctx.globalAlpha = (pal.isDark ? 0.2 : 0.22) * alphaScale;
        ctx.beginPath();
        ctx.arc(px, py, 7 * dotScale * pingScale, 0, Math.PI * 2);
        ctx.fill();

        ctx.globalAlpha = 0.96 * alphaScale;
        ctx.beginPath();
        ctx.arc(px, py, 2.8 * dotScale * pingScale, 0, Math.PI * 2);
        ctx.fill();
      };

      const drawProtractorTicks = (
        ticksByTier: readonly [StaticTick[], StaticTick[], StaticTick[]],
        sweepDeg: number,
      ) => {
        const ticksP = stageProgress(assembly, 0.18, 0.78);
        if (ticksP <= 0.01) return;
        const tierWidths = [0.9, 0.9, 1.15];
        const tierAlphas = pal.isDark ? [0.14, 0.23, 0.34] : [0.21, 0.32, 0.44];
        ctx.strokeStyle = orbitalColor;
        for (let ti = 0; ti < 3; ti++) {
          const list = ticksByTier[ti];
          ctx.lineWidth = tierWidths[ti];
          ctx.globalAlpha = tierAlphas[ti] * ticksP;
          ctx.beginPath();
          for (let k = 0; k < list.length; k++) {
            const t = list[k];
            if (t.angleFromStart > sweepDeg + 6) continue;
            ctx.moveTo(projX(t.x1, t.y1), projY(t.x1, t.y1));
            ctx.lineTo(projX(t.x2, t.y2), projY(t.x2, t.y2));
          }
          ctx.stroke();
        }
      };

      let liveBearingDeg: number | null = null;
      const drawPointerVernier = (vernierRadius: number) => {
        if (!pointerActive || !wantActive || telemetryP <= 0.1) return;
        const cam: OrbitalCamera = {
          pitchRad,
          yawRad,
          focalLength: focalLen,
          originX: focusScreenX,
          originY: focusScreenY,
        };
        const hit = unprojectPointerToOrbitalPlane(pointerScreenX, pointerScreenY, cam);
        if (!hit) return;
        liveBearingDeg = hit.azimuthDeg;
        const cos = Math.cos(hit.azimuthRad);
        const sin = Math.sin(hit.azimuthRad);
        const inX = projX((vernierRadius - 7) * cos, (vernierRadius - 7) * sin);
        const inY = projY((vernierRadius - 7) * cos, (vernierRadius - 7) * sin);
        const outX = projX((vernierRadius + 13) * cos, (vernierRadius + 13) * sin);
        const outY = projY((vernierRadius + 13) * cos, (vernierRadius + 13) * sin);
        const ringX = projX(vernierRadius * cos, vernierRadius * sin);
        const ringY = projY(vernierRadius * cos, vernierRadius * sin);

        ctx.strokeStyle = primaryColor;
        ctx.lineWidth = 0.9;
        ctx.setLineDash([2.5, 6]);
        ctx.globalAlpha = (pal.isDark ? 0.16 : 0.22) * telemetryP;
        ctx.beginPath();
        ctx.moveTo(f1x, f1y);
        ctx.lineTo(ringX, ringY);
        ctx.stroke();

        ctx.setLineDash([]);
        ctx.lineWidth = 1.4;
        ctx.globalAlpha = (pal.isDark ? 0.76 : 0.86) * telemetryP;
        ctx.beginPath();
        ctx.moveTo(inX, inY);
        ctx.lineTo(outX, outY);
        ctx.stroke();

        ctx.fillStyle = primaryColor;
        ctx.beginPath();
        ctx.arc(ringX, ringY, 2.2 * telemetryP, 0, Math.PI * 2);
        ctx.fill();

        ctx.font = FONT_SUB;
        ctx.globalAlpha = (pal.isDark ? 0.62 : 0.74) * telemetryP;
        ctx.textAlign = ringX > cssW * 0.74 ? "right" : "left";
        ctx.fillText(
          `AZ ${hit.azimuthDeg.toFixed(1).padStart(5, "0")}`,
          Math.round(outX + (ringX > cssW * 0.74 ? -6 : 6)),
          Math.round(outY + 3),
        );
      };

      // ======================================================================
      // 3. Plane 1: Render Active Orbital System (Earth-Mars OR Cislunar)
      // ======================================================================
      const simDaysActive =
        curSystem === "earth-mars"
          ? earthMarsSimDays - EARTH_MARS_INITIAL_SIM_DAYS
          : cislunarSimDays - CISLUNAR_INITIAL_SIM_DAYS;
      const jdSim = jdStartBase + simDaysActive;
      const lunarPhase01 = computeLunarPhaseFraction(jdSim);

      if (curSystem === "earth-mars") {
        // --- SYSTEM A: EARTH -> MARS HOHMANN TRANSFER (Unified Global Clock) ---
        const emLive = evaluateEarthMarsSystemAtDays(earthMarsSimDays);

        if (ringsP > 0.01) {
          const sweepDeg = Math.max(2, Math.round(360 * ringsP));
          const ringAlphaScale = Math.min(1, ringsP * 1.4);

          // Rich: Main Asteroid Belt stipples & Venus inner orbit
          if (richMix > 0.01) {
            ctx.fillStyle = textMutedColor;
            ctx.globalAlpha = (pal.isDark ? 0.22 : 0.28) * richMix * ringAlphaScale;
            for (const pt of ASTRO_PLATE.asteroidBeltPoints) {
              const ax = projX(pt.x, pt.y);
              const ay = projY(pt.x, pt.y);
              if (ax < 4 || ax > cssW - 4 || ay < 4 || ay > cssH - 4) continue;
              ctx.fillRect(ax - 0.6, ay - 0.6, 1.2, 1.2);
            }

            ctx.strokeStyle = orbitalColor;
            ctx.lineWidth = 0.85;
            ctx.setLineDash([2, 6.5]);
            ctx.globalAlpha = (pal.isDark ? 0.1 : 0.14) * richMix * ringAlphaScale;
            traceFloat32Ring(VENUS_RING_XY, sweepDeg + 1, sweepDeg >= 360);
            ctx.setLineDash([]);
          }

          ctx.strokeStyle = orbitalColor;
          ctx.lineWidth = 1.0;
          ctx.globalAlpha = (pal.isDark ? 0.16 : 0.22) * ringAlphaScale;
          traceFloat32Ring(R1_RING_XY, sweepDeg + 1, sweepDeg >= 360);

          ctx.lineWidth = 1.1;
          ctx.globalAlpha = (pal.isDark ? 0.22 : 0.3) * ringAlphaScale;
          traceFloat32Ring(R2_RING_XY, sweepDeg + 1, sweepDeg >= 360);

          // Rich: 3D Inclined Orbital Reference Plane (7.5 deg) + Line of Nodes
          if (richMix > 0.01) {
            const incCount = Math.max(2, Math.round(ASTRO_PLATE.inclinedRing3D.length * ringsP));
            ctx.strokeStyle = primaryColor;
            ctx.lineWidth = 0.9;
            ctx.setLineDash([3, 6]);
            ctx.globalAlpha = (pal.isDark ? 0.16 : 0.22) * richMix * ringAlphaScale;
            traceFloat32Ring3D(INCLINED_RING_XYZ, incCount, ringsP >= 0.99);

            const anX = projX(ASTRO_PLATE.ascendingNode.x, ASTRO_PLATE.ascendingNode.y, 0);
            const anY = projY(ASTRO_PLATE.ascendingNode.x, ASTRO_PLATE.ascendingNode.y, 0);
            const dnX = projX(ASTRO_PLATE.descendingNode.x, ASTRO_PLATE.descendingNode.y, 0);
            const dnY = projY(ASTRO_PLATE.descendingNode.x, ASTRO_PLATE.descendingNode.y, 0);
            ctx.setLineDash([2, 8]);
            ctx.globalAlpha = (pal.isDark ? 0.11 : 0.16) * richMix * ringAlphaScale;
            ctx.beginPath();
            ctx.moveTo(anX, anY);
            ctx.lineTo(dnX, dnY);
            ctx.stroke();
            ctx.setLineDash([]);
          }

          drawProtractorTicks(EM_TICKS_BY_TIER, sweepDeg);
        }

        // Primary Focus F1 (Sun) + Polar Normal Axis
        if (ringsP > 0.05) {
          ctx.strokeStyle = orbitalColor;
          ctx.lineWidth = 0.95;
          ctx.setLineDash([2, 4.5]);
          ctx.globalAlpha = (pal.isDark ? 0.17 : 0.24) * ringsP;
          ctx.beginPath();
          ctx.moveTo(projX(0, 0, -26 * ringsP), projY(0, 0, -26 * ringsP));
          ctx.lineTo(projX(0, 0, 48 * ringsP), projY(0, 0, 48 * ringsP));
          ctx.stroke();
          ctx.setLineDash([]);
          ctx.fillStyle = orbitalColor;
          ctx.beginPath();
          ctx.arc(f1x, f1y, 2 * ringsP, 0, Math.PI * 2);
          ctx.fill();
        }

        const cosOm = Math.cos(emLive.deltaOmegaRad);
        const sinOm = Math.sin(emLive.deltaOmegaRad);
        const rotEmX = (ox: number, oy: number) => ox * cosOm - oy * sinOm;
        const rotEmY = (ox: number, oy: number) => ox * sinOm + oy * cosOm;

        const periX = projX(emLive.periapsisRel.x, emLive.periapsisRel.y);
        const periY = projY(emLive.periapsisRel.x, emLive.periapsisRel.y);
        const apoX = projX(emLive.apoapsisRel.x, emLive.apoapsisRel.y);
        const apoY = projY(emLive.apoapsisRel.x, emLive.apoapsisRel.y);
        const earthX = projX(emLive.earthRel.x, emLive.earthRel.y);
        const earthY = projY(emLive.earthRel.x, emLive.earthRel.y);
        const marsX = projX(emLive.marsRel.x, emLive.marsRel.y);
        const marsY = projY(emLive.marsRel.x, emLive.marsRel.y);
        const l4X = projX(emLive.l4Rel.x, emLive.l4Rel.y);
        const l4Y = projY(emLive.l4Rel.x, emLive.l4Rel.y);
        const l5X = projX(emLive.l5Rel.x, emLive.l5Rel.y);
        const l5Y = projY(emLive.l5Rel.x, emLive.l5Rel.y);

        const ellipseAlpha = emLive.ellipseOpacity;
        if (conicP > 0.01) {
          // Rich: Equal-Area Kepler's 2nd Law Sectors (fades cleanly with transfer ellipse)
          if (richMix > 0.01 && ellipseAlpha > 0.01) {
            ctx.fillStyle = orbitalColor;
            ctx.globalAlpha =
              (pal.isDark ? 0.045 : 0.055) *
              ellipseAlpha *
              (0.7 + 0.7 * revealMix) *
              richMix *
              conicP;
            for (const wedge of [PERI_SECTOR_POINTS, APO_SECTOR_POINTS]) {
              ctx.beginPath();
              ctx.moveTo(f1x, f1y);
              for (const pt of wedge) {
                const rx = rotEmX(pt.x, pt.y);
                const ry = rotEmY(pt.x, pt.y);
                ctx.lineTo(projX(rx, ry), projY(rx, ry));
              }
              ctx.closePath();
              ctx.fill();
            }
          }

          // Line of Apsides for active/upcoming transfer ellipse
          if (ellipseAlpha > 0.01) {
            ctx.strokeStyle = orbitalColor;
            ctx.lineWidth = 0.95;
            ctx.setLineDash([2.5, 7]);
            ctx.globalAlpha = (pal.isDark ? 0.14 : 0.2) * ellipseAlpha * conicP;
            ctx.beginPath();
            ctx.moveTo(
              projX(emLive.periapsisRel.x * conicP, emLive.periapsisRel.y * conicP),
              projY(emLive.periapsisRel.x * conicP, emLive.periapsisRel.y * conicP),
            );
            ctx.lineTo(
              projX(emLive.apoapsisRel.x * conicP, emLive.apoapsisRel.y * conicP),
              projY(emLive.apoapsisRel.x * conicP, emLive.apoapsisRel.y * conicP),
            );
            ctx.stroke();
          }

          // Equilateral Trojan legs co-orbiting with live Mars!
          ctx.strokeStyle = orbitalColor;
          ctx.lineWidth = 0.95;
          ctx.setLineDash([3, 6.5]);
          ctx.globalAlpha = (pal.isDark ? 0.17 : 0.25) * conicP;
          ctx.beginPath();
          ctx.moveTo(f1x, f1y);
          ctx.lineTo(projX(emLive.l4Rel.x * conicP, emLive.l4Rel.y * conicP), projY(emLive.l4Rel.x * conicP, emLive.l4Rel.y * conicP));
          ctx.moveTo(marsX, marsY);
          ctx.lineTo(
            projX(
              emLive.marsRel.x + (emLive.l4Rel.x - emLive.marsRel.x) * conicP,
              emLive.marsRel.y + (emLive.l4Rel.y - emLive.marsRel.y) * conicP,
            ),
            projY(
              emLive.marsRel.x + (emLive.l4Rel.x - emLive.marsRel.x) * conicP,
              emLive.marsRel.y + (emLive.l4Rel.y - emLive.marsRel.y) * conicP,
            ),
          );
          if (richMix > 0.01) {
            ctx.moveTo(f1x, f1y);
            ctx.lineTo(
              projX(emLive.l5Rel.x * conicP * richMix, emLive.l5Rel.y * conicP * richMix),
              projY(emLive.l5Rel.x * conicP * richMix, emLive.l5Rel.y * conicP * richMix),
            );
            ctx.moveTo(marsX, marsY);
            ctx.lineTo(
              projX(
                emLive.marsRel.x + (emLive.l5Rel.x - emLive.marsRel.x) * conicP * richMix,
                emLive.marsRel.y + (emLive.l5Rel.y - emLive.marsRel.y) * conicP * richMix,
              ),
              projY(
                emLive.marsRel.x + (emLive.l5Rel.x - emLive.marsRel.x) * conicP * richMix,
                emLive.marsRel.y + (emLive.l5Rel.y - emLive.marsRel.y) * conicP * richMix,
              ),
            );
          }
          ctx.stroke();

          // Dynamic Hohmann Ellipse (fades out completed arc -> reveals upcoming window smoothly)
          if (ellipseAlpha > 0.01) {
            const transferCount = Math.max(2, Math.round(180 * conicP) + 1);
            const returnCount = Math.max(2, Math.round(RETURN_STEPS * conicP) + 1);
            const highlightOutbound = emLive.highlightOutbound;

            // Inactive half
            ctx.lineWidth = 1.0;
            ctx.setLineDash([2, 7.5]);
            ctx.globalAlpha = (pal.isDark ? 0.14 : 0.21) * ellipseAlpha * conicP;
            traceFloat32RingRotated(
              highlightOutbound ? RETURN_XY : TRANSFER_XY,
              highlightOutbound ? returnCount : transferCount,
              false,
              cosOm,
              sinOm,
            );

            // Active / upcoming half (steady dash cadence -> zero phase jump across transitions)
            ctx.lineWidth = 1.05 + 0.3 * ellipseAlpha;
            ctx.setLineDash([5, 6]);
            ctx.lineDashOffset = reducedMotion ? 0 : -nowSec * 5;
            ctx.globalAlpha = (pal.isDark ? 0.42 : 0.54) * ellipseAlpha * conicP;
            traceFloat32RingRotated(
              highlightOutbound ? TRANSFER_XY : RETURN_XY,
              highlightOutbound ? transferCount : returnCount,
              false,
              cosOm,
              sinOm,
            );
            ctx.setLineDash([]);
            ctx.lineDashOffset = 0;
          }
        }

        drawHeroCalmScrim();

        // Foreground nodes above scrim
        if (nodesP > 0.02) {
          drawDiamond(l4X, l4Y, 4.5 * nodesP, (pal.isDark ? 0.68 : 0.8) * nodesP);

          // Live revolving Earth (365.26 d) & Mars (686.98 d) visible in BOTH standard & rich!
          ctx.fillStyle = bgBaseColor;
          ctx.strokeStyle = textPrimaryColor;
          ctx.lineWidth = 1.2;
          ctx.globalAlpha = (pal.isDark ? 0.84 : 0.9) * nodesP;
          ctx.beginPath();
          ctx.arc(earthX, earthY, 4.2 * nodesP, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
          ctx.fillStyle = textPrimaryColor;
          ctx.beginPath();
          ctx.arc(earthX, earthY, 1.5 * nodesP, 0, Math.PI * 2);
          ctx.fill();

          ctx.fillStyle = bgBaseColor;
          ctx.strokeStyle = primaryColor;
          ctx.globalAlpha = (pal.isDark ? 0.86 : 0.92) * nodesP;
          ctx.beginPath();
          ctx.arc(marsX, marsY, 4.0 * nodesP, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
          ctx.fillStyle = primaryColor;
          ctx.beginPath();
          ctx.arc(marsX, marsY, 1.5 * nodesP, 0, Math.PI * 2);
          ctx.fill();

          if (richMix > 0.01) {
            const venusX = projX(emLive.venusRel.x, emLive.venusRel.y);
            const venusY = projY(emLive.venusRel.x, emLive.venusRel.y);
            ctx.fillStyle = bgBaseColor;
            ctx.strokeStyle = orbitalColor;
            ctx.lineWidth = 1.0;
            ctx.globalAlpha = (pal.isDark ? 0.58 : 0.68) * richMix * nodesP;
            ctx.beginPath();
            ctx.arc(venusX, venusY, 2.8 * nodesP, 0, Math.PI * 2);
            ctx.fill();
            ctx.stroke();

            drawDiamond(l5X, l5Y, 4.5 * nodesP * richMix, (pal.isDark ? 0.68 : 0.8) * nodesP * richMix);
            const anX = projX(ASTRO_PLATE.ascendingNode.x, ASTRO_PLATE.ascendingNode.y, 0);
            const anY = projY(ASTRO_PLATE.ascendingNode.x, ASTRO_PLATE.ascendingNode.y, 0);
            const dnX = projX(ASTRO_PLATE.descendingNode.x, ASTRO_PLATE.descendingNode.y, 0);
            const dnY = projY(ASTRO_PLATE.descendingNode.x, ASTRO_PLATE.descendingNode.y, 0);
            drawDiamond(anX, anY, 3.3 * nodesP * richMix, (pal.isDark ? 0.55 : 0.68) * nodesP * richMix, primaryColor);
            drawDiamond(dnX, dnY, 3.3 * nodesP * richMix, (pal.isDark ? 0.45 : 0.58) * nodesP * richMix, primaryColor);
            if (richMix > 0.4) {
              targets.push(
                {
                  id: "venus",
                  screenX: venusX,
                  screenY: venusY,
                  title: "VENUS / SOL-II",
                  subtitle: "0.723 AU / T=224.7D / V=35.02 KM/S",
                },
                {
                  id: "l5",
                  screenX: l5X,
                  screenY: l5Y,
                  title: "CR3BP L5 / TROJAN",
                  subtitle: "ANG -60.0 DEG / CO-ORBITAL MARS / 1.524 AU",
                },
                {
                  id: "asc_node",
                  screenX: anX,
                  screenY: anY,
                  title: "ASCENDING NODE / OMEGA",
                  subtitle: "INC 7.5 DEG REF / 3D ECLIPTIC CROSS",
                },
                {
                  id: "desc_node",
                  screenX: dnX,
                  screenY: dnY,
                  title: "DESCENDING NODE / OMEGA",
                  subtitle: "INC 7.5 DEG REF / 3D ECLIPTIC CROSS",
                },
              );
            }
          }

          // Active / Upcoming Periapsis & Apoapsis transfer burn markers (fade smoothly with ellipse)
          if (ellipseAlpha > 0.01) {
            const pTx = rotEmX(ASTRO_PLATE.periapsis.tx, ASTRO_PLATE.periapsis.ty);
            const pTy = rotEmY(ASTRO_PLATE.periapsis.tx, ASTRO_PLATE.periapsis.ty);
            const aTx = rotEmX(ASTRO_PLATE.apoapsis.tx, ASTRO_PLATE.apoapsis.ty);
            const aTy = rotEmY(ASTRO_PLATE.apoapsis.tx, ASTRO_PLATE.apoapsis.ty);
            ctx.fillStyle = bgBaseColor;
            ctx.strokeStyle = orbitalColor;
            ctx.lineWidth = 1.1;
            ctx.globalAlpha = (pal.isDark ? 0.62 : 0.74) * ellipseAlpha * nodesP;
            const pTipX = projX(emLive.periapsisRel.x + pTx * 14 * nodesP, emLive.periapsisRel.y + pTy * 14 * nodesP);
            const pTipY = projY(emLive.periapsisRel.x + pTx * 14 * nodesP, emLive.periapsisRel.y + pTy * 14 * nodesP);
            const aTipX = projX(emLive.apoapsisRel.x + aTx * 14 * nodesP, emLive.apoapsisRel.y + aTy * 14 * nodesP);
            const aTipY = projY(emLive.apoapsisRel.x + aTx * 14 * nodesP, emLive.apoapsisRel.y + aTy * 14 * nodesP);

            ctx.beginPath();
            ctx.moveTo(periX, periY);
            ctx.lineTo(pTipX, pTipY);
            ctx.moveTo(apoX, apoY);
            ctx.lineTo(aTipX, aTipY);
            ctx.stroke();

            ctx.beginPath();
            ctx.arc(periX, periY, 2.8 * nodesP, 0, Math.PI * 2);
            ctx.fill();
            ctx.stroke();

            ctx.beginPath();
            ctx.arc(apoX, apoY, 3.0 * nodesP, 0, Math.PI * 2);
            ctx.fill();
            ctx.stroke();
          }
        }

        targets.push(
          {
            id: "earth",
            screenX: earthX,
            screenY: earthY,
            title: "EARTH / M1 SOL-III",
            subtitle: `1.000 AU / T=365.3D / PH ${emLive.phaseDiffDeg.toFixed(1)} DEG`,
          },
          {
            id: "mars",
            screenX: marsX,
            screenY: marsY,
            title: "MARS / M2 SOL-IV",
            subtitle: "1.524 AU / T=687.0D / V=24.13 KM/S",
          },
          {
            id: "l4",
            screenX: l4X,
            screenY: l4Y,
            title: "CR3BP L4 / TROJAN",
            subtitle: "ANG +60.0 DEG / CO-ORBITAL MARS / 1.524 AU",
          },
          {
            id: "periapsis",
            screenX: periX,
            screenY: periY,
            title: !emLive.highlightOutbound
              ? "PERIAPSIS / EARTH ARRIVAL"
              : "PERIAPSIS / DV1 BURN",
            subtitle: "R1=1.000 AU / V=32.73 KM/S / +2.94",
          },
          {
            id: "apoapsis",
            screenX: apoX,
            screenY: apoY,
            title: !emLive.highlightOutbound
              ? "APOAPSIS / RETURN BURN"
              : "APOAPSIS / DV2 INSERT",
            subtitle: "R2=1.524 AU / V=21.48 KM/S / +2.65",
          },
        );

        drawPointerVernier(PLATE_R2);

        // Live Spacecraft Probe (exact round-trip mission state machine!)
        const cRelX = emLive.probeRel.x;
        const cRelY = emLive.probeRel.y;
        const craftX = projX(cRelX, cRelY);
        const craftY = projY(cRelX, cRelY);

        let dsnSubtitleSeg = "";
        if (richMix > 0.01 && nodesP > 0.02) {
          const dsnDistAu = Math.hypot(cRelX - emLive.earthRel.x, cRelY - emLive.earthRel.y) / PLATE_R1;
          const owltSec = dsnDistAu * AU_LIGHT_TIME_SEC;
          if (dsnDistAu > 0.02) {
            dsnSubtitleSeg = ` / OWLT ${formatLightTime(owltSec)}`;
          }

          // Launch-window phase arc between live Earth & Mars directions
          const phaseArcR = PLATE_R1 * 0.62;
          const arcSpan = emLive.phaseDiffDeg <= 180 ? emLive.phaseDiffDeg : emLive.phaseDiffDeg - 360;
          const arcSteps = Math.max(8, Math.round(Math.abs(arcSpan) / 4));
          ctx.strokeStyle = orbitalColor;
          ctx.lineWidth = 0.85;
          ctx.setLineDash([2, 4]);
          ctx.globalAlpha = (pal.isDark ? 0.16 : 0.22) * richMix * nodesP;
          ctx.beginPath();
          for (let i = 0; i <= arcSteps; i++) {
            const aDeg = emLive.earthAngleDeg + (arcSpan * i) / arcSteps;
            const px = projX(phaseArcR * Math.cos(aDeg * DEG_TO_RAD), phaseArcR * Math.sin(aDeg * DEG_TO_RAD));
            const py = projY(phaseArcR * Math.cos(aDeg * DEG_TO_RAD), phaseArcR * Math.sin(aDeg * DEG_TO_RAD));
            if (i === 0) ctx.moveTo(px, py);
            else ctx.lineTo(px, py);
          }
          ctx.stroke();

          // Earth -> Probe DSN Optical / RF Link (fades smoothly with Earth separation distance)
          const dsnT = Math.max(0, Math.min(1, (dsnDistAu - 0.02) / 0.12));
          const dsnFade = dsnT * dsnT * (3 - 2 * dsnT);
          if (dsnFade > 0.01) {
            ctx.strokeStyle = primaryColor;
            ctx.lineWidth = 0.85;
            ctx.setLineDash([1.5, 5]);
            ctx.lineDashOffset = reducedMotion ? 0 : -nowSec * 12;
            ctx.globalAlpha =
              (pal.isDark ? 0.24 : 0.3) *
              (0.75 + 0.35 * revealMix) *
              richMix *
              nodesP *
              dsnFade;
            ctx.beginPath();
            ctx.moveTo(earthX, earthY);
            ctx.lineTo(craftX, craftY);
            ctx.stroke();
            ctx.setLineDash([]);
            ctx.lineDashOffset = 0;
          }

          // Exact Equal-Time Isochrone Trail (fades in behind departing probe & dissipates into planet on capture)
          if (emLive.trailFadeOpacity > 0.01) {
            ctx.fillStyle = primaryColor;
            for (let ti = 1; ti <= 12; ti++) {
              const dtBack = ti * 8.0;
              let beadFade: number;
              if (emLive.isTransferActive) {
                const age = emLive.transferElapsedDays - dtBack;
                if (age <= 0) break;
                const bt = Math.max(0, Math.min(1, age / 6.0));
                beadFade = bt * bt * (3 - 2 * bt);
              } else {
                const beforeCapture = dtBack - emLive.stayElapsedDays;
                if (beforeCapture <= 0) continue;
                const bt = Math.max(0, Math.min(1, beforeCapture / 5.0));
                beadFade = emLive.trailFadeOpacity * bt * bt * (3 - 2 * bt);
              }
              const past = evaluateEarthMarsSystemAtDays(earthMarsSimDays - dtBack);
              const tx = projX(past.probeRel.x, past.probeRel.y);
              const ty = projY(past.probeRel.x, past.probeRel.y);
              ctx.globalAlpha =
                (1 - ti / 13) * (pal.isDark ? 0.52 : 0.62) * richMix * nodesP * beadFade;
              ctx.beginPath();
              ctx.arc(tx, ty, 1.45 * (1 - ti / 24), 0, Math.PI * 2);
              ctx.fill();
            }
          }
        }

        // Static dashed parking-orbit ring (smoothly settles on arrival, releases on departure; still during stay)
        if (emLive.parkingRingOpacity > 0.01 && nodesP > 0.02) {
          const parkX = projX(emLive.parkingCenterRel.x, emLive.parkingCenterRel.y);
          const parkY = projY(emLive.parkingCenterRel.x, emLive.parkingCenterRel.y);
          const parkR = 8.5 * nodesP * emLive.parkingRingRadiusScale;
          const parkAlpha = nodesP * emLive.parkingRingOpacity;

          ctx.fillStyle = primaryColor;
          ctx.globalAlpha = (pal.isDark ? 0.12 : 0.14) * parkAlpha;
          ctx.beginPath();
          ctx.arc(parkX, parkY, parkR, 0, Math.PI * 2);
          ctx.fill();

          ctx.strokeStyle = primaryColor;
          ctx.lineWidth = 1.0;
          ctx.setLineDash([2.5, 3]);
          ctx.globalAlpha = (pal.isDark ? 0.66 : 0.78) * parkAlpha;
          ctx.beginPath();
          ctx.arc(parkX, parkY, parkR, 0, Math.PI * 2);
          ctx.stroke();
          ctx.setLineDash([]);
        }

        // Transfer probe & velocity vector (smoothly emerges on separation, retracts & merges on capture)
        if (emLive.probeVisibility > 0.01 && nodesP > 0.02) {
          const velVecLen =
            (18 + ((emLive.probeSpeedKmS - 20) / 14) * 16) *
            nodesP *
            emLive.velocityVectorScale;
          const velTipX = projX(cRelX + emLive.probeTx * velVecLen, cRelY + emLive.probeTy * velVecLen);
          const velTipY = projY(cRelX + emLive.probeTx * velVecLen, cRelY + emLive.probeTy * velVecLen);
          drawVelocityArrowAndProbe(
            craftX,
            craftY,
            velTipX,
            velTipY,
            nodesP * emLive.probeVisibility,
            1.0,
            emLive.velocityVectorScale,
          );
        }

        const remDaysStr = `${Math.ceil(emLive.phaseRemainingDays)}D`;
        const probeTitle =
          emLive.missionPhase === "OUTBOUND"
            ? `KEPLER PROBE / OUTBOUND T-${remDaysStr}`
            : emLive.missionPhase === "MARS_STAY"
              ? `MARS ORBIT / RETURN T-${remDaysStr}`
              : emLive.missionPhase === "RETURN"
                ? `KEPLER PROBE / RETURN T-${remDaysStr}`
                : `EARTH PARK / LAUNCH T-${remDaysStr}`;
        const probeSubtitle = emLive.isTransferActive
          ? `V=${emLive.probeSpeedKmS.toFixed(2)} KM/S / R=${emLive.probeRAu.toFixed(3)} AU${dsnSubtitleSeg}`
          : `WAITING SYNODIC WINDOW / PH ${emLive.phaseDiffDeg.toFixed(1)} DEG${dsnSubtitleSeg}`;

        targets.push({
          id: "probe",
          screenX: craftX,
          screenY: craftY,
          title: probeTitle,
          subtitle: probeSubtitle,
          isPrimary: true,
        });
      } else {
        // --- SYSTEM B: CISLUNAR (EARTH -> MOON APOLLO / ARTEMIS, Unified Global Clock) ---
        const cisLive = evaluateCislunarSystemAtDays(cislunarSimDays);
        const cosRot = Math.cos(cisLive.deltaAngleRad);
        const sinRot = Math.sin(cisLive.deltaAngleRad);

        if (ringsP > 0.01) {
          const sweepDeg = Math.max(2, Math.round(360 * ringsP));
          const ringAlphaScale = Math.min(1, ringsP * 1.4);

          ctx.strokeStyle = orbitalColor;
          ctx.lineWidth = 1.0;
          ctx.globalAlpha = (pal.isDark ? 0.2 : 0.28) * ringAlphaScale;
          traceFloat32Ring(CIS_LEO_RING_XY, sweepDeg + 1, sweepDeg >= 360);

          ctx.lineWidth = 1.1;
          ctx.globalAlpha = (pal.isDark ? 0.22 : 0.3) * ringAlphaScale;
          traceFloat32Ring(CIS_MOON_RING_XY, sweepDeg + 1, sweepDeg >= 360);

          drawProtractorTicks(CIS_TICKS_BY_TIER, sweepDeg);
        }

        // Earth Primary Focus Emblem + Polar Normal Axis
        if (ringsP > 0.05) {
          ctx.strokeStyle = orbitalColor;
          ctx.lineWidth = 0.95;
          ctx.setLineDash([2, 4.5]);
          ctx.globalAlpha = (pal.isDark ? 0.17 : 0.24) * ringsP;
          ctx.beginPath();
          ctx.moveTo(projX(0, 0, -26 * ringsP), projY(0, 0, -26 * ringsP));
          ctx.lineTo(projX(0, 0, 52 * ringsP), projY(0, 0, 52 * ringsP));
          ctx.stroke();
          ctx.setLineDash([]);

          ctx.fillStyle = bgBaseColor;
          ctx.strokeStyle = orbitalColor;
          ctx.lineWidth = 1.15;
          ctx.globalAlpha = (pal.isDark ? 0.66 : 0.78) * ringsP;
          ctx.beginPath();
          ctx.arc(f1x, f1y, 5.2 * ringsP, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
          ctx.fillStyle = orbitalColor;
          ctx.beginPath();
          ctx.arc(f1x, f1y, 2.0 * ringsP, 0, Math.PI * 2);
          ctx.fill();
        }

        const moonX = projX(cisLive.moonRel.x, cisLive.moonRel.y);
        const moonY = projY(cisLive.moonRel.x, cisLive.moonRel.y);
        const l1X = projX(cisLive.l1.x, cisLive.l1.y);
        const l1Y = projY(cisLive.l1.x, cisLive.l1.y);
        const l2X = projX(cisLive.l2.x, cisLive.l2.y);
        const l2Y = projY(cisLive.l2.x, cisLive.l2.y);
        const l3X = projX(cisLive.l3.x, cisLive.l3.y);
        const l3Y = projY(cisLive.l3.x, cisLive.l3.y);
        const l4X = projX(cisLive.l4.x, cisLive.l4.y);
        const l4Y = projY(cisLive.l4.x, cisLive.l4.y);
        const l5X = projX(cisLive.l5.x, cisLive.l5.y);
        const l5Y = projY(cisLive.l5.x, cisLive.l5.y);
        const tliX = projX(cisLive.tliPoint.x, cisLive.tliPoint.y);
        const tliY = projY(cisLive.tliPoint.x, cisLive.tliPoint.y);
        const periX = projX(cisLive.perilunePoint.x, cisLive.perilunePoint.y);
        const periY = projY(cisLive.perilunePoint.x, cisLive.perilunePoint.y);

        if (conicP > 0.01) {
          // Earth-Moon Syzygy Axis (co-rotates with live Moon!)
          ctx.strokeStyle = orbitalColor;
          ctx.lineWidth = 0.9;
          ctx.setLineDash([2.5, 7]);
          ctx.globalAlpha = (pal.isDark ? 0.15 : 0.22) * conicP;
          ctx.beginPath();
          const l3Span = (richMix > 0.05 ? richMix : 0.25) * conicP;
          ctx.moveTo(
            projX(cisLive.l3.x * l3Span, cisLive.l3.y * l3Span),
            projY(cisLive.l3.x * l3Span, cisLive.l3.y * l3Span),
          );
          ctx.lineTo(
            projX(cisLive.l2.x * conicP, cisLive.l2.y * conicP),
            projY(cisLive.l2.x * conicP, cisLive.l2.y * conicP),
          );
          ctx.stroke();

          // Rich: Roche Lobes, L4/L5 equilateral legs, DRO, 3D NRHO, Queqiao dual-hop relay (all co-rotating with Moon!)
          if (richMix > 0.01) {
            ctx.strokeStyle = textPrimaryColor;
            ctx.lineWidth = 0.75;
            ctx.setLineDash([1.5, 5.5]);
            ctx.globalAlpha = (pal.isDark ? 0.1 : 0.14) * (0.75 + 0.45 * revealMix) * richMix * conicP;
            traceFloat32RingRotated(CIS_ROCHE_EARTH_XY, CISLUNAR_PLATE.rocheEarthLobe.length, true, cosRot, sinRot);
            traceFloat32RingRotated(CIS_ROCHE_MOON_XY, CISLUNAR_PLATE.rocheMoonLobe.length, true, cosRot, sinRot);

            ctx.strokeStyle = orbitalColor;
            ctx.lineWidth = 0.9;
            ctx.setLineDash([3, 6.5]);
            ctx.globalAlpha = (pal.isDark ? 0.14 : 0.2) * richMix * conicP;
            ctx.beginPath();
            ctx.moveTo(f1x, f1y);
            ctx.lineTo(l4X, l4Y);
            ctx.lineTo(moonX, moonY);
            ctx.moveTo(f1x, f1y);
            ctx.lineTo(l5X, l5Y);
            ctx.lineTo(moonX, moonY);
            ctx.stroke();

            ctx.strokeStyle = orbitalColor;
            ctx.lineWidth = 0.95;
            ctx.setLineDash([3.5, 5]);
            ctx.globalAlpha = (pal.isDark ? 0.24 : 0.32) * richMix * conicP;
            traceFloat32RingRotated(CIS_DRO_XY, CISLUNAR_PLATE.droPoints.length, true, cosRot, sinRot);

            const nrhoCount = Math.max(2, Math.round(CISLUNAR_PLATE.nrhoPoints3D.length * conicP));
            ctx.strokeStyle = primaryColor;
            ctx.lineWidth = 1.15;
            ctx.setLineDash([4, 4.5]);
            ctx.lineDashOffset = reducedMotion ? 0 : -nowSec * 8;
            ctx.globalAlpha = (pal.isDark ? 0.46 : 0.56) * richMix * conicP;
            traceFloat32Ring3DRotated(CIS_NRHO_XYZ, nrhoCount, conicP >= 0.99, cosRot, sinRot);
            ctx.setLineDash([]);
            ctx.lineDashOffset = 0;

            ctx.strokeStyle = primaryColor;
            ctx.lineWidth = 0.85;
            ctx.setLineDash([1.5, 4.5]);
            ctx.lineDashOffset = reducedMotion ? 0 : -nowSec * 14;
            ctx.globalAlpha = (pal.isDark ? 0.24 : 0.32) * (0.75 + 0.35 * revealMix) * richMix * conicP;
            ctx.beginPath();
            ctx.moveTo(f1x, f1y);
            ctx.quadraticCurveTo(
              projX(cisLive.moonRel.x * 0.65, cisLive.moonRel.y * 0.65, 62),
              projY(cisLive.moonRel.x * 0.65, cisLive.moonRel.y * 0.65, 62),
              l2X,
              l2Y,
            );
            ctx.lineTo(moonX, moonY);
            ctx.stroke();
            ctx.setLineDash([]);
            ctx.lineDashOffset = 0;
          }

          // Apollo Figure-8 Free-Return Trajectory (co-rotating with Moon's synodic frame)
          const outCount = Math.max(2, Math.round(CISLUNAR_PLATE.freeReturnOutbound.length * conicP));
          const inCount = Math.max(2, Math.round(CISLUNAR_PLATE.freeReturnInbound.length * conicP));

          ctx.strokeStyle = orbitalColor;
          ctx.lineWidth = 1.0;
          ctx.setLineDash([2, 7.5]);
          ctx.globalAlpha = (pal.isDark ? 0.2 : 0.28) * conicP;
          traceFloat32RingRotated(CIS_INBOUND_XY, inCount, false, cosRot, sinRot);

          ctx.lineWidth = 1.4;
          ctx.setLineDash([5, 6]);
          ctx.lineDashOffset = reducedMotion ? 0 : -nowSec * 6.5;
          ctx.globalAlpha = (pal.isDark ? 0.46 : 0.58) * conicP;
          traceFloat32RingRotated(CIS_OUTBOUND_XY, outCount, false, cosRot, sinRot);
          ctx.setLineDash([]);
          ctx.lineDashOffset = 0;
        }

        drawHeroCalmScrim();

        // Foreground Cislunar Nodes
        if (nodesP > 0.02) {
          const moonR = 5.4 * nodesP;
          ctx.fillStyle = bgBaseColor;
          ctx.strokeStyle = orbitalColor;
          ctx.lineWidth = 1.25;
          ctx.globalAlpha = (pal.isDark ? 0.84 : 0.9) * nodesP;
          ctx.beginPath();
          ctx.arc(moonX, moonY, moonR, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();

          ctx.fillStyle = orbitalColor;
          ctx.globalAlpha = (pal.isDark ? 0.42 : 0.52) * nodesP;
          ctx.beginPath();
          const litHalf = lunarPhase01 <= 0.5 ? -Math.PI / 2 : Math.PI / 2;
          ctx.arc(moonX, moonY, Math.max(0.5, moonR - 1.2), litHalf, litHalf + Math.PI);
          ctx.closePath();
          ctx.fill();

          drawDiamond(l1X, l1Y, 4.0 * nodesP, (pal.isDark ? 0.66 : 0.78) * nodesP);

          ctx.fillStyle = bgBaseColor;
          ctx.strokeStyle = orbitalColor;
          ctx.lineWidth = 1.15;
          ctx.globalAlpha = (pal.isDark ? 0.72 : 0.84) * nodesP;
          ctx.beginPath();
          ctx.arc(tliX, tliY, 3.2 * nodesP, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
          ctx.beginPath();
          ctx.arc(periX, periY, 3.2 * nodesP, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();

          if (richMix > 0.01) {
            drawDiamond(l2X, l2Y, 4.2 * nodesP * richMix, (pal.isDark ? 0.72 : 0.84) * nodesP * richMix, primaryColor);
            drawDiamond(l3X, l3Y, 3.4 * nodesP * richMix, (pal.isDark ? 0.5 : 0.62) * nodesP * richMix);
            drawDiamond(l4X, l4Y, 4.3 * nodesP * richMix, (pal.isDark ? 0.66 : 0.78) * nodesP * richMix);
            drawDiamond(l5X, l5Y, 4.3 * nodesP * richMix, (pal.isDark ? 0.66 : 0.78) * nodesP * richMix);

            const gwPt = cisLive.gatewayPos3D;
            const gwX = projX(gwPt.x, gwPt.y, gwPt.z);
            const gwY = projY(gwPt.x, gwPt.y, gwPt.z);
            ctx.fillStyle = primaryColor;
            ctx.globalAlpha = (pal.isDark ? 0.92 : 0.96) * richMix * nodesP;
            ctx.beginPath();
            ctx.arc(gwX, gwY, 2.5 * nodesP, 0, Math.PI * 2);
            ctx.fill();
            ctx.strokeStyle = primaryColor;
            ctx.lineWidth = 0.9;
            ctx.globalAlpha = (pal.isDark ? 0.42 : 0.52) * richMix * nodesP;
            ctx.beginPath();
            ctx.arc(gwX, gwY, 5.5 * nodesP, 0, Math.PI * 2);
            ctx.stroke();

            if (richMix > 0.4) {
              targets.push(
                {
                  id: "gateway",
                  screenX: gwX,
                  screenY: gwY,
                  title: "GATEWAY / 9:2 NRHO",
                  subtitle: `T=6.56D / Z=${gwPt.z >= 0 ? "+" : ""}${Math.round(gwPt.z * 550)} KM`,
                  isPrimary: true,
                },
                {
                  id: "em_l2",
                  screenX: l2X,
                  screenY: l2Y,
                  title: "EM-L2 / QUEQIAO RELAY",
                  subtitle: "1.156 LD / FAR-SIDE LINK / OWLT 1.48S",
                },
                {
                  id: "em_l3",
                  screenX: l3X,
                  screenY: l3Y,
                  title: "EM-L3 / ANTIPODAL",
                  subtitle: "1.005 LD / OPPOSITE MOON / CR3BP SADDLE",
                },
                {
                  id: "em_l4",
                  screenX: l4X,
                  screenY: l4Y,
                  title: "EM-L4 / TROJAN",
                  subtitle: "ANG +60.0 DEG / 1.000 LD / 384,400 KM",
                },
                {
                  id: "em_l5",
                  screenX: l5X,
                  screenY: l5Y,
                  title: "EM-L5 / TROJAN",
                  subtitle: "ANG -60.0 DEG / 1.000 LD / 384,400 KM",
                },
              );
            }
          }
        }

        const illumPct = Math.round(((1 - Math.cos(lunarPhase01 * Math.PI * 2)) / 2) * 100);
        targets.push(
          {
            id: "moon",
            screenX: moonX,
            screenY: moonY,
            title: "LUNA / 1.000 LD",
            subtitle: `T=27.32D / ILLUM ${illumPct}% / OWLT 1.28S`,
          },
          {
            id: "em_l1",
            screenX: l1X,
            screenY: l1Y,
            title: "EM-L1 / CISLUNAR NECK",
            subtitle: "0.849 LD / 326,400 KM / CR3BP SADDLE",
          },
          {
            id: "tli",
            screenX: tliX,
            screenY: tliY,
            title: "TLI / EARTH DEPART",
            subtitle: "ALT 185 KM / V=10.85 KM/S / DV +3.15",
          },
          {
            id: "perilune",
            screenX: periX,
            screenY: periY,
            title: "PERILUNE / LOI BURN",
            subtitle: "ALT 110 KM / V=2.42 KM/S / FREE-RETURN",
          },
        );

        drawPointerVernier(CISLUNAR_PLATE.rMoon);

        // Live Apollo/Artemis Probe + Exact Equal-Time (6h) Isochrone Trail
        const cisCraft = cisLive.probe;
        const cisX = projX(cisCraft.x, cisCraft.y);
        const cisY = projY(cisCraft.x, cisCraft.y);

        if (richMix > 0.01 && nodesP > 0.02) {
          ctx.fillStyle = primaryColor;
          for (let ti = 1; ti <= 12; ti++) {
            const tp = evaluateCislunarProbeAtDays(
              cislunarSimDays - ti * 0.25,
              cisLive.moonAngleDeg,
            );
            const tx = projX(tp.x, tp.y);
            const ty = projY(tp.x, tp.y);
            ctx.globalAlpha = (1 - ti / 13) * (pal.isDark ? 0.52 : 0.62) * richMix * nodesP;
            ctx.beginPath();
            ctx.arc(tx, ty, 1.45 * (1 - ti / 24), 0, Math.PI * 2);
            ctx.fill();
          }
        }

        const cisVelLen = (16 + Math.min(18, cisCraft.speedKmS * 1.8)) * nodesP;
        const cisTipX = projX(cisCraft.x + cisCraft.tx * cisVelLen, cisCraft.y + cisCraft.ty * cisVelLen);
        const cisTipY = projY(cisCraft.x + cisCraft.tx * cisVelLen, cisCraft.y + cisCraft.ty * cisVelLen);
        drawVelocityArrowAndProbe(cisX, cisY, cisTipX, cisTipY, nodesP);

        targets.push({
          id: "probe",
          screenX: cisX,
          screenY: cisY,
          title: `ARTEMIS / ${cisCraft.phaseLabel}`,
          subtitle: `T=6.00D / V=${cisCraft.speedKmS.toFixed(2)} KM/S / R=${cisCraft.distLd.toFixed(3)} LD`,
          isPrimary: true,
        });
      }

      // 4. Target Lock-On Resolution
      let hoveredTarget: TelemetryTarget | null = null;
      if (pointerActive && wantActive) {
        let bestDist = 78;
        for (let i = 0; i < targets.length; i++) {
          const t = targets[i];
          const d = Math.hypot(t.screenX - pointerScreenX, t.screenY - pointerScreenY);
          const maxRange =
            heroCalmWeight(t.screenX, t.screenY, cssW, cssH, revealMix) < 0.45 ? 42 : 78;
          if (d < maxRange && d < bestDist) {
            bestDist = d;
            hoveredTarget = t;
          }
        }
      }

      const activeCycle =
        curSystem === "earth-mars"
          ? richMix > 0.5
            ? EARTH_MARS_CYCLE_RICH
            : EARTH_MARS_CYCLE_STD
          : richMix > 0.5
            ? CISLUNAR_CYCLE_RICH
            : CISLUNAR_CYCLE_STD;

      let activeTarget: TelemetryTarget | null = hoveredTarget;
      if (!activeTarget) {
        if (!reducedMotion && now - lastAutoSwitchAt > 5600) {
          autoCycleIndex = (autoCycleIndex + 1) % activeCycle.length;
          lastAutoSwitchAt = now;
        }
        const desiredId = activeCycle[autoCycleIndex % activeCycle.length];
        for (let i = 0; i < targets.length; i++) {
          const t = targets[i];
          if (
            t.id === desiredId &&
            t.screenX > 36 &&
            t.screenX < cssW - 36 &&
            t.screenY > 30 &&
            t.screenY < cssH - 30
          ) {
            activeTarget = t;
            break;
          }
        }
        activeTarget ??= targets[targets.length - 1] ?? null;
      }

      if (activeTarget && telemetryP > 0.02) {
        if (activeTarget.id !== lockedId) {
          lockedId = activeTarget.id;
          lockAcquiredAt = now;
        }
        if (cssW >= 480 || hoveredTarget !== null) {
          drawReticleAndTelemetry(
            activeTarget,
            now,
            pal,
            hoveredTarget !== null,
            telemetryP,
          );
        }
      }

      // 5. Plane 2: Apollo Réseau corner calibration crosses, Rich Sextant Verniers & Ephemeris Stamps
      if (reticleP > 0.01) {
        ctx.strokeStyle = textMutedColor;
        ctx.lineWidth = 1;
        ctx.lineCap = "square";
        ctx.globalAlpha = (pal.isDark ? 0.28 : 0.38) * reticleP;
        const marginX = cssW < 520 ? 14 : 24;
        const marginY = cssW < 520 ? 14 : 22;
        const drift = (1 - reticleP) * 10;
        const xs = [marginX - drift, cssW - marginX + drift];
        const ys = [marginY - drift, cssH - marginY + drift];
        ctx.beginPath();
        for (let xi = 0; xi < 2; xi++) {
          for (let yi = 0; yi < 2; yi++) {
            const sx = Math.round(xs[xi]) + 0.5;
            const sy2 = Math.round(ys[yi]) + 0.5;
            ctx.moveTo(sx - 5, sy2);
            ctx.lineTo(sx - 2, sy2);
            ctx.moveTo(sx + 2, sy2);
            ctx.lineTo(sx + 5, sy2);
            ctx.moveTo(sx, sy2 - 5);
            ctx.lineTo(sx, sy2 - 2);
            ctx.moveTo(sx, sy2 + 2);
            ctx.lineTo(sx, sy2 + 5);
          }
        }
        ctx.stroke();

        // Rich: Edge Sextant Pitch & Yaw Verniers
        if (richMix > 0.01 && cssW >= 680 && telemetryP > 0.02) {
          const vAlpha = (pal.isDark ? 0.22 : 0.3) * richMix * telemetryP;
          ctx.strokeStyle = textMutedColor;
          ctx.lineWidth = 0.9;
          ctx.globalAlpha = vAlpha;
          // Top edge Yaw scale
          const topCenter = cssW * 0.5;
          ctx.beginPath();
          for (let i = -6; i <= 6; i++) {
            const tx = Math.round(topCenter + i * 16) + 0.5;
            const len = i === 0 ? 6 : i % 3 === 0 ? 4.5 : 2.5;
            ctx.moveTo(tx, 8);
            ctx.lineTo(tx, 8 + len);
          }
          // Left edge Pitch scale
          const leftCenter = cssH * 0.5;
          for (let i = -5; i <= 5; i++) {
            const ty = Math.round(leftCenter + i * 16) + 0.5;
            const len = i === 0 ? 6 : i % 2 === 0 ? 4 : 2.5;
            ctx.moveTo(8, ty);
            ctx.lineTo(8 + len, ty);
          }
          ctx.stroke();

          // Live sliding indicator ticks
          ctx.fillStyle = primaryColor;
          ctx.globalAlpha = (pal.isDark ? 0.65 : 0.78) * richMix * telemetryP;
          const yawCaretX = Math.round(topCenter + (yawDeg / 14.5) * 80);
          ctx.fillRect(yawCaretX - 1.5, 6, 3, 5);
          const pitchCaretY = Math.round(leftCenter + ((pitchDeg - 25) / 11.5) * 64);
          ctx.fillRect(6, pitchCaretY - 1.5, 5, 3);
        }

        if (cssW >= 680 && telemetryP > 0.02) {
          ctx.font = FONT_SUB;
          ctx.fillStyle = textMutedColor;
          ctx.textBaseline = "alphabetic";
          ctx.globalAlpha = (pal.isDark ? 0.38 : 0.5) * telemetryP;

          // Bottom-right system telemetry stamp
          ctx.textAlign = "right";
          const bearingSeg =
            liveBearingDeg !== null ? `AZ ${liveBearingDeg.toFixed(1).padStart(5, "0")} / ` : "";
          const sysSpec =
            curSystem === "earth-mars"
              ? `10D/S / E=0.208 / R2:R1=1.524 / J2000`
              : `0.35D/S / EM-MU=0.0122 / 1LD=384400KM / J2000`;
          ctx.fillText(
            `${bearingSeg}INC ${pitchDeg.toFixed(1)} / ${sysSpec}`,
            Math.round(cssW - marginX),
            Math.round(cssH - 9),
          );

          // Rich: Bottom-left real-time simulated Julian Date ephemeris stamp (synced to global clock!)
          if (richMix > 0.01) {
            ctx.textAlign = "left";
            ctx.globalAlpha = (pal.isDark ? 0.34 : 0.46) * richMix * telemetryP;
            const extraStamp =
              curSystem === "cislunar"
                ? ` / LUNAR PH ${(lunarPhase01 * 360).toFixed(0).padStart(3, "0")} DEG`
                : " / FULL OBSERVATORY";
            ctx.fillText(
              `JD ${jdSim.toFixed(4)}${extraStamp}`,
              Math.round(marginX),
              Math.round(cssH - 9),
            );
          }
        }
      }
    };

    forceStaticRepaintRef.current = () => renderFrame(performance.now(), 0);

    const loop = (now: number) => {
      if (!document.hidden) {
        const elapsedMs = now - lastRenderAt;
        const minIntervalMs = isHighActivity ? 0 : 32;
        if (elapsedMs >= minIntervalMs) {
          const dt = Math.min(0.05, Math.max(0, elapsedMs / 1000));
          lastRenderAt = now;
          renderFrame(now, dt);
        }
      } else {
        lastRenderAt = now;
      }

      if (!activeRef.current && assembly <= 0.001) {
        rafId = 0;
        return;
      }
      rafId = window.requestAnimationFrame(loop);
    };

    const startLoop = () => {
      if (reducedMotion || rafId) return;
      isHighActivity = true;
      lastRenderAt = performance.now();
      rafId = window.requestAnimationFrame(loop);
    };

    wakeLoopRef.current = startLoop;

    if (reducedMotion) {
      renderFrame(performance.now(), 0);
    } else if (activeRef.current || assembly > 0.001) {
      startLoop();
    }

    return () => {
      wakeLoopRef.current = null;
      forceStaticRepaintRef.current = null;
      if (rafId) window.cancelAnimationFrame(rafId);
      ro?.disconnect();
      mo.disconnect();
      window.removeEventListener("pointermove", onPointerMove);
      document.removeEventListener("pointerleave", onPointerLeave);
      window.removeEventListener("blur", onPointerLeave);
    };
  }, [reducedMotion]);

  return (
    <div
      className={`aero-atmosphere ${remoteMode ? "remote-mode" : ""} ${
        active ? "is-active" : "is-inactive"
      }`}
      aria-hidden="true"
    >
      <canvas ref={canvasRef} className="astro-canvas" />
    </div>
  );
}

export const KEPLER_ORBITAL_OPTIONS: ReadonlyArray<AtmospherePluginOption> = [
  {
    key: "system",
    label: { zh: "轨道主题", en: "Orbital System" },
    defaultValue: "earth-mars",
    choices: [
      { value: "earth-mars", label: { zh: "地火霍曼转移", en: "Earth -> Mars" } },
      { value: "cislunar", label: { zh: "地月阿波罗 / 阿尔忒弥斯", en: "Earth -> Moon" } },
    ],
  },
  {
    key: "complexity",
    label: { zh: "星图复杂度", en: "Plate Density" },
    defaultValue: "standard",
    choices: [
      { value: "standard", label: { zh: "精简底片", en: "Standard" } },
      { value: "rich", label: { zh: "全量星历", en: "Full Observatory" } },
    ],
  },
];

export const keplerOrbitalPlugin: AtmospherePlugin = {
  id: "kepler-orbital",
  label: { zh: "开普勒星轨", en: "Kepler Orbital" },
  description: {
    zh: "实时 3D 地火 / 地月轨道力学、J2000 星图与像素遥测",
    en: "Live 3D Earth-Mars & Cislunar mechanics, J2000 star chart, and telemetry",
  },
  options: KEPLER_ORBITAL_OPTIONS,
  render: ({ active, remoteMode, reducedMotion, ambientReveal, options }) => {
    const system: OrbitalSystemId =
      options?.system === "cislunar" ? "cislunar" : "earth-mars";
    const complexity: OrbitalComplexity =
      options?.complexity === "rich" ? "rich" : "standard";
    return (
      <KeplerOrbitalCanvas
        active={active}
        remoteMode={remoteMode}
        reducedMotion={reducedMotion}
        ambientReveal={ambientReveal}
        system={system}
        complexity={complexity}
      />
    );
  },
};
