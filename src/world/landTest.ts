import type { CityData } from '../data/cityData';

/** A ring in meters with its bounding box, for quick point tests. */
interface Ring {
  pts: Float64Array;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

function ringOf(stored: readonly number[], s: number): Ring {
  const pts = Float64Array.from(stored, (v) => v * s);
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (let i = 0; i < pts.length; i += 2) {
    minX = Math.min(minX, pts[i]);
    maxX = Math.max(maxX, pts[i]);
    minZ = Math.min(minZ, pts[i + 1]);
    maxZ = Math.max(maxZ, pts[i + 1]);
  }
  return { pts, minX, maxX, minZ, maxZ };
}

function inside(x: number, z: number, r: Ring): boolean {
  if (x < r.minX || x > r.maxX || z < r.minZ || z > r.maxZ) return false;
  const p = r.pts;
  let hit = false;
  for (let i = 0, j = p.length - 2; i < p.length; j = i, i += 2) {
    if (p[i + 1] > z !== p[j + 1] > z && x < ((p[j] - p[i]) * (z - p[i + 1])) / (p[j + 1] - p[i + 1]) + p[i]) hit = !hit;
  }
  return hit;
}

/** Returns a test for whether a world point (meters) is on land rather than over the sea. */
export function landTest(data: CityData): (x: number, z: number) => boolean {
  const s = 1 / data.precision;
  const polygons = data.land.map((polygon) => polygon.map((ring) => ringOf(ring, s)));
  return (x, z) => polygons.some(([outer, ...holes]) => inside(x, z, outer) && !holes.some((h) => inside(x, z, h)));
}
