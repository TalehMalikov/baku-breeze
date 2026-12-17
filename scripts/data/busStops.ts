/**
 * BakuBus stops for public/data/busStops.json.
 *
 * Where OpenStreetMap's bus stops (highway=bus_stop nodes) were downloaded,
 * each is moved onto the curb of the nearest bus road on its side. Otherwise
 * stops are placed by rule along the main roads, the way Baku spaces them:
 * on each side of the street every 400-500 meters, out of the junctions
 * (preferably just past one), on a straight stretch of curb. A stop gets a
 * shelter where the sidewalk has room for one, clear of buildings, other
 * roads, trees, lamps and benches; otherwise just the sign on its pole.
 *
 * All randomness is seeded, so the output is the same on every run.
 */
import type { Road } from '../../src/data/cityData.ts';
import { BUS_ROAD_CLASSES, BUS_STOP_KINDS, STOP_LAYOUT, type BusStopsData } from '../../src/data/busStopsData.ts';
import type { PropsData } from '../../src/data/propsData.ts';
import { buildNetwork, sampleLane, type Lane } from '../../src/world/network.ts';
import type { BuildingOut } from './buildings.ts';
import { pointInRing, type Pt } from './geometry.ts';
import type { OsmElement, PolyPts } from './osm.ts';
import { project } from '../../src/data/geo.ts';

/** The classes the traffic drives on (src/world/traffic.ts): its lanes split where these meet. */
const DRIVEN = ['trunk', 'trunk_link', 'primary', 'primary_link', 'secondary', 'secondary_link', 'tertiary', 'tertiary_link', 'residential', 'unclassified', 'living_street'];
/** Stops go along these (not on the ramps). */
const STOP_ROADS = new Set(['trunk', 'primary', 'secondary', 'tertiary']);
const SPACING = 360; // meters between stops along the same side of a street, at least
const AFTER_JUNCTION = 26; // meters from the stretch's start to the pole, at least (the bus pulls in before it)...
const BEFORE_JUNCTION = 16; // ...and from the pole to the stretch's end
const SETBACKS = [1.2, 2.5, 3.3]; // meters from the curb to the shelter's front, tried in turn
const CELL = 16;

type P = [number, number]; // world x, z

class Grid<T> {
  private readonly cells = new Map<string, T[]>();
  add(item: T, minX: number, minZ: number, maxX: number, maxZ: number): void {
    for (let gx = Math.floor(minX / CELL); gx <= Math.floor(maxX / CELL); gx++) {
      for (let gz = Math.floor(minZ / CELL); gz <= Math.floor(maxZ / CELL); gz++) {
        const k = `${gx},${gz}`;
        const list = this.cells.get(k);
        if (list) list.push(item);
        else this.cells.set(k, [item]);
      }
    }
  }
  near(x: number, z: number, r: number): Set<T> {
    const out = new Set<T>();
    for (let gx = Math.floor((x - r) / CELL); gx <= Math.floor((x + r) / CELL); gx++) {
      for (let gz = Math.floor((z - r) / CELL); gz <= Math.floor((z + r) / CELL); gz++) {
        for (const item of this.cells.get(`${gx},${gz}`) ?? []) out.add(item);
      }
    }
    return out;
  }
}

function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function segDist(px: number, pz: number, ax: number, az: number, bx: number, bz: number): number {
  const dx = bx - ax;
  const dz = bz - az;
  const l2 = dx * dx + dz * dz;
  const t = l2 > 0 ? Math.min(Math.max(((px - ax) * dx + (pz - az) * dz) / l2, 0), 1) : 0;
  return Math.hypot(px - ax - t * dx, pz - az - t * dz);
}

function ringDist(p: P, ring: P[]): number {
  let d = Infinity;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) d = Math.min(d, segDist(p[0], p[1], ring[j][0], ring[j][1], ring[i][0], ring[i][1]));
  return d;
}

interface Candidate {
  x: number;
  z: number;
  dx: number;
  dz: number;
  kind: number;
  setback: number;
  rank: number;
}

export function processBusStops(
  roads: Road[],
  roadClasses: string[],
  buildings: BuildingOut[],
  land: PolyPts[],
  props: PropsData,
  extra: OsmElement[],
): BusStopsData {
  const random = rng(20261217);
  const s = 1 / 10;

  // What a stop must keep clear of: buildings, the surface of every road and path, trees, lamps, benches.
  const buildingGrid = new Grid<P[]>();
  for (const b of buildings) {
    if (b.minHeight > 2) continue; // canopies and bridges overhead are fine
    const ring = b.poly[0].map(([x, n]) => [x, -n] as P);
    const xs = ring.map((p) => p[0]);
    const zs = ring.map((p) => p[1]);
    buildingGrid.add(ring, Math.min(...xs), Math.min(...zs), Math.max(...xs), Math.max(...zs));
  }
  interface Seg { ax: number; az: number; bx: number; bz: number; half: number }
  const roadGrid = new Grid<Seg>();
  for (const [, width, line, , shiftDm] of roads) {
    const half = (width * s) / 2;
    const shift = (shiftDm ?? 0) * s;
    const n = line.length / 2;
    const pts: P[] = [];
    for (let i = 0; i < n; i++) {
      // Drawn shifted to the right of the point order (one half of a dual carriageway).
      const a = Math.max(i - 1, 0);
      const b = Math.min(i + 1, n - 1);
      const dx = (line[b * 2] - line[a * 2]) * s;
      const dz = (line[b * 2 + 1] - line[a * 2 + 1]) * s;
      const len = Math.hypot(dx, dz) || 1;
      pts.push([line[i * 2] * s - (dz / len) * shift, line[i * 2 + 1] * s + (dx / len) * shift]);
    }
    for (let i = 1; i < n; i++) {
      const [a, b] = [pts[i - 1], pts[i]];
      roadGrid.add({ ax: a[0], az: a[1], bx: b[0], bz: b[1], half }, Math.min(a[0], b[0]) - half, Math.min(a[1], b[1]) - half, Math.max(a[0], b[0]) + half, Math.max(a[1], b[1]) + half);
    }
  }
  const points = (flat: number[], stride: number): Grid<P> => {
    const grid = new Grid<P>();
    for (let i = 0; i < flat.length; i += stride) {
      const p: P = [flat[i] / props.precision, flat[i + 1] / props.precision];
      grid.add(p, p[0], p[1], p[0], p[1]);
    }
    return grid;
  };
  const trees = points(props.trees, 4);
  const lamps = points(props.lamps, 4);
  const benches = points(props.benches, 3);
  const landRings = land.map((poly) => poly.map((ring) => ring.map(([x, n]) => [x, -n] as Pt)));
  const onLand = (x: number, z: number) => landRings.some((poly) => pointInRing([x, z], poly[0]) && !poly.slice(1).some((h) => pointInRing([x, z], h)));
  const onRoad = (x: number, z: number, margin: number) => {
    for (const g of roadGrid.near(x, z, 12)) if (segDist(x, z, g.ax, g.az, g.bx, g.bz) < g.half + margin) return true;
    return false;
  };
  const inBuilding = (x: number, z: number, margin: number) => {
    for (const ring of buildingGrid.near(x, z, margin + 1)) if (pointInRing([x, z], ring) || ringDist([x, z], ring) < margin) return true;
    return false;
  };

  /** Whether a rectangle beside the curb (u along it from the pole, v back from it) is clear for a structure. */
  const clear = (c: Candidate, u0: number, u1: number, v0: number, v1: number, margins: { tree: number; lamp: number; bench: number }): boolean => {
    const { x, z, dx, dz } = c;
    const nx = -dz; // to the right of travel: away from the road
    const nz = dx;
    const at = (u: number, v: number): P => [x + dx * u + nx * v, z + dz * u + nz * v];
    const steps = (a: number, b: number) => Math.max(1, Math.ceil((b - a) / 0.45));
    const nu = steps(u0, u1);
    const nv = steps(v0, v1);
    for (let i = 0; i <= nu; i++) {
      for (let j = 0; j <= nv; j++) {
        const [px, pz] = at(u0 + ((u1 - u0) * i) / nu, v0 + ((v1 - v0) * j) / nv);
        if (!onLand(px, pz) || onRoad(px, pz, 0.1) || inBuilding(px, pz, 0.25)) return false;
      }
    }
    // Distance from a point to the rectangle, in its own frame.
    const [cx, cz] = at((u0 + u1) / 2, (v0 + v1) / 2);
    const reach = Math.hypot(u1 - u0, v1 - v0) / 2 + 1.5;
    const away = (p: P): number => {
      const u = (p[0] - x) * dx + (p[1] - z) * dz;
      const v = (p[0] - x) * nx + (p[1] - z) * nz;
      return Math.hypot(Math.max(u0 - u, 0, u - u1), Math.max(v0 - v, 0, v - v1));
    };
    for (const [grid, m] of [[trees, margins.tree], [lamps, margins.lamp], [benches, margins.bench]] as const) {
      for (const p of grid.near(cx, cz, reach)) if (away(p) < m) return false;
    }
    return true;
  };

  /** A stop at curb point (x, z) heading (dx, dz): a shelter if it fits, else a pole, or null. */
  const fit = (x: number, z: number, dx: number, dz: number, rank: number): Candidate | null => {
    const c: Candidate = { x, z, dx, dz, kind: 0, setback: 0, rank };
    const L = STOP_LAYOUT;
    // Room for the waiting passengers between the curb and the shelter, and for the pole.
    if (!clear(c, -0.5, 0.5, L.poleSetback - 0.3, L.poleSetback + 0.3, { tree: 0.6, lamp: 0.5, bench: 0.6 })) return null;
    for (const setback of SETBACKS) {
      if (!clear(c, L.shelterFrom, L.shelterTo, 0.3, setback, { tree: 0, lamp: 0, bench: 0.3 })) continue;
      if (!clear(c, L.shelterFrom - 0.2, L.shelterTo + 0.2, setback, setback + L.shelterDepth + 0.2, { tree: 0.7, lamp: 0.45, bench: 1 })) continue;
      c.kind = BUS_STOP_KINDS.indexOf('shelter');
      c.setback = setback;
      return c;
    }
    c.kind = BUS_STOP_KINDS.indexOf('pole');
    return c;
  };

  const network = buildNetwork({ roads, roadClasses, precision: 10 }, new Set(DRIVEN), true);
  const stopLanes = network.lanes.filter((l) => STOP_ROADS.has(roadClasses[l.cls]) && !(l.oneway && l.shift < -0.05));
  /** Meters right of the lane's line to its curb (on a dual carriageway's half, the outer one). */
  const curb = (l: Lane) => (l.oneway ? l.half + l.shift : l.half);
  const sample = { x: 0, z: 0, dx: 0, dz: 0 };
  const candidates: Candidate[] = [];

  // OpenStreetMap's own stops, if they were downloaded: moved onto the nearest bus road's curb on their side.
  const busLanes = network.lanes.filter((l) => BUS_ROAD_CLASSES.includes(roadClasses[l.cls]) && !(l.oneway && l.shift < -0.05));
  for (const el of extra) {
    if (el.type !== 'node' || el.tags?.highway !== 'bus_stop') continue;
    const n = el as unknown as { lat: number; lon: number };
    const { x, z } = project(n.lat, n.lon);
    let best: { lane: Lane; at: number; d: number } | null = null;
    for (const lane of busLanes) {
      for (let i = 0; i + 3 < lane.pts.length; i += 2) {
        const [ax, az, bx, bz] = [lane.pts[i], lane.pts[i + 1], lane.pts[i + 2], lane.pts[i + 3]];
        const len = Math.hypot(bx - ax, bz - az) || 1;
        const along = ((x - ax) * (bx - ax) + (z - az) * (bz - az)) / len;
        // On the right of travel, roughly at the curb, beside this segment.
        const right = ((x - ax) * -(bz - az) + (z - az) * (bx - ax)) / len;
        const d = Math.abs(right - curb(lane)) + Math.max(-along, along - len, 0);
        if (right > 0 && d < 14 && (!best || d < best.d)) best = { lane, at: lane.cum[i / 2] + Math.min(Math.max(along, 0), len), d };
      }
    }
    if (!best) continue;
    // The nearest spot within a few meters with a clear curb.
    for (const shift of [0, 3, -3, 6, -6, 9, -9]) {
      const at = Math.min(Math.max(best.at + shift, 6), best.lane.length - 6);
      sampleLane(best.lane, at, curb(best.lane), 0, sample);
      const c = fit(sample.x, sample.z, sample.dx, sample.dz, -1);
      if (c) {
        candidates.push(c);
        break;
      }
    }
  }
  const real = candidates.length;

  if (!real) {
    for (const lane of stopLanes) {
      const edge = curb(lane);
      let seg = 0;
      for (let at = AFTER_JUNCTION; at <= lane.length - BEFORE_JUNCTION; at += 4) {
        // Straight curb from where the bus starts pulling in to just past the pole.
        sampleLane(lane, Math.max(at - 24, 0), 0, 0, sample);
        const [bx, bz] = [sample.dx, sample.dz];
        sampleLane(lane, Math.min(at + 6, lane.length), 0, 0, sample);
        const [fx, fz] = [sample.dx, sample.dz];
        seg = sampleLane(lane, at, edge, seg, sample);
        if (bx * sample.dx + bz * sample.dz < 0.985 || fx * sample.dx + fz * sample.dz < 0.985) continue;
        // Mostly just past a junction, the way most of Baku's stops stand.
        const c = fit(sample.x, sample.z, sample.dx, sample.dz, random() + (at < 70 ? 0 : 0.6));
        if (c) candidates.push(c);
      }
    }
  }

  // Shelters first, then poles where no shelter fits; never two on the same side of a street too close.
  candidates.sort((a, b) => b.kind - a.kind || a.rank - b.rank);
  const chosen: Candidate[] = [];
  const near = new Grid<Candidate>();
  for (const c of candidates) {
    let ok = true;
    for (const o of near.near(c.x, c.z, SPACING)) {
      const ex = o.x - c.x;
      const ez = o.z - c.z;
      const d = Math.hypot(ex, ez);
      if (d < 40) ok = false;
      // Along the same street, the same way.
      if (!real && c.dx * o.dx + c.dz * o.dz > 0.5 && d < SPACING && Math.abs(ex * c.dz - ez * c.dx) < 45) ok = false;
      if (!ok) break;
    }
    if (!ok) continue;
    chosen.push(c);
    near.add(c, c.x, c.z, c.x, c.z);
  }

  const stops: number[] = [];
  for (const c of chosen) {
    const heading = Math.round((Math.atan2(-c.dx, -c.dz) * 180) / Math.PI);
    stops.push(Math.round(c.x * 10), Math.round(c.z * 10), heading, c.kind, Math.round(c.setback * 10));
  }
  const shelters = chosen.filter((c) => c.kind === BUS_STOP_KINDS.indexOf('shelter')).length;
  console.log(`  bus stops: ${chosen.length} (${shelters} with shelters), ${real ? `from ${real} OpenStreetMap stops` : 'placed along the main roads'}`);
  return { version: 1, precision: 10, stops };
}
