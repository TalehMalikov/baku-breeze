/**
 * Ground a landmark lays out itself, with its own trees or lamps (Fountain Square):
 * the processed props' trees and lamps are left out there, and the Boulevard's
 * promenade furniture too where it asks (the Baku Eye's station on the pier).
 * Rings are flat world x/z [x0, z0, x1, z1, ...]; register them while the
 * landmarks are built, before the shore, trees and street furniture are made.
 */
interface Clearing {
  ring: readonly number[];
  x0: number;
  z0: number;
  x1: number;
  z1: number;
  trees: boolean;
  lamps: boolean;
  promenade: boolean;
}
const clearings: Clearing[] = [];

export function clearProps(ring: readonly number[], what: { trees?: boolean; lamps?: boolean; promenade?: boolean }): void {
  let x0 = Infinity;
  let z0 = Infinity;
  let x1 = -Infinity;
  let z1 = -Infinity;
  for (let i = 0; i < ring.length; i += 2) {
    x0 = Math.min(x0, ring[i]);
    x1 = Math.max(x1, ring[i]);
    z0 = Math.min(z0, ring[i + 1]);
    z1 = Math.max(z1, ring[i + 1]);
  }
  clearings.push({ ring, x0, z0, x1, z1, trees: what.trees ?? false, lamps: what.lamps ?? false, promenade: what.promenade ?? false });
}

function inside(ring: readonly number[], x: number, z: number): boolean {
  let hit = false;
  const n = ring.length / 2;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const xi = ring[i * 2];
    const zi = ring[i * 2 + 1];
    const xj = ring[j * 2];
    const zj = ring[j * 2 + 1];
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) hit = !hit;
  }
  return hit;
}

/** Whether a processed tree (or lamp, or a piece of the promenade's furniture) at world (x, z) gives way to a landmark's own. */
export function propCleared(x: number, z: number, what: 'trees' | 'lamps' | 'promenade'): boolean {
  for (const c of clearings) {
    if (!c[what] || x < c.x0 || x > c.x1 || z < c.z0 || z > c.z1) continue;
    if (inside(c.ring, x, z)) return true;
  }
  return false;
}
