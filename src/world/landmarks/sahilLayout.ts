import type { V2 } from './meshBuilder';

/**
 * Sahil garden's plan. The garden is a formal one laid out along one long axis
 * (about 25 degrees north of east, from Bülbül Avenue to Rəşid Behbudov
 * Street): the round fountain in the middle, a long pool either side of it on
 * the axis between a pair of paths, a promenade loop round the three, and a
 * walk round the edge, with cross paths at the fountain and past the pools'
 * ends. OSM has every path (positions here are the processed ones); the pair
 * along each pool, drawn some 3 m off the fountain's axis there, is set
 * symmetric about it, the way the pools and the loop are.
 *
 * Local coordinates: a along the axis (east-north-east), b across it (toward
 * Üzeyir Hacıbəyli Street, south-south-east), from the fountain's middle.
 */

/** The fountain's middle (between OSM's basin and the two pools, which lie symmetric about it). */
export const C: V2 = [726.7, -781.6];
const ANGLE = (-24.8 * Math.PI) / 180;
/** Along the axis and across it, as world x/z directions. */
export const U: V2 = [Math.cos(ANGLE), Math.sin(ANGLE)];
export const V: V2 = [-Math.sin(ANGLE), Math.cos(ANGLE)];

export const world = (a: number, b: number): V2 => [C[0] + a * U[0] + b * V[0], C[1] + a * U[1] + b * V[1]];
export function local(x: number, z: number): V2 {
  const dx = x - C[0];
  const dz = z - C[1];
  return [dx * U[0] + dz * U[1], dx * V[0] + dz * V[1]];
}
/** Heading (degrees about +Y, as the props use: 0 faces +Z) that turns a model's +Z toward world direction (dx, dz). */
export const headingTo = (dx: number, dz: number) => (Math.atan2(dx, dz) * 180) / Math.PI;

/** OSM's outline of the garden (counterclockwise in x/z). */
export const OUTLINE: V2[] = [
  [629.4, -694.5],
  [852.6, -789.8],
  [816.7, -867.4],
  [601.8, -768.3],
];

/** The basin: outer edge of its coping, and the plaza of granite round it. */
export const BASIN_R = 11.4;
export const PLAZA_R = 18.8;

/** The two long pools (OSM), outer edge of their coping: a from/to and half width b. */
export const POOLS = [
  { a0: -61.4, a1: -26.9, half: 4.35 },
  { a0: 27.6, a1: 62.6, half: 4.35 },
];

export interface Path {
  pts: V2[];
  width: number;
  closed?: boolean;
  /** The promenade loop and the edge walk: lamps of the taller kind, benches along them. */
  main?: boolean;
}

const L = (pts: [number, number][]): V2[] => pts.map(([a, b]) => world(a, b));

/** The promenade loop round the fountain and the pools (OSM). */
const LOOP: V2[] = [
  [654.6, -768.0], [717.2, -796.9], [780.6, -828.5], [796.0, -835.0], [806.5, -837.6], [812.5, -836.8], [818.3, -833.8],
  [822.1, -828.5], [822.0, -814.6], [820.6, -811.3], [819.9, -809.9], [814.7, -804.4], [796.2, -794.7], [733.9, -763.6],
  [671.5, -735.4], [644.7, -723.2], [631.9, -723.8], [626.6, -727.7], [622.1, -734.5], [620.9, -741.8], [622.8, -749.0],
  [625.5, -753.2], [632.6, -757.9],
];

/** A curve through local points, Catmull-Rom, `n` steps between each pair. */
function smooth(pts: [number, number][], n: number): V2[] {
  const out: V2[] = [];
  for (let i = 0; i + 1 < pts.length; i++) {
    const p0 = pts[Math.max(i - 1, 0)];
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const p3 = pts[Math.min(i + 2, pts.length - 1)];
    for (let k = 0; k < n; k++) {
      const t = k / n;
      const t2 = t * t;
      const t3 = t2 * t;
      const f = (q0: number, q1: number, q2: number, q3: number) => 0.5 * (2 * q1 + (-q0 + q2) * t + (2 * q0 - 5 * q1 + 4 * q2 - q3) * t2 + (-q0 + 3 * q1 - 3 * q2 + q3) * t3);
      out.push(world(f(p0[0], p1[0], p2[0], p3[0]), f(p0[1], p1[1], p2[1], p3[1])));
    }
  }
  const last = pts[pts.length - 1];
  out.push(world(last[0], last[1]));
  return out;
}

/** The paths of the pools: along each side, from the plaza out to where they meet beyond its end, then on to the loop. */
const AXIAL_B = 8;
function poolPaths(side: -1 | 1): Path[] {
  const straight = side < 0 ? 90 : 79;
  const meet = side < 0 ? 103 : 93;
  const tip: [number, number] = side < 0 ? [-114.7, -1.1] : [106.3, -2.6];
  const paths: Path[] = [];
  for (const b of [-AXIAL_B, AXIAL_B]) {
    paths.push({
      pts: smooth([[side * 15, b], [side * straight, b], [side * (straight + (meet - straight) * 0.55), b * 0.62], [side * meet, 0]], 6),
      width: 3,
    });
  }
  paths.push({ pts: L([[side * meet, 0], tip]), width: 3 });
  return paths;
}

export const PATHS: Path[] = [
  { pts: LOOP, width: 4, closed: true, main: true },
  ...poolPaths(-1),
  ...poolPaths(1),
  // Across at the fountain, and past the pools' far ends.
  { pts: L([[0, -40], [0, -15]]), width: 3.2 },
  { pts: L([[0, 15], [0, 40]]), width: 3.2 },
  { pts: L([[-70, -41], [-70, 41]]), width: 3 },
  { pts: L([[68.5, -41], [68.5, 41]]), width: 3 },
  // Diagonals from the loop's ends out to the garden's corners (OSM).
  { pts: [[602.8, -770.8], [625.5, -753.2]], width: 2.6 },
  { pts: [[631.9, -723.8], [629.5, -696.6]], width: 2.6 },
  { pts: [[822.1, -828.5], [831.7, -831.2]], width: 2.6 },
  { pts: [[820.6, -811.3], [849.0, -792.9]], width: 2.6 },
  { pts: [[815.8, -865.6], [806.5, -837.6]], width: 2.6 },
];

/** The walk round the edge: its middle this far in from the outline, so it stays inside the garden. */
export const EDGE_WALK = { inset: 2.0, width: 3.6 };

/** Point-in-polygon (any winding). */
export function inside(x: number, z: number, ring: readonly V2[]): boolean {
  let r = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, zi] = ring[i];
    const [xj, zj] = ring[j];
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) r = !r;
  }
  return r;
}

/** Distance from (x, z) to a polyline. */
export function distToLine(x: number, z: number, pts: readonly V2[], closed = false): number {
  let best = Infinity;
  const n = pts.length;
  for (let i = 0; i < (closed ? n : n - 1); i++) {
    const [ax, az] = pts[i];
    const [bx, bz] = pts[(i + 1) % n];
    const ex = bx - ax;
    const ez = bz - az;
    const l2 = ex * ex + ez * ez;
    const t = l2 > 0 ? Math.min(Math.max(((x - ax) * ex + (z - az) * ez) / l2, 0), 1) : 0;
    best = Math.min(best, Math.hypot(x - ax - ex * t, z - az - ez * t));
  }
  return best;
}
