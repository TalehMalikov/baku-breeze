/**
 * Builds sea polygons from OSM coastline ways.
 *
 * OSM coastlines run with land on the left and water on the right. Inside a
 * rectangle, every coastline piece enters and leaves through the boundary, and
 * walking the boundary clockwise keeps the interior on the right. So a water
 * polygon is: follow a piece to its exit, walk the boundary clockwise to the
 * next entry, follow that piece, and repeat until back at the start.
 *
 * All coordinates here are [x east, y north] in meters.
 */
import { pointInRing, signedArea, type Pt } from './geometry.ts';

export interface Rect {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

/** A coastline point is a spike if the line runs out this far to it and straight back. */
const SPIKE = { leg: 100, angle: (5 * Math.PI) / 180 };

/**
 * Drops mapping slips from a coastline way: a single point dragged far off,
 * so the shore darts out to it and straight back (way 1528395467 had one 340 m
 * inland, which put the sea balustrade down the middle of the avenue).
 */
export function dropSpikes(way: Pt[]): Pt[] {
  return way.filter((b, i) => {
    if (i === 0 || i === way.length - 1) return true;
    const u = [way[i - 1][0] - b[0], way[i - 1][1] - b[1]];
    const v = [way[i + 1][0] - b[0], way[i + 1][1] - b[1]];
    const lu = Math.hypot(u[0], u[1]);
    const lv = Math.hypot(v[0], v[1]);
    if (Math.min(lu, lv) < SPIKE.leg) return true;
    const spike = (u[0] * v[0] + u[1] * v[1]) / (lu * lv) > Math.cos(SPIKE.angle);
    if (spike) console.log(`  coastline: dropped a stray point at ${b[0].toFixed(0)}, ${(-b[1]).toFixed(0)}`);
    return !spike;
  });
}

/** Splits a chain into the pieces that lie inside the rectangle, with exact boundary crossings. */
function clipChain(chain: Pt[], r: Rect): Pt[][] {
  const inside = (p: Pt) => p[0] >= r.minX && p[0] <= r.maxX && p[1] >= r.minY && p[1] <= r.maxY;
  const pieces: Pt[][] = [];
  let current: Pt[] | null = inside(chain[0]) ? [chain[0]] : null;

  for (let i = 1; i < chain.length; i++) {
    const a = chain[i - 1];
    const b = chain[i];
    // Liang-Barsky clip of segment a-b.
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    let t0 = 0;
    let t1 = 1;
    let visible = true;
    for (const [p, q] of [
      [-dx, a[0] - r.minX],
      [dx, r.maxX - a[0]],
      [-dy, a[1] - r.minY],
      [dy, r.maxY - a[1]],
    ] as const) {
      if (p === 0) {
        if (q < 0) visible = false;
      } else {
        const t = q / p;
        if (p < 0) t0 = Math.max(t0, t);
        else t1 = Math.min(t1, t);
      }
    }
    if (!visible || t0 > t1) {
      if (current) pieces.push(current);
      current = null;
      continue;
    }
    if (t0 > 0) {
      if (current) pieces.push(current);
      current = [[a[0] + dx * t0, a[1] + dy * t0]];
    }
    current ??= [a];
    if (t1 < 1) {
      current.push([a[0] + dx * t1, a[1] + dy * t1]);
      pieces.push(current);
      current = null;
    } else {
      current.push(b);
    }
  }
  if (current) pieces.push(current);
  return pieces.filter((p) => p.length >= 2);
}

/** Position along the rectangle boundary, clockwise from the top-left corner. */
function perimeterPos(p: Pt, r: Rect): number {
  const w = r.maxX - r.minX;
  const h = r.maxY - r.minY;
  const d = [Math.abs(p[1] - r.maxY), Math.abs(p[0] - r.maxX), Math.abs(p[1] - r.minY), Math.abs(p[0] - r.minX)];
  const edge = d.indexOf(Math.min(...d));
  if (edge === 0) return p[0] - r.minX;
  if (edge === 1) return w + (r.maxY - p[1]);
  if (edge === 2) return w + h + (r.maxX - p[0]);
  return 2 * w + h + (p[1] - r.minY);
}

/** Water polygons (outer ring clockwise, island holes counterclockwise) inside the rectangle. */
export function buildSea(chains: Pt[][], closedRings: Pt[][], r: Rect): Pt[][][] {
  return buildRegions(chains, closedRings, r);
}

/**
 * Land polygons inside the rectangle: the same walk with every coastline
 * reversed, so the land is on the right. Rings come out clockwise (lakes
 * enclosed by coastline, if any, are counterclockwise holes).
 */
export function buildLand(chains: Pt[][], closedRings: Pt[][], r: Rect): Pt[][][] {
  const rev = (c: Pt[]) => c.slice().reverse();
  return buildRegions(chains.map(rev), closedRings.map(rev), r);
}

/** Polygons of the region to the right of the chains (clockwise outer rings). */
function buildRegions(chains: Pt[][], closedRings: Pt[][], r: Rect): Pt[][][] {
  const w = r.maxX - r.minX;
  const h = r.maxY - r.minY;
  const perimeter = 2 * (w + h);
  const corners: [number, Pt][] = [
    [0, [r.minX, r.maxY]],
    [w, [r.maxX, r.maxY]],
    [w + h, [r.maxX, r.minY]],
    [2 * w + h, [r.minX, r.minY]],
  ];

  // Closed rings that cross the boundary are treated like open chains.
  const islands: Pt[][] = [];
  const pieces: Pt[][] = [];
  for (const ring of closedRings) {
    const crosses = ring.some((p) => p[0] < r.minX || p[0] > r.maxX || p[1] < r.minY || p[1] > r.maxY);
    if (!crosses) {
      islands.push(ring);
      continue;
    }
    pieces.push(...clipChain([...ring, ring[0]], r));
  }
  for (const chain of chains) pieces.push(...clipChain(chain, r));

  const entries = pieces.map((p) => perimeterPos(p[0], r));
  const exits = pieces.map((p) => perimeterPos(p[p.length - 1], r));
  const used = new Array<boolean>(pieces.length).fill(false);
  const polygons: Pt[][][] = [];

  for (let start = 0; start < pieces.length; start++) {
    if (used[start]) continue;
    const ring: Pt[] = [];
    let i = start;
    for (let guard = 0; guard <= pieces.length; guard++) {
      used[i] = true;
      ring.push(...pieces[i]);
      // Walk clockwise from this exit to the nearest entry.
      const from = exits[i];
      let next = -1;
      let best = Infinity;
      for (let j = 0; j < pieces.length; j++) {
        const d = (entries[j] - from + perimeter) % perimeter;
        if (d < best) {
          best = d;
          next = j;
        }
      }
      // Add the rectangle corners passed on the way, in walking order.
      const passed = corners
        .map(([t, c]) => [(t - from + perimeter) % perimeter, c] as [number, Pt])
        .filter(([d]) => d > 0 && d < best)
        .sort((a, b) => a[0] - b[0]);
      for (const [, c] of passed) ring.push([c[0], c[1]]);
      if (next === start) break;
      if (next < 0 || used[next]) break;
      i = next;
    }
    if (ring.length >= 3 && signedArea(ring) < 0) polygons.push([ring]); // clockwise = region on the right
  }

  if (pieces.length === 0) console.warn('  no coastline crosses the context box');

  // Rings inside the box: clockwise ones enclose the region on their own;
  // counterclockwise ones (islands, seen from the sea) are holes in it.
  for (const ring of islands) {
    if (signedArea(ring) < 0) polygons.push([ring]);
  }
  for (const ring of islands) {
    if (signedArea(ring) <= 0) continue;
    const owner = polygons.find((poly) => poly[0] !== ring && pointInRing(ring[0], poly[0]));
    owner?.push(ring);
  }
  return polygons;
}

/**
 * Pushes points that lie on the rectangle's boundary outward, so open water
 * reaches far past the data box and meets the haze instead of a hard edge.
 */
export function extendPastBoundary(polygons: Pt[][][], r: Rect, distance: number): void {
  const eps = 0.01;
  for (const poly of polygons) {
    for (const p of poly[0]) {
      if (Math.abs(p[0] - r.minX) < eps) p[0] -= distance;
      else if (Math.abs(p[0] - r.maxX) < eps) p[0] += distance;
      if (Math.abs(p[1] - r.minY) < eps) p[1] -= distance;
      else if (Math.abs(p[1] - r.maxY) < eps) p[1] += distance;
    }
  }
}
