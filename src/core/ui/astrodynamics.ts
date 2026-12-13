/**
 * Pure astrodynamics, 3D orbital projection & J2000 celestial cartography math
 * shared conceptually 1:1 with Desktop `EmptyStateAtmosphere`.
 *
 * - Keplerian Hohmann Transfer: Earth (1.000 AU) -> Mars (1.5237 AU),
 *   exact eccentricity e = (r2 - r1) / (r2 + r1) = 0.20752.
 * - Vis-Viva equation: v(nu) = v_earth * sqrt(2 / r_AU - 1 / a_AU).
 * - Kepler's Second Law: d(nu)/dt proportional to (p / r(nu))^2.
 * - CR3BP Equilateral Lagrange Point L4 at exact -60 deg ahead of M2 on r2.
 * - Conformal North-Polar Stereographic Projection for J2000 navigation stars:
 *   R(dec) = k * tan((90 deg - dec) / 2).
 */

export const ASTRO_VIEWBOX_W = 1200;
export const ASTRO_VIEWBOX_H = 720;

export const EARTH_ORBITAL_SPEED_KMS = 29.7847;
export const MARS_SEMI_MAJOR_AU = 1.52373;

export interface Point2D {
  x: number;
  y: number;
}

export interface Point3D {
  x: number;
  y: number;
  z: number;
}

export interface Projected3DPoint {
  x: number;
  y: number;
  /** Camera-space Z (> 0 closer to observer, < 0 receding). */
  z: number;
  /** Perspective scale factor D / (D - z). */
  scale: number;
}

export interface OrbitalCamera {
  /** Inclination pitch around X-axis in radians (tilts orbital plane in 3D). */
  pitchRad: number;
  /** Observation yaw around Y-axis in radians. */
  yawRad: number;
  /** Weak-perspective focal distance in logical px. */
  focalLength: number;
  /** Screen-space origin corresponding to primary gravitational focus F1. */
  originX: number;
  originY: number;
}

export interface KeplerPoint extends Point2D {
  /** Unit instantaneous velocity tangent vector along prograde transfer. */
  tx: number;
  ty: number;
  /** True anomaly in degrees. */
  nuDeg: number;
  /** Radius from primary focus F1 in plate units. */
  r: number;
  /** Heliocentric radius in AU (normalized to r1 = 1.000 AU). */
  rAu: number;
  /** Instantaneous orbital speed in km/s via Vis-Viva equation. */
  speedKmS: number;
}

export interface ProtractorTick {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  tier: "minor" | "medium" | "major";
  angleDeg: number;
}

export interface ProjectedStar {
  id: string;
  name: string;
  designation: string;
  catalogTag: string;
  raText: string;
  decText: string;
  mag: number;
  x: number;
  y: number;
  /** Visual radius mapped from apparent visual magnitude (m_v). */
  radius: number;
  /** Base brightness alpha mapped from apparent magnitude. */
  opacity: number;
  /** True for warm K/M-type giant or Apollo key navigation star tint. */
  warm: boolean;
  twinkleDelay: number;
  twinkleDur: number;
}

export interface AsterismSegment {
  from: Point2D;
  to: Point2D;
}

export interface AstrodynamicsPlate {
  focus: Point2D;
  r1: number;
  r2: number;
  semiMajorAxis: number;
  semiMajorAu: number;
  semiMinorAxis: number;
  focalOffset: number;
  eccentricity: number;
  semiLatusRectum: number;
  omegaDeg: number;
  ellipseCenter: Point2D;
  transferArcPoints: Point2D[];
  returnArcPoints: Point2D[];
  periapsis: KeplerPoint;
  apoapsis: KeplerPoint;
  spacecraft: KeplerPoint;
  lagrangeL4: Point2D;
  protractorTicks: ProtractorTick[];
  stars: ProjectedStar[];
  asterisms: AsterismSegment[];
}

const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;

// Primary gravitational focus & Earth -> Mars orbital ratio (1.5237 AU)
const FOCUS: Point2D = { x: 600, y: 465 };
const R1 = 295;
const R2 = 449.5; // R2 / R1 = 1.52373 (Earth -> Mars)
const OMEGA_DEG = -188; // Periapsis lower-left (+172 deg), Apoapsis right (-8 deg)
const SPACECRAFT_NU_DEG = 134;

// North-Polar Stereographic projection parameters (conformal)
const POLE: Point2D = { x: 600, y: 152 };
const STEREO_K = 1160;
const ALPHA0_DEG = 196;

interface RawStar {
  id: string;
  name: string;
  designation: string;
  catalogTag: string;
  raDeg: number;
  decDeg: number;
  mag: number;
  warm?: boolean;
}

/**
 * Real J2000 bright northern-hemisphere & Apollo 37 navigation stars.
 * Coordinates verified against IAU / Hipparcos J2000 epoch.
 */
const J2000_STARS: ReadonlyArray<RawStar> = [
  // Ursa Minor (Polaris & Guardians of the Pole)
  { id: "polaris", name: "POLARIS", designation: "ALP UMI", catalogTag: "APOLLO #05", raDeg: 37.95, decDeg: 89.26, mag: 1.98, warm: true },
  { id: "kochab", name: "KOCHAB", designation: "BET UMI", catalogTag: "URSA MINOR", raDeg: 222.68, decDeg: 74.16, mag: 2.08, warm: true },
  { id: "pherkad", name: "PHERKAD", designation: "GAM UMI", catalogTag: "URSA MINOR", raDeg: 230.18, decDeg: 71.83, mag: 3.05 },

  // Cassiopeia W (includes Apollo #03 Navi / gamma Cas)
  { id: "caph", name: "CAPH", designation: "BET CAS", catalogTag: "CASSIOPEIA", raDeg: 2.29, decDeg: 59.15, mag: 2.27 },
  { id: "schedar", name: "SCHEDAR", designation: "ALP CAS", catalogTag: "CASSIOPEIA", raDeg: 10.13, decDeg: 56.54, mag: 2.23, warm: true },
  { id: "navi", name: "NAVI", designation: "GAM CAS", catalogTag: "APOLLO #03", raDeg: 14.18, decDeg: 60.72, mag: 2.47 },
  { id: "ruchbah", name: "RUCHBAH", designation: "DEL CAS", catalogTag: "CASSIOPEIA", raDeg: 21.45, decDeg: 60.24, mag: 2.68 },
  { id: "segin", name: "SEGIN", designation: "EPS CAS", catalogTag: "CASSIOPEIA", raDeg: 28.6, decDeg: 63.67, mag: 3.37 },

  // Ursa Major / Big Dipper (includes Apollo #27 Alkaid & Apollo #20 Dnoces)
  { id: "dubhe", name: "DUBHE", designation: "ALP UMA", catalogTag: "URSA MAJOR", raDeg: 165.93, decDeg: 61.75, mag: 1.79, warm: true },
  { id: "merak", name: "MERAK", designation: "BET UMA", catalogTag: "URSA MAJOR", raDeg: 165.46, decDeg: 56.38, mag: 2.37 },
  { id: "phecda", name: "PHECDA", designation: "GAM UMA", catalogTag: "URSA MAJOR", raDeg: 178.46, decDeg: 53.69, mag: 2.44 },
  { id: "megrez", name: "MEGREZ", designation: "DEL UMA", catalogTag: "URSA MAJOR", raDeg: 183.86, decDeg: 57.03, mag: 3.31 },
  { id: "alioth", name: "ALIOTH", designation: "EPS UMA", catalogTag: "URSA MAJOR", raDeg: 193.51, decDeg: 55.96, mag: 1.77 },
  { id: "mizar", name: "MIZAR", designation: "ZET UMA", catalogTag: "URSA MAJOR", raDeg: 200.98, decDeg: 54.93, mag: 2.23 },
  { id: "alkaid", name: "ALKAID", designation: "ETA UMA", catalogTag: "APOLLO #27", raDeg: 206.89, decDeg: 49.31, mag: 1.86 },
  { id: "dnoces", name: "DNOCES", designation: "IOT UMA", catalogTag: "APOLLO #20", raDeg: 134.8, decDeg: 48.04, mag: 3.14 },

  // Flanking bright navigation stars
  { id: "almach", name: "ALMACH", designation: "GAM AND", catalogTag: "ANDROMEDA", raDeg: 30.97, decDeg: 42.33, mag: 2.1, warm: true },
  { id: "algol", name: "ALGOL", designation: "BET PER", catalogTag: "PERSEUS", raDeg: 47.04, decDeg: 40.96, mag: 2.12 },
  { id: "mirfak", name: "MIRFAK", designation: "ALP PER", catalogTag: "PERSEUS", raDeg: 51.08, decDeg: 49.86, mag: 1.79, warm: true },
  { id: "capella", name: "CAPELLA", designation: "ALP AUR", catalogTag: "AURIGA", raDeg: 79.17, decDeg: 46.0, mag: 0.08, warm: true },
  { id: "menkalinan", name: "MENKALINAN", designation: "BET AUR", catalogTag: "AURIGA", raDeg: 89.88, decDeg: 44.95, mag: 1.9 },
  { id: "thuban", name: "THUBAN", designation: "ALP DRA", catalogTag: "DRACO", raDeg: 211.1, decDeg: 64.38, mag: 3.65 },
  { id: "corcaroli", name: "COR CAROLI", designation: "ALP CVN", catalogTag: "CANES VEN", raDeg: 194.01, decDeg: 38.32, mag: 2.9 },
  { id: "taniaaus", name: "TANIA AUS", designation: "MU UMA", catalogTag: "URSA MAJOR", raDeg: 155.58, decDeg: 41.5, mag: 3.05 },
];

const ASTERISM_CHAINS: ReadonlyArray<ReadonlyArray<string>> = [
  ["caph", "schedar", "navi", "ruchbah", "segin"],
  ["dubhe", "merak", "phecda", "megrez", "dubhe"],
  ["megrez", "alioth", "mizar", "alkaid"],
];

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function formatRa(raDeg: number): string {
  const totalHours = ((raDeg % 360) + 360) % 360 / 15;
  const h = Math.floor(totalHours);
  const m = Math.floor((totalHours - h) * 60);
  return `${String(h).padStart(2, "0")}h${String(m).padStart(2, "0")}m`;
}

function formatDec(decDeg: number): string {
  const sign = decDeg >= 0 ? "+" : "-";
  const abs = Math.abs(decDeg);
  const d = Math.floor(abs);
  const m = Math.floor((abs - d) * 60);
  return `${sign}${String(d).padStart(2, "0")}D${String(m).padStart(2, "0")}M`;
}

/**
 * Exact Vis-Viva orbital speed in km/s for a heliocentric transfer orbit.
 */
export function visVivaSpeedKmS(rAu: number, aAu: number): number {
  const term = Math.max(0.01, 2 / rAu - 1 / aAu);
  return round2(EARTH_ORBITAL_SPEED_KMS * Math.sqrt(term));
}

/**
 * Evaluates exact Keplerian polar position, analytical tangent velocity vector,
 * heliocentric distance in AU, and Vis-Viva velocity in km/s.
 */
export function evaluateKeplerPoint(
  focus: Point2D,
  p: number,
  e: number,
  omegaDeg: number,
  nuDeg: number,
  r1Ref: number = R1,
): KeplerPoint {
  const nu = nuDeg * DEG_TO_RAD;
  const omega = omegaDeg * DEG_TO_RAD;
  const denom = 1 + e * Math.cos(nu);
  const r = p / denom;
  const theta = omega + nu;

  const drdnu = (p * e * Math.sin(nu)) / (denom * denom);
  const dx = drdnu * Math.cos(theta) - r * Math.sin(theta);
  const dy = drdnu * Math.sin(theta) + r * Math.cos(theta);
  const mag = Math.hypot(dx, dy) || 1;

  const rAu = r / r1Ref;
  const aAu = (p / (1 - e * e)) / r1Ref;

  return {
    x: round2(focus.x + r * Math.cos(theta)),
    y: round2(focus.y + r * Math.sin(theta)),
    tx: round2(dx / mag),
    ty: round2(dy / mag),
    nuDeg,
    r: round2(r),
    rAu: round2(rAu),
    speedKmS: visVivaSpeedKmS(rAu, aAu),
  };
}

/**
 * Projects a 3D point relative to primary focus F1 through a real 3D rotation
 * (yaw around Y, inclination pitch around X) and weak perspective camera.
 */
export function projectOrbital3D(pt: Point3D, cam: OrbitalCamera): Projected3DPoint {
  const cy = Math.cos(cam.yawRad);
  const sy = Math.sin(cam.yawRad);
  const cp = Math.cos(cam.pitchRad);
  const sp = Math.sin(cam.pitchRad);

  // 1. Yaw around Y-axis
  const x1 = pt.x * cy + pt.z * sy;
  const y1 = pt.y;
  const z1 = -pt.x * sy + pt.z * cy;

  // 2. Pitch (orbital inclination) around X-axis
  const x2 = x1;
  const y2 = y1 * cp - z1 * sp;
  const z2 = y1 * sp + z1 * cp;

  const denom = Math.max(240, cam.focalLength - z2);
  const scale = cam.focalLength / denom;

  return {
    x: cam.originX + x2 * scale,
    y: cam.originY + y2 * scale,
    z: z2,
    scale,
  };
}

/**
 * Exact ray-plane intersection from a screen pointer into the tilted z=0
 * orbital plane, returning orbital-plane coordinates and polar azimuth angle.
 */
export function unprojectPointerToOrbitalPlane(
  screenX: number,
  screenY: number,
  cam: OrbitalCamera,
): { x: number; y: number; azimuthRad: number; azimuthDeg: number; r: number } | null {
  const cy = Math.cos(cam.yawRad);
  const sy = Math.sin(cam.yawRad);
  const cp = Math.cos(cam.pitchRad);
  const sp = Math.sin(cam.pitchRad);

  // Tilted orbital plane normal n = Rx(pitch) * Ry(yaw) * (0, 0, 1)
  const nx = sy;
  const ny = -cy * sp;
  const nz = cy * cp;

  const u = screenX - cam.originX;
  const v = screenY - cam.originY;
  const d = cam.focalLength;

  const denom = d * nz - u * nx - v * ny;
  if (Math.abs(denom) < 1e-4) return null;

  const t = (d * nz) / denom;
  if (t <= 0.05 || t > 12) return null;

  // Camera-space intersection point on plane
  const x2 = t * u;
  const y2 = t * v;
  const z2 = d * (1 - t);

  // Inverse pitch Rx(-pitch)
  const x1 = x2;
  const y1 = y2 * cp + z2 * sp;
  const z1 = -y2 * sp + z2 * cp;

  // Inverse yaw Ry(-yaw)
  const ox = x1 * cy - z1 * sy;
  const oy = y1;

  const azimuthRad = Math.atan2(oy, ox);
  const azimuthDeg = ((azimuthRad * RAD_TO_DEG) % 360 + 360) % 360;
  return {
    x: ox,
    y: oy,
    azimuthRad,
    azimuthDeg,
    r: Math.hypot(ox, oy),
  };
}

/**
 * Deterministic Apollo DSKY-style character decode scramble for pixel telemetry.
 */
const SCRAMBLE_GLYPHS = "0123456789ABCDEF+-/:=*";

export function decodeTelemetryText(
  target: string,
  progress01: number,
  frameSeed: number,
): string {
  if (progress01 >= 1) return target;
  const clamped = clamp(progress01, 0, 1);
  const lockedCount = Math.floor(target.length * clamped);
  const frontier = Math.min(target.length, lockedCount + 5);
  let out = target.slice(0, lockedCount);
  for (let i = lockedCount; i < frontier; i++) {
    const ch = target[i];
    if (ch === " " || ch === "·") {
      out += ch;
    } else {
      const idx = Math.abs(Math.floor(frameSeed * 1.7 + i * 7.3)) % SCRAMBLE_GLYPHS.length;
      out += SCRAMBLE_GLYPHS[idx];
    }
  }
  return out;
}

export function computeAstrodynamicsPlate(): AstrodynamicsPlate {
  const a = (R1 + R2) / 2;
  const c = (R2 - R1) / 2;
  const e = c / a;
  const b = Math.sqrt(R1 * R2);
  const p = a * (1 - e * e);

  const omegaRad = OMEGA_DEG * DEG_TO_RAD;
  const ellipseCenter: Point2D = {
    x: round2(FOCUS.x - c * Math.cos(omegaRad)),
    y: round2(FOCUS.y - c * Math.sin(omegaRad)),
  };

  const transferArcPoints: Point2D[] = [];
  for (let nu = 0; nu <= 180; nu += 2) {
    const pt = evaluateKeplerPoint(FOCUS, p, e, OMEGA_DEG, nu);
    transferArcPoints.push({ x: pt.x, y: pt.y });
  }

  const returnArcPoints: Point2D[] = [];
  for (let nu = 180; nu <= 360; nu += 3) {
    const pt = evaluateKeplerPoint(FOCUS, p, e, OMEGA_DEG, nu);
    returnArcPoints.push({ x: pt.x, y: pt.y });
  }

  const periapsis = evaluateKeplerPoint(FOCUS, p, e, OMEGA_DEG, 0);
  const apoapsis = evaluateKeplerPoint(FOCUS, p, e, OMEGA_DEG, 180);
  const spacecraft = evaluateKeplerPoint(FOCUS, p, e, OMEGA_DEG, SPACECRAFT_NU_DEG);

  const l4Theta = (OMEGA_DEG + 180 - 60) * DEG_TO_RAD;
  const lagrangeL4: Point2D = {
    x: round2(FOCUS.x + R2 * Math.cos(l4Theta)),
    y: round2(FOCUS.y + R2 * Math.sin(l4Theta)),
  };

  const protractorTicks: ProtractorTick[] = [];
  for (let deg = 0; deg < 360; deg += 5) {
    const rad = deg * DEG_TO_RAD;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    const isMajor = deg % 30 === 0;
    const isMedium = !isMajor && deg % 15 === 0;
    const tickLen = isMajor ? 9.5 : isMedium ? 5.5 : 3;
    const tier: ProtractorTick["tier"] = isMajor ? "major" : isMedium ? "medium" : "minor";
    protractorTicks.push({
      x1: round2(FOCUS.x + R2 * cos),
      y1: round2(FOCUS.y + R2 * sin),
      x2: round2(FOCUS.x + (R2 + tickLen) * cos),
      y2: round2(FOCUS.y + (R2 + tickLen) * sin),
      tier,
      angleDeg: deg,
    });
  }

  const starMap = new Map<string, ProjectedStar>();
  const stars: ProjectedStar[] = [];
  J2000_STARS.forEach((raw, idx) => {
    const stereoR = STEREO_K * Math.tan(((90 - raw.decDeg) / 2) * DEG_TO_RAD);
    const theta = (raw.raDeg - ALPHA0_DEG) * DEG_TO_RAD;
    const x = round2(POLE.x + stereoR * Math.cos(theta));
    const y = round2(POLE.y - stereoR * Math.sin(theta));
    if (x < 20 || x > ASTRO_VIEWBOX_W - 20 || y < 18 || y > ASTRO_VIEWBOX_H - 18) {
      return;
    }
    const radius = round2(clamp(1.62 - raw.mag * 0.22, 0.78, 1.75));
    const opacity = round2(clamp(0.68 - raw.mag * 0.095, 0.28, 0.74));
    const projected: ProjectedStar = {
      id: raw.id,
      name: raw.name,
      designation: raw.designation,
      catalogTag: raw.catalogTag,
      raText: formatRa(raw.raDeg),
      decText: formatDec(raw.decDeg),
      mag: raw.mag,
      x,
      y,
      radius,
      opacity,
      warm: Boolean(raw.warm),
      twinkleDelay: round2((idx * 0.73) % 4.6),
      twinkleDur: round2(4.8 + ((idx * 1.17) % 2.8)),
    };
    stars.push(projected);
    starMap.set(raw.id, projected);
  });

  const asterisms: AsterismSegment[] = [];
  for (const chain of ASTERISM_CHAINS) {
    for (let i = 0; i < chain.length - 1; i++) {
      const aStar = starMap.get(chain[i]);
      const bStar = starMap.get(chain[i + 1]);
      if (aStar && bStar) {
        asterisms.push({
          from: { x: aStar.x, y: aStar.y },
          to: { x: bStar.x, y: bStar.y },
        });
      }
    }
  }

  return {
    focus: FOCUS,
    r1: R1,
    r2: R2,
    semiMajorAxis: round2(a),
    semiMajorAu: round2(a / R1),
    semiMinorAxis: round2(b),
    focalOffset: round2(c),
    eccentricity: round2(e * 1000) / 1000,
    semiLatusRectum: round2(p),
    omegaDeg: OMEGA_DEG,
    ellipseCenter,
    transferArcPoints,
    returnArcPoints,
    periapsis,
    apoapsis,
    spacecraft,
    lagrangeL4,
    protractorTicks,
    stars,
    asterisms,
  };
}

export const ASTRO_PLATE: AstrodynamicsPlate = computeAstrodynamicsPlate();
