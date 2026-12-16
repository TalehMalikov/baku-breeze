/**
 * Old City infill. OSM maps only part of the houses inside the Icherisheher
 * walls, while the real quarter is built up almost solidly between its lanes.
 * This fills the unmapped gaps with low limestone houses: the free ground
 * inside the walls (away from lanes, mapped buildings, squares, gardens, the
 * walls and the landmarks) is split into irregular lots about 8 m across,
 * and each lot becomes a house of one to three storeys.
 *
 * Everything works on a fine raster in [x east, y north] meters, so the lots
 * follow the lanes exactly. Results are deterministic.
 */
import type { BuildingOut } from './buildings.ts';
import { signedArea, simplifyRing, type Pt } from './geometry.ts';

const CELL = 0.5; // meters per raster cell
const WALL_CLEAR = 5; // meters kept free inside the walls (the walk along them)
const ROAD_CLEAR = 0.5; // meters between a lane's edge and the houses
const OPEN_RADIUS = 1.5; // meters: free strips narrower than twice this stay open
const LOT = 8; // meters between lot seeds
const MIN_AREA = 24; // square meters
const MIN_THICKNESS = 1.6; // meters: area / perimeter * 2 for a lot to count
const SIMPLIFY = 0.6; // meters
const LEVEL_HEIGHT = 3.4; // meters
const ID_BASE = 3_000_000_000; // above any OSM way id

export interface InfillInput {
  oldCity: Pt[];
  buildings: BuildingOut[];
  roads: { width: number; pts: Pt[] }[];
  /** Squares, gardens and other ground to keep open. */
  open: Pt[][];
  /** Landmark grounds to keep clear (the palace enclosure, the Maiden Tower). */
  keepOut: { ring: Pt[]; margin: number }[];
}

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

export function infillOldCity(input: InfillInput): BuildingOut[] {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const [x, y] of input.oldCity) {
    minX = Math.min(minX, x);
    maxX = Math.max(maxX, x);
    minY = Math.min(minY, y);
    maxY = Math.max(maxY, y);
  }
  const x0 = minX - 2;
  const y0 = minY - 2;
  const w = Math.ceil((maxX - minX + 4) / CELL);
  const h = Math.ceil((maxY - minY + 4) / CELL);
  const cx = (i: number) => x0 + (i + 0.5) * CELL;
  const cy = (j: number) => y0 + (j + 0.5) * CELL;

  /** Marks (sets to `value`) cells whose centers are inside a ring. */
  const fillRing = (mask: Uint8Array, ring: Pt[], value: number) => {
    let r0 = Infinity;
    let r1 = -Infinity;
    for (const p of ring) {
      r0 = Math.min(r0, p[1]);
      r1 = Math.max(r1, p[1]);
    }
    const j0 = Math.max(0, Math.floor((r0 - y0) / CELL));
    const j1 = Math.min(h - 1, Math.ceil((r1 - y0) / CELL));
    const xs: number[] = [];
    for (let j = j0; j <= j1; j++) {
      const y = cy(j);
      xs.length = 0;
      for (let a = 0, b = ring.length - 1; a < ring.length; b = a++) {
        const [ax, ay] = ring[a];
        const [bx, by] = ring[b];
        if (ay > y === by > y) continue;
        xs.push(ax + ((y - ay) / (by - ay)) * (bx - ax));
      }
      xs.sort((p, q) => p - q);
      for (let k = 0; k + 1 < xs.length; k += 2) {
        const i0 = Math.max(0, Math.ceil((xs[k] - x0) / CELL - 0.5));
        const i1 = Math.min(w - 1, Math.floor((xs[k + 1] - x0) / CELL - 0.5));
        for (let i = i0; i <= i1; i++) mask[j * w + i] = value;
      }
    }
  };

  /** Marks cells within `r` of a segment. */
  const fillSegment = (mask: Uint8Array, a: Pt, b: Pt, r: number) => {
    const i0 = Math.max(0, Math.floor((Math.min(a[0], b[0]) - r - x0) / CELL));
    const i1 = Math.min(w - 1, Math.ceil((Math.max(a[0], b[0]) + r - x0) / CELL));
    const j0 = Math.max(0, Math.floor((Math.min(a[1], b[1]) - r - y0) / CELL));
    const j1 = Math.min(h - 1, Math.ceil((Math.max(a[1], b[1]) + r - y0) / CELL));
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const len2 = dx * dx + dy * dy || 1e-9;
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const px = cx(i) - a[0];
        const py = cy(j) - a[1];
        const t = Math.max(0, Math.min(1, (px * dx + py * dy) / len2));
        if (Math.hypot(px - t * dx, py - t * dy) <= r) mask[j * w + i] = 1;
      }
    }
  };

  const inside = new Uint8Array(w * h);
  fillRing(inside, input.oldCity, 1);
  const blocked = new Uint8Array(w * h);
  const n = input.oldCity.length;
  for (let k = 0; k < n; k++) fillSegment(blocked, input.oldCity[k], input.oldCity[(k + 1) % n], WALL_CLEAR);
  for (const road of input.roads) {
    for (let k = 1; k < road.pts.length; k++) fillSegment(blocked, road.pts[k - 1], road.pts[k], road.width / 2 + ROAD_CLEAR);
  }
  for (const ring of input.open) fillRing(blocked, ring, 1);
  for (const { ring, margin } of input.keepOut) {
    fillRing(blocked, ring, 1);
    for (let k = 0; k < ring.length; k++) fillSegment(blocked, ring[k], ring[(k + 1) % ring.length], margin);
  }
  // Mapped buildings, grown by a cell so infill never touches them.
  const built = new Uint8Array(w * h);
  for (const b of input.buildings) fillRing(built, b.poly[0], 1);
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) {
      if (!built[j * w + i]) continue;
      for (let dj = -1; dj <= 1; dj++) {
        for (let di = -1; di <= 1; di++) {
          const ii = i + di;
          const jj = j + dj;
          if (ii >= 0 && jj >= 0 && ii < w && jj < h) blocked[jj * w + ii] = 1;
        }
      }
    }
  }

  let free: Uint8Array = new Uint8Array(w * h);
  for (let k = 0; k < w * h; k++) free[k] = inside[k] && !blocked[k] ? 1 : 0;
  // Opening: drop strips too narrow for a house.
  const radius = Math.round(OPEN_RADIUS / CELL);
  free = boxFilter(boxFilter(free, w, h, radius, 'min'), w, h, radius, 'max');
  for (let k = 0; k < w * h; k++) if (!inside[k] || blocked[k]) free[k] = 0;

  // Lot seeds: one per LOT-sized block of the raster, jittered.
  const random = rng(20240611);
  const seeds: Pt[] = [];
  const step = Math.round(LOT / CELL);
  for (let bj = 0; bj < h; bj += step) {
    for (let bi = 0; bi < w; bi += step) {
      for (let tries = 0; tries < 6; tries++) {
        const i = Math.min(w - 1, bi + Math.floor(random() * step));
        const j = Math.min(h - 1, bj + Math.floor(random() * step));
        if (free[j * w + i]) {
          seeds.push([i, j]);
          break;
        }
      }
    }
  }
  // Nearest seed per free cell (seeds hashed into LOT-sized buckets).
  const bw = Math.ceil(w / step);
  const buckets = new Map<number, number[]>();
  seeds.forEach(([i, j], s) => {
    const key = Math.floor(j / step) * bw + Math.floor(i / step);
    const list = buckets.get(key);
    if (list) list.push(s);
    else buckets.set(key, [s]);
  });
  const label = new Int32Array(w * h).fill(-1);
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) {
      if (!free[j * w + i]) continue;
      const bi = Math.floor(i / step);
      const bj = Math.floor(j / step);
      let best = -1;
      let bestD = Infinity;
      for (let dj = -2; dj <= 2; dj++) {
        for (let di = -2; di <= 2; di++) {
          for (const s of buckets.get((bj + dj) * bw + bi + di) ?? []) {
            const d = (seeds[s][0] - i) ** 2 + (seeds[s][1] - j) ** 2;
            if (d < bestD) {
              bestD = d;
              best = s;
            }
          }
        }
      }
      label[j * w + i] = best;
    }
  }

  // Each connected piece of a seed's cell is a lot.
  const out: BuildingOut[] = [];
  const seen = new Uint8Array(w * h);
  const stack: number[] = [];
  for (let start = 0; start < w * h; start++) {
    if (label[start] < 0 || seen[start]) continue;
    const l = label[start];
    const cells: number[] = [];
    stack.push(start);
    seen[start] = 1;
    while (stack.length) {
      const k = stack.pop()!;
      cells.push(k);
      const i = k % w;
      for (const nb of [i > 0 ? k - 1 : -1, i < w - 1 ? k + 1 : -1, k - w, k + w]) {
        if (nb < 0 || nb >= w * h || seen[nb] || label[nb] !== l) continue;
        seen[nb] = 1;
        stack.push(nb);
      }
    }
    if (cells.length * CELL * CELL < MIN_AREA) continue;
    const ring = traceOutline(cells, label, l, w, h);
    if (!ring) continue;
    const world = simplifyRing(ring.map(([i, j]) => [x0 + i * CELL, y0 + j * CELL] as Pt), SIMPLIFY);
    if (world.length < 3) continue;
    const area = signedArea(world);
    let perimeter = 0;
    for (let k = 0; k < world.length; k++) {
      const a = world[k];
      const b = world[(k + 1) % world.length];
      perimeter += Math.hypot(b[0] - a[0], b[1] - a[1]);
    }
    if (area < MIN_AREA || (area / perimeter) * 2 < MIN_THICKNESS) continue;
    const r = random();
    const levels = r < 0.25 ? 1 : r < 0.82 ? 2 : 3;
    out.push({
      id: ID_BASE + out.length,
      kind: 'house',
      height: levels * LEVEL_HEIGHT + 0.4 + random() * 0.6,
      minHeight: 0,
      poly: [world],
      estimated: true,
      tags: { building: 'house', 'building:levels': String(levels) },
    });
  }
  return out;
}

/** Separable square min (erode) or max (dilate) filter on a 0/1 mask. */
function boxFilter(src: Uint8Array, w: number, h: number, r: number, pick: 'min' | 'max'): Uint8Array {
  const tmp = new Uint8Array(w * h);
  const out = new Uint8Array(w * h);
  const want = pick === 'min' ? 0 : 1;
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) {
      let v = 1 - want;
      for (let d = -r; d <= r && v !== want; d++) {
        const ii = Math.min(w - 1, Math.max(0, i + d));
        if (src[j * w + ii] === want) v = want;
      }
      tmp[j * w + i] = v;
    }
  }
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) {
      let v = 1 - want;
      for (let d = -r; d <= r && v !== want; d++) {
        const jj = Math.min(h - 1, Math.max(0, j + d));
        if (tmp[jj * w + i] === want) v = want;
      }
      out[j * w + i] = v;
    }
  }
  return out;
}

/**
 * The outer boundary of a set of cells, as grid corner points, counterclockwise
 * (x right, y up). Built from the cell edges that face out of the set, chained
 * with left turns preferred at pinch points; the largest loop is the outline.
 */
function traceOutline(cells: number[], label: Int32Array, l: number, w: number, h: number): Pt[] | null {
  const inSet = (i: number, j: number) => i >= 0 && j >= 0 && i < w && j < h && label[j * w + i] === l;
  const W = w + 1;
  const next = new Map<number, number[]>(); // start corner -> end corners
  const add = (ai: number, aj: number, bi: number, bj: number) => {
    const a = aj * W + ai;
    const list = next.get(a);
    if (list) list.push(bj * W + bi);
    else next.set(a, [bj * W + bi]);
  };
  for (const k of cells) {
    const i = k % w;
    const j = (k - i) / w;
    if (!inSet(i, j - 1)) add(i, j, i + 1, j);
    if (!inSet(i + 1, j)) add(i + 1, j, i + 1, j + 1);
    if (!inSet(i, j + 1)) add(i + 1, j + 1, i, j + 1);
    if (!inSet(i - 1, j)) add(i, j + 1, i, j);
  }
  let best: Pt[] | null = null;
  let bestArea = 0;
  for (const [startCorner] of next) {
    if (!next.get(startCorner)?.length) continue;
    const loop: Pt[] = [];
    let prev = -1;
    let cur = startCorner;
    for (let guard = 0; guard < 1e6; guard++) {
      const outs = next.get(cur);
      if (!outs || !outs.length) break;
      let pickIdx = 0;
      if (outs.length > 1 && prev >= 0) {
        // Prefer the left turn: the cross product of incoming and outgoing directions.
        const pi = prev % W;
        const pj = (prev - pi) / W;
        const ci = cur % W;
        const cj = (cur - ci) / W;
        let bestCross = -Infinity;
        outs.forEach((o, idx) => {
          const oi = o % W;
          const oj = (o - oi) / W;
          const cross = (ci - pi) * (oj - cj) - (cj - pj) * (oi - ci);
          if (cross > bestCross) {
            bestCross = cross;
            pickIdx = idx;
          }
        });
      }
      const nxt = outs.splice(pickIdx, 1)[0];
      const ci = cur % W;
      loop.push([ci, (cur - ci) / W]);
      prev = cur;
      cur = nxt;
      if (cur === startCorner) break;
    }
    if (loop.length < 4) continue;
    // Drop corners in the middle of straight runs.
    const pts = loop.filter((p, k) => {
      const a = loop[(k - 1 + loop.length) % loop.length];
      const b = loop[(k + 1) % loop.length];
      return (p[0] - a[0]) * (b[1] - p[1]) - (p[1] - a[1]) * (b[0] - p[0]) !== 0;
    });
    const area = signedArea(pts);
    if (area > bestArea) {
      bestArea = area;
      best = pts;
    }
  }
  return best;
}
