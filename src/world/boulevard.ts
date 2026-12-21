import type { Mesh } from 'three';
import { AREA_KINDS, type CityData } from '../data/cityData';
import { addLampLight } from '../render/lampLight';
import type { Footprint } from './buildings';
import { DrapeBuilder } from './drape';
import { addGroundDetail, GROUND_KIND } from './groundDetail';
import { propCleared } from './propClearings';
import { DRAPE_LIFT, surfaceMaterial, surfaceMesh } from './surfaces';
import type { Terrain } from './terrain';

/**
 * The Boulevard's promenade along its stepped terraces: the paving (pale
 * limestone crossed by a lattice of gray granite bands, laid along the shore),
 * and its furniture: bins by the balustrade, and along the promenade's inland
 * edge, where the lawns begin, the tall lamps with benches facing the sea and
 * flower planters between them. The central promenade near the Old City has
 * the black four-globe lamps and stone-ring bins; the newer stretches beyond
 * have the tall double-arm LED lamps and white drum bins.
 */

/** Balustrade pier spacing along the shore, and which spans are left open as stairs down to the terraces. */
export const PIER_SPACING = 5.2;
const OPENING_EVERY = 14;
const OPENING_AT = 7;
export function isOpening(span: number, spans: number): boolean {
  return span % OPENING_EVERY === OPENING_AT && span < spans - 2;
}

const CENTRAL_RADIUS = 1150; // meters from the Maiden Tower: the older, central promenade
const BAND_MAX = 26; // meters of paving inland of the shore, at most
const RAY_SPACING = 3; // meters between the samples of the promenade's inland edge
const NORMAL_SMOOTHING = 8; // meters each way: the paving follows the shore's general line, not every kink
const LAMP_SPACING = 21;
const PAVING_CHUNK = 250;
const HEDGE_LENGTH = 2.0; // meters per clipped section of the hedge along the lawns
const FOOT_CLASSES = new Set(['footway', 'pedestrian', 'steps', 'path', 'cycleway', 'bridleway', 'living_street', 'track']);

export type PromenadeKind = 'bench' | 'benchModern' | 'barrel' | 'ringBin' | 'planter' | 'planterRed' | 'thuja' | 'hedge' | 'tulip' | 'grand';

/** A piece of furniture on the promenade; the heading (degrees about +Y) turns its +Z toward the sea. */
export interface PromenadeItem {
  x: number;
  y?: number;
  z: number;
  heading: number;
  kind: PromenadeKind;
}

const items: PromenadeItem[] = [];

/** The promenade's furniture (filled when the shore is built). */
export function promenadeFurniture(): readonly PromenadeItem[] {
  return items;
}

/** A stretch of shore with terraces: points along the shoreline (land on the left), with the land's height. */
export interface TerraceRun {
  pts: { x: number; z: number; y: number }[];
}

const CELL = 16;
const cellKey = (ix: number, iz: number) => `${ix},${iz}`;

/** Things indexed by the grid cells their bounding boxes touch. */
class Grid {
  private readonly cells = new Map<string, number[]>();
  add(id: number, x0: number, z0: number, x1: number, z1: number): void {
    for (let ix = Math.floor(x0 / CELL); ix <= Math.floor(x1 / CELL); ix++) {
      for (let iz = Math.floor(z0 / CELL); iz <= Math.floor(z1 / CELL); iz++) {
        const k = cellKey(ix, iz);
        let list = this.cells.get(k);
        if (!list) this.cells.set(k, (list = []));
        list.push(id);
      }
    }
  }
  /** Ids in the cells touching the box (with repeats). */
  query(x0: number, z0: number, x1: number, z1: number, out: number[]): number[] {
    out.length = 0;
    for (let ix = Math.floor(x0 / CELL); ix <= Math.floor(x1 / CELL); ix++) {
      for (let iz = Math.floor(z0 / CELL); iz <= Math.floor(z1 / CELL); iz++) {
        const list = this.cells.get(cellKey(ix, iz));
        if (list) for (const id of list) out.push(id);
      }
    }
    return out;
  }
}

function inRings(rings: readonly ArrayLike<number>[], x: number, z: number): boolean {
  let inside = false;
  for (const r of rings) {
    const n = r.length / 2;
    for (let a = 0, b = n - 1; a < n; b = a++) {
      const za = r[a * 2 + 1];
      const zb = r[b * 2 + 1];
      if (za > z !== zb > z && x < ((r[b * 2] - r[a * 2]) * (z - za)) / (zb - za) + r[a * 2]) inside = !inside;
    }
  }
  return inside;
}

/**
 * Where the promenade's paving can go: open ground that isn't a lawn, water,
 * a building or a road for cars. Measures how far inland the paving reaches
 * from a point on the shore.
 */
export class PromenadeSite {
  private readonly polys: Footprint[] = [];
  private readonly polyGrid = new Grid();
  private readonly edges: number[] = []; // ax, az, bx, bz
  private readonly edgeGrid = new Grid();
  private readonly roads: number[] = []; // ax, az, bx, bz, radius
  private readonly roadGrid = new Grid();
  private readonly paths: number[] = []; // ax, az, bx, bz of every mapped way, footpaths too
  private readonly pathGrid = new Grid();
  private readonly scratch: number[] = [];
  /** Whether the last reach() ended at the sea (across a pier or a spit) rather than at a lawn, road or building. */
  endedAtSea = false;
  /** Whether it ended at the edge of a lawn or a park. */
  endedAtGreen = false;
  private readonly edgeGreen: boolean[] = [];

  constructor(
    data: CityData,
    footprints: readonly Footprint[],
    private readonly terrain: Terrain,
  ) {
    const s = 1 / data.precision;
    const addPoly = (f: Footprint, green = false) => {
      const id = this.polys.push(f) - 1;
      this.polyGrid.add(id, f.minX, f.minZ, f.maxX, f.maxZ);
      for (const r of f.rings) {
        const n = r.length / 2;
        for (let a = 0, b = n - 1; a < n; b = a++) {
          const e = this.edges.push(r[b * 2], r[b * 2 + 1], r[a * 2], r[a * 2 + 1]) / 4 - 1;
          this.edgeGreen[e] = green;
          this.edgeGrid.add(e, Math.min(r[a * 2], r[b * 2]), Math.min(r[a * 2 + 1], r[b * 2 + 1]), Math.max(r[a * 2], r[b * 2]), Math.max(r[a * 2 + 1], r[b * 2 + 1]));
        }
      }
    };
    for (const [kind, polygon] of data.areas) {
      const k = AREA_KINDS[kind];
      if (k !== 'green' && k !== 'water') continue;
      const rings = polygon.map((r) => Float64Array.from(r, (v) => v * s));
      let [minX, minZ, maxX, maxZ] = [Infinity, Infinity, -Infinity, -Infinity];
      for (let i = 0; i < rings[0].length; i += 2) {
        minX = Math.min(minX, rings[0][i]);
        maxX = Math.max(maxX, rings[0][i]);
        minZ = Math.min(minZ, rings[0][i + 1]);
        maxZ = Math.max(maxZ, rings[0][i + 1]);
      }
      addPoly({ rings, minX, minZ, maxX, maxZ }, k === 'green');
    }
    for (const f of footprints) addPoly(f);
    for (const [cls, widthDm, line] of data.roads) {
      for (let i = 2; i < line.length; i += 2) {
        const [ax, az, bx, bz] = [line[i - 2] * s, line[i - 1] * s, line[i] * s, line[i + 1] * s];
        const id = this.paths.push(ax, az, bx, bz) / 4 - 1;
        this.pathGrid.add(id, Math.min(ax, bx), Math.min(az, bz), Math.max(ax, bx), Math.max(az, bz));
      }
      if (FOOT_CLASSES.has(data.roadClasses[cls])) continue;
      const r = (widthDm * s) / 2 + 0.8; // a little clear of the curb
      for (let i = 2; i < line.length; i += 2) {
        const [ax, az, bx, bz] = [line[i - 2] * s, line[i - 1] * s, line[i] * s, line[i + 1] * s];
        const id = this.roads.push(ax, az, bx, bz, r) / 5 - 1;
        this.roadGrid.add(id, Math.min(ax, bx) - r, Math.min(az, bz) - r, Math.max(ax, bx) + r, Math.max(az, bz) + r);
      }
    }
  }

  /** Does a mapped path or road cross the segment from a to b (a pier's root through the balustrade, a park path's mouth)? */
  crossesPath(ax: number, az: number, bx: number, bz: number): boolean {
    const dx = bx - ax;
    const dz = bz - az;
    for (const id of this.pathGrid.query(Math.min(ax, bx), Math.min(az, bz), Math.max(ax, bx), Math.max(az, bz), this.scratch)) {
      const e = id * 4;
      const px = this.paths[e];
      const pz = this.paths[e + 1];
      const qx = this.paths[e + 2] - px;
      const qz = this.paths[e + 3] - pz;
      const den = dx * qz - dz * qx;
      if (Math.abs(den) < 1e-9) continue;
      const t = ((px - ax) * qz - (pz - az) * qx) / den;
      const u = ((px - ax) * dz - (pz - az) * dx) / den;
      if (t >= 0 && t <= 1 && u >= 0 && u <= 1) return true;
    }
    return false;
  }

  /** Meters from (x, z) along the unit direction (dx, dz) to the first thing that isn't open paving, up to max. */
  reach(x: number, z: number, dx: number, dz: number, max: number): number {
    const ex = x + dx * max;
    const ez = z + dz * max;
    const [x0, z0, x1, z1] = [Math.min(x, ex), Math.min(z, ez), Math.max(x, ex), Math.max(z, ez)];
    this.endedAtSea = false;
    this.endedAtGreen = false;
    for (const id of this.polyGrid.query(x, z, x, z, this.scratch)) {
      const f = this.polys[id];
      if (x >= f.minX && x <= f.maxX && z >= f.minZ && z <= f.maxZ && inRings(f.rings, x, z)) return 0;
    }
    let best = max;
    // The first lawn, pond or building edge the ray crosses.
    for (const id of this.edgeGrid.query(x0, z0, x1, z1, this.scratch)) {
      const e = id * 4;
      const ax = this.edges[e];
      const az = this.edges[e + 1];
      const qx = this.edges[e + 2] - ax;
      const qz = this.edges[e + 3] - az;
      const den = dx * qz - dz * qx;
      if (Math.abs(den) < 1e-9) continue;
      const t = ((ax - x) * qz - (az - z) * qx) / den;
      const u = ((ax - x) * dz - (az - z) * dx) / den;
      if (t >= 0 && t < best && u >= 0 && u <= 1) {
        best = t;
        this.endedAtGreen = this.edgeGreen[id];
      }
    }
    // Roads for cars: the first point along the ray within a road's reach.
    for (const id of this.roadGrid.query(x0, z0, x1, z1, this.scratch)) {
      const o = id * 5;
      const [ax, az, bx, bz, r] = [this.roads[o], this.roads[o + 1], this.roads[o + 2], this.roads[o + 3], this.roads[o + 4]];
      for (let t = 0; t < best; t += 0.5) {
        if (segDist(x + dx * t, z + dz * t, ax, az, bx, bz) < r) {
          best = t;
          this.endedAtGreen = false;
          break;
        }
      }
    }
    // The sea again, across a narrow spit.
    for (let t = 1; t < best; t += 1) {
      if (this.terrain.heightAt(x + dx * t, z + dz * t) < 0.5) {
        best = t;
        this.endedAtSea = true;
        this.endedAtGreen = false;
        break;
      }
    }
    return best;
  }
}

function segDist(px: number, pz: number, ax: number, az: number, bx: number, bz: number): number {
  const qx = bx - ax;
  const qz = bz - az;
  const l2 = qx * qx + qz * qz;
  const t = l2 > 0 ? Math.min(Math.max(((px - ax) * qx + (pz - az) * qz) / l2, 0), 1) : 0;
  return Math.hypot(px - ax - qx * t, pz - az - qz * t);
}

/** The paved parts of the promenade (inland of the shore, up to the lawns), for leaving their footpaths and lamps out. */
const open: { quads: number[]; grid: Grid } = { quads: [], grid: new Grid() };
const openScratch: number[] = [];

/** The promenade's open paving: is (x, z) on it, and does a box come anywhere near it? */
export const promenadeGround = {
  contains(x: number, z: number): boolean {
    for (const id of open.grid.query(x, z, x, z, openScratch)) {
      if (inRings([open.quads.slice(id * 8, id * 8 + 8)], x, z)) return true;
    }
    return false;
  },
  near(x0: number, z0: number, x1: number, z1: number): boolean {
    return open.grid.query(x0, z0, x1, z1, openScratch).length > 0;
  },
};

interface Sample {
  x: number;
  z: number;
  /** Inland unit normal, smoothed along the shore. */
  nx: number;
  nz: number;
  s: number;
  reach: number;
}

/** The run resampled every few meters, with smoothed inland normals. */
function samples(run: TerraceRun): Sample[] {
  const p = run.pts;
  const cum = [0];
  for (let k = 1; k < p.length; k++) cum.push(cum[k - 1] + Math.hypot(p[k].x - p[k - 1].x, p[k].z - p[k - 1].z));
  const total = cum[cum.length - 1];
  const out: Sample[] = [];
  const count = Math.max(Math.ceil(total / RAY_SPACING), 1);
  let seg = 1;
  for (let j = 0; j <= count; j++) {
    const s = (total * j) / count;
    while (seg < p.length - 1 && cum[seg] < s) seg++;
    const a = p[seg - 1];
    const b = p[seg];
    const len = cum[seg] - cum[seg - 1] || 1;
    const f = Math.min(Math.max((s - cum[seg - 1]) / len, 0), 1);
    // Land is on the left of the run: inland is (-dz, dx).
    out.push({ x: a.x + (b.x - a.x) * f, z: a.z + (b.z - a.z) * f, nx: -(b.z - a.z) / len, nz: (b.x - a.x) / len, s, reach: 0 });
  }
  const raw = out.map((o) => [o.nx, o.nz]);
  const w = Math.round(NORMAL_SMOOTHING / RAY_SPACING);
  out.forEach((o, j) => {
    let sx = 0;
    let sz = 0;
    for (let k = Math.max(j - w, 0); k <= Math.min(j + w, out.length - 1); k++) {
      sx += raw[k][0];
      sz += raw[k][1];
    }
    const l = Math.hypot(sx, sz);
    if (l > 1e-6) {
      o.nx = sx / l;
      o.nz = sz / l;
    }
  });
  return out;
}

function at(list: Sample[], s: number): Sample {
  const total = list[list.length - 1].s;
  const f = (Math.min(Math.max(s, 0), total) / (total || 1)) * (list.length - 1);
  const j = Math.min(Math.floor(f), list.length - 2);
  const t = f - j;
  const a = list[j];
  const b = list[j + 1] ?? a;
  const nx = a.nx + (b.nx - a.nx) * t;
  const nz = a.nz + (b.nz - a.nz) * t;
  const l = Math.hypot(nx, nz) || 1;
  return { x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t, nx: nx / l, nz: nz / l, s, reach: Math.min(a.reach, b.reach) };
}

/**
 * Lays the promenade's paving along the terrace runs and places its
 * furniture. Without a site (no city data), the paving gets a fixed width.
 */
export function buildPromenade(runs: readonly TerraceRun[], site: PromenadeSite | null, terrain: Terrain): Mesh[] {
  items.length = 0;
  open.quads.length = 0;
  open.grid = new Grid();
  // One piece of paving per chunk of the city, so the pieces out of view aren't drawn.
  const builders = new Map<string, DrapeBuilder>();
  const builderAt = (x: number, z: number) => {
    const key = `${Math.floor(x / PAVING_CHUNK)},${Math.floor(z / PAVING_CHUNK)}`;
    let b = builders.get(key);
    if (!b) builders.set(key, (b = new DrapeBuilder(terrain, DRAPE_LIFT, true)));
    return b;
  };
  // How far the paving reaches inland from the shore; across a pier, half way (the other side has its own).
  let acrossPier = false;
  let atLawn = false; // whether the last reach ended at a lawn
  const reachAt = (x: number, z: number, nx: number, nz: number, max = BAND_MAX) => {
    if (!site) return Math.min(16, max);
    const r = Math.min(site.reach(x + nx * 0.6, z + nz * 0.6, nx, nz, max) + 0.6, max);
    acrossPier = site.endedAtSea;
    atLawn = site.endedAtGreen;
    return acrossPier ? r / 2 : r;
  };

  for (const run of runs) {
    const list = samples(run);
    if (list.length < 2) continue;
    for (const o of list) o.reach = reachAt(o.x, o.z, o.nx, o.nz);
    const sorted = list.map((o) => o.reach).sort((a, b) => a - b);
    const width = sorted[Math.floor(sorted.length / 2)];
    const total = list[list.length - 1].s;

    if (width >= 4) {
      for (let j = 0; j + 1 < list.length; j++) {
        const a = list[j];
        const b = list[j + 1];
        const builder = builderAt(a.x, a.z);
        builder.setSurface(GROUND_KIND.promenade, width);
        const inset = 0.05;
        const [a0x, a0z, a1x, a1z] = [a.x + a.nx * inset, a.z + a.nz * inset, a.x + a.nx * width, a.z + a.nz * width];
        const [b0x, b0z, b1x, b1z] = [b.x + b.nx * inset, b.z + b.nz * inset, b.x + b.nx * width, b.z + b.nz * width];
        builder.roadTriangle(a0x, a0z, b0x, b0z, b1x, b1z, [a.s, inset, b.s, inset, b.s, width]);
        builder.roadTriangle(a0x, a0z, b1x, b1z, a1x, a1z, [a.s, inset, b.s, width, a.s, width]);
      }
    }
    // The open part of the paving, out to the lawns.
    for (let j = 0; j + 1 < list.length; j++) {
      const a = list[j];
      const b = list[j + 1];
      const ea = Math.min(a.reach, width);
      const eb = Math.min(b.reach, width);
      if (ea < 1 && eb < 1) continue;
      const q = [a.x, a.z, b.x, b.z, b.x + b.nx * eb, b.z + b.nz * eb, a.x + a.nx * ea, a.z + a.nz * ea];
      const id = open.quads.push(...q) / 8 - 1;
      open.grid.add(id, Math.min(q[0], q[2], q[4], q[6]), Math.min(q[1], q[3], q[5], q[7]), Math.max(q[0], q[2], q[4], q[6]), Math.max(q[1], q[3], q[5], q[7]));
    }

    const place = (s: number, kind: PromenadeKind, inset: number, turn = 0) => {
      const p = at(list, s);
      const x = p.x + p.nx * inset;
      const z = p.z + p.nz * inset;
      // Not where a landmark lays out its own ground (the Baku Eye's station).
      if (propCleared(x, z, 'promenade')) return;
      items.push({ x, z, heading: (Math.atan2(-p.nx, -p.nz) * 180) / Math.PI + turn, kind });
    };
    // Is a mapped path crossing the shore-wise line `inset` meters inland, within `half` meters of s?
    // Keeps the furniture out of the mouths of park paths and the roots of piers.
    const inPath = (s: number, inset: number, half: number) => {
      if (!site) return false;
      const p = at(list, s);
      const x = p.x + p.nx * inset;
      const z = p.z + p.nz * inset;
      return site.crossesPath(x + p.nz * half, z - p.nx * half, x - p.nz * half, z + p.nx * half);
    };
    const central = (s: number) => {
      const p = at(list, s);
      return Math.hypot(p.x, p.z) < CENTRAL_RADIUS;
    };

    // Bins by the balustrade, in every other span (not in front of the stairs down).
    const spans = Math.floor(total / PIER_SPACING);
    for (let span = 1; span < spans - 1; span += 2) {
      if (isOpening(span, spans)) continue;
      const s = (span + 0.5) * PIER_SPACING;
      if (inPath(s, 0.5, PIER_SPACING * 0.6)) continue;
      const p = at(list, s);
      if (reachAt(p.x, p.z, p.nx, p.nz, 3) < 1.3) continue;
      // The ring bin's ring stands across the promenade.
      if (central(s)) place(s, 'ringBin', 0.62, 90);
      else place(s, 'barrel', 0.62);
    }

    if (width < 4) continue;
    // Along the inland edge: a lamp, a bench, a planter, a bench, then the next lamp. On the
    // central promenade a row of clipped thujas stands on the lawn's edge behind each bench.
    const pattern: [number, PromenadeKind, number, number][] = [
      [0, 'tulip', 0.75, 4],
      [5.6, 'bench', 1.15, 7],
      [10.5, 'planter', 0.75, 7],
      [15.4, 'bench', 1.15, 7],
    ];
    let planters = 0;
    for (let base = LAMP_SPACING / 2; base < total - 3; base += LAMP_SPACING) {
      for (const [offset, kind, back, needed] of pattern) {
        const s = base + offset;
        if (s > total - 3) break;
        const p = at(list, s);
        const edge = Math.min(reachAt(p.x, p.z, p.nx, p.nz), width);
        if (edge < needed) continue;
        // Across a pier the lamps stand down its middle, and the benches stay by the balustrade's bins.
        if (acrossPier && (kind !== 'tulip' || edge < 6)) continue;
        // Clear of the paths that come in from the park (and the furniture's own footprint).
        const half = kind === 'tulip' ? 0.8 : 1.6;
        if (!acrossPier && (inPath(s, edge - back, half) || inPath(s, edge + 1, half))) continue;
        let k = kind;
        if (kind === 'tulip' && central(s)) k = 'grand';
        if (kind === 'bench' && !central(s)) k = 'benchModern';
        if (kind === 'planter') k = planters++ % 2 ? 'planterRed' : 'planter';
        place(s, k, acrossPier ? edge : edge - back);
        if (kind === 'bench' && central(s) && edge < width - 0.5) {
          for (const d of [-1.3, -0.43, 0.43, 1.3]) place(s + d, 'thuja', edge + 0.3, (s + d) * 97);
        }
      }
    }
    // On the central promenade a low clipped hedge lines the lawns' edge, open where paths come in.
    for (let s = HEDGE_LENGTH / 2; s < total - HEDGE_LENGTH / 2; s += HEDGE_LENGTH) {
      if (!central(s)) continue;
      const p = at(list, s);
      const reach = reachAt(p.x, p.z, p.nx, p.nz);
      if (!atLawn || acrossPier || reach < 4 || reach > width + 3) continue;
      if (inPath(s, reach + 0.45, HEDGE_LENGTH * 0.6)) continue;
      place(s, 'hedge', reach + 0.42);
    }
  }

  const material = surfaceMaterial();
  addGroundDetail(material);
  addLampLight(material);
  const meshes: Mesh[] = [];
  for (const builder of builders.values()) {
    if (!builder.positions.length) continue;
    const geometry = builder.build();
    geometry.computeBoundingSphere();
    // Over the land and the sea, under the lawns and roads (so the paving stops where they begin).
    meshes.push(surfaceMesh(geometry, material, 1.5, 'promenade'));
  }
  return meshes;
}
