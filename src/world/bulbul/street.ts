import type { V2, V3 } from '../landmarks/meshBuilder';
import { dabCarriageway } from '../driveAtBaku';
import { addLamps, clearFurniture } from '../streetFurniture';
import type { Terrain } from '../terrain';
import { clearTrees, plantTrees, type TreeSpot } from '../trees';
import { railing, type Builders } from './kit';
import { IRON } from './material';

/**
 * Bülbül Avenue's pavements, as the photos show them: a row of plane trees in
 * iron grates along both kerbs (OSM's trees here came as pines), Baku's
 * cast-iron lamps between them, and the black ornamental fence along the kerb
 * in front of the Sahil İncisi and Bülbül 11.
 */

/** The avenue's middle line (OSM), north to south. */
const CENTER: V2[] = [
  [537.1, -927.4],
  [582.3, -792.4],
  [584.9, -784.7],
  [588.4, -773.7],
  [590.8, -766.3],
  [593.6, -757.7],
  [614.6, -700.3],
  [617.7, -691.8],
  [622.2, -680.2],
  [664.6, -582.6],
  [667.8, -574.6],
  [675.0, -558.2],
];
/** The stretch that's ours: from Nizami Street to Zərifə Əliyeva Street. */
const Z0 = -866;
const Z1 = -556;
/** Junctions (and their crossings), kept clear. */
const JUNCTIONS: [number, number, number][] = [
  [560.0, -862.0, 9],
  [588.0, -775.0, 17],
  [622.0, -682.0, 17],
  [670.0, -562.0, 13],
];
/** The metro's way in, on the west pavement. */
const METRO: V2 = [631.5, -631.4];
/** Fronts of buildings that aren't ours, along the pavements. */
const OTHER_FRONTS: V2[][] = [
  [
    [574.0, -848.4],
    [596.1, -791.3],
  ],
  [
    [669.8, -605.3],
    [636.9, -674.5],
  ],
  [
    [564.1, -816.3],
    [572.3, -788.6],
    [559.4, -772.5],
  ],
];

function distToRun(x: number, z: number, run: V2[]): number {
  let best = Infinity;
  for (let i = 0; i + 1 < run.length; i++) {
    const [ax, az] = run[i];
    const [bx, bz] = run[i + 1];
    const dx = bx - ax;
    const dz = bz - az;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz)));
    best = Math.min(best, Math.hypot(x - ax - dx * t, z - az - dz * t));
  }
  return best;
}

/** Points along the middle line every `step` meters from `offset` on, within the stretch: position, direction, distance along. */
function along(step: number, offset = 0): { p: V2; d: V2; s: number }[] {
  const out: { p: V2; d: V2; s: number }[] = [];
  let s = 0;
  let next = offset;
  for (let i = 0; i + 1 < CENTER.length; i++) {
    const [ax, az] = CENTER[i];
    const [bx, bz] = CENTER[i + 1];
    const len = Math.hypot(bx - ax, bz - az);
    const d: V2 = [(bx - ax) / len, (bz - az) / len];
    for (; next < s + len; next += step) {
      const u = next - s;
      const p: V2 = [ax + d[0] * u, az + d[1] * u];
      if (p[1] >= Z0 && p[1] <= Z1) out.push({ p, d, s: next });
    }
    s += len;
  }
  return out;
}

export function furnishBulbul(b: Builders, terrain: Terrain, fronts: V2[][], inside: (x: number, z: number) => boolean): void {
  // OSM's trees and the lamps along the avenue give way to the rows below (the garden's edge, 15 m out, keeps its own).
  const onAvenue = (x: number, z: number) => z >= Z0 && z <= Z1 && distToRun(x, z, CENTER) < 11.5;
  clearTrees(onAvenue);
  clearFurniture(onAvenue);

  const road = dabCarriageway();
  // Where the kerb is: DriveAtBaku's carriageway's edge; north of it, our road's (its old trees stood 6.6 m out).
  const kerb = (p: V2, n: V2): number => {
    if (!road || !road(p[0], p[1])) return 5.4;
    for (let d = 4; d < 14; d += 0.25) if (!road(p[0] + n[0] * d, p[1] + n[1] * d)) return d;
    return 8.4;
  };
  const allFronts = [...fronts, ...OTHER_FRONTS];
  const clear = (x: number, z: number, room: number) =>
    !inside(x, z) && allFronts.every((f) => distToRun(x, z, f) > room) && JUNCTIONS.every(([jx, jz, r]) => Math.hypot(x - jx, z - jz) > r);

  const trees: TreeSpot[] = [];
  const lamps: { x: number; z: number; heading: number; kind: number }[] = [];
  for (const side of [1, -1]) {
    // The pavement's side: east (right of the way south) or west.
    const normal = (d: V2): V2 => [d[1] * side, -d[0] * side];
    for (const { p, d, s } of along(8.6, side > 0 ? 0 : 4.3)) {
      const n = normal(d);
      const k = kerb(p, n);
      const x = p[0] + n[0] * (k + 1.3);
      const z = p[1] + n[1] * (k + 1.3);
      if (clear(x, z, 2.2) && Math.hypot(x - METRO[0], z - METRO[1]) > 7) {
        trees.push({ species: 'broadleaf', x, z, scale: 0.82 + 0.16 * frac(s * 0.37 + side), bed: 'grate', bedTurn: Math.atan2(d[0], d[1]) });
      }
    }
    // A lamp between every third pair of trees.
    for (const { p, d } of along(25.8, side > 0 ? 4.3 : 17.2)) {
      const n = normal(d);
      const k = kerb(p, n);
      const x = p[0] + n[0] * (k + 0.6);
      const z = p[1] + n[1] * (k + 0.6);
      if (clear(x, z, 1.2) && Math.hypot(x - METRO[0], z - METRO[1]) > 6) {
        // Its +Z toward the road.
        lamps.push({ x, z, kind: 0, heading: (Math.atan2(-n[0], -n[1]) * 180) / Math.PI });
      }
    }
  }
  plantTrees(trees);
  addLamps(lamps);

  // The kerb fence on the west pavement from Üzeyir Hacıbəyli Street to Zərifə Əliyeva Street, open at the metro and every so often.
  let run: V3[] = [];
  const flush = () => {
    for (let i = 0; i + 1 < run.length; i++) railing(b.iron, run[i], run[i + 1], 0.85, IRON.fence, 2.0);
    run = [];
  };
  for (const { p, d, s } of along(2)) {
    const n: V2 = [-d[1], d[0]];
    if (p[1] < -662 || p[1] > -572) {
      flush();
      continue;
    }
    const k = kerb(p, n) + 0.35;
    const x = p[0] + n[0] * k;
    const z = p[1] + n[1] * k;
    const open = Math.hypot(x - METRO[0], z - METRO[1]) < 7.5 || s % 32 < 2;
    if (open) {
      flush();
      continue;
    }
    run.push([x, terrain.heightAt(x, z) + 0.13, z]);
  }
  flush();
}

const frac = (v: number) => v - Math.floor(v);
