import type { JunctionLayout } from './junctions';
import type { Lane } from './network';
import type { Walkways } from './peoplePlaces';

/**
 * Where Baku's people cross the streets: at the zebras, at the crossings with
 * lights, and at the unmarked ones. The walkways already cross the carriageways
 * here and there (mapped crossings and sidewalks, and the links across side
 * streets); each such stretch near a crossing is laid onto its stripes, square
 * to the road from just before the kerb, and noted with the meters along its
 * lane where the road starts and ends, so walkers can wait at the kerb and
 * cross on the stripes (pedestrians.ts). Crossings no walkway reaches get a
 * short walk of their own between the pavements either side, which some of the
 * walkers passing by turn onto.
 *
 * Phones have no crossings laid out (crossroads.ts), so none of this runs there.
 */

/** What kind of crossing: walkers wait for a gap in the traffic, the cars give way, or the lights decide. */
export const UNMARKED = 0;
export const ZEBRA = 1;
export const SIGNAL = 2;

export interface Xing {
  kind: number;
  /** At the lights: the cluster's cycle offset and the phase of the road crossed (as trafficLights.ts draws its heads). */
  offset: number;
  phase: number;
  /** Meters before the walkers' line where the cars stop. */
  back: number;
}

/** A crossing on a lane: meters along it where the road starts and ends, and which crossing. */
export interface LaneCrossing {
  at: number;
  end: number;
  xing: number;
  /** Index among all lanes' crossings (for the queue at each kerb). */
  id: number;
  /** The way across the road along this lane, and the point on the kerb where it starts. */
  ux: number;
  uz: number;
  kx: number;
  kz: number;
}

/** Where a crossing walk of its own starts off a lane: meters along the lane, and the walk's lane. */
export interface Tap {
  s: number;
  lane: number;
}

/** Where a crossing walk of its own ends: on to this lane, this many meters along it. */
export interface Exit {
  lane: number;
  s: number;
}

export interface CrossingPlan {
  xings: Xing[];
  /** Per lane, its crossings in order along it (or null). */
  on: (LaneCrossing[] | null)[];
  /** Per lane, the crossing walks leaving it (or null). */
  taps: (Tap[] | null)[];
  /** Per lane, where a crossing walk of its own leads on to (or null). */
  exits: (Exit[] | null)[];
  /** How many lane crossings there are in all. */
  count: number;
}

const KERB_OFF = 0.25; // meters past the road's edge where the kerb line people stop behind runs
const APPROACH = 1.2; // meters square to the road before the kerb (and after the far one)
const MIN_SIN = 0.45; // a walkway crossing more obliquely than this isn't a crossing
const JOIN = 7; // meters from a kerb to the pavement a crossing walk of its own may join

/** A stretch of carriageway walkers cross: a line across it (middle, direction along the road, its right) and how far either side of the middle along the road a walkway may cross it. */
interface Road {
  mx: number;
  mz: number;
  dx: number;
  dz: number;
  nx: number;
  nz: number;
  half: number;
  reach: number;
  /** The stripes' half width along the road (0 where none are painted). */
  stripes: number;
  xing: number;
  /** A painted crossing that no walkway reaches gets a walk of its own. */
  paint: boolean;
}

interface Hit {
  road: number;
  /** Meters along the lane where it crosses the road's line, and how far along the road from the crossing's middle. */
  s: number;
  off: number;
}

/** Lane segments filed under 16 m cells. */
class SegGrid {
  private readonly cells = new Map<number, number[]>();
  constructor(lanes: readonly Lane[], count: number) {
    for (let li = 0; li < count; li++) {
      const p = lanes[li].pts;
      for (let i = 0; i + 3 < p.length; i += 2) {
        const x0 = Math.floor(Math.min(p[i], p[i + 2]) / 16);
        const x1 = Math.floor(Math.max(p[i], p[i + 2]) / 16);
        const z0 = Math.floor(Math.min(p[i + 1], p[i + 3]) / 16);
        const z1 = Math.floor(Math.max(p[i + 1], p[i + 3]) / 16);
        for (let ix = x0; ix <= x1; ix++) {
          for (let iz = z0; iz <= z1; iz++) {
            const k = (ix + 32768) * 65536 + (iz + 32768);
            const list = this.cells.get(k);
            if (list) list.push(li, i);
            else this.cells.set(k, [li, i]);
          }
        }
      }
    }
  }
  /** Lane and point index pairs of the segments in cells touching the box (with repeats). */
  query(x0: number, z0: number, x1: number, z1: number, out: number[]): number[] {
    out.length = 0;
    for (let ix = Math.floor(x0 / 16); ix <= Math.floor(x1 / 16); ix++) {
      for (let iz = Math.floor(z0 / 16); iz <= Math.floor(z1 / 16); iz++) {
        const list = this.cells.get((ix + 32768) * 65536 + (iz + 32768));
        if (list) for (const v of list) out.push(v);
      }
    }
    return out;
  }
}

function setPoints(lane: Lane, xs: number[]): void {
  const n = xs.length / 2;
  lane.pts = new Float32Array(xs);
  lane.cum = new Float32Array(n);
  for (let i = 1; i < n; i++) lane.cum[i] = lane.cum[i - 1] + Math.hypot(xs[i * 2] - xs[i * 2 - 2], xs[i * 2 + 1] - xs[i * 2 - 1]);
  lane.length = lane.cum[n - 1];
  const m = Math.floor(n / 2) * 2;
  lane.mx = xs[m];
  lane.mz = xs[m + 1];
}

/** The point `s` meters along a lane. */
function pointAt(lane: Lane, s: number): [number, number] {
  const { pts, cum } = lane;
  let i = 0;
  while (i < cum.length - 2 && cum[i + 1] < s) i++;
  const len = cum[i + 1] - cum[i] || 1;
  const t = Math.min(Math.max((s - cum[i]) / len, 0), 1);
  return [pts[i * 2] + (pts[i * 2 + 2] - pts[i * 2]) * t, pts[i * 2 + 1] + (pts[i * 2 + 3] - pts[i * 2 + 1]) * t];
}

/** Meters along a lane where its side of the road (signed meters right of the road's line, `lat`) first reaches `target`, searching from `s` toward `dir` (-1 back, 1 on); null past `limit` meters. */
function sAtLateral(lane: Lane, road: Road, from: number, dir: number, target: number, limit: number): number | null {
  const { pts, cum } = lane;
  const lat = (i: number) => (pts[i * 2] - road.mx) * road.nx + (pts[i * 2 + 1] - road.mz) * road.nz;
  const n = cum.length;
  let i = 0;
  while (i < n - 2 && cum[i + 1] < from) i++;
  // Walk point by point away from `from`; `want` is reached when the lateral goes past target.
  const past = (v: number) => (target < 0 ? v <= target : v >= target);
  let prevS = from;
  const [fx, fz] = pointAt(lane, from);
  let prevL = (fx - road.mx) * road.nx + (fz - road.mz) * road.nz;
  for (let k = dir > 0 ? i + 1 : i; k >= 0 && k < n; k += dir) {
    const sk = cum[k];
    const lk = lat(k);
    if (Math.abs(sk - from) > limit) return null;
    if (past(lk)) {
      const t = (target - prevL) / (lk - prevL || 1);
      return prevS + (sk - prevS) * Math.min(Math.max(t, 0), 1);
    }
    prevS = sk;
    prevL = lk;
  }
  return null;
}

/**
 * Lays the walkways' crossings of the carriageways near the junction layout's
 * crossings (and across the arms of junctions with lights) onto the stripes,
 * adds walks across the crossings no walkway reaches, and returns where on
 * each lane the walkers cross. Changes `ways` in place (new lanes added at the
 * end, with no walkers starting on them).
 */
export function planCrossings(ways: Walkways, layout: JunctionLayout, building: (x: number, z: number) => boolean): CrossingPlan | null {
  if (!layout.crossings.length) return null;
  const lanes = ways.lanes;
  const first = lanes.length;
  const xings: Xing[] = [];
  const roads: Road[] = [];

  // The crossings, painted or not.
  for (const c of layout.crossings) {
    const mx = c.x + c.nx * c.center;
    const mz = c.z + c.nz * c.center;
    let kind = UNMARKED;
    let phase = 0;
    let offset = 0;
    if (c.kind && c.cluster) {
      kind = SIGNAL;
      offset = c.cluster.offset;
      phase = c.midBlock ? 0 : Math.abs(c.dx * c.cluster.axisX + c.dz * c.cluster.axisZ) > Math.SQRT1_2 ? 0 : 1;
    } else if (c.kind) kind = ZEBRA;
    // The footpath as mapped may cross a few meters from where the zebra is painted (moved off a rounded corner).
    const moved = c.patch ? Math.abs((c.patch.x - mx) * c.dx + (c.patch.z - mz) * c.dz) : 0;
    xings.push({ kind, offset, phase, back: c.width + 1.2 });
    roads.push({
      mx, mz, dx: c.dx, dz: c.dz, nx: c.nx, nz: c.nz, half: c.half, reach: Math.max(c.width + 3, moved + 2.5),
      stripes: c.kind ? c.width : 0, xing: xings.length - 1, paint: c.kind > 0,
    });
  }
  // The arms of junctions with lights that have no crossing painted: the walkways across them follow the lights too.
  for (const node of layout.nodes) {
    const cluster = node.cluster;
    if (!cluster.signalled) continue;
    for (const arm of node.arms) {
      if (!arm.entry || arm.crossing || arm.length < 6) continue;
      const reach = Math.min(Math.max(arm.stop, arm.edge, arm.corner) + 3, 25, arm.length);
      const t = reach / 2;
      xings.push({ kind: SIGNAL, offset: cluster.offset, phase: Math.abs(arm.dx * cluster.axisX + arm.dz * cluster.axisZ) > Math.SQRT1_2 ? 0 : 1, back: 2.4 });
      roads.push({
        mx: node.x + arm.dx * t + arm.nx * arm.center, mz: node.z + arm.dz * t + arm.nz * arm.center, dx: arm.dx, dz: arm.dz, nx: arm.nx, nz: arm.nz,
        half: arm.half, reach: t, stripes: 0, xing: xings.length - 1, paint: false,
      });
    }
  }

  // Where each walkway crosses one of those roads.
  const grid = new SegGrid(lanes, first);
  const hits = new Map<number, Hit[]>();
  const ids: number[] = [];
  const used = new Uint8Array(roads.length);
  roads.forEach((r, ri) => {
    const e = r.reach + r.half + 2;
    grid.query(r.mx - e, r.mz - e, r.mx + e, r.mz + e, ids);
    for (let q = 0; q < ids.length; q += 2) {
      const li = ids[q];
      const i = ids[q + 1];
      const lane = lanes[li];
      const p = lane.pts;
      const la = (p[i] - r.mx) * r.nx + (p[i + 1] - r.mz) * r.nz;
      const lb = (p[i + 2] - r.mx) * r.nx + (p[i + 3] - r.mz) * r.nz;
      if (la * lb >= 0 || (la === 0 && lb === 0)) continue;
      const t = la / (la - lb);
      const qx = p[i] + (p[i + 2] - p[i]) * t;
      const qz = p[i + 1] + (p[i + 3] - p[i + 1]) * t;
      const off = (qx - r.mx) * r.dx + (qz - r.mz) * r.dz;
      if (Math.abs(off) > r.reach) continue;
      const len = lane.cum[i / 2 + 1] - lane.cum[i / 2];
      if (len < 1e-3 || Math.abs(lb - la) / len < MIN_SIN) continue;
      const s = lane.cum[i / 2] + len * t;
      let list = hits.get(li);
      if (!list) hits.set(li, (list = []));
      // The same crossing found twice (a segment in several cells), or another road crossed at the same spot: keep the nearer.
      const same = list.find((h) => Math.abs(h.s - s) < 1.5);
      if (same) {
        if (same.road === ri) continue;
        const better = roads[same.road].paint === r.paint ? Math.abs(off) < Math.abs(same.off) : r.paint;
        if (better) Object.assign(same, { road: ri, s, off });
        continue;
      }
      list.push({ road: ri, s, off });
    }
  });

  // Each crossing stretch laid onto the stripes, square to the road from just before the kerb.
  const on: (LaneCrossing[] | null)[] = [];
  let count = 0;
  for (const [li, list] of hits) {
    const lane = lanes[li];
    list.sort((a, b) => a.s - b.s);
    const out: number[] = [];
    const marks: { k0: number; k1: number; road: number; ux: number; uz: number; kx: number; kz: number }[] = [];
    let cursor = 0; // meters along the old lane copied so far
    const copy = (to: number) => {
      // The old points strictly between cursor and `to`, then the point at `to`.
      const { pts, cum } = lane;
      for (let i = 0; i < cum.length; i++) if (cum[i] > cursor + 1e-3 && cum[i] < to - 1e-3) out.push(pts[i * 2], pts[i * 2 + 1]);
      const [x, z] = pointAt(lane, to);
      out.push(x, z);
      cursor = to;
    };
    out.push(lane.pts[0], lane.pts[1]);
    for (const h of list) {
      const r = roads[h.road];
      // Which way the lane crosses: u is the way across along the lane.
      const [hx, hz] = pointAt(lane, Math.max(h.s - 0.5, 0));
      const side = (hx - r.mx) * r.nx + (hz - r.mz) * r.nz < 0 ? 1 : -1;
      const ux = r.nx * side;
      const uz = r.nz * side;
      const edge = r.half + KERB_OFF;
      const sIn = sAtLateral(lane, r, h.s, -1, -side * (edge + APPROACH), 25);
      const sOut = sAtLateral(lane, r, h.s, 1, side * (edge + APPROACH), 25);
      // A walkway that starts or ends on the road (or wanders along it) is left as it is.
      if (sIn === null || sOut === null || sIn < cursor + 0.05) continue;
      // On the stripes: where the walkway crossed, kept within them (where nothing is painted, where it crossed).
      const along = r.stripes ? Math.min(Math.max(h.off, -r.stripes * 0.45), r.stripes * 0.45) : h.off;
      const cx = r.mx + r.dx * along;
      const cz = r.mz + r.dz * along;
      copy(sIn);
      const k0 = out.length / 2 + 1;
      out.push(cx - ux * (edge + APPROACH), cz - uz * (edge + APPROACH));
      out.push(cx - ux * edge, cz - uz * edge);
      out.push(cx + ux * edge, cz + uz * edge);
      out.push(cx + ux * (edge + APPROACH), cz + uz * (edge + APPROACH));
      const [ox, oz] = pointAt(lane, sOut);
      out.push(ox, oz);
      cursor = sOut;
      marks.push({ k0, k1: k0 + 1, road: h.road, ux, uz, kx: cx - ux * edge, kz: cz - uz * edge });
      used[h.road] = 1;
    }
    if (!marks.length) continue;
    copy(lane.length);
    // Drop points that fall on top of one another (keeping the kerb points, which the marks index).
    const keepIdx = new Set<number>();
    for (const m of marks) keepIdx.add(m.k0).add(m.k1);
    const xs: number[] = [];
    const remap = new Map<number, number>();
    for (let i = 0; i < out.length / 2; i++) {
      const n = xs.length / 2;
      if (n && !keepIdx.has(i) && Math.hypot(out[i * 2] - xs[n * 2 - 2], out[i * 2 + 1] - xs[n * 2 - 1]) < 0.05) continue;
      remap.set(i, n);
      xs.push(out[i * 2], out[i * 2 + 1]);
    }
    setPoints(lane, xs);
    const entries: LaneCrossing[] = marks.map((m) => ({
      at: lane.cum[remap.get(m.k0)!], end: lane.cum[remap.get(m.k1)!], xing: roads[m.road].xing, id: count++, ux: m.ux, uz: m.uz, kx: m.kx, kz: m.kz,
    }));
    on[li] = entries;
  }

  // Painted crossings no walkway reaches: a walk of their own between the pavements either side, both ways.
  const taps: (Tap[] | null)[] = [];
  const exits: (Exit[] | null)[] = [];
  const addTap = (lane: number, s: number, walk: number) => (taps[lane] ??= []).push({ s, lane: walk });
  const extra: { spread: number }[] = [];
  roads.forEach((r, ri) => {
    if (!r.paint || used[ri]) return;
    const ends: { lane: number; s: number; x: number; z: number; kx: number; kz: number }[] = [];
    for (const side of [-1, 1]) {
      const edge = r.half + KERB_OFF;
      const kx = r.mx + r.nx * side * edge;
      const kz = r.mz + r.nz * side * edge;
      let best: { lane: number; s: number; x: number; z: number; d: number } | null = null;
      grid.query(kx - JOIN, kz - JOIN, kx + JOIN, kz + JOIN, ids);
      for (let q = 0; q < ids.length; q += 2) {
        const li = ids[q];
        const lane = lanes[li];
        // Not a lane just laid anew (the grid has its old points).
        if (lane.reverse < 0 || ways.day[li] <= 0 || on[li] || on[lane.reverse]) continue;
        const i = ids[q + 1];
        const p = lane.pts;
        const sx = p[i + 2] - p[i];
        const sz = p[i + 3] - p[i + 1];
        const l2 = sx * sx + sz * sz;
        if (l2 < 1e-6) continue;
        const t = Math.min(Math.max(((kx - p[i]) * sx + (kz - p[i + 1]) * sz) / l2, 0), 1);
        const x = p[i] + sx * t;
        const z = p[i + 1] + sz * t;
        const d = Math.hypot(x - kx, z - kz);
        // On this side of the road, on the pavement.
        if (d > JOIN || ((x - r.mx) * r.nx + (z - r.mz) * r.nz) * side < edge + 0.3) continue;
        if (best && best.d <= d) continue;
        best = { lane: li, s: lane.cum[i / 2] + Math.sqrt(l2) * t, x, z, d };
      }
      if (!best) return;
      // Not through a wall to get there.
      const n = Math.ceil(best.d / 0.8);
      for (let k = 1; k < n; k++) if (building(kx + ((best.x - kx) * k) / n, kz + ((best.z - kz) * k) / n)) return;
      ends.push({ lane: best.lane, s: best.s, x: best.x, z: best.z, kx, kz });
    }
    const spread = Math.min(r.stripes * 0.55, 1);
    for (const [a, b] of [
      [ends[0], ends[1]],
      [ends[1], ends[0]],
    ]) {
      const ux = (b.kx - a.kx) / (2 * (r.half + KERB_OFF));
      const uz = (b.kz - a.kz) / (2 * (r.half + KERB_OFF));
      const xs = [a.x, a.z];
      const before = [a.kx - ux * APPROACH, a.kz - uz * APPROACH];
      // The pavement point may already be about as far back as the approach.
      if (Math.hypot(before[0] - a.x, before[1] - a.z) > 0.3) xs.push(before[0], before[1]);
      const k0 = xs.length / 2;
      xs.push(a.kx, a.kz, b.kx, b.kz);
      const after = [b.kx + ux * APPROACH, b.kz + uz * APPROACH];
      if (Math.hypot(after[0] - b.x, after[1] - b.z) > 0.3) xs.push(after[0], after[1]);
      xs.push(b.x, b.z);
      const walk: Lane = { pts: new Float32Array(0), cum: new Float32Array(0), length: 0, from: -1, to: -1, next: [], reverse: -1, half: spread, shift: 0, cls: -1, oneway: false, mx: 0, mz: 0 };
      setPoints(walk, xs);
      const w = lanes.push(walk) - 1;
      extra.push({ spread });
      on[w] = [{ at: walk.cum[k0], end: walk.cum[k0 + 1], xing: r.xing, id: count++, ux, uz, kx: a.kx, kz: a.kz }];
      const la = lanes[a.lane];
      addTap(a.lane, a.s, w);
      addTap(la.reverse, la.length - a.s, w);
      const lb = lanes[b.lane];
      exits[w] = [
        { lane: b.lane, s: b.s },
        { lane: lb.reverse, s: lb.length - b.s },
      ];
    }
    used[ri] = 1;
  });
  for (const list of taps) list?.sort((a, b) => a.s - b.s);

  // The walks of their own: nobody starts on them.
  if (extra.length) {
    const grow = <T extends Float32Array | Uint8Array>(a: T, make: (n: number) => T): T => {
      const b = make(lanes.length);
      b.set(a);
      return b;
    };
    ways.day = grow(ways.day, (n) => new Float32Array(n));
    ways.night = grow(ways.night, (n) => new Float32Array(n));
    ways.spread = grow(ways.spread, (n) => new Float32Array(n));
    ways.keepRight = grow(ways.keepRight, (n) => new Uint8Array(n));
    ways.median = grow(ways.median, (n) => new Float32Array(n));
    extra.forEach((e, k) => (ways.spread[first + k] = e.spread));
  }
  on.length = taps.length = exits.length = lanes.length;
  for (let i = 0; i < lanes.length; i++) {
    on[i] ??= null;
    taps[i] ??= null;
    exits[i] ??= null;
  }
  return { xings, on, taps, exits, count };
}
