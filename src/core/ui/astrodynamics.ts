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
export const VENUS_SEMI_MAJOR_AU = 0.72333;
export const AU_LIGHT_TIME_SEC = 499.004784;
export const EARTH_MARS_OMEGA_RATIO = Math.pow(1 / MARS_SEMI_MAJOR_AU, 1.5);

export const EARTH_MOON_MU = 0.0121505856;
export const EARTH_MOON_DISTANCE_KM = 384400;
export const EARTH_MOON_LIGHT_TIME_SEC = 1.2822;

// Real physical orbital periods (Earth days) derived strictly from Kepler's 3rd Law & IAU ephemerides
export const EARTH_SIDEREAL_PERIOD_DAYS = 365.25636;
export const VENUS_SIDEREAL_PERIOD_DAYS =
  EARTH_SIDEREAL_PERIOD_DAYS * Math.pow(VENUS_SEMI_MAJOR_AU, 1.5); // 224.701 d
export const MARS_SIDEREAL_PERIOD_DAYS =
  EARTH_SIDEREAL_PERIOD_DAYS * Math.pow(MARS_SEMI_MAJOR_AU, 1.5); // 686.980 d
export const HOHMANN_PERIOD_DAYS =
  EARTH_SIDEREAL_PERIOD_DAYS * Math.pow((1 + MARS_SEMI_MAJOR_AU) / 2, 1.5); // 517.730 d

export const EARTH_MARS_SYNODIC_PERIOD_DAYS =
  1 / (1 / EARTH_SIDEREAL_PERIOD_DAYS - 1 / MARS_SIDEREAL_PERIOD_DAYS); // 779.936 d
export const HOHMANN_HALF_TRANSFER_DAYS = HOHMANN_PERIOD_DAYS * 0.5; // 258.865 d
const _N_EARTH_DEG_DAY = 360 / EARTH_SIDEREAL_PERIOD_DAYS;
const _N_MARS_DEG_DAY = 360 / MARS_SIDEREAL_PERIOD_DAYS;
const _DELTA_N_DEG_DAY = _N_EARTH_DEG_DAY - _N_MARS_DEG_DAY;
export const MARS_STAY_DAYS =
  (720 - 2 * _N_EARTH_DEG_DAY * HOHMANN_HALF_TRANSFER_DAYS) / _DELTA_N_DEG_DAY; // 454.358 d
export const EARTH_STAY_DAYS =
  (2 * _N_MARS_DEG_DAY * HOHMANN_HALF_TRANSFER_DAYS) / _DELTA_N_DEG_DAY; // 587.785 d
export const EARTH_MARS_MISSION_CYCLE_DAYS =
  2 * HOHMANN_HALF_TRANSFER_DAYS + MARS_STAY_DAYS + EARTH_STAY_DAYS; // 1559.873 d == 2 * synodic

export const MOON_SIDEREAL_PERIOD_DAYS = 27.321661;
export const SYNODIC_MONTH_DAYS = 29.530588853;
export const NRHO_PERIOD_DAYS = (2 * SYNODIC_MONTH_DAYS) / 9; // 6.562353 d (9:2 Lunar synodic resonance)
export const NRHO_ECCENTRICITY = 0.8;
export const APOLLO_FREE_RETURN_PERIOD_DAYS = 6.0; // 3.0 d outbound + 3.0 d return

// Single global time-acceleration multiplier per orbital system (NO per-body fudge factors!)
export const EARTH_MARS_DAYS_PER_REAL_SEC = 10.0; // 864,000x real time (Earth 36.5s, Probe 51.8s, Mars 68.7s)
export const CISLUNAR_DAYS_PER_REAL_SEC = 0.35; // 30,240x real time (Moon 78.1s, Apollo 17.1s, NRHO 18.8s)
export const EARTH_MARS_INITIAL_SIM_DAYS = 166.0; // Starts probe near nu ~ 134 deg en route to Mars rendezvous
export const CISLUNAR_INITIAL_SIM_DAYS = 1.45; // Starts Artemis/Apollo mid-outbound

export type OrbitalSystemId = "earth-mars" | "cislunar";
export type OrbitalComplexity = "standard" | "rich";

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

export interface ProjectedDeepSkyObject {
  id: string;
  catalogId: string;
  name: string;
  kind: "galaxy" | "cluster" | "nebula";
  raText: string;
  decText: string;
  distanceText: string;
  x: number;
  y: number;
  angleDeg: number;
}

export interface SkyGraticule {
  pole: Point2D;
  declinationRings: ReadonlyArray<{ decDeg: number; radius: number }>;
  raMeridians: ReadonlyArray<{ raHour: number; thetaRad: number }>;
}

export interface AstrodynamicsPlate {
  focus: Point2D;
  r1: number;
  r2: number;
  rVenus: number;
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
  lagrangeL5: Point2D;
  inclinedRing3D: Point3D[];
  ascendingNode: Point3D;
  descendingNode: Point3D;
  asteroidBeltPoints: Point2D[];
  protractorTicks: ProtractorTick[];
  stars: ProjectedStar[];
  asterisms: AsterismSegment[];
  richStars: ProjectedStar[];
  richAsterisms: AsterismSegment[];
  messierObjects: ProjectedDeepSkyObject[];
  graticule: SkyGraticule;
}

export interface CislunarProbeState {
  /** Position relative to Earth focus F1 in plate units. */
  x: number;
  y: number;
  /** Unit tangent velocity vector in orbital plane. */
  tx: number;
  ty: number;
  /** Distance from Earth in Lunar Distances (1 LD = 384,400 km). */
  distLd: number;
  /** Distance from Moon in Lunar Distances. */
  moonDistLd: number;
  /** Instantaneous speed in km/s via Earth-Moon gravity-well energy. */
  speedKmS: number;
  /** Normalized loop progress [0, 1): 0..0.5 outbound, 0.5..1.0 return. */
  phase01: number;
  phaseLabel: "OUTBOUND" | "PERILUNE" | "RETURN";
}

export interface CislunarPlate {
  focus: Point2D;
  rLeo: number;
  rMoon: number;
  moonAngleDeg: number;
  /** Moon position relative to Earth focus F1. */
  moonRel: Point2D;
  /** Exact CR3BP Earth-Moon Lagrange points relative to Earth focus F1. */
  l1: Point2D;
  l2: Point2D;
  l3: Point2D;
  l4: Point2D;
  l5: Point2D;
  /** Apollo Figure-8 Free-Return trajectory (outbound 0..0.5, inbound 0.5..1.0), relative to F1. */
  freeReturnOutbound: Point2D[];
  freeReturnInbound: Point2D[];
  /** TLI burn point (Earth perigee) and Perilune / LOI point behind Moon, relative to F1. */
  tliPoint: Point2D;
  perilunePoint: Point2D;
  /** 3D Near-Rectilinear Halo Orbit (Artemis Gateway) around Moon with strong Z excursion. */
  nrhoPoints3D: Point3D[];
  /** Distant Retrograde Orbit (DRO) around Moon in orbital plane, relative to F1. */
  droPoints: Point2D[];
  /** Subtle Roche critical zero-velocity lobes kissing at EM-L1, relative to F1. */
  rocheEarthLobe: Point2D[];
  rocheMoonLobe: Point2D[];
  protractorTicks: ProtractorTick[];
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

/**
 * Additional real J2000 northern-sky stars shown in Full Observatory ("rich") mode.
 */
const J2000_RICH_STARS: ReadonlyArray<RawStar> = [
  // Ursa Minor complete bowl & handle
  { id: "yildun", name: "YILDUN", designation: "DEL UMI", catalogTag: "URSA MINOR", raDeg: 263.05, decDeg: 86.59, mag: 4.35 },
  { id: "urodelus", name: "EPS UMI", designation: "EPS UMI", catalogTag: "URSA MINOR", raDeg: 251.49, decDeg: 82.04, mag: 4.21, warm: true },
  { id: "ahfa", name: "ZET UMI", designation: "ZET UMI", catalogTag: "URSA MINOR", raDeg: 236.01, decDeg: 77.79, mag: 4.29 },
  { id: "anwar", name: "ETA UMI", designation: "ETA UMI", catalogTag: "URSA MINOR", raDeg: 244.38, decDeg: 75.76, mag: 4.95 },

  // Draco dragon coil & head
  { id: "giausar", name: "GIAUSAR", designation: "LAM DRA", catalogTag: "DRACO", raDeg: 172.85, decDeg: 69.33, mag: 3.85, warm: true },
  { id: "kappa_dra", name: "KAP DRA", designation: "KAP DRA", catalogTag: "DRACO", raDeg: 188.37, decDeg: 69.79, mag: 3.87 },
  { id: "edasich", name: "EDASICH", designation: "IOT DRA", catalogTag: "DRACO", raDeg: 231.23, decDeg: 58.97, mag: 3.29, warm: true },
  { id: "athebyne", name: "ATHEBYNE", designation: "ETA DRA", catalogTag: "DRACO", raDeg: 246.0, decDeg: 61.51, mag: 2.73, warm: true },
  { id: "aldhibah", name: "ALDHIBAH", designation: "ZET DRA", catalogTag: "DRACO", raDeg: 257.2, decDeg: 65.71, mag: 3.17 },
  { id: "eltanin", name: "ELTANIN", designation: "GAM DRA", catalogTag: "APOLLO #33", raDeg: 269.15, decDeg: 51.49, mag: 2.24, warm: true },
  { id: "rastaban", name: "RASTABAN", designation: "BET DRA", catalogTag: "DRACO", raDeg: 262.61, decDeg: 52.3, mag: 2.79, warm: true },

  // Cepheus
  { id: "errai", name: "ERRAI", designation: "GAM CEP", catalogTag: "CEPHEUS", raDeg: 354.84, decDeg: 77.63, mag: 3.21, warm: true },
  { id: "alfirk", name: "ALFIRK", designation: "BET CEP", catalogTag: "CEPHEUS", raDeg: 322.16, decDeg: 70.56, mag: 3.23 },
  { id: "alderamin", name: "ALDERAMIN", designation: "ALP CEP", catalogTag: "CEPHEUS", raDeg: 319.64, decDeg: 62.59, mag: 2.45 },

  // Perseus & Auriga & Lynx & Ursa Major flanks
  { id: "delta_per", name: "DEL PER", designation: "DEL PER", catalogTag: "PERSEUS", raDeg: 55.73, decDeg: 47.79, mag: 3.01 },
  { id: "eps_per", name: "EPS PER", designation: "EPS PER", catalogTag: "PERSEUS", raDeg: 59.46, decDeg: 40.01, mag: 2.9 },
  { id: "gamma_per", name: "GAM PER", designation: "GAM PER", catalogTag: "PERSEUS", raDeg: 46.2, decDeg: 53.51, mag: 2.91, warm: true },
  { id: "hassaleh", name: "HASSALEH", designation: "IOT AUR", catalogTag: "AURIGA", raDeg: 74.25, decDeg: 33.17, mag: 2.69, warm: true },
  { id: "mahasim", name: "MAHASIM", designation: "THE AUR", catalogTag: "AURIGA", raDeg: 89.93, decDeg: 37.21, mag: 2.65 },
  { id: "muscida", name: "MUSCIDA", designation: "OMI UMA", catalogTag: "URSA MAJOR", raDeg: 127.57, decDeg: 60.72, mag: 3.35, warm: true },
  { id: "talitha_bor", name: "TALITHA", designation: "KAP UMA", catalogTag: "URSA MAJOR", raDeg: 135.91, decDeg: 47.16, mag: 3.57 },
  { id: "alpha_lyn", name: "ALP LYN", designation: "ALP LYN", catalogTag: "LYNX", raDeg: 140.26, decDeg: 34.39, mag: 3.14, warm: true },
  { id: "mirach", name: "MIRACH", designation: "BET AND", catalogTag: "ANDROMEDA", raDeg: 17.43, decDeg: 35.62, mag: 2.07, warm: true },
  { id: "alpha_cam", name: "ALP CAM", designation: "ALP CAM", catalogTag: "CAMELOPARD", raDeg: 73.51, decDeg: 66.34, mag: 4.29 },
  { id: "beta_cam", name: "BET CAM", designation: "BET CAM", catalogTag: "CAMELOPARD", raDeg: 75.85, decDeg: 60.44, mag: 4.03, warm: true },
  { id: "miram", name: "MIRAM", designation: "ETA PER", catalogTag: "PERSEUS", raDeg: 42.67, decDeg: 55.9, mag: 3.76, warm: true },
  { id: "almaaz", name: "ALMAAZ", designation: "EPS AUR", catalogTag: "AURIGA", raDeg: 75.49, decDeg: 43.82, mag: 3.03 },
  { id: "haedus", name: "HAEDUS II", designation: "ETA AUR", catalogTag: "AURIGA", raDeg: 76.63, decDeg: 41.23, mag: 3.17 },
  { id: "theta_uma", name: "THE UMA", designation: "THE UMA", catalogTag: "URSA MAJOR", raDeg: 143.22, decDeg: 51.68, mag: 3.17 },
  { id: "psi_uma", name: "PSI UMA", designation: "PSI UMA", catalogTag: "URSA MAJOR", raDeg: 167.42, decDeg: 44.5, mag: 3.01, warm: true },
  { id: "chi_uma", name: "AL KAPHRAH", designation: "CHI UMA", catalogTag: "URSA MAJOR", raDeg: 176.51, decDeg: 47.78, mag: 3.71, warm: true },
  { id: "chara", name: "CHARA", designation: "BET CVN", catalogTag: "CANES VEN", raDeg: 188.44, decDeg: 41.36, mag: 4.26 },
];

const RICH_ASTERISM_CHAINS: ReadonlyArray<ReadonlyArray<string>> = [
  ["polaris", "yildun", "urodelus", "ahfa", "kochab", "pherkad", "anwar", "ahfa"],
  ["gamma_per", "mirfak", "delta_per", "eps_per"],
  ["mirfak", "algol"],
  ["capella", "menkalinan", "mahasim"],
  ["giausar", "kappa_dra", "thuban", "edasich", "athebyne", "aldhibah"],
  ["dubhe", "muscida", "dnoces"],
];

interface RawDeepSkyObject {
  id: string;
  catalogId: string;
  name: string;
  kind: "galaxy" | "cluster" | "nebula";
  raDeg: number;
  decDeg: number;
  distanceText: string;
  angleDeg: number;
}

const J2000_MESSIER_OBJECTS: ReadonlyArray<RawDeepSkyObject> = [
  { id: "m31", catalogId: "M31", name: "ANDROMEDA GALAXY", kind: "galaxy", raDeg: 10.68, decDeg: 41.27, distanceText: "2.54 MLY", angleDeg: 35 },
  { id: "m81", catalogId: "M81", name: "BODE GALAXY", kind: "galaxy", raDeg: 148.89, decDeg: 69.07, distanceText: "11.8 MLY", angleDeg: -28 },
  { id: "m51", catalogId: "M51", name: "WHIRLPOOL GALAXY", kind: "galaxy", raDeg: 202.47, decDeg: 47.2, distanceText: "23.0 MLY", angleDeg: 18 },
  { id: "m101", catalogId: "M101", name: "PINWHEEL GALAXY", kind: "galaxy", raDeg: 210.8, decDeg: 54.35, distanceText: "20.9 MLY", angleDeg: 0 },
  { id: "m34", catalogId: "M34", name: "SPIRAL CLUSTER", kind: "cluster", raDeg: 40.52, decDeg: 42.78, distanceText: "1.50 KLY", angleDeg: 0 },
  { id: "ngc869", catalogId: "NGC 869", name: "DOUBLE CLUSTER", kind: "cluster", raDeg: 34.75, decDeg: 57.13, distanceText: "7.50 KLY", angleDeg: 0 },
  { id: "m97", catalogId: "M97", name: "OWL NEBULA", kind: "nebula", raDeg: 168.7, decDeg: 55.02, distanceText: "2.03 KLY", angleDeg: 0 },
  { id: "m103", catalogId: "M103", name: "CASSIOPEIA CLST", kind: "cluster", raDeg: 23.33, decDeg: 60.65, distanceText: "8.50 KLY", angleDeg: 0 },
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

/**
 * Exact Julian Date from UTC epoch milliseconds (J2000.0 = JD 2451545.0).
 */
export function computeJulianDate(utcMs: number = Date.now()): number {
  return utcMs / 86_400_000 + 2440587.5;
}

/**
 * Synodic lunar phase fraction [0, 1): 0 = New, 0.25 = 1st Qtr, 0.5 = Full, 0.75 = Last Qtr.
 */
export function computeLunarPhaseFraction(jd: number): number {
  const synodicMonth = 29.530588853;
  const refNewMoonJd = 2451550.09766;
  return (((jd - refNewMoonJd) % synodicMonth) + synodicMonth) % synodicMonth / synodicMonth;
}

/**
 * Formats one-way light time (seconds) into compact telemetry text.
 */
export function formatLightTime(seconds: number): string {
  if (seconds < 60) {
    return `${seconds.toFixed(2)}S`;
  }
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  return `${String(m).padStart(2, "0")}M ${String(s).padStart(2, "0")}S`;
}

function projectRawStar(raw: RawStar, idx: number): ProjectedStar | null {
  const stereoR = STEREO_K * Math.tan(((90 - raw.decDeg) / 2) * DEG_TO_RAD);
  const theta = (raw.raDeg - ALPHA0_DEG) * DEG_TO_RAD;
  const x = round2(POLE.x + stereoR * Math.cos(theta));
  const y = round2(POLE.y - stereoR * Math.sin(theta));
  if (x < 20 || x > ASTRO_VIEWBOX_W - 20 || y < 18 || y > ASTRO_VIEWBOX_H - 18) {
    return null;
  }
  const radius = round2(clamp(1.62 - raw.mag * 0.22, 0.72, 1.75));
  const opacity = round2(clamp(0.68 - raw.mag * 0.095, 0.24, 0.74));
  return {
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
}

export function computeAstrodynamicsPlate(): AstrodynamicsPlate {
  const a = (R1 + R2) / 2;
  const c = (R2 - R1) / 2;
  const e = c / a;
  const b = Math.sqrt(R1 * R2);
  const p = a * (1 - e * e);
  const rVenus = round2(R1 * VENUS_SEMI_MAJOR_AU);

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

  const l5Theta = (OMEGA_DEG + 180 + 60) * DEG_TO_RAD;
  const lagrangeL5: Point2D = {
    x: round2(FOCUS.x + R2 * Math.cos(l5Theta)),
    y: round2(FOCUS.y + R2 * Math.sin(l5Theta)),
  };

  // Inclined 3D orbital reference plane (7.5 deg visual inclination around Line of Nodes at 32 deg)
  const nodeRad = 32 * DEG_TO_RAD;
  const incRad = 7.5 * DEG_TO_RAD;
  const cosNode = Math.cos(nodeRad);
  const sinNode = Math.sin(nodeRad);
  const cosInc = Math.cos(incRad);
  const sinInc = Math.sin(incRad);
  const inclinedRing3D: Point3D[] = [];
  for (let deg = 0; deg <= 360; deg += 3) {
    const u = deg * DEG_TO_RAD;
    const lx = R2 * Math.cos(u);
    const ly = R2 * Math.sin(u);
    const ty = ly * cosInc;
    const tz = ly * sinInc;
    inclinedRing3D.push({
      x: round2(lx * cosNode - ty * sinNode),
      y: round2(lx * sinNode + ty * cosNode),
      z: round2(tz),
    });
  }
  const ascendingNode: Point3D = {
    x: round2(R2 * cosNode),
    y: round2(R2 * sinNode),
    z: 0,
  };
  const descendingNode: Point3D = {
    x: round2(-R2 * cosNode),
    y: round2(-R2 * sinNode),
    z: 0,
  };

  // Deterministic Main Asteroid Belt dust stipples (2.12..2.64 AU) framing outer corners
  const asteroidBeltPoints: Point2D[] = [];
  for (let i = 0; i < 120; i++) {
    const h1 = Math.abs(Math.sin(i * 12.9898 + 78.233) * 43758.5453) % 1;
    const h2 = Math.abs(Math.sin(i * 39.3467 + 11.135) * 24634.6345) % 1;
    const ang = (i / 120) * Math.PI * 2 + (h1 - 0.5) * 0.09;
    const rad = R1 * (2.12 + h2 * 0.52);
    asteroidBeltPoints.push({
      x: round2(rad * Math.cos(ang)),
      y: round2(rad * Math.sin(ang)),
    });
  }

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
    const projected = projectRawStar(raw, idx);
    if (!projected) return;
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

  const richStars: ProjectedStar[] = [];
  J2000_RICH_STARS.forEach((raw, idx) => {
    const projected = projectRawStar(raw, idx + J2000_STARS.length);
    if (!projected) return;
    richStars.push(projected);
    starMap.set(raw.id, projected);
  });

  const richAsterisms: AsterismSegment[] = [];
  for (const chain of RICH_ASTERISM_CHAINS) {
    for (let i = 0; i < chain.length - 1; i++) {
      const aStar = starMap.get(chain[i]);
      const bStar = starMap.get(chain[i + 1]);
      if (aStar && bStar) {
        richAsterisms.push({
          from: { x: aStar.x, y: aStar.y },
          to: { x: bStar.x, y: bStar.y },
        });
      }
    }
  }

  const messierObjects: ProjectedDeepSkyObject[] = [];
  for (const raw of J2000_MESSIER_OBJECTS) {
    const stereoR = STEREO_K * Math.tan(((90 - raw.decDeg) / 2) * DEG_TO_RAD);
    const theta = (raw.raDeg - ALPHA0_DEG) * DEG_TO_RAD;
    const x = round2(POLE.x + stereoR * Math.cos(theta));
    const y = round2(POLE.y - stereoR * Math.sin(theta));
    if (x < 24 || x > ASTRO_VIEWBOX_W - 24 || y < 22 || y > ASTRO_VIEWBOX_H - 22) {
      continue;
    }
    messierObjects.push({
      id: raw.id,
      catalogId: raw.catalogId,
      name: raw.name,
      kind: raw.kind,
      raText: formatRa(raw.raDeg),
      decText: formatDec(raw.decDeg),
      distanceText: raw.distanceText,
      x,
      y,
      angleDeg: raw.angleDeg,
    });
  }

  const graticule: SkyGraticule = {
    pole: POLE,
    declinationRings: [75, 60, 45, 30].map((decDeg) => ({
      decDeg,
      radius: round2(STEREO_K * Math.tan(((90 - decDeg) / 2) * DEG_TO_RAD)),
    })),
    raMeridians: Array.from({ length: 12 }, (_, idx) => {
      const raHour = idx * 2;
      const raDeg = raHour * 15;
      return {
        raHour,
        thetaRad: (raDeg - ALPHA0_DEG) * DEG_TO_RAD,
      };
    }),
  };

  return {
    focus: FOCUS,
    r1: R1,
    r2: R2,
    rVenus,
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
    lagrangeL5,
    inclinedRing3D,
    ascendingNode,
    descendingNode,
    asteroidBeltPoints,
    protractorTicks,
    stars,
    asterisms,
    richStars,
    richAsterisms,
    messierObjects,
    graticule,
  };
}

export const ASTRO_PLATE: AstrodynamicsPlate = computeAstrodynamicsPlate();

// ============================================================================
// Cislunar (Earth -> Moon Apollo / Artemis) Astrodynamics Plate
// ============================================================================

const CISLUNAR_R_LEO = 83; // 0.20 * CISLUNAR_R_MOON -> exact tangency with Figure-8 TLI perigee
const CISLUNAR_R_MOON = 415; // 1.000 LD = 384,400 km
const CISLUNAR_MOON_ANGLE_DEG = -12;

// Exact CR3BP Earth-Moon collinear Lagrange point fractions along Earth->Moon line (mu = 0.0121506)
const EM_L1_FRAC = 0.8491;
const EM_L2_FRAC = 1.1557;
const EM_L3_FRAC = -1.0051;

/**
 * Closed C1/C2 Catmull-Rom waypoints in local Earth-Moon synodic frame (units of LD):
 * Earth at (0, 0), Moon at (1, 0), crossing at the L1 neck (0.83, 0).
 */
const FREE_RETURN_WAYPOINTS_LD: ReadonlyArray<readonly [number, number]> = [
  [-0.2, 0.0], // 0: TLI / Earth Perigee
  [0.02, 0.21], // 1: Outbound departure swing
  [0.36, 0.22], // 2: Outbound cislunar coast
  [0.66, 0.11], // 3: Approach to L1 gravity neck
  [0.83, 0.0], // 4: L1 crossover (outbound)
  [0.99, -0.11], // 5: Lunar far-side swing entry
  [1.11, 0.0], // 6: Perilune / LOI behind Moon
  [0.99, 0.11], // 7: Lunar far-side exit
  [0.83, 0.0], // 8: L1 crossover (inbound)
  [0.66, -0.11], // 9: Return departure from L1
  [0.36, -0.22], // 10: Inbound cislunar coast
  [0.02, -0.21], // 11: Earth reentry corridor
];

function evalClosedCatmullRom(
  pts: ReadonlyArray<readonly [number, number]>,
  phase01: number,
): { u: number; v: number; du: number; dv: number } {
  const n = pts.length;
  const wrapped = ((phase01 % 1) + 1) % 1;
  const scaled = wrapped * n;
  const seg = Math.floor(scaled) % n;
  const t = scaled - Math.floor(scaled);
  const t2 = t * t;
  const t3 = t2 * t;

  const p0 = pts[(seg - 1 + n) % n];
  const p1 = pts[seg];
  const p2 = pts[(seg + 1) % n];
  const p3 = pts[(seg + 2) % n];

  const interp = (a: number, b: number, c: number, d: number) =>
    0.5 *
    (2 * b +
      (-a + c) * t +
      (2 * a - 5 * b + 4 * c - d) * t2 +
      (-a + 3 * b - 3 * c + d) * t3);

  const deriv = (a: number, b: number, c: number, d: number) =>
    0.5 *
    ((-a + c) +
      2 * (2 * a - 5 * b + 4 * c - d) * t +
      3 * (-a + 3 * b - 3 * c + d) * t2);

  return {
    u: interp(p0[0], p1[0], p2[0], p3[0]),
    v: interp(p0[1], p1[1], p2[1], p3[1]),
    du: deriv(p0[0], p1[0], p2[0], p3[0]),
    dv: deriv(p0[1], p1[1], p2[1], p3[1]),
  };
}

function rotateLocal2D(u: number, v: number, angleRad: number): Point2D {
  const c = Math.cos(angleRad);
  const s = Math.sin(angleRad);
  return {
    x: round2(u * c - v * s),
    y: round2(u * s + v * c),
  };
}

/**
 * Evaluates a live Apollo/Artemis spacecraft along the Figure-8 Free-Return trajectory.
 * Speed uses Earth & Moon gravitational parameters (mu_E/LD = 1.0369, mu_M/LD = 0.01275).
 */
export function evaluateCislunarProbe(phase01: number): CislunarProbeState {
  const wrapped = ((phase01 % 1) + 1) % 1;
  const angleRad = CISLUNAR_MOON_ANGLE_DEG * DEG_TO_RAD;
  const { u, v, du, dv } = evalClosedCatmullRom(FREE_RETURN_WAYPOINTS_LD, wrapped);

  const pos = rotateLocal2D(u * CISLUNAR_R_MOON, v * CISLUNAR_R_MOON, angleRad);
  const c = Math.cos(angleRad);
  const s = Math.sin(angleRad);
  const rdu = du * c - dv * s;
  const rdv = du * s + dv * c;
  const mag = Math.hypot(rdu, rdv) || 1;

  const distLd = Math.hypot(u, v);
  const moonDistLd = Math.hypot(u - 1.0, v);

  // Map visual perigee (0.20 LD) -> true LEO (0.017 LD) and perilune (0.11 LD) -> 110 km alt (0.0048 LD)
  const rEPhys = Math.max(0.017, distLd - 0.183);
  const rMPhys = Math.max(0.0048, moonDistLd - 0.1052);
  const vSq = Math.max(0.72, (2 * 1.03694) / rEPhys + (2 * 0.012754) / rMPhys - 1.9);
  const speedKmS = round2(Math.sqrt(vSq));

  const phaseLabel: CislunarProbeState["phaseLabel"] =
    wrapped > 0.38 && wrapped < 0.62 ? "PERILUNE" : wrapped < 0.5 ? "OUTBOUND" : "RETURN";

  return {
    x: pos.x,
    y: pos.y,
    tx: round2(rdu / mag),
    ty: round2(rdv / mag),
    distLd: round2(distLd),
    moonDistLd: round2(moonDistLd),
    speedKmS,
    phase01: wrapped,
    phaseLabel,
  };
}

/**
 * Evaluates a point on the 3D Artemis Gateway Near-Rectilinear Halo Orbit (NRHO)
 * anchored near Moon/EM-L2 with strong vertical Z excursion.
 */
export function evaluateNrhoPoint3D(psiRad: number): Point3D {
  const angleRad = CISLUNAR_MOON_ANGLE_DEG * DEG_TO_RAD;
  const localU = CISLUNAR_R_MOON + (29 - 19 * Math.cos(psiRad));
  const localV = 36 * Math.sin(psiRad);
  const localZ = 51 - 77 * Math.cos(psiRad);
  const rot = rotateLocal2D(localU, localV, angleRad);
  return { x: rot.x, y: rot.y, z: round2(localZ) };
}

export function computeCislunarPlate(): CislunarPlate {
  const angleRad = CISLUNAR_MOON_ANGLE_DEG * DEG_TO_RAD;
  const moonRel = rotateLocal2D(CISLUNAR_R_MOON, 0, angleRad);
  const l1 = rotateLocal2D(CISLUNAR_R_MOON * EM_L1_FRAC, 0, angleRad);
  const l2 = rotateLocal2D(CISLUNAR_R_MOON * EM_L2_FRAC, 0, angleRad);
  const l3 = rotateLocal2D(CISLUNAR_R_MOON * EM_L3_FRAC, 0, angleRad);

  const l4Rad = (CISLUNAR_MOON_ANGLE_DEG - 60) * DEG_TO_RAD;
  const l5Rad = (CISLUNAR_MOON_ANGLE_DEG + 60) * DEG_TO_RAD;
  const l4: Point2D = {
    x: round2(CISLUNAR_R_MOON * Math.cos(l4Rad)),
    y: round2(CISLUNAR_R_MOON * Math.sin(l4Rad)),
  };
  const l5: Point2D = {
    x: round2(CISLUNAR_R_MOON * Math.cos(l5Rad)),
    y: round2(CISLUNAR_R_MOON * Math.sin(l5Rad)),
  };

  const freeReturnOutbound: Point2D[] = [];
  const freeReturnInbound: Point2D[] = [];
  const halfSteps = 120;
  for (let i = 0; i <= halfSteps; i++) {
    const pOut = evaluateCislunarProbe((i / halfSteps) * 0.5);
    freeReturnOutbound.push({ x: pOut.x, y: pOut.y });
    const pIn = evaluateCislunarProbe(0.5 + (i / halfSteps) * 0.5);
    freeReturnInbound.push({ x: pIn.x, y: pIn.y });
  }

  const tliState = evaluateCislunarProbe(0);
  const periluneState = evaluateCislunarProbe(0.5);

  const nrhoPoints3D: Point3D[] = [];
  for (let deg = 0; deg <= 360; deg += 4) {
    nrhoPoints3D.push(evaluateNrhoPoint3D(deg * DEG_TO_RAD));
  }

  const droPoints: Point2D[] = [];
  for (let deg = 0; deg <= 360; deg += 4) {
    const rad = deg * DEG_TO_RAD;
    const localU = CISLUNAR_R_MOON + 0.19 * CISLUNAR_R_MOON * Math.cos(rad);
    const localV = 0.28 * CISLUNAR_R_MOON * Math.sin(rad);
    droPoints.push(rotateLocal2D(localU, localV, angleRad));
  }

  // Analytical Roche critical lobes kissing at EM-L1 (x = 0.8491 LD)
  const rocheEarthLobe: Point2D[] = [];
  for (let deg = 0; deg <= 360; deg += 5) {
    const t = deg * DEG_TO_RAD;
    const cosT = Math.cos(t);
    const sinT = Math.sin(t);
    const uLd = 0.095 + 0.754 * cosT;
    const pinch = 1 - 0.38 * Math.max(0, cosT) * Math.max(0, cosT);
    const vLd = 0.56 * sinT * pinch;
    rocheEarthLobe.push(rotateLocal2D(uLd * CISLUNAR_R_MOON, vLd * CISLUNAR_R_MOON, angleRad));
  }

  const rocheMoonLobe: Point2D[] = [];
  for (let deg = 0; deg <= 360; deg += 5) {
    const t = deg * DEG_TO_RAD;
    const cosT = Math.cos(t);
    const sinT = Math.sin(t);
    const uLd = 0.992 + 0.143 * cosT;
    const pinch = 1 - 0.34 * Math.max(0, -cosT) * Math.max(0, -cosT);
    const vLd = 0.118 * sinT * pinch;
    rocheMoonLobe.push(rotateLocal2D(uLd * CISLUNAR_R_MOON, vLd * CISLUNAR_R_MOON, angleRad));
  }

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
      x1: round2(CISLUNAR_R_MOON * cos),
      y1: round2(CISLUNAR_R_MOON * sin),
      x2: round2((CISLUNAR_R_MOON + tickLen) * cos),
      y2: round2((CISLUNAR_R_MOON + tickLen) * sin),
      tier,
      angleDeg: deg,
    });
  }

  return {
    focus: FOCUS,
    rLeo: CISLUNAR_R_LEO,
    rMoon: CISLUNAR_R_MOON,
    moonAngleDeg: CISLUNAR_MOON_ANGLE_DEG,
    moonRel,
    l1,
    l2,
    l3,
    l4,
    l5,
    freeReturnOutbound,
    freeReturnInbound,
    tliPoint: { x: tliState.x, y: tliState.y },
    perilunePoint: { x: periluneState.x, y: periluneState.y },
    nrhoPoints3D,
    droPoints,
    rocheEarthLobe,
    rocheMoonLobe,
    protractorTicks,
  };
}

export const CISLUNAR_PLATE: CislunarPlate = computeCislunarPlate();

// ============================================================================
// Unified Physical Clock Evaluators (Single Global Time Scale per System)
// ============================================================================

/**
 * Solves Kepler's Equation M = E - e * sin(E) via Newton-Raphson and converts
 * eccentric anomaly E into true anomaly nu in degrees [0, 360).
 */
export function solveKeplerTrueAnomalyDeg(
  meanAnomalyDeg: number,
  eccentricity: number,
): number {
  const mWrapped = (((meanAnomalyDeg % 360) + 360) % 360) * DEG_TO_RAD;
  let E = mWrapped + eccentricity * Math.sin(mWrapped);
  for (let i = 0; i < 6; i++) {
    const f = E - eccentricity * Math.sin(E) - mWrapped;
    const fp = 1 - eccentricity * Math.cos(E);
    E -= f / fp;
  }
  const halfE = E * 0.5;
  const nu =
    2 *
    Math.atan2(
      Math.sqrt(1 + eccentricity) * Math.sin(halfE),
      Math.sqrt(1 - eccentricity) * Math.cos(halfE),
    );
  return ((nu * RAD_TO_DEG) % 360 + 360) % 360;
}

export type EarthMarsMissionPhase =
  | "OUTBOUND"
  | "MARS_STAY"
  | "RETURN"
  | "EARTH_PARK";

function smoothstep01(edge0: number, edge1: number, x: number): number {
  if (edge1 === edge0) return x >= edge1 ? 1 : 0;
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

export interface EarthMarsLiveState {
  simDays: number;
  missionPhase: EarthMarsMissionPhase;
  missionCycleIndex: number;
  isTransferActive: boolean;
  /** Days remaining in the current phase (arrival or next departure window countdown). */
  phaseRemainingDays: number;
  /** Elapsed days in current transfer leg (0 during planetary stays). */
  transferElapsedDays: number;
  /** Elapsed days in current planetary stay (0 during active transfer). */
  stayElapsedDays: number;
  /** Periapsis orientation (deg) of the displayed Hohmann transfer ellipse. */
  activeOmegaDeg: number;
  /** Rotation delta relative to static ASTRO_PLATE.omegaDeg (radians). */
  deltaOmegaRad: number;
  /** Smooth 0..1 visibility of the displayed transfer ellipse across capture & departure. */
  ellipseOpacity: number;
  /** Whether the outbound half of the currently displayed ellipse is highlighted. */
  highlightOutbound: boolean;
  /** Smooth 0..1 probe emergence/capture opacity across separation & merging. */
  probeVisibility: number;
  /** Smooth 0..1 velocity vector arrow extension/retraction across burns & capture. */
  velocityVectorScale: number;
  /** Smooth 0..1 static parking ring opacity (settles on arrival, releases on departure). */
  parkingRingOpacity: number;
  /** Gentle radius scale for parking ring settle/release (strictly 1.0 during steady stay). */
  parkingRingRadiusScale: number;
  /** Planet center (relative to Sun F1) that anchors the parking ring. */
  parkingCenterRel: Point2D;
  /** Smooth 0..1 wake dissipation opacity for post-capture isochrone trail dots. */
  trailFadeOpacity: number;
  venusAngleDeg: number;
  earthAngleDeg: number;
  marsAngleDeg: number;
  probeNuDeg: number;
  /** Live spacecraft position relative to Sun F1 (on ellipse during transfer, or on Mars/Earth during stay). */
  probeRel: Point2D;
  probeTx: number;
  probeTy: number;
  probeRAu: number;
  probeSpeedKmS: number;
  periapsisRel: Point2D;
  apoapsisRel: Point2D;
  venusRel: Point2D;
  earthRel: Point2D;
  marsRel: Point2D;
  /** Sun-Mars equilateral Trojan points co-orbiting +-60 deg ahead/behind Mars. */
  l4Rel: Point2D;
  l5Rel: Point2D;
  phaseDiffDeg: number;
}

/**
 * Evaluates a real NASA Conjunction-Class Earth <-> Mars round-trip mission from ONE single
 * physical simulation clock `simDays`:
 * - Outbound Hohmann (258.86 d): departs Earth exactly at Periapsis, intercepts Mars at Apoapsis
 * - Mars Orbit Stay (454.30 d): orbits with Mars waiting for the real return window (-75.14 deg)
 * - Return Hohmann (258.86 d): departs Mars at Apoapsis, intercepts Earth at Periapsis
 * - Earth Parking (587.84 d): orbits with Earth waiting for the next launch window (+44.35 deg)
 * Total cycle = 1559.87 d = 2 exact Earth-Mars synodic periods -> ZERO missed encounters forever!
 */
export function evaluateEarthMarsSystemAtDays(simDays: number): EarthMarsLiveState {
  const nEarth = _N_EARTH_DEG_DAY;
  const nMars = _N_MARS_DEG_DAY;
  const nVenus = 360 / VENUS_SIDEREAL_PERIOD_DAYS;
  const halfT = HOHMANN_HALF_TRANSFER_DAYS;

  const earthAngleDeg = ((OMEGA_DEG + nEarth * simDays) % 360 + 360) % 360;
  const marsAngleDeg =
    ((OMEGA_DEG + 180 - nMars * (halfT - simDays)) % 360 + 360) % 360;
  const venusAngleDeg = ((OMEGA_DEG - 48 + nVenus * simDays) % 360 + 360) % 360;

  const eRad = earthAngleDeg * DEG_TO_RAD;
  const mRad = marsAngleDeg * DEG_TO_RAD;
  const vRad = venusAngleDeg * DEG_TO_RAD;
  const l4Rad = (marsAngleDeg - 60) * DEG_TO_RAD;
  const l5Rad = (marsAngleDeg + 60) * DEG_TO_RAD;

  const earthRel: Point2D = { x: round2(R1 * Math.cos(eRad)), y: round2(R1 * Math.sin(eRad)) };
  const marsRel: Point2D = { x: round2(R2 * Math.cos(mRad)), y: round2(R2 * Math.sin(mRad)) };
  const venusRel: Point2D = {
    x: round2(ASTRO_PLATE.rVenus * Math.cos(vRad)),
    y: round2(ASTRO_PLATE.rVenus * Math.sin(vRad)),
  };
  const l4Rel: Point2D = { x: round2(R2 * Math.cos(l4Rad)), y: round2(R2 * Math.sin(l4Rad)) };
  const l5Rel: Point2D = { x: round2(R2 * Math.cos(l5Rad)), y: round2(R2 * Math.sin(l5Rad)) };
  const phaseDiffDeg = (((marsAngleDeg - earthAngleDeg) % 360) + 360) % 360;

  // Mission phase timeline within exact 2-synodic-period cycle (1559.873 d)
  const cycle = EARTH_MARS_MISSION_CYCLE_DAYS;
  const missionCycleIndex = Math.floor(simDays / cycle);
  const tCycleStart = missionCycleIndex * cycle;
  const tau = simDays - tCycleStart;

  const tMarsArrive = halfT;
  const tReturnDepart = halfT + MARS_STAY_DAYS;
  const tEarthArrive = tReturnDepart + halfT;

  const outboundOmegaDeg = OMEGA_DEG + nEarth * tCycleStart;
  const marsAtReturnDeg = OMEGA_DEG + 180 - nMars * (halfT - (tCycleStart + tReturnDepart));
  const returnOmegaDeg = marsAtReturnDeg - 180;
  const nextOutboundOmegaDeg = OMEGA_DEG + nEarth * (tCycleStart + cycle);

  const ellipseFadeOutDays = 24;
  const ellipseFadeInDays = 24;
  const preBurnRampDays = 18;
  const previewOpacity = 0.58;

  let missionPhase: EarthMarsMissionPhase;
  let isTransferActive: boolean;
  let phaseRemainingDays: number;
  let transferElapsedDays = 0;
  let stayElapsedDays = 0;
  let activeOmegaDeg: number;
  let ellipseOpacity: number;
  let highlightOutbound: boolean;
  let probeVisibility = 0;
  let velocityVectorScale = 0;
  let trailFadeOpacity = 0;
  let probeNuDeg: number;
  let probeRel: Point2D;
  let probeTx: number;
  let probeTy: number;
  let probeRAu: number;
  let probeSpeedKmS: number;

  if (tau < tMarsArrive) {
    missionPhase = "OUTBOUND";
    isTransferActive = true;
    transferElapsedDays = tau;
    phaseRemainingDays = tMarsArrive - tau;
    activeOmegaDeg = outboundOmegaDeg;
    ellipseOpacity = 1.0;
    highlightOutbound = true;
    probeVisibility = Math.min(
      smoothstep01(0, 14, transferElapsedDays),
      smoothstep01(0, 12, phaseRemainingDays),
    );
    velocityVectorScale = Math.min(
      smoothstep01(2, 20, transferElapsedDays),
      smoothstep01(0, 18, phaseRemainingDays),
    );
    trailFadeOpacity = smoothstep01(0, 14, transferElapsedDays);
    const meanAnomDeg = (180 * tau) / halfT;
    probeNuDeg = solveKeplerTrueAnomalyDeg(meanAnomDeg, ASTRO_PLATE.eccentricity);
    const kp = evaluateKeplerPoint(
      { x: 0, y: 0 },
      ASTRO_PLATE.semiLatusRectum,
      ASTRO_PLATE.eccentricity,
      activeOmegaDeg,
      probeNuDeg,
    );
    probeRel = { x: kp.x, y: kp.y };
    probeTx = kp.tx;
    probeTy = kp.ty;
    probeRAu = kp.rAu;
    probeSpeedKmS = kp.speedKmS;
  } else if (tau < tReturnDepart) {
    missionPhase = "MARS_STAY";
    isTransferActive = false;
    stayElapsedDays = tau - tMarsArrive;
    phaseRemainingDays = tReturnDepart - tau;
    if (stayElapsedDays < ellipseFadeOutDays) {
      // Smoothly dissolve the just-completed outbound transfer arc before revealing the next window
      activeOmegaDeg = outboundOmegaDeg;
      highlightOutbound = true;
      ellipseOpacity = 1.0 - smoothstep01(0, ellipseFadeOutDays, stayElapsedDays);
    } else {
      activeOmegaDeg = returnOmegaDeg;
      highlightOutbound = false;
      const fadeIn =
        previewOpacity *
        smoothstep01(
          ellipseFadeOutDays,
          ellipseFadeOutDays + ellipseFadeInDays,
          stayElapsedDays,
        );
      const preBurn =
        (1.0 - previewOpacity) * (1.0 - smoothstep01(0, preBurnRampDays, phaseRemainingDays));
      ellipseOpacity = fadeIn + preBurn;
    }
    trailFadeOpacity = 1.0 - smoothstep01(0, ellipseFadeOutDays, stayElapsedDays);
    probeNuDeg = 180;
    probeRel = marsRel;
    probeTx = round2(-Math.sin(mRad));
    probeTy = round2(Math.cos(mRad));
    probeRAu = MARS_SEMI_MAJOR_AU;
    probeSpeedKmS = round2(EARTH_ORBITAL_SPEED_KMS / Math.sqrt(MARS_SEMI_MAJOR_AU)); // 24.13 km/s
  } else if (tau < tEarthArrive) {
    missionPhase = "RETURN";
    isTransferActive = true;
    transferElapsedDays = tau - tReturnDepart;
    phaseRemainingDays = tEarthArrive - tau;
    activeOmegaDeg = returnOmegaDeg;
    ellipseOpacity = 1.0;
    highlightOutbound = false;
    probeVisibility = Math.min(
      smoothstep01(0, 14, transferElapsedDays),
      smoothstep01(0, 12, phaseRemainingDays),
    );
    velocityVectorScale = Math.min(
      smoothstep01(2, 20, transferElapsedDays),
      smoothstep01(0, 18, phaseRemainingDays),
    );
    trailFadeOpacity = smoothstep01(0, 14, transferElapsedDays);
    const meanAnomDeg = 180 + (180 * transferElapsedDays) / halfT;
    probeNuDeg = solveKeplerTrueAnomalyDeg(meanAnomDeg, ASTRO_PLATE.eccentricity);
    const kp = evaluateKeplerPoint(
      { x: 0, y: 0 },
      ASTRO_PLATE.semiLatusRectum,
      ASTRO_PLATE.eccentricity,
      activeOmegaDeg,
      probeNuDeg,
    );
    probeRel = { x: kp.x, y: kp.y };
    probeTx = kp.tx;
    probeTy = kp.ty;
    probeRAu = kp.rAu;
    probeSpeedKmS = kp.speedKmS;
  } else {
    missionPhase = "EARTH_PARK";
    isTransferActive = false;
    stayElapsedDays = tau - tEarthArrive;
    phaseRemainingDays = cycle - tau;
    if (stayElapsedDays < ellipseFadeOutDays) {
      // Smoothly dissolve the just-completed return transfer arc before revealing next launch window
      activeOmegaDeg = returnOmegaDeg;
      highlightOutbound = false;
      ellipseOpacity = 1.0 - smoothstep01(0, ellipseFadeOutDays, stayElapsedDays);
    } else {
      activeOmegaDeg = nextOutboundOmegaDeg;
      highlightOutbound = true;
      const fadeIn =
        previewOpacity *
        smoothstep01(
          ellipseFadeOutDays,
          ellipseFadeOutDays + ellipseFadeInDays,
          stayElapsedDays,
        );
      const preBurn =
        (1.0 - previewOpacity) * (1.0 - smoothstep01(0, preBurnRampDays, phaseRemainingDays));
      ellipseOpacity = fadeIn + preBurn;
    }
    trailFadeOpacity = 1.0 - smoothstep01(0, ellipseFadeOutDays, stayElapsedDays);
    probeNuDeg = 0;
    probeRel = earthRel;
    probeTx = round2(-Math.sin(eRad));
    probeTy = round2(Math.cos(eRad));
    probeRAu = 1.0;
    probeSpeedKmS = round2(EARTH_ORBITAL_SPEED_KMS); // 29.78 km/s
  }

  // Smooth C1 cross-boundary parking ring opacity (strictly static 1.0 during stay; settles on capture, releases on departure)
  const marsPark = Math.min(
    smoothstep01(tMarsArrive - 8, tMarsArrive + 8, tau),
    1.0 - smoothstep01(tReturnDepart - 4, tReturnDepart + 12, tau),
  );
  const dtFromZero = tau <= cycle * 0.5 ? tau : tau - cycle;
  const earthIn = tau <= cycle * 0.5 ? 1.0 : smoothstep01(tEarthArrive - 8, tEarthArrive + 8, tau);
  const earthOut = 1.0 - smoothstep01(-4, 12, dtFromZero);
  const earthPark = Math.min(earthIn, earthOut);

  const parkingRingOpacity = marsPark >= earthPark ? marsPark : earthPark;
  const parkingCenterRel = marsPark >= earthPark ? marsRel : earthRel;
  const parkingRingRadiusScale = 1.0 + 0.35 * (1.0 - parkingRingOpacity);

  const normalizedOmega = ((activeOmegaDeg % 360) + 360) % 360;
  const deltaOmegaRad = (activeOmegaDeg - OMEGA_DEG) * DEG_TO_RAD;
  const omRad = activeOmegaDeg * DEG_TO_RAD;
  const periapsisRel: Point2D = {
    x: round2(R1 * Math.cos(omRad)),
    y: round2(R1 * Math.sin(omRad)),
  };
  const apoapsisRel: Point2D = {
    x: round2(-R2 * Math.cos(omRad)),
    y: round2(-R2 * Math.sin(omRad)),
  };

  return {
    simDays,
    missionPhase,
    missionCycleIndex,
    isTransferActive,
    phaseRemainingDays,
    transferElapsedDays,
    stayElapsedDays,
    activeOmegaDeg: normalizedOmega,
    deltaOmegaRad,
    ellipseOpacity,
    highlightOutbound,
    probeVisibility,
    velocityVectorScale,
    parkingRingOpacity,
    parkingRingRadiusScale,
    parkingCenterRel,
    trailFadeOpacity,
    venusAngleDeg,
    earthAngleDeg,
    marsAngleDeg,
    probeNuDeg,
    probeRel,
    probeTx,
    probeTy,
    probeRAu,
    probeSpeedKmS,
    periapsisRel,
    apoapsisRel,
    venusRel,
    earthRel,
    marsRel,
    l4Rel,
    l5Rel,
    phaseDiffDeg,
  };
}

// Precompute cumulative physical-time CDF along the Figure-8 spline (dt = ds / v(s))
// normalized so one complete closed loop takes strictly APOLLO_FREE_RETURN_PERIOD_DAYS (6.0 d).
const FREE_RETURN_CDF_SAMPLES = 240;
const FREE_RETURN_TIME_CDF = new Float64Array(FREE_RETURN_CDF_SAMPLES + 1);
{
  let totalT = 0;
  let prev = evaluateCislunarProbe(0);
  FREE_RETURN_TIME_CDF[0] = 0;
  for (let i = 1; i <= FREE_RETURN_CDF_SAMPLES; i++) {
    const s = i / FREE_RETURN_CDF_SAMPLES;
    const cur = evaluateCislunarProbe(s);
    const ds = Math.hypot(cur.x - prev.x, cur.y - prev.y);
    const vAvg = Math.max(0.5, (cur.speedKmS + prev.speedKmS) * 0.5);
    totalT += ds / vAvg;
    FREE_RETURN_TIME_CDF[i] = totalT;
    prev = cur;
  }
  for (let i = 0; i <= FREE_RETURN_CDF_SAMPLES; i++) {
    FREE_RETURN_TIME_CDF[i] /= totalT || 1;
  }
}

function mapCislunarTimeFractionToSplineParam(timeFrac01: number): number {
  const target = ((timeFrac01 % 1) + 1) % 1;
  let lo = 0;
  let hi = FREE_RETURN_CDF_SAMPLES;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    if (FREE_RETURN_TIME_CDF[mid] <= target) lo = mid;
    else hi = mid;
  }
  const t0 = FREE_RETURN_TIME_CDF[lo];
  const t1 = FREE_RETURN_TIME_CDF[hi];
  const frac = t1 > t0 ? (target - t0) / (t1 - t0) : 0;
  return (lo + frac) / FREE_RETURN_CDF_SAMPLES;
}

/**
 * Evaluates the Apollo/Artemis probe at physical simulated time `simDays` (strictly
 * 6.00 d period with exact gravity-well dt = ds / v(s) pacing), rotated by live `moonAngleDeg`.
 */
export function evaluateCislunarProbeAtDays(
  simDays: number,
  moonAngleDeg: number = CISLUNAR_MOON_ANGLE_DEG,
): CislunarProbeState {
  const timeFrac =
    (((simDays / APOLLO_FREE_RETURN_PERIOD_DAYS) % 1) + 1) % 1;
  const splineParam = mapCislunarTimeFractionToSplineParam(timeFrac);
  const base = evaluateCislunarProbe(splineParam);
  const deltaRad = (moonAngleDeg - CISLUNAR_MOON_ANGLE_DEG) * DEG_TO_RAD;
  if (Math.abs(deltaRad) < 1e-6) return base;
  const c = Math.cos(deltaRad);
  const s = Math.sin(deltaRad);
  return {
    ...base,
    x: round2(base.x * c - base.y * s),
    y: round2(base.x * s + base.y * c),
    tx: round2(base.tx * c - base.ty * s),
    ty: round2(base.tx * s + base.ty * c),
  };
}

/**
 * Evaluates the 3D Artemis Gateway 9:2 NRHO beacon at physical simulated time `simDays`
 * (strictly 6.56235 d period via exact Kepler's Equation e = 0.80), rotated by live `moonAngleDeg`.
 */
export function evaluateNrhoAtDays3D(
  simDays: number,
  moonAngleDeg: number = CISLUNAR_MOON_ANGLE_DEG,
): { pos: Point3D; nuDeg: number } {
  const meanAnomalyDeg = (360 / NRHO_PERIOD_DAYS) * simDays;
  const nuDeg = solveKeplerTrueAnomalyDeg(meanAnomalyDeg, NRHO_ECCENTRICITY);
  const base = evaluateNrhoPoint3D(nuDeg * DEG_TO_RAD);
  const deltaRad = (moonAngleDeg - CISLUNAR_MOON_ANGLE_DEG) * DEG_TO_RAD;
  if (Math.abs(deltaRad) < 1e-6) return { pos: base, nuDeg };
  const c = Math.cos(deltaRad);
  const s = Math.sin(deltaRad);
  return {
    pos: {
      x: round2(base.x * c - base.y * s),
      y: round2(base.x * s + base.y * c),
      z: base.z,
    },
    nuDeg,
  };
}

export interface CislunarLiveState {
  simDays: number;
  moonAngleDeg: number;
  /** Delta rotation relative to static CISLUNAR_PLATE.moonAngleDeg (radians). */
  deltaAngleRad: number;
  moonRel: Point2D;
  l1: Point2D;
  l2: Point2D;
  l3: Point2D;
  l4: Point2D;
  l5: Point2D;
  tliPoint: Point2D;
  perilunePoint: Point2D;
  probe: CislunarProbeState;
  gatewayPos3D: Point3D;
  gatewayNuDeg: number;
}

/**
 * Evaluates the complete Earth-Moon Cislunar system from ONE single physical clock `simDays`:
 * - Moon revolves around Earth at exact sidereal period (27.32166 d)
 * - EM-L1..L5, Roche lobes, DRO, NRHO & synodic Figure-8 co-rotate with the Moon
 * - Apollo/Artemis Free-Return Probe completes 1 loop in exact 6.00 d
 * - Artemis Gateway NRHO completes 1 vertical 3D orbit in exact 6.56235 d (9:2 resonance)
 */
export function evaluateCislunarSystemAtDays(simDays: number): CislunarLiveState {
  const moonAngleDeg =
    ((CISLUNAR_MOON_ANGLE_DEG + (360 / MOON_SIDEREAL_PERIOD_DAYS) * simDays) % 360 +
      360) %
    360;
  const deltaAngleRad = (moonAngleDeg - CISLUNAR_MOON_ANGLE_DEG) * DEG_TO_RAD;
  const c = Math.cos(deltaAngleRad);
  const s = Math.sin(deltaAngleRad);
  const rot = (pt: Point2D): Point2D => ({
    x: round2(pt.x * c - pt.y * s),
    y: round2(pt.x * s + pt.y * c),
  });

  const probe = evaluateCislunarProbeAtDays(simDays, moonAngleDeg);
  const gw = evaluateNrhoAtDays3D(simDays, moonAngleDeg);

  return {
    simDays,
    moonAngleDeg,
    deltaAngleRad,
    moonRel: rot(CISLUNAR_PLATE.moonRel),
    l1: rot(CISLUNAR_PLATE.l1),
    l2: rot(CISLUNAR_PLATE.l2),
    l3: rot(CISLUNAR_PLATE.l3),
    l4: rot(CISLUNAR_PLATE.l4),
    l5: rot(CISLUNAR_PLATE.l5),
    tliPoint: rot(CISLUNAR_PLATE.tliPoint),
    perilunePoint: rot(CISLUNAR_PLATE.perilunePoint),
    probe,
    gatewayPos3D: gw.pos,
    gatewayNuDeg: gw.nuDeg,
  };
}
