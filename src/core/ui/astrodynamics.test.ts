import { describe, expect, it } from "vitest";

import {
  ASTRO_PLATE,
  decodeTelemetryText,
  evaluateKeplerPoint,
  projectOrbital3D,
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
});
