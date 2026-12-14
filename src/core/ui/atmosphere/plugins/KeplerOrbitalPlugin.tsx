import { useEffect, useRef } from "react";

import {
  ASTRO_PLATE,
  ASTRO_VIEWBOX_H,
  ASTRO_VIEWBOX_W,
  decodeTelemetryText,
  evaluateKeplerPoint,
  unprojectPointerToOrbitalPlane,
  type OrbitalCamera,
} from "../../astrodynamics";
import type { AtmospherePlugin } from "../types";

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
const AUTO_CYCLE_IDS = [
  "probe",
  "apoapsis",
  "l4",
  "periapsis",
  "star:polaris",
  "star:navi",
  "star:alkaid",
];

// ============================================================================
// Precomputed Zero-Allocation Static Geometry Buffers (computed once at load)
// ============================================================================

const {
  focus: PLATE_FOCUS,
  r1: PLATE_R1,
  r2: PLATE_R2,
  eccentricity: PLATE_E,
  semiLatusRectum: PLATE_P,
  omegaDeg: PLATE_OMEGA,
} = ASTRO_PLATE;

// 361 vertices for r1 (clockwise from periapsis) & r2 (counter-clockwise from apoapsis)
const R1_RING_XY = new Float32Array(361 * 2);
const R2_RING_XY = new Float32Array(361 * 2);
for (let step = 0; step <= 360; step++) {
  const rad1 = (PLATE_OMEGA + step) * DEG_TO_RAD;
  const rad2 = (PLATE_OMEGA + 180 - step) * DEG_TO_RAD;
  R1_RING_XY[step * 2] = PLATE_R1 * Math.cos(rad1);
  R1_RING_XY[step * 2 + 1] = PLATE_R1 * Math.sin(rad1);
  R2_RING_XY[step * 2] = PLATE_R2 * Math.cos(rad2);
  R2_RING_XY[step * 2 + 1] = PLATE_R2 * Math.sin(rad2);
}

// 181 vertices for active Hohmann transfer arc (0..180 deg) & 121 for return half (180..360 deg)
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

// Precomputed relative protractor ticks grouped by tier (minor=0, medium=1, major=2)
interface StaticTick {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  angleFromStart: number;
}
const TICKS_BY_TIER: readonly [StaticTick[], StaticTick[], StaticTick[]] = [[], [], []];
for (const t of ASTRO_PLATE.protractorTicks) {
  const tierIdx = t.tier === "major" ? 2 : t.tier === "medium" ? 1 : 0;
  TICKS_BY_TIER[tierIdx].push({
    x1: t.x1 - PLATE_FOCUS.x,
    y1: t.y1 - PLATE_FOCUS.y,
    x2: t.x2 - PLATE_FOCUS.x,
    y2: t.y2 - PLATE_FOCUS.y,
    angleFromStart: (((PLATE_OMEGA + 180 - t.angleDeg) % 360) + 360) % 360,
  });
}

const PERI_REL_X = ASTRO_PLATE.periapsis.x - PLATE_FOCUS.x;
const PERI_REL_Y = ASTRO_PLATE.periapsis.y - PLATE_FOCUS.y;
const APO_REL_X = ASTRO_PLATE.apoapsis.x - PLATE_FOCUS.x;
const APO_REL_Y = ASTRO_PLATE.apoapsis.y - PLATE_FOCUS.y;
const L4_REL_X = ASTRO_PLATE.lagrangeL4.x - PLATE_FOCUS.x;
const L4_REL_Y = ASTRO_PLATE.lagrangeL4.y - PLATE_FOCUS.y;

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
// High-Performance DPR-Native Canvas Component
// ============================================================================

function KeplerOrbitalCanvas({
  active,
  remoteMode,
  reducedMotion,
  ambientReveal = false,
}: {
  active: boolean;
  remoteMode: boolean;
  reducedMotion: boolean;
  ambientReveal?: boolean;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const activeRef = useRef(active);
  const remoteModeRef = useRef(remoteMode);
  const ambientRevealRef = useRef(ambientReveal);
  const targetPaletteRef = useRef<Palette | null>(null);
  const wakeLoopRef = useRef<(() => void) | null>(null);
  const forceStaticRepaintRef = useRef<(() => void) | null>(null);

  activeRef.current = active;
  remoteModeRef.current = remoteMode;
  ambientRevealRef.current = ambientReveal;

  useEffect(() => {
    if (typeof window === "undefined") return;
    targetPaletteRef.current = readPalette(remoteMode);
    if (reducedMotion) {
      forceStaticRepaintRef.current?.();
    } else {
      wakeLoopRef.current?.();
    }
  }, [active, remoteMode, ambientReveal, reducedMotion]);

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

    let probeNuDeg = ASTRO_PLATE.spacecraft.nuDeg;
    let lastRenderAt = performance.now();

    let lockedId = "probe";
    let lockAcquiredAt = lastRenderAt;
    let autoCycleIndex = 0;
    let lastAutoSwitchAt = lastRenderAt;
    let rafId = 0;

    // Cached CanvasGradients (rebuilt only when geometry or palette changes)
    let cachedHaloGrad: CanvasGradient | null = null;
    let cachedHaloKey = "";
    let cachedScrimGrad: CanvasGradient | null = null;
    let cachedScrimKey = "";

    // Reusable targets pool to keep GC minimal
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

    // Tracks whether anything requires full native refresh rate (60-144Hz) vs calm 30Hz cruise
    let isHighActivity = true;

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
      if (wantActive && !wasActive) {
        lockAcquiredAt = now + 180;
      }
      wasActive = wantActive;

      if (reducedMotion) {
        assembly = wantActive ? 1 : 0;
      } else if (dtSec > 0) {
        const targetAsm = wantActive ? 1 : 0;
        const speed = wantActive ? 2.25 : 3.45;
        if (assembly < targetAsm) {
          assembly = Math.min(1, assembly + dtSec * speed);
        } else if (assembly > targetAsm) {
          assembly = Math.max(0, assembly - dtSec * speed);
        }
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

      // Smoothly interpolate theme/accent/remote colors & idle observatory reveal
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

      // Adaptive pacing: full 60-144Hz during transitions/interaction/decode, calm 30Hz cruise otherwise
      isHighActivity =
        (assembly > 0.001 && assembly < 0.999) ||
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

      // Kepler's Second Law: d(nu)/dt proportional to (p / r(nu))^2
      if (!reducedMotion && dtSec > 0) {
        const curR = PLATE_P / (1 + PLATE_E * Math.cos(probeNuDeg * DEG_TO_RAD));
        const ratio = PLATE_P / curR;
        probeNuDeg = (probeNuDeg + 7.2 * ratio * ratio * dtSec) % 360;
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

      // Precompute 3D camera trig constants ONCE per frame (zero object allocation!)
      const pitchRad = pitchDeg * DEG_TO_RAD;
      const yawRad = yawDeg * DEG_TO_RAD;
      const cy = Math.cos(yawRad);
      const sy = Math.sin(yawRad);
      const cp = Math.cos(pitchRad);
      const sp = Math.sin(pitchRad);
      const focalLen = 2100;

      // Inline zero-allocation 3D projection helpers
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

      // 2. Plane 0: Conformal J2000 Starfield (zero per-star save/restore!)
      const starShiftX = -normX * 10;
      const starShiftY = -normY * 7;

      if (starsP > 0.02) {
        ctx.strokeStyle = textPrimaryColor;
        ctx.lineWidth = pal.isDark ? 0.8 : 0.95;
        ctx.globalAlpha = (pal.isDark ? 0.095 : 0.19) * stageProgress(assembly, 0.16, 0.52);
        ctx.beginPath();
        for (const seg of ASTRO_PLATE.asterisms) {
          ctx.moveTo(offsetX + seg.from.x * scaleFit + starShiftX, offsetY + seg.from.y * scaleFit + starShiftY);
          ctx.lineTo(offsetX + seg.to.x * scaleFit + starShiftX, offsetY + seg.to.y * scaleFit + starShiftY);
        }
        ctx.stroke();
      }

      const starBaseScale = pal.isDark ? 1.0 : 0.92;
      const starRadiusScale = pal.isDark ? 1.0 : 1.28;
      const starsLen = ASTRO_PLATE.stars.length;
      const nowSec = now * 0.001;
      for (let si = 0; si < starsLen; si++) {
        const s = ASTRO_PLATE.stars[si];
        const px = offsetX + s.x * scaleFit + starShiftX;
        const py = offsetY + s.y * scaleFit + starShiftY;
        if (px < 8 || px > cssW - 8 || py < 8 || py > cssH - 8) continue;

        const staggerStart = (si / starsLen) * 0.24;
        const starLocalP = stageProgress(assembly, staggerStart, staggerStart + 0.22);
        if (starLocalP <= 0.01) continue;

        const calm = heroCalmWeight(px, py, cssW, cssH, revealMix);
        const twinkle = reducedMotion
          ? 1
          : 0.78 + 0.22 * Math.sin(nowSec * ((Math.PI * 2) / s.twinkleDur) + s.twinkleDelay);

        const starAlpha = Math.min(1, s.opacity * starBaseScale * calm * twinkle * starLocalP);
        const starRadius = s.radius * starRadiusScale * (0.45 + 0.55 * starLocalP);
        ctx.fillStyle = s.warm ? orbitalColor : textPrimaryColor;
        if (!pal.isDark && s.mag < 1.8) {
          ctx.globalAlpha = starAlpha * 0.22;
          ctx.beginPath();
          ctx.arc(px, py, starRadius * 2.25, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.globalAlpha = starAlpha;
        ctx.beginPath();
        ctx.arc(px, py, starRadius, 0, Math.PI * 2);
        ctx.fill();

        targets.push({
          id: `star:${s.id}`,
          screenX: px,
          screenY: py,
          title: `* ${s.name} / ${s.designation}`,
          subtitle: `${s.catalogTag} / ${s.raText} ${s.decText} / M${s.mag.toFixed(2)}`,
        });
      }

      // 3. Plane 1: Counter-rotating sweep-draw 3D Keplerian orbits from static Float32Arrays
      if (ringsP > 0.01) {
        const sweepDeg = Math.max(2, Math.round(360 * ringsP));
        const ringAlphaScale = Math.min(1, ringsP * 1.4);

        ctx.strokeStyle = orbitalColor;
        ctx.lineWidth = 1.0;
        ctx.globalAlpha = (pal.isDark ? 0.16 : 0.22) * ringAlphaScale;
        traceFloat32Ring(R1_RING_XY, sweepDeg + 1, sweepDeg >= 360);

        ctx.lineWidth = 1.1;
        ctx.globalAlpha = (pal.isDark ? 0.22 : 0.3) * ringAlphaScale;
        traceFloat32Ring(R2_RING_XY, sweepDeg + 1, sweepDeg >= 360);

        const ticksP = stageProgress(assembly, 0.18, 0.78);
        if (ticksP > 0.01) {
          const tierWidths = [0.9, 0.9, 1.15];
          const tierAlphas = pal.isDark ? [0.14, 0.23, 0.34] : [0.21, 0.32, 0.44];
          for (let ti = 0; ti < 3; ti++) {
            const list = TICKS_BY_TIER[ti];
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
        }
      }

      const f1x = focusScreenX;
      const f1y = focusScreenY;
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

      const periX = projX(PERI_REL_X, PERI_REL_Y);
      const periY = projY(PERI_REL_X, PERI_REL_Y);
      const apoX = projX(APO_REL_X, APO_REL_Y);
      const apoY = projY(APO_REL_X, APO_REL_Y);
      const l4X = projX(L4_REL_X, L4_REL_Y);
      const l4Y = projY(L4_REL_X, L4_REL_Y);

      if (conicP > 0.01) {
        ctx.strokeStyle = orbitalColor;
        ctx.lineWidth = 0.95;
        ctx.setLineDash([2.5, 7]);
        ctx.globalAlpha = (pal.isDark ? 0.14 : 0.2) * conicP;
        ctx.beginPath();
        ctx.moveTo(projX(PERI_REL_X * conicP, PERI_REL_Y * conicP), projY(PERI_REL_X * conicP, PERI_REL_Y * conicP));
        ctx.lineTo(projX(APO_REL_X * conicP, APO_REL_Y * conicP), projY(APO_REL_X * conicP, APO_REL_Y * conicP));
        ctx.stroke();

        ctx.setLineDash([3, 6.5]);
        ctx.globalAlpha = (pal.isDark ? 0.17 : 0.25) * conicP;
        ctx.beginPath();
        ctx.moveTo(f1x, f1y);
        ctx.lineTo(projX(L4_REL_X * conicP, L4_REL_Y * conicP), projY(L4_REL_X * conicP, L4_REL_Y * conicP));
        ctx.moveTo(apoX, apoY);
        ctx.lineTo(
          projX(APO_REL_X + (L4_REL_X - APO_REL_X) * conicP, APO_REL_Y + (L4_REL_Y - APO_REL_Y) * conicP),
          projY(APO_REL_X + (L4_REL_X - APO_REL_X) * conicP, APO_REL_Y + (L4_REL_Y - APO_REL_Y) * conicP),
        );
        ctx.stroke();

        const transferCount = Math.max(2, Math.round(180 * conicP) + 1);
        const returnCount = Math.max(2, Math.round(RETURN_STEPS * conicP) + 1);

        ctx.lineWidth = 1.0;
        ctx.setLineDash([2, 7.5]);
        ctx.globalAlpha = (pal.isDark ? 0.16 : 0.23) * conicP;
        traceFloat32Ring(RETURN_XY, returnCount, false);

        ctx.lineWidth = 1.35;
        ctx.setLineDash([5, 6]);
        ctx.lineDashOffset = reducedMotion ? 0 : -nowSec * 6;
        ctx.globalAlpha = (pal.isDark ? 0.42 : 0.54) * conicP;
        traceFloat32Ring(TRANSFER_XY, transferCount, false);
        ctx.setLineDash([]);
        ctx.lineDashOffset = 0;
      }

      // Cached Hero calm-scrim (rebuilt only when size/bg/reveal changes)
      const scrimMult = (1 - revealMix) * ringsP;
      if (scrimMult > 0.01) {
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
      }

      // L4 diamond & apsis burn nodes
      if (nodesP > 0.02) {
        const dSize = 4.5 * nodesP;
        ctx.fillStyle = bgBaseColor;
        ctx.strokeStyle = orbitalColor;
        ctx.lineWidth = 1.15;
        ctx.globalAlpha = (pal.isDark ? 0.68 : 0.8) * nodesP;
        ctx.beginPath();
        ctx.moveTo(l4X, l4Y - dSize);
        ctx.lineTo(l4X + dSize, l4Y);
        ctx.lineTo(l4X, l4Y + dSize);
        ctx.lineTo(l4X - dSize, l4Y);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();

        // Periapsis & Apoapsis
        ctx.globalAlpha = (pal.isDark ? 0.7 : 0.82) * nodesP;
        const pTipX = projX(PERI_REL_X + ASTRO_PLATE.periapsis.tx * 16 * nodesP, PERI_REL_Y + ASTRO_PLATE.periapsis.ty * 16 * nodesP);
        const pTipY = projY(PERI_REL_X + ASTRO_PLATE.periapsis.tx * 16 * nodesP, PERI_REL_Y + ASTRO_PLATE.periapsis.ty * 16 * nodesP);
        const aTipX = projX(APO_REL_X + ASTRO_PLATE.apoapsis.tx * 16 * nodesP, APO_REL_Y + ASTRO_PLATE.apoapsis.ty * 16 * nodesP);
        const aTipY = projY(APO_REL_X + ASTRO_PLATE.apoapsis.tx * 16 * nodesP, APO_REL_Y + ASTRO_PLATE.apoapsis.ty * 16 * nodesP);

        ctx.beginPath();
        ctx.moveTo(periX, periY);
        ctx.lineTo(pTipX, pTipY);
        ctx.moveTo(apoX, apoY);
        ctx.lineTo(aTipX, aTipY);
        ctx.stroke();

        ctx.beginPath();
        ctx.arc(periX, periY, 3.2 * nodesP, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();

        ctx.beginPath();
        ctx.arc(apoX, apoY, 3.6 * nodesP, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }

      targets.push(
        {
          id: "l4",
          screenX: l4X,
          screenY: l4Y,
          title: "CR3BP L4 / TROJAN",
          subtitle: "ANG +60.0 DEG / EQUILATERAL / 1.524 AU",
        },
        {
          id: "periapsis",
          screenX: periX,
          screenY: periY,
          title: "PERIAPSIS / DV1 BURN",
          subtitle: "R1=1.000 AU / V=32.73 KM/S / +2.94",
        },
        {
          id: "apoapsis",
          screenX: apoX,
          screenY: apoY,
          title: "APOAPSIS / DV2 INSERT",
          subtitle: "R2=1.524 AU / V=21.48 KM/S / +2.65",
        },
      );

      // 4. Live Pointer Azimuthal Vernier via exact 3D ray-plane intersection
      let liveBearingDeg: number | null = null;
      if (pointerActive && wantActive && telemetryP > 0.1) {
        const cam: OrbitalCamera = {
          pitchRad,
          yawRad,
          focalLength: focalLen,
          originX: focusScreenX,
          originY: focusScreenY,
        };
        const hit = unprojectPointerToOrbitalPlane(pointerScreenX, pointerScreenY, cam);
        if (hit) {
          liveBearingDeg = hit.azimuthDeg;
          const cos = Math.cos(hit.azimuthRad);
          const sin = Math.sin(hit.azimuthRad);
          const inX = projX((PLATE_R2 - 7) * cos, (PLATE_R2 - 7) * sin);
          const inY = projY((PLATE_R2 - 7) * cos, (PLATE_R2 - 7) * sin);
          const outX = projX((PLATE_R2 + 13) * cos, (PLATE_R2 + 13) * sin);
          const outY = projY((PLATE_R2 + 13) * cos, (PLATE_R2 + 13) * sin);
          const ringX = projX(PLATE_R2 * cos, PLATE_R2 * sin);
          const ringY = projY(PLATE_R2 * cos, PLATE_R2 * sin);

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
        }
      }

      // 5. Live Keplerian Spacecraft Probe + Vis-Viva Velocity Vector
      const craft = evaluateKeplerPoint(PLATE_FOCUS, PLATE_P, PLATE_E, PLATE_OMEGA, probeNuDeg);
      const cRelX = craft.x - PLATE_FOCUS.x;
      const cRelY = craft.y - PLATE_FOCUS.y;
      const craftX = projX(cRelX, cRelY);
      const craftY = projY(cRelX, cRelY);
      const velVecLen = (18 + ((craft.speedKmS - 20) / 14) * 16) * nodesP;
      const velTipX = projX(cRelX + craft.tx * velVecLen, cRelY + craft.ty * velVecLen);
      const velTipY = projY(cRelX + craft.tx * velVecLen, cRelY + craft.ty * velVecLen);

      if (nodesP > 0.02) {
        const sdx = velTipX - craftX;
        const sdy = velTipY - craftY;
        const slen = Math.hypot(sdx, sdy) || 1;
        const stx = sdx / slen;
        const sty = sdy / slen;
        const snx = -sty;
        const sny = stx;

        ctx.strokeStyle = primaryColor;
        ctx.lineWidth = 1.2;
        ctx.globalAlpha = 0.84 * nodesP;
        ctx.beginPath();
        ctx.moveTo(craftX, craftY);
        ctx.lineTo(velTipX, velTipY);
        ctx.moveTo(velTipX - stx * 5.2 + snx * 2.6, velTipY - sty * 5.2 + sny * 2.6);
        ctx.lineTo(velTipX, velTipY);
        ctx.lineTo(velTipX - stx * 5.2 - snx * 2.6, velTipY - sty * 5.2 - sny * 2.6);
        ctx.stroke();

        const pingPhase = reducedMotion ? 0.25 : (nowSec % 3.2) / 3.2;
        ctx.lineWidth = 1.0;
        ctx.globalAlpha = (1 - pingPhase) * (pal.isDark ? 0.45 : 0.52) * nodesP;
        ctx.beginPath();
        ctx.arc(craftX, craftY, 4 + pingPhase * 15, 0, Math.PI * 2);
        ctx.stroke();

        ctx.fillStyle = primaryColor;
        ctx.globalAlpha = (pal.isDark ? 0.2 : 0.22) * nodesP;
        ctx.beginPath();
        ctx.arc(craftX, craftY, 7 * nodesP, 0, Math.PI * 2);
        ctx.fill();

        ctx.globalAlpha = 0.96 * nodesP;
        ctx.beginPath();
        ctx.arc(craftX, craftY, 2.8 * nodesP, 0, Math.PI * 2);
        ctx.fill();
      }

      targets.push({
        id: "probe",
        screenX: craftX,
        screenY: craftY,
        title: `KEPLER PROBE / NU ${craft.nuDeg.toFixed(1).padStart(5, "0")} DEG`,
        subtitle: `V=${craft.speedKmS.toFixed(2)} KM/S / R=${craft.rAu.toFixed(3)} AU`,
        isPrimary: true,
      });

      // 6. Target Lock-On Resolution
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

      let activeTarget: TelemetryTarget | null = hoveredTarget;
      if (!activeTarget) {
        if (!reducedMotion && now - lastAutoSwitchAt > 5600) {
          autoCycleIndex = (autoCycleIndex + 1) % AUTO_CYCLE_IDS.length;
          lastAutoSwitchAt = now;
        }
        const desiredId = AUTO_CYCLE_IDS[autoCycleIndex];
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

      // 7. Plane 2: Apollo Réseau corner calibration crosses & bottom-right telemetry stamp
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

        if (cssW >= 680 && telemetryP > 0.02) {
          ctx.font = FONT_SUB;
          ctx.fillStyle = textMutedColor;
          ctx.textAlign = "right";
          ctx.textBaseline = "alphabetic";
          ctx.globalAlpha = (pal.isDark ? 0.38 : 0.5) * telemetryP;
          const bearingSeg =
            liveBearingDeg !== null ? `AZ ${liveBearingDeg.toFixed(1).padStart(5, "0")} / ` : "";
          ctx.fillText(
            `${bearingSeg}INC ${pitchDeg.toFixed(1)} / E=0.208 / R2:R1=1.524 / J2000`,
            Math.round(cssW - marginX),
            Math.round(cssH - 9),
          );
        }
      }
    };

    forceStaticRepaintRef.current = () => renderFrame(performance.now(), 0);

    const loop = (now: number) => {
      if (!document.hidden) {
        const elapsedMs = now - lastRenderAt;
        // Full 60-144Hz during active transitions/pointer/decode; 30Hz calm cruise at idle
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

export const keplerOrbitalPlugin: AtmospherePlugin = {
  id: "kepler-orbital",
  label: { zh: "开普勒星轨", en: "Kepler Orbital" },
  description: {
    zh: "实时 3D 霍曼转移轨道、J2000 导航星图与像素参数遥测",
    en: "Live 3D Hohmann transfer orbit, J2000 star chart, and pixel telemetry",
  },
  render: ({ active, remoteMode, reducedMotion, ambientReveal }) => (
    <KeplerOrbitalCanvas
      active={active}
      remoteMode={remoteMode}
      reducedMotion={reducedMotion}
      ambientReveal={ambientReveal}
    />
  ),
};
