import { AREA_KINDS, type CityData } from '../../data/cityData';
import { QUALITY } from '../../render/quality';

/**
 * Tarqovu: the pedestrian stretch of Nizami Street (Torgovaya), Baku's main
 * shopping street, from the little square by Rəsul Rza Street east to Rəşid
 * Behbudov Street. Səməd Vurğun Street and Bülbül Avenue cross it (people go
 * under them), which splits it into three straight runs; the last one bends a
 * few degrees north. Each run's center line comes from OSM's way (extended to
 * the curbs of the streets that cross it). How wide the street is, facade to
 * facade, is measured from the building outlines when the city is built.
 */

/** Center lines of the three runs (world x, z), west to east. */
export const RUNS: readonly (readonly [number, number])[][] = [
  // From the square at Rəsul Rza Street to Səməd Vurğun Street: OSM's way is straight within half a meter.
  [
    [53, -686.1],
    [380, -798.7],
  ],
  // Between Səməd Vurğun Street and Bülbül Avenue, a garden along its north side.
  [
    [424, -811.9],
    [541, -852.3],
  ],
  // From Bülbül Avenue to Rəşid Behbudov Street, past the Young Spectators' Theatre.
  [
    [568, -867.0],
    [728.9, -935.4],
    [776, -955.4],
  ],
];

/** The small square at the west end, round the fountain where Rəsul Rza Street crosses (OSM's area). */
export const WEST_SQUARE: readonly number[] = [
  58.3, -711.5, 55.1, -700.0, 56.5, -687.9, 63.1, -669.5, 80.0, -678.8, 86.8, -682.5, 101.3, -690.5, 116.8, -699.0, 127.5, -704.9,
  133.1, -703.7, 132.9, -707.9, 130.3, -712.6, 125.2, -721.7, 100.8, -708.9, 96.4, -717.2, 94.7, -720.2, 91.1, -718.3, 77.4, -713.9,
  75.6, -719.5, 72.1, -718.4, 72.8, -716.1,
];

const STEP = 2; // meters between stations
const REACH = 13; // farthest a facade is looked for, meters from the center line
const MIN_HALF = 3;
const UNDER_WALL = 0.6; // the paving runs this far under the walls, so no seam shows at their foot

/** A cross-section of the street. */
export interface Station {
  /** Meters along the street from the west end (continuous across the runs, gaps included). */
  s: number;
  x: number;
  z: number;
  /** Unit direction east along the street, and the unit normal to its left (north). */
  dx: number;
  dz: number;
  nx: number;
  nz: number;
  /** Meters from the center line to the facades (or the edge of the paving) on the left and right. */
  left: number;
  right: number;
  /** Whether a facade was actually found on each side (rather than bridged over a gap). */
  wallLeft: boolean;
  wallRight: boolean;
  /** Height of the building found on each side, meters (0 for none, or a lawn). */
  topLeft: number;
  topRight: number;
}

export interface Run {
  stations: Station[];
  /** Length of the run in meters. */
  length: number;
}

export interface TarqovuLayout {
  runs: Run[];
  /** Is (x, z) on the street's paving? */
  contains(x: number, z: number): boolean;
  /** The station nearest (x, z) and the signed offset across the street (left +), or null off the street. */
  locate(x: number, z: number): { station: Station; across: number } | null;
}

function inRing(ring: ArrayLike<number>, x: number, z: number): boolean {
  let inside = false;
  const n = ring.length / 2;
  for (let a = 0, b = n - 1; a < n; b = a++) {
    const xa = ring[a * 2];
    const za = ring[a * 2 + 1];
    const xb = ring[b * 2];
    const zb = ring[b * 2 + 1];
    if (za > z !== zb > z && x < ((xb - xa) * (z - za)) / (zb - za) + xa) inside = !inside;
  }
  return inside;
}

/** Outlines that stop the paving: buildings coming down to the ground, and lawns. */
class Walls {
  private readonly rings: { ring: Float64Array; x0: number; z0: number; x1: number; z1: number; height: number }[] = [];

  constructor(data: CityData, x0: number, z0: number, x1: number, z1: number) {
    const s = 1 / data.precision;
    const add = (stored: readonly number[], height: number) => {
      const ring = Float64Array.from(stored, (v) => v * s);
      let [a, b, c, d] = [Infinity, Infinity, -Infinity, -Infinity];
      for (let i = 0; i < ring.length; i += 2) {
        a = Math.min(a, ring[i]);
        c = Math.max(c, ring[i]);
        b = Math.min(b, ring[i + 1]);
        d = Math.max(d, ring[i + 1]);
      }
      if (c < x0 || a > x1 || d < z0 || b > z1) return;
      this.rings.push({ ring, x0: a, z0: b, x1: c, z1: d, height });
    };
    for (const b of data.buildings) if (b[2] * s <= 2.5) add(b[4][0], b[1] / 10); // heights in decimeters
    for (const [kind, polygon] of data.areas) if (AREA_KINDS[kind] === 'green') add(polygon[0], 0);
  }

  /** The height of the building at (x, z) (0 for a lawn), or -1 for open ground. */
  at(x: number, z: number): number {
    for (const r of this.rings) if (x >= r.x0 && x <= r.x1 && z >= r.z0 && z <= r.z1 && inRing(r.ring, x, z)) return r.height;
    return -1;
  }
}

/** Distance to the first wall along (x, z) + t (ux, uz), or NaN if none within REACH; and the wall's height. */
function march(walls: Walls, x: number, z: number, ux: number, uz: number): [number, number] {
  for (let t = 0.5; t <= REACH; t += 0.25) {
    const h = walls.at(x + ux * t, z + uz * t);
    if (h >= 0) return [t, h];
  }
  return [NaN, 0];
}

/** Fills NaNs by straight lines between the measured values (the facade line carries on across a side street). */
function bridge(v: number[]): void {
  const known = v.map((d, i) => (Number.isNaN(d) ? -1 : i)).filter((i) => i >= 0);
  if (!known.length) {
    v.fill(REACH);
    return;
  }
  for (let i = 0; i < v.length; i++) {
    if (!Number.isNaN(v[i])) continue;
    let a = -1;
    let b = -1;
    for (const k of known) {
      if (k < i) a = k;
      else if (b < 0) b = k;
    }
    if (a < 0) v[i] = v[b];
    else if (b < 0) v[i] = v[a];
    else v[i] = v[a] + ((v[b] - v[a]) * (i - a)) / (b - a);
  }
}

let layout: TarqovuLayout | null = null;

/** Measures the street from the city's outlines. Call once, before anything asks for {@link tarqovu}. */
export function buildTarqovu(data: CityData): TarqovuLayout {
  const all = RUNS.flat();
  const xs = all.map((p) => p[0]);
  const zs = all.map((p) => p[1]);
  const walls = new Walls(data, Math.min(...xs) - REACH - 5, Math.min(...zs) - REACH - 5, Math.max(...xs) + REACH + 5, Math.max(...zs) + REACH + 5);
  const runs: Run[] = [];
  let s0 = 0;
  let prevEnd: readonly [number, number] | null = null;
  for (const line of RUNS) {
    if (prevEnd) s0 += Math.hypot(line[0][0] - prevEnd[0], line[0][1] - prevEnd[1]);
    const stations: Station[] = [];
    let along = 0;
    for (let i = 0; i + 1 < line.length; i++) {
      const [ax, az] = line[i];
      const [bx, bz] = line[i + 1];
      const len = Math.hypot(bx - ax, bz - az);
      const dx = (bx - ax) / len;
      const dz = (bz - az) / len;
      const last = i + 2 === line.length;
      const n = Math.max(1, Math.round(len / STEP));
      for (let k = i === 0 ? 0 : 1; k <= n; k++) {
        if (k === n && !last) continue; // the next segment starts here
        const t = k / n;
        stations.push({ s: s0 + along + len * t, x: ax + (bx - ax) * t, z: az + (bz - az) * t, dx, dz, nx: dz, nz: -dx, left: 0, right: 0, wallLeft: false, wallRight: false, topLeft: 0, topRight: 0 });
      }
      along += len;
    }
    // At a bend, the station there faces halfway between its segments.
    for (let i = 1; i + 1 < stations.length; i++) {
      const p = stations[i - 1];
      const q = stations[i + 1];
      if (p.dx === q.dx && p.dz === q.dz) continue;
      const st = stations[i];
      const mx = p.dx + q.dx;
      const mz = p.dz + q.dz;
      const l = Math.hypot(mx, mz);
      [st.dx, st.dz] = [mx / l, mz / l];
      [st.nx, st.nz] = [st.dz, -st.dx];
    }
    const hitLeft = stations.map((st) => march(walls, st.x, st.z, st.nx, st.nz));
    const hitRight = stations.map((st) => march(walls, st.x, st.z, -st.nx, -st.nz));
    const left = hitLeft.map((h) => h[0]);
    const right = hitRight.map((h) => h[0]);
    stations.forEach((st, i) => {
      st.wallLeft = !Number.isNaN(left[i]);
      st.wallRight = !Number.isNaN(right[i]);
      st.topLeft = hitLeft[i][1];
      st.topRight = hitRight[i][1];
    });
    bridge(left);
    bridge(right);
    stations.forEach((st, i) => {
      st.left = Math.min(Math.max(left[i] + (st.wallLeft ? UNDER_WALL : 0), MIN_HALF), REACH);
      st.right = Math.min(Math.max(right[i] + (st.wallRight ? UNDER_WALL : 0), MIN_HALF), REACH);
    });
    runs.push({ stations, length: along });
    s0 += along;
    prevEnd = line[line.length - 1];
  }

  const locate = (x: number, z: number): { station: Station; across: number } | null => {
    for (const run of runs) {
      const st0 = run.stations[0];
      const along = (x - st0.x) * st0.dx + (z - st0.z) * st0.dz;
      if (along < -STEP || along > run.length + STEP) continue;
      // Nearest station by straight distance (the runs are nearly straight).
      let best: Station | null = null;
      let bestD = Infinity;
      for (const st of run.stations) {
        const d = (x - st.x) ** 2 + (z - st.z) ** 2;
        if (d < bestD) {
          bestD = d;
          best = st;
        }
      }
      if (!best) continue;
      const a = (x - best.x) * best.dx + (z - best.z) * best.dz;
      if (Math.abs(a) > STEP) continue; // off the run's end
      const across = (x - best.x) * best.nx + (z - best.z) * best.nz;
      if (across > best.left || -across > best.right) continue;
      return { station: best, across };
    }
    return null;
  };
  layout = {
    runs,
    locate,
    contains: (x, z) => locate(x, z) !== null || inRing(WEST_SQUARE, x, z),
  };
  return layout;
}

/** The street as measured by {@link buildTarqovu}, or null before the city is built. */
export function tarqovu(): TarqovuLayout | null {
  return layout;
}

/**
 * Does the street's own furniture (tarqovu/furniture.ts) stand here, so the generic lamps and
 * benches should stay off? Computers only: phones keep the generic ones.
 */
export function tarqovuFurnished(x: number, z: number): boolean {
  if (QUALITY.low || layout === null || x < 40 || x > 790 || z < -970 || z > -660) return false;
  // The square round the fountain at the west end keeps its own lamps and benches.
  const on = layout.locate(x, z);
  return on !== null && on.station.s >= FURNISHED_FROM - 6;
}

/** Meters along the street where its furniture starts, clear of the square at the west end. */
export const FURNISHED_FROM = 40;
