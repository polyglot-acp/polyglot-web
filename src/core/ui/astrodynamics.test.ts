import { describe, expect, it } from "vitest";

import {
  APOLLO_FREE_RETURN_PERIOD_DAYS,
  ASTRO_PLATE,
  CISLUNAR_PLATE,
  computeJulianDate,
  computeLunarPhaseFraction,
  decodeTelemetryText,
  EARTH_MARS_MISSION_CYCLE_DAYS,
  EARTH_MARS_SYNODIC_PERIOD_DAYS,
  EARTH_SIDEREAL_PERIOD_DAYS,
  evaluateCislunarProbe,
  evaluateCislunarSystemAtDays,
  evaluateEarthMarsSystemAtDays,
  evaluateKeplerPoint,
  evaluateNrhoPoint3D,
  formatLightTime,
  HOHMANN_HALF_TRANSFER_DAYS,
  HOHMANN_PERIOD_DAYS,
  MARS_SIDEREAL_PERIOD_DAYS,
  MARS_STAY_DAYS,
  MOON_SIDEREAL_PERIOD_DAYS,
  NRHO_PERIOD_DAYS,
  projectOrbital3D,
  solveKeplerTrueAnomalyDeg,
  unprojectPointerToOrbitalPlane,
  visVivaSpeedKmS,
} from "./astrodynamics";
import {
  AtmosphereRegistry,
  atmosphereRegistry,
  DEFAULT_ATMOSPHERE_PLUGIN_ID,
} from "./atmosphere/registry";

function dist(a: { x: number; y: number }, b: { x: number; y: number }): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

describe("Astrodynamics 3D math & pluggable atmosphere registry", () => {
  it("computes an exact Earth->Mars Keplerian Hohmann transfer ellipse and Vis-Viva speeds", () => {
    const {
      focus,
      r1,
      r2,
      semiMajorAxis,
      semiMajorAu,
      semiMinorAxis,
      eccentricity,
      periapsis,
      apoapsis,
    } = ASTRO_PLATE;

    expect(r2 / r1).toBeCloseTo(1.5237, 3);
    expect(semiMajorAxis).toBeCloseTo((r1 + r2) / 2, 2);
    expect(semiMinorAxis).toBeCloseTo(Math.sqrt(r1 * r2), 1);
    expect(eccentricity).toBeCloseTo((r2 - r1) / (r2 + r1), 3);

    expect(dist(periapsis, focus)).toBeCloseTo(r1, 1);
    expect(dist(apoapsis, focus)).toBeCloseTo(r2, 1);
    expect(dist(periapsis, apoapsis)).toBeCloseTo(r1 + r2, 1);

    // Vis-Viva: periapsis departure ~32.73 km/s, apoapsis arrival ~21.48 km/s
    expect(visVivaSpeedKmS(1.0, semiMajorAu)).toBeCloseTo(32.73, 1);
    expect(visVivaSpeedKmS(1.5237, semiMajorAu)).toBeCloseTo(21.48, 1);
    expect(periapsis.speedKmS).toBeGreaterThan(apoapsis.speedKmS);
  });

  it("round-trips 3D orbital projection and exact ray-plane pointer unprojection", () => {
    const cam = {
      pitchRad: (27 * Math.PI) / 180,
      yawRad: (-11 * Math.PI) / 180,
      focalLength: 2100,
      originX: 600,
      originY: 410,
    };
    const sample = { x: 260, y: -180, z: 0 };
    const projected = projectOrbital3D(sample, cam);
    const recovered = unprojectPointerToOrbitalPlane(projected.x, projected.y, cam);

    expect(recovered).not.toBeNull();
    expect(recovered!.x).toBeCloseTo(sample.x, 1);
    expect(recovered!.y).toBeCloseTo(sample.y, 1);
  });

  it("locks the spacecraft beacon onto the exact conic section with unit tangent velocity", () => {
    const { focus, semiLatusRectum, eccentricity, omegaDeg, spacecraft } = ASTRO_PLATE;
    const recomputed = evaluateKeplerPoint(
      focus,
      semiLatusRectum,
      eccentricity,
      omegaDeg,
      spacecraft.nuDeg,
    );

    expect(spacecraft.x).toBeCloseTo(recomputed.x, 2);
    expect(spacecraft.y).toBeCloseTo(recomputed.y, 2);
    expect(Math.hypot(spacecraft.tx, spacecraft.ty)).toBeCloseTo(1, 2);
  });

  it("places CR3BP Lagrange point L4 at an exact equilateral 60-deg triangle with F1 and M2", () => {
    const { focus, r2, apoapsis, lagrangeL4 } = ASTRO_PLATE;
    expect(dist(focus, apoapsis)).toBeCloseTo(r2, 1);
    expect(dist(focus, lagrangeL4)).toBeCloseTo(r2, 1);
    expect(dist(apoapsis, lagrangeL4)).toBeCloseTo(r2, 1);
  });

  it("projects genuine J2000 navigation stars and decodes pixel telemetry deterministically", () => {
    const ids = new Set(ASTRO_PLATE.stars.map((s) => s.id));
    expect(ids.has("polaris")).toBe(true);
    expect(ids.has("navi")).toBe(true);
    expect(ids.has("alkaid")).toBe(true);
    expect(ids.has("dubhe")).toBe(true);
    expect(ASTRO_PLATE.asterisms.length).toBe(11);

    const target = "CR3BP L4 · +60.0°";
    expect(decodeTelemetryText(target, 1, 10)).toBe(target);
    expect(decodeTelemetryText(target, 0.35, 10).startsWith("CR3BP")).toBe(true);
  });

  it("supports pluggable atmosphere registration and fallback resolution", () => {
    expect(atmosphereRegistry.list().map((p) => p.id)).toEqual([
      "kepler-orbital",
      "minimal-halo",
      "none",
    ]);
    expect(atmosphereRegistry.resolve("unknown-id").id).toBe(DEFAULT_ATMOSPHERE_PLUGIN_ID);

    const reg = new AtmosphereRegistry();
    reg.register({
      id: "custom-topo",
      label: { zh: "等高线", en: "Topographic" },
      description: { zh: "自定义插件", en: "Custom plugin" },
      render: () => null,
    });
    expect(reg.resolve("custom-topo").id).toBe("custom-topo");
  });

  it("exposes two declarative plugin switches (system & complexity) on kepler-orbital", () => {
    const kepler = atmosphereRegistry.resolve("kepler-orbital");
    expect(kepler.options?.map((o) => o.key)).toEqual(["system", "complexity"]);
    expect(kepler.options?.[0].choices.map((c) => c.value)).toEqual([
      "earth-mars",
      "cislunar",
    ]);
    expect(kepler.options?.[1].choices.map((c) => c.value)).toEqual([
      "standard",
      "rich",
    ]);
  });

  it("populates rich Earth-Mars geometry (L5, 3D inclined ring, extended J2000 stars & Messier DSOs)", () => {
    const { focus, r2, apoapsis, lagrangeL5, inclinedRing3D, richStars, messierObjects, graticule } =
      ASTRO_PLATE;
    // L5 forms exact equilateral triangle opposite L4
    expect(dist(focus, lagrangeL5)).toBeCloseTo(r2, 1);
    expect(dist(apoapsis, lagrangeL5)).toBeCloseTo(r2, 1);
    // 3D inclined ring has genuine non-zero Z excursion
    expect(Math.max(...inclinedRing3D.map((p) => Math.abs(p.z)))).toBeGreaterThan(40);
    // Rich catalog doubles the sky detail
    expect(richStars.length).toBeGreaterThanOrEqual(15);
    expect(messierObjects.map((m) => m.id)).toContain("m31");
    expect(messierObjects.map((m) => m.id)).toContain("m81");
    expect(graticule.declinationRings.length).toBe(4);
    expect(graticule.raMeridians.length).toBe(12);
  });

  it("computes physically grounded Cislunar CR3BP Lagrange points, Figure-8 Free-Return & 3D NRHO", () => {
    const { rMoon, moonRel, l1, l2, l3, l4, l5, nrhoPoints3D, droPoints } = CISLUNAR_PLATE;
    const origin = { x: 0, y: 0 };

    // Exact Earth-Moon CR3BP collinear & triangular Lagrange distances
    expect(dist(origin, moonRel)).toBeCloseTo(rMoon, 1);
    expect(dist(origin, l1) / rMoon).toBeCloseTo(0.8491, 3);
    expect(dist(origin, l2) / rMoon).toBeCloseTo(1.1557, 3);
    expect(dist(origin, l3) / rMoon).toBeCloseTo(1.0051, 3);
    expect(dist(origin, l4)).toBeCloseTo(rMoon, 1);
    expect(dist(moonRel, l4)).toBeCloseTo(rMoon, 1);
    expect(dist(origin, l5)).toBeCloseTo(rMoon, 1);
    expect(dist(moonRel, l5)).toBeCloseTo(rMoon, 1);

    // Figure-8 probe: high speed at TLI (~10.9 km/s), slow at L1 crossover, faster at Perilune (~2.4 km/s)
    const tli = evaluateCislunarProbe(0);
    const l1Cross = evaluateCislunarProbe(4 / 12);
    const perilune = evaluateCislunarProbe(0.5);
    expect(tli.speedKmS).toBeGreaterThan(9.5);
    expect(perilune.speedKmS).toBeGreaterThan(l1Cross.speedKmS);
    expect(Math.hypot(tli.tx, tli.ty)).toBeCloseTo(1, 2);
    expect(Math.hypot(perilune.tx, perilune.ty)).toBeCloseTo(1, 2);

    // 3D NRHO slices cleanly out of the orbital plane along Z
    const northPass = evaluateNrhoPoint3D(0);
    const southApolune = evaluateNrhoPoint3D(Math.PI);
    expect(northPass.z).toBeLessThan(0);
    expect(southApolune.z).toBeGreaterThan(100);
    expect(nrhoPoints3D.length).toBeGreaterThan(60);
    expect(droPoints.length).toBeGreaterThan(60);

    // Exact J2000 Julian Date & light-time formatting
    expect(computeJulianDate(Date.UTC(2000, 0, 1, 12, 0, 0))).toBeCloseTo(2451545.0, 5);
    const phase = computeLunarPhaseFraction(2451550.09766);
    expect(phase).toBeCloseTo(0, 4);
    expect(formatLightTime(1.28)).toBe("1.28S");
    expect(formatLightTime(378)).toBe("06M 18S");
  });

  it("drives all Earth-Mars & Cislunar bodies from a single physical clock obeying Kepler's 3rd Law", () => {
    // Kepler's equation exact boundary checks
    expect(solveKeplerTrueAnomalyDeg(0, 0.2075)).toBeCloseTo(0, 4);
    expect(solveKeplerTrueAnomalyDeg(180, 0.2075)).toBeCloseTo(180, 4);
    expect(solveKeplerTrueAnomalyDeg(90, 0.2075)).toBeGreaterThan(90);

    // Earth-Mars Hohmann synchronization:
    // At t = 0: Earth & Probe depart Periapsis together, Mars leads by ~44.35 deg
    const launch = evaluateEarthMarsSystemAtDays(0);
    expect(launch.probeNuDeg).toBeCloseTo(0, 3);
    expect(launch.phaseDiffDeg).toBeCloseTo(44.35, 0);

    // At t = HOHMANN_PERIOD_DAYS / 2 (~258.86 d): Mars & Probe rendezvous at Apoapsis!
    const arrival = evaluateEarthMarsSystemAtDays(HOHMANN_PERIOD_DAYS * 0.5);
    expect(arrival.probeNuDeg).toBeCloseTo(180, 3);
    const apoRel = {
      x: ASTRO_PLATE.apoapsis.x - ASTRO_PLATE.focus.x,
      y: ASTRO_PLATE.apoapsis.y - ASTRO_PLATE.focus.y,
    };
    expect(dist(arrival.marsRel, apoRel)).toBeLessThan(0.5);

    // Exact orbital periods (Earth < Hohmann < Mars)
    expect(EARTH_SIDEREAL_PERIOD_DAYS).toBeLessThan(HOHMANN_PERIOD_DAYS);
    expect(HOHMANN_PERIOD_DAYS).toBeLessThan(MARS_SIDEREAL_PERIOD_DAYS);
    const afterOneMarsYear = evaluateEarthMarsSystemAtDays(MARS_SIDEREAL_PERIOD_DAYS);
    expect(dist(afterOneMarsYear.marsRel, launch.marsRel)).toBeLessThan(0.5);

    // Cislunar unified clock: Moon revolves in 27.32 d, Apollo in 6.00 d, Gateway NRHO in 6.56 d
    const cis0 = evaluateCislunarSystemAtDays(0);
    const cisQuarterMonth = evaluateCislunarSystemAtDays(MOON_SIDEREAL_PERIOD_DAYS * 0.25);
    const moonDeltaDeg =
      (((cisQuarterMonth.moonAngleDeg - cis0.moonAngleDeg) % 360) + 360) % 360;
    expect(moonDeltaDeg).toBeCloseTo(90, 1);

    const cisAfterApollo = evaluateCislunarSystemAtDays(APOLLO_FREE_RETURN_PERIOD_DAYS);
    expect(cisAfterApollo.probe.phase01).toBeCloseTo(0, 2);

    const cisAfterNrho = evaluateCislunarSystemAtDays(NRHO_PERIOD_DAYS);
    expect(cisAfterNrho.gatewayNuDeg).toBeCloseTo(0, 1);
    expect(NRHO_PERIOD_DAYS).toBeCloseTo(6.562, 2);

    // Cislunar LEO parking circle is strictly tangent to Figure-8 TLI perigee
    expect(Math.hypot(CISLUNAR_PLATE.tliPoint.x, CISLUNAR_PLATE.tliPoint.y)).toBeCloseTo(
      CISLUNAR_PLATE.rLeo,
      1,
    );
  });

  it("rendezvous accurately with Earth & Mars on EVERY NASA Conjunction-Class round-trip cycle", () => {
    expect(EARTH_MARS_MISSION_CYCLE_DAYS).toBeCloseTo(
      2 * EARTH_MARS_SYNODIC_PERIOD_DAYS,
      2,
    );
    expect(MARS_STAY_DAYS).toBeCloseTo(454.3, 1);

    // Check cycle 0, cycle 1, and cycle 4 (thousands of days in the future!)
    for (const cycleIdx of [0, 1, 4]) {
      const t0 = cycleIdx * EARTH_MARS_MISSION_CYCLE_DAYS;
      const tMarsArrive = t0 + HOHMANN_HALF_TRANSFER_DAYS;
      const tReturnDepart = tMarsArrive + MARS_STAY_DAYS;
      const tEarthArrive = tReturnDepart + HOHMANN_HALF_TRANSFER_DAYS;

      // 1. Outbound departure: Probe starts right on Earth!
      const dep = evaluateEarthMarsSystemAtDays(t0 + 0.001);
      expect(dep.missionPhase).toBe("OUTBOUND");
      expect(dist(dep.probeRel, dep.earthRel)).toBeLessThan(0.5);

      // 2. Mars arrival: Probe intercepts Mars right at Apoapsis!
      const arrMars = evaluateEarthMarsSystemAtDays(tMarsArrive - 0.001);
      expect(arrMars.missionPhase).toBe("OUTBOUND");
      expect(dist(arrMars.probeRel, arrMars.marsRel)).toBeLessThan(0.5);

      // 3. Mid-Mars stay: Probe orbits with Mars!
      const midStay = evaluateEarthMarsSystemAtDays(tMarsArrive + 120);
      expect(midStay.missionPhase).toBe("MARS_STAY");
      expect(dist(midStay.probeRel, midStay.marsRel)).toBeLessThan(0.01);

      // 4. Return departure: Probe departs right off Mars!
      const depMars = evaluateEarthMarsSystemAtDays(tReturnDepart + 0.001);
      expect(depMars.missionPhase).toBe("RETURN");
      expect(dist(depMars.probeRel, depMars.marsRel)).toBeLessThan(0.5);

      // 5. Earth return arrival: Probe intercepts Earth right at Periapsis!
      const arrEarth = evaluateEarthMarsSystemAtDays(tEarthArrive - 0.001);
      expect(arrEarth.missionPhase).toBe("RETURN");
      expect(dist(arrEarth.probeRel, arrEarth.earthRel)).toBeLessThan(0.5);

      // 6. Mid-Earth park: Probe rides with Earth waiting for next launch window!
      const midPark = evaluateEarthMarsSystemAtDays(tEarthArrive + 200);
      expect(midPark.missionPhase).toBe("EARTH_PARK");
      expect(dist(midPark.probeRel, midPark.earthRel)).toBeLessThan(0.01);
      expect(midPark.parkingRingOpacity).toBe(1);
      expect(midPark.parkingRingRadiusScale).toBe(1);
      expect(midPark.probeVisibility).toBe(0);
    }
  });

  it("smoothly transitions ellipse, probe, velocity arrow, trail & parking ring across all capture/separation boundaries", () => {
    const t0 = EARTH_MARS_MISSION_CYCLE_DAYS;
    const tMarsArrive = t0 + HOHMANN_HALF_TRANSFER_DAYS;
    const tReturnDepart = tMarsArrive + MARS_STAY_DAYS;
    const tEarthArrive = tReturnDepart + HOHMANN_HALF_TRANSFER_DAYS;

    for (const boundary of [t0, tMarsArrive, tReturnDepart, tEarthArrive]) {
      const before = evaluateEarthMarsSystemAtDays(boundary - 0.01);
      const after = evaluateEarthMarsSystemAtDays(boundary + 0.01);
      expect(Math.abs(before.ellipseOpacity - after.ellipseOpacity)).toBeLessThan(0.02);
      expect(Math.abs(before.probeVisibility - after.probeVisibility)).toBeLessThan(0.02);
      expect(Math.abs(before.velocityVectorScale - after.velocityVectorScale)).toBeLessThan(0.02);
      expect(Math.abs(before.parkingRingOpacity - after.parkingRingOpacity)).toBeLessThan(0.02);
      expect(Math.abs(before.trailFadeOpacity - after.trailFadeOpacity)).toBeLessThan(0.02);
      // Displayed transfer ellipse orientation never teleports at capture or departure
      const dOmega = Math.abs(before.activeOmegaDeg - after.activeOmegaDeg);
      expect(Math.min(dOmega, 360 - dOmega)).toBeLessThan(0.1);
    }

    // Completed ellipse fades strictly to 0 before switching to the upcoming window's orbit
    const switchMoment = evaluateEarthMarsSystemAtDays(tMarsArrive + 24);
    expect(switchMoment.ellipseOpacity).toBeCloseTo(0, 4);
  });
});
