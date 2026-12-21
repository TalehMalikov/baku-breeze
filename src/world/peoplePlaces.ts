import { STOP_LAYOUT, type BusStopsData } from '../data/busStopsData';
import { AREA_KINDS, type CityData } from '../data/cityData';
import type { LandmarkData } from '../data/landmarkData';
import type { PropsData } from '../data/propsData';
import { QUALITY } from '../render/quality';
import { promenadeFurniture, promenadeGround } from './boulevard';
import type { CollisionWorld } from './collision';
import type { JunctionLayout } from './junctions';
import { crescentBenches } from './landmarks/crescentPlaza';
import { sahilBenches, sahilFurnished } from './landmarks/sahilFurniture';
import { buildNetwork, sampleLane, type Lane } from './network';
import { fairLayout, inFair } from './newYear/fairLayout';
import { NEW_YEAR_ON } from './newYear/season';
import { POSE } from './peopleBody';
import { tarqovuBenches } from './tarqovu/furniture';
import { tarqovu, tarqovuFurnished } from './tarqovu/layout';
import type { Terrain } from './terrain';

/**
 * Where Baku's people are: the paths they walk (mapped footways, squares and
 * pedestrian streets, plus sidewalks along the streets that have none mapped),
 * how busy each part of the city is by day and after dark, and the spots where
 * people stop: benches, the sea balustrade, bus stops, landmarks to photograph,
 * and corners to stand and talk on.
 */

/** People per meter of each kind of path, relative to each other. */
const PATHS: Record<string, number> = { pedestrian: 4, footway: 1, living_street: 1.2, path: 0.6, steps: 0.4 };
const SIDEWALK = 1;
const PROMENADE = 2.2; // the Boulevard's promenade along the sea
const PLAZA = 1.5; // across squares
/** Piers and jetties out over the sea get this share of a path's walkers: the odd stroller, not a procession. */
const OVER_WATER = 0.06;
/** Roads with traffic: synthesized sidewalks run along them, and nobody stands on them. */
const TRAFFIC = new Set(['trunk', 'trunk_link', 'primary', 'primary_link', 'secondary', 'secondary_link', 'tertiary', 'tertiary_link', 'residential', 'unclassified']);
/** Mapped ways that already serve as a sidewalk when they run alongside a street. */
const MAPPED_WALKS = new Set(['footway', 'pedestrian', 'path', 'cycleway']);

/**
 * Places busier than the streets around them: x, z, radius, and extra people
 * there by day and after dark (on top of a base of 1 in the center by day).
 */
const HOTSPOTS: [number, number, number, number, number][] = [
  [-45, -520, 140, 8, 7], // Fountain Square
  // Nizami (Torgovaya) Street, Baku's shopping street, crowded all the way along and late into the evening.
  [130, -712, 130, 7, 6.5],
  [290, -768, 130, 7, 6.5],
  [470, -828, 110, 4.5, 4],
  [665, -912, 120, 4.5, 4],
  [30, 15, 95, 12, 8], // the square by the Maiden Tower
  [-170, -90, 260, 2, 2.2], // the Old City's lanes
  [-77, -300, 55, 4, 2.5], // the Double Gates
  [-249, -250, 45, 1.5, 1], // the gates in the north wall
  [-437, 20, 40, 1, 0.6], // the Salyan Gate
  [260, 260, 330, 3, 3.5], // the central Boulevard
  [-60, 700, 280, 5, 5.5], // the Boulevard by Little Venice, the Baku Eye and Deniz Mall
  [690, 2380, 170, 2.5, 1.5], // State Flag Square
  [705, -760, 120, 1.5, 1], // Sahil garden
  [280, -610, 90, 2, 1.5], // Molokan garden
  [-375, 207, 100, 1.5, 0.8], // Philharmonic garden
  [1940, -950, 220, 2, 2], // Port Baku and Crescent Mall
  [1925, -790, 90, 1.5, 2], // the Crescent plaza and its fountain, lit after dark
  [1089, -524, 130, 1.5, 1.5], // Park Bulvar
  [-644, 1167, 160, 1.5, 0.6], // Highland Park and the Eternal Flame
  [1310, -820, 150, 1.2, 0.8], // Government House and Azadliq Square
];
const CENTER = [0, -350];

/** How busy a point is by day and after dark, relative to an ordinary street in the center by day. */
export function busyness(x: number, z: number): { day: number; night: number } {
  const base = 0.35 + 0.65 * Math.exp(-((Math.hypot(x - CENTER[0], z - CENTER[1]) / 950) ** 2));
  let day = base;
  let night = base * 0.25;
  for (const [hx, hz, r, d, n] of HOTSPOTS) {
    const f = Math.exp(-(((x - hx) ** 2 + (z - hz) ** 2) / (r * r)));
    day += d * f;
    night += n * f;
  }
  return { day, night };
}

/** Share of people out at an hour of the day (Baku local time), 1 at the busiest. */
const ACTIVITY = [0.14, 0.09, 0.06, 0.05, 0.05, 0.05, 0.1, 0.25, 0.5, 0.7, 0.9, 1, 1, 1, 1, 1, 1, 1, 1, 1, 0.9, 0.75, 0.55, 0.32, 0.14];
export function activity(hours: number): number {
  const h = ((hours % 24) + 24) % 24;
  const i = Math.floor(h);
  return ACTIVITY[i] + (ACTIVITY[i + 1] - ACTIVITY[i]) * (h - i);
}

/** 0 by day, 1 after dark: how much the evening's places (the Boulevard, the Old City) take over. */
export function nightness(hours: number): number {
  const h = ((hours % 24) + 24) % 24;
  if (h >= 8 && h <= 17) return 0;
  if (h >= 20 || h <= 6) return 1;
  return h < 8 ? (8 - h) / 2 : (h - 17) / 3;
}

const CELL = 32;
const cellKey = (ix: number, iz: number) => (ix + 32768) * 65536 + (iz + 32768);

/** Ids filed under the grid cells their boxes touch. */
class CellGrid {
  private readonly cells = new Map<number, number[]>();
  constructor(private readonly cell = CELL) {}
  add(id: number, x0: number, z0: number, x1: number, z1: number): void {
    const c = this.cell;
    for (let ix = Math.floor(x0 / c); ix <= Math.floor(x1 / c); ix++) {
      for (let iz = Math.floor(z0 / c); iz <= Math.floor(z1 / c); iz++) {
        const k = cellKey(ix, iz);
        const list = this.cells.get(k);
        if (list) list.push(id);
        else this.cells.set(k, [id]);
      }
    }
  }
  /** Ids in the cells touching the box (with repeats). */
  query(x0: number, z0: number, x1: number, z1: number, out: number[]): number[] {
    out.length = 0;
    const c = this.cell;
    for (let ix = Math.floor(x0 / c); ix <= Math.floor(x1 / c); ix++) {
      for (let iz = Math.floor(z0 / c); iz <= Math.floor(z1 / c); iz++) {
        const list = this.cells.get(cellKey(ix, iz));
        if (list) for (const id of list) out.push(id);
      }
    }
    return out;
  }
}

function segDist2(px: number, pz: number, ax: number, az: number, bx: number, bz: number): number {
  const qx = bx - ax;
  const qz = bz - az;
  const l2 = qx * qx + qz * qz;
  const t = l2 > 0 ? Math.min(Math.max(((px - ax) * qx + (pz - az) * qz) / l2, 0), 1) : 0;
  const dx = px - ax - qx * t;
  const dz = pz - az - qz * t;
  return dx * dx + dz * dz;
}

function inRing(r: ArrayLike<number>, x: number, z: number): boolean {
  let hit = false;
  for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) {
    if (r[i + 1] > z !== r[j + 1] > z && x < ((r[j] - r[i]) * (z - r[i + 1])) / (r[j + 1] - r[i + 1]) + r[i]) hit = !hit;
  }
  return hit;
}

/** What people can't stand in or walk through: buildings, traffic, the sea, the Old City wall, tree trunks and fountains. */
class Obstacles {
  private readonly rings: { ring: Float64Array; x0: number; z0: number; x1: number; z1: number }[] = [];
  private readonly ringGrid = new CellGrid();
  private readonly roads: number[] = []; // ax, az, bx, bz, half
  private readonly roadGrid = new CellGrid();
  private readonly walks: number[] = []; // ax, az, bx, bz of mapped footways
  private readonly walkGrid = new CellGrid();
  private readonly round: number[] = []; // x, z, radius: tree trunks, fountain basins
  private readonly roundGrid = new CellGrid(16);
  private readonly greens: { ring: Float64Array; x0: number; z0: number; x1: number; z1: number }[] = [];
  private readonly greenGrid = new CellGrid(64);
  private readonly wall: number[] = []; // ax, az, bx, bz
  private wallHalf = 0;
  private readonly ids: number[] = [];

  constructor(
    data: CityData,
    private readonly terrain: Terrain,
    props: PropsData | null,
    landmarks: LandmarkData | null,
    private readonly solid: CollisionWorld | null,
    private readonly carriageway: ((x: number, z: number) => boolean) | null,
  ) {
    const s = 1 / data.precision;
    // Without the city's own collision (which knows which buildings the landmarks replace), the raw footprints.
    for (const b of solid ? [] : data.buildings) {
      if (b[2] * s > 2.5) continue; // raised: canopies and arches people walk under
      const ring = Float64Array.from(b[4][0], (v) => v * s);
      let [x0, z0, x1, z1] = [Infinity, Infinity, -Infinity, -Infinity];
      for (let i = 0; i < ring.length; i += 2) {
        x0 = Math.min(x0, ring[i]);
        x1 = Math.max(x1, ring[i]);
        z0 = Math.min(z0, ring[i + 1]);
        z1 = Math.max(z1, ring[i + 1]);
      }
      this.ringGrid.add(this.rings.push({ ring, x0, z0, x1, z1 }) - 1, x0, z0, x1, z1);
    }
    for (const [kind, polygon] of data.areas) {
      if (AREA_KINDS[kind] !== 'green') continue;
      const ring = Float64Array.from(polygon[0], (v) => v * s);
      let [x0, z0, x1, z1] = [Infinity, Infinity, -Infinity, -Infinity];
      for (let i = 0; i < ring.length; i += 2) {
        x0 = Math.min(x0, ring[i]);
        x1 = Math.max(x1, ring[i]);
        z0 = Math.min(z0, ring[i + 1]);
        z1 = Math.max(z1, ring[i + 1]);
      }
      this.greenGrid.add(this.greens.push({ ring, x0, z0, x1, z1 }) - 1, x0, z0, x1, z1);
    }
    for (const [cls, widthDm, line, , shiftDm] of data.roads) {
      const name = data.roadClasses[cls];
      const traffic = TRAFFIC.has(name);
      if (!traffic && !MAPPED_WALKS.has(name)) continue;
      const half = (widthDm * s) / 2;
      const shift = (shiftDm ?? 0) * s;
      for (let i = 2; i < line.length; i += 2) {
        let [ax, az, bx, bz] = [line[i - 2] * s, line[i - 1] * s, line[i] * s, line[i + 1] * s];
        if (traffic) {
          if (shift) {
            const l = Math.hypot(bx - ax, bz - az) || 1;
            const [rx, rz] = [-(bz - az) / l, (bx - ax) / l];
            [ax, az, bx, bz] = [ax + rx * shift, az + rz * shift, bx + rx * shift, bz + rz * shift];
          }
          const id = this.roads.push(ax, az, bx, bz, half) / 5 - 1;
          this.roadGrid.add(id, Math.min(ax, bx) - half, Math.min(az, bz) - half, Math.max(ax, bx) + half, Math.max(az, bz) + half);
        } else {
          const id = this.walks.push(ax, az, bx, bz) / 4 - 1;
          this.walkGrid.add(id, Math.min(ax, bx), Math.min(az, bz), Math.max(ax, bx), Math.max(az, bz));
        }
      }
    }
    if (props) {
      const ps = 1 / props.precision;
      const T = props.trees;
      for (let i = 0; i < T.length; i += 4) this.addRound(T[i] * ps, T[i + 1] * ps, 0.35);
      for (const f of props.fountains) {
        let [x, z] = [0, 0];
        for (let i = 0; i < f.length; i += 2) [x, z] = [x + f[i] * ps, z + f[i + 1] * ps];
        const n = f.length / 2;
        [x, z] = [x / n, z / n];
        let r = 2.5;
        for (let i = 0; i < f.length; i += 2) r = Math.max(r, Math.hypot(f[i] * ps - x, f[i + 1] * ps - z) + 0.6);
        this.addRound(x, z, r);
      }
    }
    if (landmarks) {
      const L = landmarks.oldCityWall.line;
      for (let i = 2; i < L.length; i += 2) this.wall.push(L[i - 2], L[i - 1], L[i], L[i + 1]);
      this.wallHalf = landmarks.oldCityWall.thickness;
      const t = landmarks.maidenTower;
      this.addRound(t.center[0], t.center[1], t.radius + 1);
    }
  }

  private addRound(x: number, z: number, r: number): void {
    const id = this.round.push(x, z, r) / 3 - 1;
    this.roundGrid.add(id, x - r, z - r, x + r, z + r);
  }

  /** The New Year fair's stalls on Fountain Square (kept out of all year: the walks are laid once). */
  private readonly fair = NEW_YEAR_ON ? fairLayout().footprints : null;

  /** Inside a building that comes down to the ground (or a landmark's walls, steps and podiums, or the fair's stalls)? */
  building(x: number, z: number): boolean {
    if (this.fair && inFair(x, z, this.fair)) return true;
    if (this.solid) return this.solid.buildingAt(x, z);
    for (const id of this.ringGrid.query(x, z, x, z, this.ids)) {
      const b = this.rings[id];
      if (x >= b.x0 && x <= b.x1 && z >= b.z0 && z <= b.z1 && inRing(b.ring, x, z)) return true;
    }
    return false;
  }

  /** On a carriageway our roads don't draw (the DriveAtBaku district's, often wider than OSM's streets)? */
  road(x: number, z: number): boolean {
    return this.carriageway?.(x, z) ?? false;
  }

  /** Within `extra` meters of a road's traffic (its drawn edge, plus extra), or on a carriageway our roads don't draw. */
  traffic(x: number, z: number, extra: number): boolean {
    if (this.road(x, z)) return true;
    for (const id of this.roadGrid.query(x - extra, z - extra, x + extra, z + extra, this.ids)) {
      const o = id * 5;
      const r = this.roads[o + 4] + extra;
      if (segDist2(x, z, this.roads[o], this.roads[o + 1], this.roads[o + 2], this.roads[o + 3]) < r * r) return true;
    }
    return false;
  }

  /** Does a mapped footway run alongside (dx, dz) within `reach` meters? */
  covered(x: number, z: number, dx: number, dz: number, reach: number): boolean {
    for (const id of this.walkGrid.query(x - reach, z - reach, x + reach, z + reach, this.ids)) {
      const o = id * 4;
      const [ax, az, bx, bz] = [this.walks[o], this.walks[o + 1], this.walks[o + 2], this.walks[o + 3]];
      const l = Math.hypot(bx - ax, bz - az);
      if (l < 1e-3 || Math.abs(((bx - ax) * dx + (bz - az) * dz) / l) < 0.8) continue;
      if (segDist2(x, z, ax, az, bx, bz) < reach * reach) return true;
    }
    return false;
  }

  /** On a lawn or in a park's planting? */
  green(x: number, z: number): boolean {
    for (const id of this.greenGrid.query(x, z, x, z, this.ids)) {
      const b = this.greens[id];
      if (x >= b.x0 && x <= b.x1 && z >= b.z0 && z <= b.z1 && inRing(b.ring, x, z)) return true;
    }
    return false;
  }

  wet(x: number, z: number): boolean {
    return this.terrain.heightAt(x, z) < 0.4;
  }

  /** Room for someone (or a small group, radius r) to stand at (x, z)? */
  free(x: number, z: number, r: number): boolean {
    if (this.wet(x, z) || this.traffic(x, z, r + 0.6)) return false;
    for (const [ox, oz] of [[0, 0], [r, 0], [-r, 0], [0, r], [0, -r]]) if (this.building(x + ox, z + oz)) return false;
    for (const id of this.roundGrid.query(x - r, z - r, x + r, z + r, this.ids)) {
      const o = id * 3;
      const d = this.round[o + 2] + r;
      if ((x - this.round[o]) ** 2 + (z - this.round[o + 1]) ** 2 < d * d) return false;
    }
    const w = this.wallHalf + r + 0.4;
    for (let i = 0; i < this.wall.length; i += 4) {
      if (segDist2(x, z, this.wall[i], this.wall[i + 1], this.wall[i + 2], this.wall[i + 3]) < w * w) return false;
    }
    return true;
  }
}

export interface Walkways {
  lanes: Lane[];
  /** Walkers per meter of each lane by day and after dark (0 where nobody should start: crossings, blocked lanes). */
  day: Float32Array;
  night: Float32Array;
  /** How far either side of a lane's line people walk, in meters. */
  spread: Float32Array;
  /** Living streets: walk along the right-hand edge, clear of the cars. */
  keepRight: Uint8Array;
  /** Half the width of furniture down a lane's middle (Tarqovu's benches), which walkers keep either side of; 0 for none. */
  median: Float32Array;
}

/** A small deterministic random number generator (mulberry32). */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const WIDE = { offset: 3.2, spread: 0.45 }; // past the street trees (1.7 m from the curb)
const NARROW = { offset: 2.35, spread: 0.25 };
const STEP = 2.5;

/**
 * Sidewalks along the streets whose own sidewalks aren't mapped: a line each
 * side, past the street trees, wherever it is clear of buildings, traffic and
 * the sea and no mapped footway runs alongside. Returns the runs as polylines
 * with the spread people walk across.
 */
/** A synthesized walkway: a polyline, how far either side of it people walk, and how many per meter. */
interface Run {
  pts: number[];
  spread: number;
  weight: number;
}

function sidewalkRuns(data: CityData, obstacles: Obstacles): Run[] {
  const s = 1 / data.precision;
  const runs: Run[] = [];
  for (const [cls, widthDm, line, , shiftDm] of data.roads) {
    if (!TRAFFIC.has(data.roadClasses[cls])) continue;
    const half = (widthDm * s) / 2;
    const shift = (shiftDm ?? 0) * s;
    // Sample the drawn centerline every few meters.
    const samples: number[] = []; // x, z, dx, dz
    for (let i = 2; i < line.length; i += 2) {
      const [ax, az, bx, bz] = [line[i - 2] * s, line[i - 1] * s, line[i] * s, line[i + 1] * s];
      const len = Math.hypot(bx - ax, bz - az);
      if (len < 0.05) continue;
      const [dx, dz] = [(bx - ax) / len, (bz - az) / len];
      const n = Math.max(1, Math.round(len / STEP));
      for (let k = i === 2 ? 0 : 1; k <= n; k++) {
        const t = k / n;
        samples.push(ax + (bx - ax) * t - dz * shift, az + (bz - az) * t + dx * shift, dx, dz);
      }
    }
    for (const side of [1, -1]) {
      let run: number[] = [];
      let mode = 0;
      const flush = () => {
        if (run.length >= 8) runs.push({ pts: run, spread: mode === 1 ? WIDE.spread : NARROW.spread, weight: SIDEWALK });
        run = [];
      };
      for (let i = 0; i < samples.length; i += 4) {
        const [x, z, dx, dz] = [samples[i], samples[i + 1], samples[i + 2], samples[i + 3]];
        const [rx, rz] = [-dz * side, dx * side]; // away from the street
        let found = 0;
        let qx = 0;
        let qz = 0;
        let covered = false;
        for (const [m, o] of [
          [1, WIDE],
          [2, NARROW],
        ] as const) {
          qx = x + rx * (half + o.offset);
          qz = z + rz * (half + o.offset);
          const edge = o.spread + 0.45;
          if (m === 1 && (covered = obstacles.covered(qx, qz, dx, dz, 6.5))) break;
          if (obstacles.wet(qx, qz) || obstacles.traffic(qx, qz, o.offset - 0.6)) continue;
          if (obstacles.building(qx, qz) || obstacles.building(qx + rx * edge, qz + rz * edge) || obstacles.building(qx - rx * edge, qz - rz * edge)) continue;
          found = m;
          break;
        }
        // Where the DriveAtBaku district's carriageway is wider than the mapped street, on his pavement beyond it.
        if (!found && !covered && obstacles.road(x + rx * (half + WIDE.offset), z + rz * (half + WIDE.offset))) {
          for (let off = half + WIDE.offset + 1; off <= half + WIDE.offset + 12; off++) {
            const [px, pz] = [x + rx * off, z + rz * off];
            if (obstacles.road(px, pz) || obstacles.road(px - rx * 1.2, pz - rz * 1.2)) continue;
            if (!obstacles.wet(px, pz) && !obstacles.traffic(px, pz, 0.6) && !obstacles.building(px, pz) && !obstacles.building(px + rx * 0.9, pz + rz * 0.9)) {
              [qx, qz, found] = [px, pz, 1];
            }
            break;
          }
        }
        if (found !== mode) {
          flush();
          mode = found;
        }
        if (found) run.push(qx, qz);
      }
      flush();
    }
  }
  return runs;
}

/**
 * The Boulevard's promenade: lines along the shore a few meters in from the
 * balustrade (followed through the bins standing by it), wherever the paving
 * reaches that far.
 */
function promenadeRuns(obstacles: Obstacles): Run[] {
  const runs: Run[] = [];
  let chain: number[] = []; // x, z, inland x, inland z of each bin
  const flush = () => {
    if (chain.length >= 12) {
      for (const inset of [2.4, 5.6, 9.5]) {
        let run: number[] = [];
        const end = () => {
          if (run.length >= 6) runs.push({ pts: run, spread: 1.2, weight: PROMENADE });
          run = [];
        };
        for (let i = 0; i < chain.length; i += 4) {
          const x = chain[i] + chain[i + 2] * (inset - 0.62);
          const z = chain[i + 1] + chain[i + 3] * (inset - 0.62);
          const paved = promenadeGround.contains(x, z) || (!obstacles.green(x, z) && !obstacles.traffic(x, z, 0.3));
          if (!paved || obstacles.wet(x, z) || obstacles.building(x, z)) end();
          else {
            // Bins can stand far apart: break the line where it would cut through a building between them.
            if (run.length && !clearLine(run[run.length - 2], run[run.length - 1], x, z, obstacles)) end();
            run.push(x, z);
          }
        }
        end();
      }
    }
    chain = [];
  };
  for (const item of promenadeFurniture()) {
    if (item.kind !== 'ringBin' && item.kind !== 'barrel') continue;
    const h = ((item.heading - (item.kind === 'ringBin' ? 90 : 0)) * Math.PI) / 180;
    const n = chain.length;
    if (n && Math.hypot(item.x - chain[n - 4], item.z - chain[n - 3]) > 32) flush();
    chain.push(item.x, item.z, -Math.sin(h), -Math.cos(h));
  }
  flush();
  return runs;
}

/** Straight walks across the city's squares between points round their edges. */
function plazaRuns(data: CityData, obstacles: Obstacles): Run[] {
  const s = 1 / data.precision;
  const runs: Run[] = [];
  for (const [kind, polygon] of data.areas) {
    if (AREA_KINDS[kind] !== 'plaza') continue;
    const ring = polygon[0].map((v) => v * s);
    const n = ring.length / 2;
    let area = 0;
    let perimeter = 0;
    let [cx, cz] = [0, 0];
    for (let i = 0, j = n - 1; i < n; j = i++) {
      area += ring[j * 2] * ring[i * 2 + 1] - ring[i * 2] * ring[j * 2 + 1];
      perimeter += Math.hypot(ring[i * 2] - ring[j * 2], ring[i * 2 + 1] - ring[j * 2 + 1]);
      cx += ring[i * 2] / n;
      cz += ring[i * 2 + 1] / n;
    }
    if (Math.abs(area) / 2 < 250) continue;
    // Gates spaced evenly round the edge, pulled a little inside.
    const count = Math.min(Math.max(Math.round(perimeter / 40), 3), 8);
    const gates: number[] = [];
    let walked = 0;
    let next = perimeter / count / 2;
    for (let i = 0; i < n && gates.length < count * 2; i++) {
      const [ax, az] = [ring[i * 2], ring[i * 2 + 1]];
      const [bx, bz] = [ring[((i + 1) % n) * 2], ring[((i + 1) % n) * 2 + 1]];
      const len = Math.hypot(bx - ax, bz - az);
      while (next <= walked + len && gates.length < count * 2) {
        const t = (next - walked) / (len || 1);
        let [x, z] = [ax + (bx - ax) * t, az + (bz - az) * t];
        const d = Math.hypot(cx - x, cz - z) || 1;
        [x, z] = [x + ((cx - x) / d) * Math.min(2.5, d / 3), z + ((cz - z) / d) * Math.min(2.5, d / 3)];
        if (inRing(ring, x, z) && obstacles.free(x, z, 0.4)) gates.push(x, z);
        next += perimeter / count;
      }
      walked += len;
    }
    for (let a = 0; a < gates.length; a += 2) {
      for (let b = a + 2; b < gates.length; b += 2) {
        const [ax, az, bx, bz] = [gates[a], gates[a + 1], gates[b], gates[b + 1]];
        const len = Math.hypot(bx - ax, bz - az);
        if (len < 8) continue;
        const pts: number[] = [];
        const steps = Math.ceil(len / 5);
        let ok = true;
        for (let k = 0; k <= steps && ok; k++) {
          const [x, z] = [ax + ((bx - ax) * k) / steps, az + ((bz - az) * k) / steps];
          ok = inRing(ring, x, z) && !obstacles.building(x, z) && !obstacles.traffic(x, z, 0.5) && (k === 0 || clearLine(pts[pts.length - 2], pts[pts.length - 1], x, z, obstacles));
          pts.push(x, z);
        }
        if (ok) runs.push({ pts, spread: 1.5, weight: PLAZA });
      }
    }
  }
  return runs;
}

function laneFrom(xs: number[], half: number, cls: number): Lane {
  const n = xs.length / 2;
  const pts = new Float32Array(xs);
  const cum = new Float32Array(n);
  for (let i = 1; i < n; i++) cum[i] = cum[i - 1] + Math.hypot(pts[i * 2] - pts[i * 2 - 2], pts[i * 2 + 1] - pts[i * 2 - 1]);
  const m = Math.floor(n / 2) * 2;
  return { pts, cum, length: cum[n - 1], from: -1, to: -1, next: [], reverse: -1, half, shift: 0, cls, oneway: false, mx: pts[m], mz: pts[m + 1] };
}

/** The share of a lane's length over water, and whether any of it runs through a building. */
function laneCheck(lane: Lane, obstacles: Obstacles, onLand: (x: number, z: number) => boolean): { wet: number; road: number; blocked: boolean } {
  const p = lane.pts;
  let wet = 0;
  let road = 0;
  let blocked = false;
  for (let i = 0; i + 3 < p.length; i += 2) {
    const [ax, az, bx, bz] = [p[i], p[i + 1], p[i + 2], p[i + 3]];
    const len = lane.cum[i / 2 + 1] - lane.cum[i / 2];
    if (!onLand((ax + bx) / 2, (az + bz) / 2)) wet += len;
    if (obstacles.road((ax + bx) / 2, (az + bz) / 2)) road += len;
    // Every 2 m or so, ends included: a path that runs up to a wall would walk people into it.
    const n = Math.max(1, Math.ceil(len / 2));
    for (let k = 0; k <= n && !blocked; k++) {
      const t = k / n;
      blocked = obstacles.building(ax + (bx - ax) * t, az + (bz - az) * t);
    }
  }
  return { wet: lane.length > 0 ? wet / lane.length : 0, road: lane.length > 0 ? road / lane.length : 0, blocked };
}

/**
 * The network people walk: mapped paths (any stretch that runs through a
 * building left out), and synthesized sidewalks, joined at street corners and
 * across side streets where they meet.
 */
function buildWalkways(data: CityData, obstacles: Obstacles, onLand: (x: number, z: number) => boolean): Walkways {
  const network = buildNetwork(data, new Set(Object.keys(PATHS)), false);
  const lanes = network.lanes;
  const classOf = lanes.map((l) => data.roadClasses[l.cls]);
  const blocked = new Uint8Array(lanes.length);
  const wetShare = new Float32Array(lanes.length);
  lanes.forEach((lane, i) => {
    const c = laneCheck(lane, obstacles, onLand);
    // A mapped sidewalk that the DriveAtBaku district's wider carriageway covers (a crossing is short).
    const onRoad = c.road > 0.6 && lane.length > 20 && classOf[i] !== 'living_street';
    blocked[i] = c.blocked || onRoad ? 1 : 0;
    wetShare[i] = c.wet;
  });
  for (const lane of lanes) lane.next = lane.next.filter((j) => !blocked[j]);

  // Synthesized sidewalks: both directions of each run, then the links between them.
  const first = lanes.length;
  const runs = [...sidewalkRuns(data, obstacles), ...promenadeRuns(obstacles), ...plazaRuns(data, obstacles)];
  const spreads: number[] = [];
  const weights: number[] = [];
  for (const run of runs) {
    const rev: number[] = [];
    for (let k = run.pts.length - 2; k >= 0; k -= 2) rev.push(run.pts[k], run.pts[k + 1]);
    const a = lanes.push(laneFrom(run.pts, run.spread, -1)) - 1;
    const b = lanes.push(laneFrom(rev, run.spread, -1)) - 1;
    lanes[a].reverse = b;
    lanes[b].reverse = a;
    spreads.push(run.spread, run.spread);
    weights.push(run.weight, run.weight);
  }
  const synthetic = lanes.length;
  const starts = new CellGrid(24);
  for (let i = first; i < synthetic; i++) starts.add(i, lanes[i].pts[0], lanes[i].pts[1], lanes[i].pts[0], lanes[i].pts[1]);
  const ids: number[] = [];
  const connectorSpread: number[] = [];
  for (let i = first; i < synthetic; i++) {
    const lane = lanes[i];
    const p = lane.pts;
    const n = p.length;
    const [ex, ez] = [p[n - 2], p[n - 1]];
    const el = Math.hypot(ex - p[n - 4], ez - p[n - 3]) || 1;
    const [dx, dz] = [(ex - p[n - 4]) / el, (ez - p[n - 3]) / el];
    for (const j of starts.query(ex - 25, ez - 25, ex + 25, ez + 25, ids)) {
      if (j === i || j === lane.reverse || lane.next.includes(j)) continue;
      const q = lanes[j].pts;
      const [gx, gz] = [q[0] - ex, q[1] - ez];
      const gap = Math.hypot(gx, gz);
      const ql = Math.hypot(q[2] - q[0], q[3] - q[1]) || 1;
      const [sx, sz] = [(q[2] - q[0]) / ql, (q[3] - q[1]) / ql];
      // Round the corner of a block, or straight on across a side street.
      const corner = gap < 7 && dx * sx + dz * sz > -0.3;
      const across = gap < 25 && (dx * gx + dz * gz) / (gap || 1) > 0.92 && dx * sx + dz * sz > 0.85;
      if (!corner && !across) continue;
      if (gap < 0.6) {
        lane.next.push(j);
        continue;
      }
      if (!clearLine(ex, ez, q[0], q[1], obstacles)) continue; // round the corner of a building, not through it
      // A crossing: a short lane of its own from this end to the next start.
      const c = lanes.push(laneFrom([ex, ez, q[0], q[1]], Math.min(lane.half, lanes[j].half), -1)) - 1;
      lanes[c].next = [j];
      connectorSpread.push(lanes[c].half);
      lane.next.push(c);
    }
  }

  const count = lanes.length;
  const day = new Float32Array(count);
  const night = new Float32Array(count);
  const spread = new Float32Array(count);
  const keepRight = new Uint8Array(count);
  const median = new Float32Array(count);
  const street = tarqovu();
  for (let i = 0; i < count; i++) {
    const lane = lanes[i];
    const b = busyness(lane.mx, lane.mz);
    let w = 0;
    if (i < first) {
      const cls = classOf[i];
      w = blocked[i] ? 0 : PATHS[cls] * (1 - (1 - OVER_WATER) * wetShare[i]);
      spread[i] = cls === 'pedestrian' ? lane.half * 0.75 : Math.min(lane.half * 0.7, 1.2);
      keepRight[i] = cls === 'living_street' ? 1 : 0;
      // Tarqovu: people walk the whole width, facade to facade (narrowed below where walls come close),
      // either side of the benches and lamps down its middle.
      const on = cls === 'pedestrian' ? street?.locate(lane.mx, lane.mz) : null;
      if (on) {
        spread[i] = Math.max(Math.min(on.station.left, on.station.right) - 1.2, spread[i]);
        if (tarqovuFurnished(lane.mx, lane.mz)) median[i] = 1.1;
      }
    } else if (i < synthetic) {
      w = weights[i - first];
      spread[i] = spreads[i - first];
    } else {
      spread[i] = connectorSpread[i - synthetic];
    }
    day[i] = w * b.day;
    night[i] = w * b.night;
  }
  // Narrow lanes where a wall or a landmark comes close, so nobody walking at the edge brushes through it.
  for (let i = 0; i < count; i++) {
    const rev = lanes[i].reverse;
    if (rev >= 0 && rev < i) spread[i] = spread[rev];
    else spread[i] = fitSpread(lanes[i], spread[i], obstacles);
  }
  return { lanes, day, night, spread, keepRight, median };
}

/** Half a person's width, kept clear of walls past the edge of a lane. */
const SHOULDER = 0.3;

/** Does the straight line between two points stay out of buildings? */
function clearLine(ax: number, az: number, bx: number, bz: number, obstacles: Obstacles): boolean {
  const n = Math.ceil(Math.hypot(bx - ax, bz - az) / 0.8);
  for (let k = 0; k <= n; k++) if (obstacles.building(ax + ((bx - ax) * k) / n, az + ((bz - az) * k) / n)) return false;
  return true;
}

/** The widest spread up to `spread` whose edges (plus a shoulder) stay out of buildings all along the lane. */
function fitSpread(lane: Lane, spread: number, obstacles: Obstacles): number {
  const p = lane.pts;
  let sp = spread;
  for (let i = 0; i + 3 < p.length && sp > 0; i += 2) {
    const [ax, az, bx, bz] = [p[i], p[i + 1], p[i + 2], p[i + 3]];
    const len = Math.hypot(bx - ax, bz - az);
    if (len < 1e-3) continue;
    const [nx, nz] = [-(bz - az) / len, (bx - ax) / len];
    const n = Math.ceil(len / 1.2);
    for (let k = 0; k <= n && sp > 0; k++) {
      const [x, z] = [ax + ((bx - ax) * k) / n, az + ((bz - az) * k) / n];
      while (sp > 0) {
        const o = sp + SHOULDER;
        if (!obstacles.building(x + nx * o, z + nz * o) && !obstacles.building(x - nx * o, z - nz * o)) break;
        sp = Math.max(sp - 0.2, 0);
      }
    }
  }
  return sp;
}

/** Someone who stays put: where, facing which way, and doing what. */
export interface Seat {
  x: number;
  y: number;
  z: number;
  /** Turn about +Y of the model (which faces -Z). */
  heading: number;
  pose: number;
  /** Height of the seat above the ground, for sitters. */
  seat: number;
  child?: boolean;
  phone?: boolean;
}

/** A bench, a bit of balustrade, a bus stop, a group: everyone there comes and goes together. */
export interface Spot {
  x: number;
  z: number;
  seats: Seat[];
  /** Chance it's occupied in the afternoon and late in the evening. */
  day: number;
  night: number;
}

export interface PeopleSources {
  props?: PropsData | null;
  landmarks?: LandmarkData | null;
  busStops?: BusStopsData | null;
  /** The city's walls as built, landmarks included: nobody walks or stands inside them. */
  collision?: CollisionWorld | null;
  /** Carriageway our roads don't draw (the DriveAtBaku district's): nobody walks along it or stands on it. */
  carriageway?: ((x: number, z: number) => boolean) | null;
  /** The junctions' crossings and their lights' clock (crossroads.ts): walkers cross on the stripes and obey the lights. */
  crossroads?: { readonly layout: JunctionLayout; readonly time: number } | null;
}

const facing = (fx: number, fz: number) => Math.atan2(-fx, -fz);
const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), hi);

/** Seats along a bench of the given kind (classic cast-iron or the newer stone and teak). */
const BENCHES = {
  classic: { seats: [-0.55, 0, 0.55], height: 0.455, back: -0.05 },
  modern: { seats: [-0.5, 0, 0.5], height: 0.418, back: -0.06 },
};

/** Everyone's spots, generated once. */
function buildSpots(terrain: Terrain, walkways: Walkways, obstacles: Obstacles, sources: PeopleSources): Spot[] {
  const spots: Spot[] = [];
  const r = rng(20261217);
  const pick = <T>(list: readonly T[]) => list[Math.floor(r() * list.length)];

  // Benches: one to three people, mostly at the ends, some on their phones.
  const bench = (x: number, z: number, y: number, headingDeg: number, kind: keyof typeof BENCHES) => {
    const b = BENCHES[kind];
    const h = (headingDeg * Math.PI) / 180;
    const [ax, az, fx, fz] = [Math.cos(h), -Math.sin(h), Math.sin(h), Math.cos(h)];
    const roll = r();
    const n = roll < 0.55 ? 1 : roll < 0.88 ? 2 : 3;
    const order = n === 1 ? [pick([0, 2, 2, 1])] : n === 2 ? (r() < 0.6 ? pick([[0, 1], [1, 2]]) : [0, 2]) : [0, 1, 2];
    const seats: Seat[] = order.map((k) => {
      const sx = b.seats[k] + (r() - 0.5) * 0.08;
      return { x: x + ax * sx + fx * b.back, y: y + b.height, z: z + az * sx + fz * b.back, heading: facing(fx, fz) + (r() - 0.5) * 0.3, pose: POSE.sit, seat: b.height, phone: r() < 0.25, child: n > 1 && r() < 0.12 };
    });
    const busy = busyness(x, z);
    spots.push({ x, z, seats, day: clamp(0.12 + 0.1 * busy.day, 0.15, 0.7), night: clamp(0.04 + 0.08 * busy.night, 0.03, 0.5) });
  };
  const props = sources.props;
  if (props) {
    const ps = 1 / props.precision;
    const B = props.benches;
    for (let i = 0; i < B.length; i += 3) {
      const [x, z] = [B[i] * ps, B[i + 1] * ps];
      // The promenade's own benches are added below, and Tarqovu's and Sahil garden's.
      if (promenadeGround.contains(x, z) || tarqovuFurnished(x, z) || sahilFurnished(x, z)) continue;
      bench(x, z, terrain.heightAt(x, z), B[i + 2], 'classic');
    }
  }
  for (const b of tarqovuBenches()) bench(b.x, b.z, terrain.heightAt(b.x, b.z), b.heading, 'classic');
  for (const b of sahilBenches()) bench(b.x, b.z, terrain.heightAt(b.x, b.z), b.heading, 'classic');
  // The Crescent plaza's benches (not on phones, where the people near the camera cost more than they add there).
  if (!QUALITY.low) for (const b of crescentBenches()) bench(b.x, b.z, terrain.heightAt(b.x, b.z), b.heading, 'modern');
  for (const item of promenadeFurniture()) {
    const y = item.y ?? terrain.heightAt(item.x, item.z);
    if (item.kind === 'bench' || item.kind === 'benchModern') {
      bench(item.x, item.z, y, item.heading, item.kind === 'bench' ? 'classic' : 'modern');
    } else if (item.kind === 'ringBin' || item.kind === 'barrel') {
      // At the balustrade next to the bins: hands on the rail, looking out to sea (a few take pictures).
      const h = ((item.heading - (item.kind === 'ringBin' ? 90 : 0)) * Math.PI) / 180;
      const [sx, sz] = [Math.sin(h), Math.cos(h)];
      for (const along of [-1, 1]) {
        if (r() < 0.35) continue;
        const d = along * (1.3 + r() * 0.8);
        const couple = r() < 0.4;
        const seats: Seat[] = [];
        for (let k = 0; k < (couple ? 2 : 1); k++) {
          const a = d + k * along * 0.62;
          const x = item.x + sx * 0.7 + sz * a;
          const z = item.z + sz * 0.7 - sx * a;
          seats.push({ x, y, z, heading: facing(sx, sz) + (r() - 0.5) * 0.35, pose: r() < 0.14 ? POSE.photo : POSE.rail, seat: 0 });
        }
        const busy = busyness(item.x, item.z);
        spots.push({ x: item.x, z: item.z, seats, day: clamp(0.15 + 0.08 * busy.day, 0.2, 0.6), night: clamp(0.08 + 0.1 * busy.night, 0.05, 0.6) });
      }
    }
  }

  // Bus stops: a few waiting, some on the shelter's bench, the rest standing by the curb.
  const stops = sources.busStops;
  if (stops) {
    const S = stops.stops;
    const ss = 1 / stops.precision;
    const L = STOP_LAYOUT;
    for (let i = 0; i < S.length; i += 5) {
      const [x, z, hd, kind, setback] = [S[i] * ss, S[i + 1] * ss, (S[i + 2] * Math.PI) / 180, S[i + 3], S[i + 4] * ss];
      const [dx, dz] = [-Math.sin(hd), -Math.cos(hd)];
      const [nx, nz] = [-dz, dx]; // back from the curb
      const at = (along: number, back: number) => [x + dx * along + nx * back, z + dz * along + nz * back];
      const seats: Seat[] = [];
      const y = terrain.heightAt(x + nx * 2, z + nz * 2);
      if (kind === 1) {
        const mid = (L.shelterFrom + L.shelterTo) / 2;
        for (const lx of [-1.75, -0.75, 0.25]) {
          if (r() < 0.6) continue;
          const [px, pz] = at(mid + lx, setback + 1.24);
          seats.push({ x: px, y: y + 0.461, z: pz, heading: facing(-nx, -nz), pose: POSE.sit, seat: 0.461, phone: r() < 0.35 });
        }
      }
      const standing = 1 + Math.floor(r() * 3);
      for (let k = 0; k < standing; k++) {
        const along = kind === 1 && setback > 1.0 ? -6 + r() * 6 : 0.6 + r() * 2.5;
        const back = kind === 1 && setback > 1.0 ? 0.5 + r() * (setback - 0.8) : 0.9 + r() * 1.2;
        const [px, pz] = at(along, back);
        const look = r() < 0.5 ? facing(-nx, -nz) : facing(-dx, -dz); // at the road, or for the bus
        seats.push({ x: px, y: terrain.heightAt(px, pz), z: pz, heading: look + (r() - 0.5) * 0.5, pose: r() < 0.35 ? POSE.phone : POSE.stand, seat: 0 });
      }
      spots.push({ x, z, seats, day: 0.75, night: 0.3 });
    }
  }

  // Landmarks: people taking pictures (often of each other) and looking up.
  const lm = sources.landmarks;
  const sights: [number, number, number, number, number][] = [
    // x, z, nearest and farthest distance, how many
    [lm?.maidenTower.center[0] ?? 1.3, lm?.maidenTower.center[1] ?? -5.3, 15, 42, 16],
    [-77, -295, 9, 26, 6], // the Double Gates
    [lm?.flagSquare.pole[0] ?? 672, lm?.flagSquare.pole[1] ?? 2412, 30, 95, 14],
    [12, 869, 35, 90, 7], // Deniz Mall
    [-60, -522, 7, 18, 6], // Fountain Square's fountain
    [726.7, -781.6, 12.5, 19, 5], // Sahil garden's fountain
    [1310, -856, 45, 110, 5], // Government House
    [-350, -6, 14, 35, 5], // the Palace of the Shirvanshahs
    [-644, 1167, 8, 26, 6], // the Eternal Flame
    [1803, -633, 60, 140, 4], // the Crescent Hotel
  ];
  for (const [tx, tz, r0, r1, count] of sights) {
    for (let k = 0; k < count; k++) {
      for (let attempt = 0; attempt < 8; attempt++) {
        const a = r() * Math.PI * 2;
        const d = r0 + r() * (r1 - r0);
        const [x, z] = [tx + Math.sin(a) * d, tz - Math.cos(a) * d];
        if (!obstacles.free(x, z, 0.6)) continue;
        const [fx, fz] = [(tx - x) / d, (tz - z) / d];
        const seats: Seat[] = [];
        const photo = r() < 0.7;
        seats.push({ x, y: terrain.heightAt(x, z), z, heading: facing(fx, fz), pose: photo ? POSE.photo : POSE.look, seat: 0 });
        if (photo && r() < 0.6) {
          // Someone posing between the camera and the sight, facing the camera.
          const g = 2.5 + r() * 1.5;
          const subjects = r() < 0.3 ? 2 : 1;
          for (let j = 0; j < subjects; j++) {
            const off = subjects === 2 ? (j - 0.5) * 0.6 : 0;
            const [px, pz] = [x + fx * g - fz * off, z + fz * g + fx * off];
            if (obstacles.free(px, pz, 0.4)) seats.push({ x: px, y: terrain.heightAt(px, pz), z: pz, heading: facing(-fx, -fz) + (r() - 0.5) * 0.3, pose: POSE.stand, seat: 0, child: j === 1 && r() < 0.3 });
          }
        } else if (r() < 0.5) {
          const [px, pz] = [x + fz * 0.65, z - fx * 0.65];
          if (obstacles.free(px, pz, 0.4)) seats.push({ x: px, y: terrain.heightAt(px, pz), z: pz, heading: facing(fx, fz) + (r() - 0.5) * 0.4, pose: POSE.look, seat: 0 });
        }
        spots.push({ x, z, seats, day: 0.8, night: 0.45 });
        break;
      }
    }
  }

  // People standing together and talking where the walkers are, more where it's busy.
  const { lanes, day, night } = walkways;
  const sample = { x: 0, z: 0, dx: 0, dz: 0 };
  for (let i = 0; i < lanes.length; i++) {
    const lane = lanes[i];
    if (lane.reverse >= 0 && lane.reverse < i) continue;
    const expected = lane.length * day[i] * 0.0017;
    let n = Math.floor(expected + r());
    while (n-- > 0) {
      const size = r() < 0.06 ? 1 : r() < 0.55 ? 2 : r() < 0.75 ? 3 : 4;
      const radius = 0.4 + 0.09 * size;
      // Off to the side, out of the walkers' way.
      const across = (r() < 0.5 ? -1 : 1) * (walkways.spread[i] + radius + 0.55);
      sampleLane(lane, r() * lane.length, across, 0, sample);
      if (!obstacles.free(sample.x, sample.z, radius + 0.35)) continue;
      const seats: Seat[] = [];
      const turn = r() * Math.PI * 2;
      const kid = size >= 2 && r() < 0.1;
      for (let k = 0; k < size; k++) {
        const a = turn + (k / size) * Math.PI * 2 + (r() - 0.5) * 0.5;
        const [px, pz] = size === 1 ? [sample.x, sample.z] : [sample.x + Math.sin(a) * radius, sample.z - Math.cos(a) * radius];
        const heading = size === 1 ? r() * Math.PI * 2 : facing(sample.x - px, sample.z - pz) + (r() - 0.5) * 0.4;
        const roll = r();
        const pose = size === 1 ? POSE.phone : roll < 0.7 ? POSE.chat : roll < 0.9 ? POSE.stand : POSE.phone;
        seats.push({ x: px, y: terrain.heightAt(px, pz), z: pz, heading, pose: kid && k === size - 1 ? POSE.stand : pose, seat: 0, child: kid && k === size - 1 });
      }
      spots.push({ x: sample.x, z: sample.z, seats, day: 0.85, night: 0.85 * clamp(night[i] / Math.max(day[i], 1e-6), 0.08, 1) });
    }
  }
  return spots;
}

export interface Places {
  walkways: Walkways;
  spots: Spot[];
}

/** Builds the walking network and the spots from the city data and the furniture already placed. */
export function buildPlaces(
  data: CityData,
  terrain: Terrain,
  onLand: (x: number, z: number) => boolean,
  sources: PeopleSources,
): Places {
  const obstacles = new Obstacles(data, terrain, sources.props ?? null, sources.landmarks ?? null, sources.collision ?? null, sources.carriageway ?? null);
  const walkways = buildWalkways(data, obstacles, onLand);
  const spots = buildSpots(terrain, walkways, obstacles, sources);
  return { walkways, spots };
}
