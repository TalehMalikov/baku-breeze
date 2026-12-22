import type { CrescentData } from '../../data/crescentData';
import { offsetRing, ringArea, toV2, type V2 } from './meshBuilder';

/**
 * Where things stand on the Crescent plaza, between the mall's south front,
 * the cycleway and the fountain pool (photographs: the owner's, 2025, and
 * "Opening of Crescent Mall 01", 2024, on Commons). It is all paving: long
 * diagonal stripes of salmon and gray pavers, with raised planters in dark
 * concrete set along the stripes, round tree planters lining the cycleway,
 * wooden-topped benches in rows along the pool, gray stair towers (the car
 * park's exits) with turfed roofs, a café pavilion, banner poles and slim
 * lamps. OSM's zigzag footways are the ways people walk between the planters,
 * so the planters keep clear of them. Pure geometry, no three.js: the meshes
 * are built from this in crescentPlaza.ts.
 */

export type XZ = V2;

export interface BridgeSample {
  p: XZ;
  t: XZ;
  s: number;
}

export interface Bench {
  x: number;
  z: number;
  /** Degrees about +Y turning the bench's front (+Z) toward where its sitters look. */
  heading: number;
}

export interface PlazaLayout {
  /** The plaza's paving (counterclockwise): the mall's south front, the bridge's inner edge, the cycleway's west end. */
  ring: XZ[];
  /** The plaza's frame: along the mall's south front (west to east) and across it (toward the sea). */
  along: XZ;
  across: XZ;
  /** The stripes' direction (northeast to southwest). */
  stripe: XZ;
  /** The cycleway's centerline across the plaza (west to east, then south) and its width. */
  cycleway: XZ[];
  cycleWidth: number;
  /** Zebra crossings over the cycleway: meters along it. */
  crossings: number[];
  /** Raised planters (counterclockwise, corners rounded). */
  planters: XZ[][];
  /** Round tree planters lining the cycleway. */
  rounds: XZ[];
  benches: Bench[];
  /** Stair towers out of the car park: middle, and their long side's direction. */
  towers: { c: XZ; a: XZ }[];
  /** The café pavilion: middle and its long side's direction. */
  cafes: { c: XZ; a: XZ }[];
  /** Banner poles and lamps. */
  banners: XZ[];
  lamps: XZ[];
  bins: XZ[];
  bollards: XZ[];
  /** The pool's promenade: within this of the pool's coping the paving is light granite. */
  promenade: number;
}

export const CYCLE_WIDTH = 4.2;
const ROUND_R = 1.15; // the round planters' radius
const STRIPE_TURN = -0.7; // radians from the mall's front to the stripes (they run northeast to southwest)
const PROMENADE = 7.5;

/** Chaikin corner cutting on an open polyline (ends kept). */
export function smoothLine(line: XZ[], iterations: number): XZ[] {
  let pts = line;
  for (let k = 0; k < iterations; k++) {
    const out: XZ[] = [pts[0]];
    for (let i = 0; i + 1 < pts.length; i++) {
      const [a, b] = [pts[i], pts[i + 1]];
      out.push([a[0] * 0.75 + b[0] * 0.25, a[1] * 0.75 + b[1] * 0.25], [a[0] * 0.25 + b[0] * 0.75, a[1] * 0.25 + b[1] * 0.75]);
    }
    out.push(pts[pts.length - 1]);
    pts = out;
  }
  return pts;
}

/** Chaikin corner cutting on a closed ring. */
export function smoothRing(ring: XZ[], iterations: number): XZ[] {
  let pts = ring;
  for (let k = 0; k < iterations; k++) {
    const out: XZ[] = [];
    for (let i = 0; i < pts.length; i++) {
      const [a, b] = [pts[i], pts[(i + 1) % pts.length]];
      out.push([a[0] * 0.75 + b[0] * 0.25, a[1] * 0.75 + b[1] * 0.25], [a[0] * 0.25 + b[0] * 0.75, a[1] * 0.25 + b[1] * 0.75]);
    }
    pts = out;
  }
  return pts;
}

/** Evenly spaced samples along an open polyline: point, unit tangent (smoothed), distance along. */
export function resampleLine(line: XZ[], step: number): BridgeSample[] {
  const seg: number[] = [0];
  for (let i = 1; i < line.length; i++) seg.push(seg[i - 1] + Math.hypot(line[i][0] - line[i - 1][0], line[i][1] - line[i - 1][1]));
  const total = seg[seg.length - 1];
  const n = Math.max(2, Math.ceil(total / step));
  const out: BridgeSample[] = [];
  let k = 0;
  for (let i = 0; i <= n; i++) {
    const s = (total * i) / n;
    while (k < line.length - 2 && seg[k + 1] < s) k++;
    const f = (s - seg[k]) / Math.max(seg[k + 1] - seg[k], 1e-9);
    const [a, b] = [line[k], line[k + 1]];
    const l = Math.max(seg[k + 1] - seg[k], 1e-9);
    out.push({ p: [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f], t: [(b[0] - a[0]) / l, (b[1] - a[1]) / l], s });
  }
  return out.map((o, i) => {
    const a = out[Math.max(i - 1, 0)].p;
    const b = out[Math.min(i + 1, out.length - 1)].p;
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    return { ...o, t: [(b[0] - a[0]) / l, (b[1] - a[1]) / l] as XZ };
  });
}

export function inside(p: XZ, ring: XZ[]): boolean {
  let r = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, zi] = ring[i];
    const [xj, zj] = ring[j];
    if (zi > p[1] !== zj > p[1] && p[0] < ((xj - xi) * (p[1] - zi)) / (zj - zi) + xi) r = !r;
  }
  return r;
}

function segDist(p: XZ, a: XZ, b: XZ): number {
  const qx = b[0] - a[0];
  const qz = b[1] - a[1];
  const l2 = qx * qx + qz * qz;
  const t = l2 > 0 ? Math.min(Math.max(((p[0] - a[0]) * qx + (p[1] - a[1]) * qz) / l2, 0), 1) : 0;
  return Math.hypot(p[0] - a[0] - qx * t, p[1] - a[1] - qz * t);
}

/** Distance from a point to an open polyline. */
export function lineDist(p: XZ, line: XZ[]): number {
  let d = Infinity;
  for (let i = 0; i + 1 < line.length; i++) d = Math.min(d, segDist(p, line[i], line[i + 1]));
  return d;
}

/** Distance from a point to a closed ring's outline. */
export function ringDist(p: XZ, ring: XZ[]): number {
  let d = Infinity;
  for (let i = 0; i < ring.length; i++) d = Math.min(d, segDist(p, ring[i], ring[(i + 1) % ring.length]));
  return d;
}

/**
 * A polyline or ring with its bounding box and its segments filed by cell, for asking many times
 * whether a point is within some distance of it or inside it: the same answers as
 * `lineDist`/`ringDist(p, ...) < d` and `inside`, found sooner (only the segments in the cells
 * round the point are looked at, and the search stops at the first close one).
 */
interface Outline {
  pts: XZ[];
  closed: boolean;
  x0: number;
  z0: number;
  x1: number;
  z1: number;
  /** Segment indices (segment i runs from point i to the next) by cell. */
  cells: Map<number, number[]>;
  /** Segment indices by row of cells (the rows each one spans in z). */
  rows: Map<number, number[]>;
}

/** Cell size of an outline's index (meters). */
const CELL = 8;
const cellKey = (i: number, k: number): number => i * 100003 + k;

function outline(pts: XZ[], closed: boolean): Outline {
  let [x0, z0, x1, z1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [x, z] of pts) {
    x0 = Math.min(x0, x);
    z0 = Math.min(z0, z);
    x1 = Math.max(x1, x);
    z1 = Math.max(z1, z);
  }
  const cells = new Map<number, number[]>();
  const rows = new Map<number, number[]>();
  const file = (map: Map<number, number[]>, key: number, seg: number): void => {
    const list = map.get(key);
    if (list) list.push(seg);
    else map.set(key, [seg]);
  };
  const n = pts.length;
  // Segment s runs from point s to the next (a ring's last one back to the first point).
  for (let s = 0; s < (closed ? n : n - 1); s++) {
    const [a, b] = [pts[s], pts[(s + 1) % n]];
    const [i0, i1] = [Math.floor(Math.min(a[0], b[0]) / CELL), Math.floor(Math.max(a[0], b[0]) / CELL)];
    const [k0, k1] = [Math.floor(Math.min(a[1], b[1]) / CELL), Math.floor(Math.max(a[1], b[1]) / CELL)];
    for (let k = k0; k <= k1; k++) {
      file(rows, k, s);
      for (let i = i0; i <= i1; i++) file(cells, cellKey(i, k), s);
    }
  }
  return { pts, closed, x0, z0, x1, z1, cells, rows };
}

/** Slack for rounding in the box tests (meters): far below anything that matters, far above float error. */
const BOX_SLACK = 1e-3;

/** Whether `p` is closer than `d` to the outline (exactly `lineDist(p, pts) < d`, or `ringDist` for a ring). */
function near(p: XZ, o: Outline, d: number): boolean {
  const m = d + BOX_SLACK;
  if (p[0] < o.x0 - m || p[0] > o.x1 + m || p[1] < o.z0 - m || p[1] > o.z1 + m) return false;
  // A segment within `d` has its closest point within `d` of p, in one of the cells it is filed under.
  const { pts } = o;
  const n = pts.length;
  const [i0, i1] = [Math.floor((p[0] - m) / CELL), Math.floor((p[0] + m) / CELL)];
  const [k0, k1] = [Math.floor((p[1] - m) / CELL), Math.floor((p[1] + m) / CELL)];
  for (let k = k0; k <= k1; k++) {
    for (let i = i0; i <= i1; i++) {
      const segs = o.cells.get(cellKey(i, k));
      if (segs) for (const s of segs) if (segDist(p, pts[s], pts[(s + 1) % n]) < d) return true;
    }
  }
  return false;
}

/** Exactly `inside(p, pts)`: only edges spanning the point's z can cross the line through it. */
function insideOutline(p: XZ, o: Outline): boolean {
  if (p[0] < o.x0 - BOX_SLACK || p[0] > o.x1 + BOX_SLACK || p[1] < o.z0 - BOX_SLACK || p[1] > o.z1 + BOX_SLACK) return false;
  const segs = o.rows.get(Math.floor(p[1] / CELL));
  if (!segs) return false;
  const ring = o.pts;
  const n = ring.length;
  let r = false;
  for (const s of segs) {
    // Edge s joins point s and the next (inside() pairs each point with the one before: the same edges).
    const [xi, zi] = ring[(s + 1) % n];
    const [xj, zj] = ring[s];
    if (zi > p[1] !== zj > p[1] && p[0] < ((xj - xi) * (p[1] - zi)) / (zj - zi) + xi) r = !r;
  }
  return r;
}

/** The point at distance `s` along a polyline, with its unit direction. */
export function pointAt(line: XZ[], s: number): { p: XZ; t: XZ } {
  let acc = 0;
  for (let i = 0; i + 1 < line.length; i++) {
    const [a, b] = [line[i], line[i + 1]];
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (acc + l >= s || i + 2 === line.length) {
      const f = Math.min(Math.max((s - acc) / Math.max(l, 1e-9), 0), 1);
      return { p: [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f], t: [(b[0] - a[0]) / Math.max(l, 1e-9), (b[1] - a[1]) / Math.max(l, 1e-9)] };
    }
    acc += l;
  }
  return { p: line[0], t: [1, 0] };
}

export function lineLength(line: XZ[]): number {
  let l = 0;
  for (let i = 0; i + 1 < line.length; i++) l += Math.hypot(line[i + 1][0] - line[i][0], line[i + 1][1] - line[i][1]);
  return l;
}

const ccw = (ring: XZ[]): XZ[] => (ringArea(ring) < 0 ? ring.slice().reverse() : ring);

/** A small deterministic random sequence. */
function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * The plaza's layout. `bridge` is the hotel drive's centerline (resampled)
 * and `half` its deck's half-width: the plaza ends at its inner edge.
 */
export function plazaLayout(site: CrescentData, bridge: BridgeSample[], half: number): PlazaLayout {
  const mall = ccw(toV2(site.mall.ring));
  const pool = ccw(toV2(site.pool));
  const paths = site.bedEdges.map(toV2);

  // The mall's south front: from its southwest corner east to its southeast corner (the longest run facing the sea).
  let iw = 0;
  let ie = 0;
  {
    // Southwest corner: smallest x + z... take the corner nearest the bridge's far end; southeast: nearest its start.
    const far = bridge[bridge.length - 1].p;
    const near = bridge[0].p;
    let dw = Infinity;
    let de = Infinity;
    mall.forEach((p, i) => {
      const a = Math.hypot(p[0] - far[0], p[1] - far[1]) - p[1] * 0.3;
      const b = Math.hypot(p[0] - near[0], p[1] - near[1]);
      if (a < dw) [dw, iw] = [a, i];
      if (b < de) [de, ie] = [b, i];
    });
  }
  // Walk the ring from the southeast corner to the southwest corner the way that passes south of the mall.
  const frontA: XZ[] = [];
  for (let i = ie; ; i = (i + 1) % mall.length) {
    frontA.push(mall[i]);
    if (i === iw) break;
  }
  const frontB: XZ[] = [];
  for (let i = ie; ; i = (i - 1 + mall.length) % mall.length) {
    frontB.push(mall[i]);
    if (i === iw) break;
  }
  const meanZ = (l: XZ[]) => l.reduce((s, p) => s + p[1], 0) / l.length;
  const front = (meanZ(frontA) > meanZ(frontB) ? frontA : frontB).slice().reverse(); // west to east
  const [w0, e0] = [front[0], front[front.length - 1]];
  const fl = Math.hypot(e0[0] - w0[0], e0[1] - w0[1]);
  const along: XZ = [(e0[0] - w0[0]) / fl, (e0[1] - w0[1]) / fl];
  const across: XZ = [-along[1], along[0]]; // toward the sea (+z, south)
  const stripe: XZ = [along[0] * Math.cos(STRIPE_TURN) - along[1] * Math.sin(STRIPE_TURN), along[0] * Math.sin(STRIPE_TURN) + along[1] * Math.cos(STRIPE_TURN)];

  // The bridge's inner edge (the side toward the pool) from where it leaves the street to where it lands on the podium.
  let turn = 0;
  for (let i = 1; i < bridge.length; i++) turn += bridge[i - 1].t[0] * bridge[i].t[1] - bridge[i - 1].t[1] * bridge[i].t[0];
  const inSide = turn > 0 ? 1 : -1; // +1: the inner edge is at across(o, +d)
  const edgeAt = (o: BridgeSample, d: number): XZ => [o.p[0] - o.t[1] * d * inSide, o.p[1] + o.t[0] * d * inSide];
  const inner: XZ[] = [];
  for (const o of bridge) {
    if (o.s < 10) continue;
    const q = edgeAt(o, half + 0.4);
    // Stop once the drive turns away south to the podium (past the pool's west end).
    if (q[0] < Math.min(...pool.map((p) => p[0])) - 6) break;
    inner.push(q);
  }

  // The cycleway, cut to the plaza: from where it comes onto the paving in the west to the bridge in the east.
  const cycleAll = site.cycleway ? toV2(site.cycleway) : [];
  const ring: XZ[] = [...front.slice().reverse()]; // east to west along the mall (clockwise start)
  // West end: down the mall's west corner to the cycleway, then along to the pool's west end and the bridge.
  const poolW = pool.reduce((m, p) => (p[0] < m[0] ? p : m), pool[0]);
  ring.push([w0[0] - 1.5, w0[1] + 2], [w0[0] - 2.5, w0[1] + 40], [poolW[0] - 14, poolW[1] + 8]);
  ring.push(...inner.slice().reverse());
  ring.push([e0[0] + 6, e0[1] + 6]);
  const plaza = ccw(ring);

  const cycleway: XZ[] = [];
  {
    let started = false;
    for (let i = 0; i < cycleAll.length; i++) {
      const p = cycleAll[i];
      const isIn = inside(p, plaza);
      if (isIn) started = true;
      if (started) cycleway.push(p);
      if (started && !isIn) break;
    }
    // Keep one point before the plaza so the asphalt runs on under the paving's edge.
    const first = cycleAll.indexOf(cycleway[0]);
    if (first > 0) cycleway.unshift(cycleAll[first - 1]);
  }
  const cycle = smoothLine(cycleway, 2);
  const cycleLen = lineLength(cycle);

  // Zebra crossings: where the stair towers' and the café's paths cross, and at OSM's crossing in the east.
  const crossings: number[] = [];
  for (const f of [0.17, 0.43, 0.66, 0.9]) crossings.push(cycleLen * f);

  const r = rng(20261220);
  const towers: { c: XZ; a: XZ }[] = [];
  const cafes: { c: XZ; a: XZ }[] = [];
  // The stair towers stand at the pool's north edge (two) and in the east by the drive; the café near the mall's west end.
  {
    const xs = pool.map((p) => p[0]);
    const [x0, x1] = [Math.min(...xs), Math.max(...xs)];
    for (const f of [0.3, 0.72]) {
      const x = x0 + (x1 - x0) * f;
      // The pool's north edge at x, then 6 m north of it.
      let zn = Infinity;
      for (let i = 0; i < pool.length; i++) {
        const [a, b] = [pool[i], pool[(i + 1) % pool.length]];
        if ((a[0] - x) * (b[0] - x) > 0 || a[0] === b[0]) continue;
        zn = Math.min(zn, a[1] + ((b[1] - a[1]) * (x - a[0])) / (b[0] - a[0]));
      }
      towers.push({ c: [x, zn - 5.5], a: along });
    }
    const e = pointAt(cycle, cycleLen * 0.97);
    towers.push({ c: [e.p[0] - e.t[1] * 9 - e.t[0] * 2, e.p[1] + e.t[0] * 9 - e.t[1] * 2], a: e.t });
    const w = pointAt(cycle, cycleLen * 0.12);
    cafes.push({ c: [w.p[0] + w.t[1] * 11.5, w.p[1] - w.t[0] * 11.5], a: w.t });
  }
  const box = (c: XZ, a: XZ, hl: number, hw: number): XZ[] => {
    const n: XZ = [-a[1], a[0]];
    return [
      [c[0] - a[0] * hl - n[0] * hw, c[1] - a[1] * hl - n[1] * hw],
      [c[0] + a[0] * hl - n[0] * hw, c[1] + a[1] * hl - n[1] * hw],
      [c[0] + a[0] * hl + n[0] * hw, c[1] + a[1] * hl + n[1] * hw],
      [c[0] - a[0] * hl + n[0] * hw, c[1] - a[1] * hl + n[1] * hw],
    ];
  };
  const solids: XZ[][] = [...towers.map((t) => box(t.c, t.a, 2.7, 1.9)), ...cafes.map((c) => box(c.c, c.a, 9, 5))];
  const crossPts = crossings.map((s) => pointAt(cycle, s).p);

  // Free ground for planters: on the paving, off the walking lines, the cycleway, the pool's promenade and the buildings.
  const plazaO = outline(plaza, true);
  const frontO = outline(front, false);
  const pathsO = paths.map((l) => outline(l, false));
  const cycleO = outline(cycle, false);
  const poolO = outline(pool, true);
  const solidsO = solids.map((s) => outline(s, true));
  const free = (p: XZ, margin: number): boolean => {
    if (!insideOutline(p, plazaO) || near(p, plazaO, 2.5 + margin)) return false;
    if (near(p, frontO, 7 + margin)) return false;
    if (pathsO.some((l) => near(p, l, 2.6 + margin))) return false;
    if (near(p, cycleO, CYCLE_WIDTH / 2 + 2 * ROUND_R + 1.6 + margin)) return false;
    if (insideOutline(p, poolO) || near(p, poolO, PROMENADE + 2.5 + margin)) return false;
    if (solidsO.some((s) => insideOutline(p, s) || near(p, s, 3 + margin))) return false;
    if (crossPts.some((c) => Math.hypot(p[0] - c[0], p[1] - c[1]) < 7 + margin)) return false;
    return true;
  };

  // Raised planters: parallelograms with two sides along the mall and two along the stripes, rounded,
  // placed greedily from the biggest that fits.
  const planters: XZ[][] = [];
  const placed: XZ[][] = [];
  const placedO: Outline[] = [];
  const shapeAt = (c: XZ, hl: number, hs: number): XZ[] => [
    [c[0] - along[0] * hl - stripe[0] * hs, c[1] - along[1] * hl - stripe[1] * hs],
    [c[0] + along[0] * hl - stripe[0] * hs, c[1] + along[1] * hl - stripe[1] * hs],
    [c[0] + along[0] * hl + stripe[0] * hs, c[1] + along[1] * hl + stripe[1] * hs],
    [c[0] - along[0] * hl + stripe[0] * hs, c[1] - along[1] * hl + stripe[1] * hs],
  ];
  const fits = (q: XZ[]): boolean => {
    for (let i = 0; i < 4; i++) {
      const [a, b] = [q[i], q[(i + 1) % 4]];
      const n = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 1.2);
      for (let k = 0; k <= n; k++) {
        const p: XZ = [a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n];
        if (!free(p, 0)) return false;
        if (placedO.some((o) => insideOutline(p, o) || near(p, o, 3.2))) return false;
      }
    }
    return true;
  };
  {
    const xs = plaza.map((p) => p[0] * along[0] + p[1] * along[1]);
    const vs = plaza.map((p) => p[0] * across[0] + p[1] * across[1]);
    const [u0, u1, v0, v1] = [Math.min(...xs), Math.max(...xs), Math.min(...vs), Math.max(...vs)];
    const sizes: [number, number][] = [[10, 8], [8.5, 7], [7, 6], [5.5, 5]];
    for (const [hl, hs] of sizes) {
      for (let v = v0; v <= v1; v += 1.5) {
        for (let u = u0; u <= u1; u += 1.5) {
          const c: XZ = [along[0] * u + across[0] * v, along[1] * u + across[1] * v];
          if (!free(c, 0)) continue;
          const q = shapeAt(c, hl * (0.9 + 0.2 * r()), hs * (0.9 + 0.2 * r()));
          if (!fits(q)) continue;
          placed.push(q);
          placedO.push(outline(q, true));
        }
      }
    }
  }
  for (const q of placed) planters.push(ccw(smoothRing(roundCorners(q, 1.6), 1)));

  // Round tree planters along both sides of the cycleway, every 7.5 m, clear of the crossings and paths.
  const rounds: XZ[] = [];
  for (const side of [1, -1]) {
    for (let s = 6; s < cycleLen - 4; s += 7.5) {
      const o = pointAt(cycle, s);
      const d = CYCLE_WIDTH / 2 + 0.9 + ROUND_R;
      const p: XZ = [o.p[0] - o.t[1] * d * side, o.p[1] + o.t[0] * d * side];
      if (!inside(p, plaza) || ringDist(p, plaza) < 2) continue;
      if (crossings.some((c) => Math.abs(c - s) < 4.5)) continue;
      if (paths.some((l) => lineDist(p, l) < 2.2)) continue;
      if (ringDist(p, pool) < 3 || inside(p, pool)) continue;
      if (solids.some((q) => inside(p, q) || ringDist(p, q) < 2.5)) continue;
      if (planters.some((q) => inside(p, q) || ringDist(p, q) < 2)) continue;
      rounds.push(p);
    }
  }

  // Benches: rows along the pool's north promenade, set back from its railing, facing the water.
  const benches: Bench[] = [];
  {
    const n = pool.length;
    const per: number[] = [0];
    for (let i = 0; i < n; i++) per.push(per[i] + Math.hypot(pool[(i + 1) % n][0] - pool[i][0], pool[(i + 1) % n][1] - pool[i][1]));
    for (let s = 3; s < per[n]; s += 6.5) {
      let i = 0;
      while (i < n - 1 && per[i + 1] < s) i++;
      const [a, b] = [pool[i], pool[(i + 1) % n]];
      const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
      const f = (s - per[i]) / l;
      const out: XZ = [(b[1] - a[1]) / l, -(b[0] - a[0]) / l]; // outward (ccw ring)
      if (out[1] > -0.25) continue; // only the north side faces the plaza
      const p: XZ = [a[0] + (b[0] - a[0]) * f + out[0] * 4.2, a[1] + (b[1] - a[1]) * f + out[1] * 4.2];
      if (solids.some((q) => inside(p, q) || ringDist(p, q) < 2.5)) continue;
      if (paths.some((lp) => lineDist(p, lp) < 1.6)) continue;
      if (!inside(p, plaza)) continue;
      // Facing the water (the bench's +Z toward the pool).
      benches.push({ x: p[0], z: p[1], heading: (Math.atan2(-out[0], -out[1]) * 180) / Math.PI });
    }
    // And a few along the planters' long sides, facing the paths.
    for (const q of planters) {
      if (r() < 0.45) continue;
      const c = q.reduce((m, p) => [m[0] + p[0] / q.length, m[1] + p[1] / q.length] as XZ, [0, 0] as XZ);
      for (const sgn of [1, -1]) {
        let best: XZ | null = null;
        for (let d = 2; d < 14; d += 0.5) {
          const p: XZ = [c[0] + along[0] * d * sgn, c[1] + along[1] * d * sgn];
          if (!inside(p, q)) {
            best = [p[0] + along[0] * 1.1 * sgn, p[1] + along[1] * 1.1 * sgn];
            break;
          }
        }
        if (!best || !free(best, -2) || r() < 0.4) continue;
        const h = (Math.atan2(along[0] * sgn, along[1] * sgn) * 180) / Math.PI;
        benches.push({ x: best[0], z: best[1], heading: h });
      }
    }
  }

  // Banner poles in pairs at the crossings; lamps along both sides of the cycleway and round the promenade.
  const banners: XZ[] = [];
  for (const s of crossings) {
    const o = pointAt(cycle, s);
    for (const side of [1, -1]) {
      const d = CYCLE_WIDTH / 2 + 1.4;
      banners.push([o.p[0] - o.t[1] * d * side + o.t[0] * 3.2, o.p[1] + o.t[0] * d * side + o.t[1] * 3.2]);
    }
  }
  const lamps: XZ[] = [];
  for (let s = 10; s < cycleLen - 4; s += 21) {
    const o = pointAt(cycle, s);
    for (const side of [1, -1]) {
      const d = CYCLE_WIDTH / 2 + 0.7;
      const p: XZ = [o.p[0] - o.t[1] * d * side, o.p[1] + o.t[0] * d * side];
      if (rounds.some((q) => Math.hypot(q[0] - p[0], q[1] - p[1]) < 1.8) || !inside(p, plaza)) continue;
      lamps.push(p);
    }
  }
  {
    const outer = offsetRing(pool, PROMENADE - 0.6);
    let acc = 0;
    for (let i = 0; i < outer.length; i++) {
      const [a, b] = [outer[i], outer[(i + 1) % outer.length]];
      const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
      for (let s = (18 - acc) % 18; s < l; s += 18) {
        const p: XZ = [a[0] + ((b[0] - a[0]) * s) / l, a[1] + ((b[1] - a[1]) * s) / l];
        if (inside(p, plaza) && ringDist(p, plaza) > 1.5 && !solids.some((q) => ringDist(p, q) < 2)) lamps.push(p);
      }
      acc = (acc + l) % 18;
    }
  }
  // Lamps in the open paving between the mall and the cycleway, on a loose grid along the stripes.
  for (let u = 0; u < fl; u += 19) {
    for (const v of [9.5, 22]) {
      const p: XZ = [w0[0] + along[0] * u + across[0] * v, w0[1] + along[1] * u + across[1] * v];
      if (!inside(p, plaza) || planters.some((q) => inside(p, q) || ringDist(p, q) < 1.2)) continue;
      if (lineDist(p, cycle) < CYCLE_WIDTH / 2 + 1.5 || solids.some((q) => inside(p, q) || ringDist(p, q) < 2)) continue;
      lamps.push(p);
    }
  }

  // Bins by the benches, every third; bollards along the cycleway's edges between the round planters.
  const bins: XZ[] = [];
  benches.forEach((b, i) => {
    if (i % 3 !== 1) return;
    const h = (b.heading * Math.PI) / 180;
    bins.push([b.x + Math.cos(h) * 1.4, b.z - Math.sin(h) * 1.4]);
  });
  const bollards: XZ[] = [];
  for (const side of [1, -1]) {
    for (let s = 3; s < cycleLen - 3; s += 3.2) {
      const o = pointAt(cycle, s);
      const d = CYCLE_WIDTH / 2 + 0.45;
      const p: XZ = [o.p[0] - o.t[1] * d * side, o.p[1] + o.t[0] * d * side];
      if (!inside(p, plaza) || crossings.some((c) => Math.abs(c - s) < 2.6)) continue;
      if (rounds.some((q) => Math.hypot(q[0] - p[0], q[1] - p[1]) < ROUND_R + 1.2)) continue;
      if (lamps.some((q) => Math.hypot(q[0] - p[0], q[1] - p[1]) < 1.2) || banners.some((q) => Math.hypot(q[0] - p[0], q[1] - p[1]) < 1.2)) continue;
      bollards.push(p);
    }
  }

  return { ring: plaza, along, across, stripe, cycleway: cycle, cycleWidth: CYCLE_WIDTH, crossings, planters, rounds, benches, towers, cafes, banners, lamps, bins, bollards, promenade: PROMENADE };
}

/** Cuts each corner of a polygon back by `r` meters (two points per corner), for rounding with Chaikin. */
function roundCorners(q: XZ[], r: number): XZ[] {
  const out: XZ[] = [];
  for (let i = 0; i < q.length; i++) {
    const [p, a, b] = [q[i], q[(i - 1 + q.length) % q.length], q[(i + 1) % q.length]];
    const la = Math.hypot(a[0] - p[0], a[1] - p[1]);
    const lb = Math.hypot(b[0] - p[0], b[1] - p[1]);
    const ka = Math.min(r, la * 0.45) / la;
    const kb = Math.min(r, lb * 0.45) / lb;
    out.push([p[0] + (a[0] - p[0]) * ka, p[1] + (a[1] - p[1]) * ka], [p[0] + (b[0] - p[0]) * kb, p[1] + (b[1] - p[1]) * kb]);
  }
  return out;
}

export const ROUND_PLANTER_R = ROUND_R;
