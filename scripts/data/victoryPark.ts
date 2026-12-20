/**
 * Extracts Victory Park (Zəfər Parkı) from the raw OSM download for the
 * hand-built landmark: the Victory Arch, the round Victory Museum under its
 * roof lawn and the ornament paved into it, the cascade pools, the terraces,
 * the round plazas and the flag at the far end. Writes public/data/victory-park.json.
 *
 * The museum's roof is drawn by the landmark, raised above the ground, so the
 * footpaths and lawns mapped on it are left out of the city data (nobody walks
 * or plants trees under it): see {@link underMuseum}.
 */
import { project } from '../../src/data/geo.ts';
import type { PropsData } from '../../src/data/propsData.ts';
import type { VictoryParkData } from '../../src/data/victoryParkData.ts';
import type { Pt } from './geometry.ts';
import type { OsmElement, OverpassResult } from './osm.ts';
import type { KeepOut } from './trees.ts';

/** OSM ids (stable; checked against the data on every run). */
const IDS = {
  park: 1067684068,
  arch: 1415054745, // building=triumphal_arch
  skylight: 1415054743, // a small round building in the lawn north of the arch
  ornament: 1415264435, // area:highway=footway, the paved motif on the roof lawn
  hub: 1415006120, // the closed footway around the monument's base
  lawns: [1415264436, 1415264437], // the two halves of the round roof lawn
  pools: [1415283146, 1415283147], // mapped as grass; water in every photo
  flagLawn: 1415264385, // the round lawn at the far end of the axis
  /** The memorial garden's lawns either side of the flag, mapped with the stepped ends of its rows of stone blocks. */
  garden: [1415264391, 1415264392, 1415264395, 1415264396],
  /** The terraces' grass strips, in two fans either side of the axis. */
  terraceFirst: 1415054688,
  terraceLast: 1415054709,
};

/**
 * The empty lot east of the park, inside the Victory Park strip: unmapped in OSM, bare
 * earth and a building site in the photos (2024-2025). From the park's east edge to the
 * strip's east edge, between the seafront road and 8 November Avenue. World x/z meters.
 */
const LOT = { x0: 2953, x1: 3142, z0: -1248, z1: -1074 };

type XZ = [number, number];
const round = (v: number) => Math.round(v * 100) / 100;

function way(features: OverpassResult, id: number): XZ[] | null {
  const el = features.elements.find((e): e is OsmElement & { type: 'way' } => e.type === 'way' && e.id === id);
  if (!el?.geometry) return null;
  return el.geometry.map((g) => {
    const { x, z } = project(g.lat, g.lon);
    return [x, z] as XZ;
  });
}

function need(features: OverpassResult, id: number): XZ[] {
  const pts = way(features, id);
  if (!pts) throw new Error(`Victory Park: OSM way ${id} missing from the raw data`);
  return pts;
}

/** A closed way as an open ring, counterclockwise in x/z. */
function ring(pts: XZ[]): XZ[] {
  const r = pts.slice();
  const [a, b] = [r[0], r[r.length - 1]];
  if (r.length > 1 && a[0] === b[0] && a[1] === b[1]) r.pop();
  let area = 0;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) area += r[j][0] * r[i][1] - r[i][0] * r[j][1];
  return area < 0 ? r.reverse() : r;
}

const flat = (pts: XZ[]) => pts.flatMap(([x, z]) => [round(x), round(z)]);

/** Area-weighted centroid of a ring. */
function centroid(r: XZ[]): XZ {
  let a = 0;
  let cx = 0;
  let cz = 0;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const f = r[j][0] * r[i][1] - r[i][0] * r[j][1];
    a += f;
    cx += (r[j][0] + r[i][0]) * f;
    cz += (r[j][1] + r[i][1]) * f;
  }
  return [cx / (3 * a), cz / (3 * a)];
}

/** Middle and mean radius of a roughly round ring, with how far its points stray from that radius. */
function circle(r: XZ[]): { center: XZ; radius: number; spread: number } {
  const c = centroid(r);
  const d = r.map((p) => Math.hypot(p[0] - c[0], p[1] - c[1]));
  const radius = d.reduce((s, v) => s + v, 0) / d.length;
  return { center: c, radius, spread: Math.max(...d.map((v) => Math.abs(v - radius))) };
}

export function processVictoryPark(features: OverpassResult): VictoryParkData {
  const arch = centroid(ring(need(features, IDS.arch)));
  // The roof lawn's middle: the box around both halves (the halves meet along the axis).
  const lawn = IDS.lawns.flatMap((id) => need(features, id));
  const xs = lawn.map((p) => p[0]);
  const zs = lawn.map((p) => p[1]);
  const center: XZ = [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...zs) + Math.max(...zs)) / 2];
  const radius = Math.max(...lawn.map((p) => Math.hypot(p[0] - center[0], p[1] - center[1])));
  const dx = center[0] - arch[0];
  const dz = center[1] - arch[1];
  const len = Math.hypot(dx, dz);
  const axis: XZ = [dx / len, dz / len];

  const skylight = circle(ring(need(features, IDS.skylight)));
  const parkRing = ring(need(features, IDS.park));
  const inPark = (p: XZ) => {
    let hit = false;
    for (let i = 0, j = parkRing.length - 1; i < parkRing.length; j = i++) {
      const [xi, zi] = parkRing[i];
      const [xj, zj] = parkRing[j];
      if (zi > p[1] !== zj > p[1] && p[0] < ((xj - xi) * (p[1] - zi)) / (zj - zi) + xi) hit = !hit;
    }
    return hit;
  };

  // Round paved plazas past the museum, along the winding paths.
  const plazas: VictoryParkData['plazas'] = [];
  for (const el of features.elements) {
    if (el.type !== 'way' || !el.geometry || el.tags?.['area:highway'] !== 'footway' || el.id === IDS.ornament) continue;
    const pts = way(features, el.id)!;
    if (pts.length < 8) continue;
    const c = circle(ring(pts));
    if (c.radius < 4 || c.radius > 12 || c.spread > c.radius * 0.25 || !inPark(c.center)) continue;
    if (Math.hypot(c.center[0] - center[0], c.center[1] - center[1]) < radius + 60) continue;
    plazas.push({ center: [round(c.center[0]), round(c.center[1])], radius: round(c.radius) });
  }

  const terraces: number[][] = [];
  for (let id = IDS.terraceFirst; id <= IDS.terraceLast; id++) {
    const pts = way(features, id);
    if (pts) terraces.push(flat(ring(pts)));
  }

  // The flag stands in the round lawn at the end of the axis (outside the first boxes; else on the axis).
  const flagLawn = way(features, IDS.flagLawn);
  const flag: XZ = flagLawn ? circle(ring(flagLawn)).center : [center[0] + axis[0] * 385, center[1] + axis[1] * 385];

  return {
    version: 1,
    replaces: [IDS.arch, IDS.skylight],
    axis: [Math.round(axis[0] * 1e5) / 1e5, Math.round(axis[1] * 1e5) / 1e5],
    arch: [round(arch[0]), round(arch[1])],
    museum: { center: [round(center[0]), round(center[1])], radius: round(radius) },
    ornament: flat(ring(need(features, IDS.ornament))),
    hub: flat(ring(need(features, IDS.hub))),
    skylight: { center: [round(skylight.center[0]), round(skylight.center[1])], radius: round(skylight.radius) },
    pools: IDS.pools.map((id) => flat(ring(need(features, id)))),
    plazas,
    terraces,
    flag: [round(flag[0]), round(flag[1])],
    lot: [LOT.x0, LOT.z0, LOT.x1, LOT.z0, LOT.x1, LOT.z1, LOT.x0, LOT.z1],
    garden: IDS.garden.map((id) => way(features, id)).filter((pts): pts is XZ[] => pts !== null).map((pts) => flat(ring(pts))),
  };
}

/**
 * Whether a flat world [x0, z0, ...] line lies in the building site east of the park (or
 * runs on east of it, past the strip): the footpaths mapped across it are left out, so
 * nobody walks there.
 */
export function inVictoryLot(pts: number[]): boolean {
  for (let i = 0; i < pts.length; i += 2) {
    if (pts[i] < LOT.x0 - 2 || pts[i + 1] < LOT.z0 - 8 || pts[i + 1] > LOT.z1 - 1) return false;
  }
  return true;
}

/** The museum's round roof reaches this far past the lawn's edge (the walkway and the white ring). */
export const MUSEUM_RIM = 5;

/**
 * Whether a flat world [x0, z0, ...] line or ring (meters) lies wholly on the museum's roof,
 * which the landmark raises above the ground: such paths and lawns are left out of the city.
 */
export function underMuseum(park: VictoryParkData, pts: number[]): boolean {
  const [cx, cz] = park.museum.center;
  const r = park.museum.radius + MUSEUM_RIM - 0.5;
  for (let i = 0; i < pts.length; i += 2) if (Math.hypot(pts[i] - cx, pts[i + 1] - cz) > r) return false;
  return true;
}

/** Where no tree may stand: the museum's roof, the pools and the plazas' sculptures ([x, north] points). */
export function victoryKeepOut(park: VictoryParkData): KeepOut[] {
  const pts = (f: number[]): Pt[] => {
    const out: Pt[] = [];
    for (let i = 0; i < f.length; i += 2) out.push([f[i], -f[i + 1]]);
    return out;
  };
  const disc = (c: [number, number], r: number, n = 32): Pt[] =>
    Array.from({ length: n }, (_, k) => [c[0] + Math.cos((k / n) * Math.PI * 2) * r, -(c[1] + Math.sin((k / n) * Math.PI * 2) * r)] as Pt);
  return [
    { ring: disc(park.museum.center, park.museum.radius + MUSEUM_RIM), margin: 1.5 },
    ...park.pools.map((p) => ({ ring: pts(p), margin: 1 })),
    ...park.plazas.map((p) => ({ ring: disc(p.center, p.radius, 16), margin: 0.5 })),
    // The arch's forecourt, between its pylons and the museum's entrance.
    { line: [[park.arch[0], -park.arch[1]], [park.museum.center[0] - park.axis[0] * park.museum.radius, -(park.museum.center[1] - park.axis[1] * park.museum.radius)]], margin: 16 },
  ];
}

/**
 * The park was planted in 2024: young trees in rows, mapped one by one in OSM, on open lawns.
 * The generic groves and lawn trees would make it a mature wood, so inside the park only the
 * mapped trees and tree rows stay, at a young tree's size. Trees and beds are filtered together.
 */
export function thinVictoryTrees(features: OverpassResult, extra: OsmElement[], props: PropsData): number {
  const parkPts = way(features, IDS.park);
  const trees = props.trees;
  const beds = props.treeBeds;
  const STRIDE = 4; // x, z, species, scale percent
  if (!parkPts || trees.length % STRIDE || (beds !== undefined && beds.length !== trees.length / STRIDE)) {
    console.warn('- Victory Park trees left as placed (unexpected props layout)');
    return 0;
  }
  const park = ring(parkPts);
  const inPark = (x: number, z: number) => {
    let hit = false;
    for (let i = 0, j = park.length - 1; i < park.length; j = i++) {
      const [xi, zi] = park[i];
      const [xj, zj] = park[j];
      if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) hit = !hit;
    }
    return hit;
  };
  const xs = park.map((p) => p[0]);
  const zs = park.map((p) => p[1]);
  const [x0, x1, z0, z1] = [Math.min(...xs) - 5, Math.max(...xs) + 5, Math.min(...zs) - 5, Math.max(...zs) + 5];
  const mapped: XZ[] = [];
  const rows: XZ[][] = [];
  for (const el of extra) {
    if (el.type === 'node' && el.tags?.natural === 'tree') {
      const n = el as unknown as { lat: number; lon: number };
      const { x, z } = project(n.lat, n.lon);
      if (x > x0 && x < x1 && z > z0 && z < z1) mapped.push([x, z]);
    } else if (el.type === 'way' && el.tags?.natural === 'tree_row' && el.geometry) {
      rows.push(el.geometry.map((g) => {
        const { x, z } = project(g.lat, g.lon);
        return [x, z] as XZ;
      }));
    }
  }
  const nearRow = (x: number, z: number) =>
    rows.some((line) => line.some((a, i) => {
      const b = line[i + 1];
      if (!b) return false;
      const dx = b[0] - a[0];
      const dz = b[1] - a[1];
      const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / (dx * dx + dz * dz || 1)));
      return Math.hypot(x - a[0] - dx * t, z - a[1] - dz * t) < 2;
    }));
  const keepTrees: number[] = [];
  let keepBeds = '';
  let removed = 0;
  for (let i = 0; i < trees.length; i += STRIDE) {
    const x = trees[i] / 10;
    const z = trees[i + 1] / 10;
    if (x > x0 && x < x1 && z > z0 && z < z1 && inPark(x, z)) {
      if (!mapped.some(([mx, mz]) => Math.hypot(mx - x, mz - z) < 3) && !nearRow(x, z)) {
        removed++;
        continue;
      }
      keepTrees.push(trees[i], trees[i + 1], trees[i + 2], Math.min(trees[i + 3], 42));
    } else {
      keepTrees.push(trees[i], trees[i + 1], trees[i + 2], trees[i + 3]);
    }
    if (beds !== undefined) keepBeds += beds[i / STRIDE];
  }
  props.trees = keepTrees;
  if (beds !== undefined) props.treeBeds = keepBeds;
  return removed;
}

/** A copy of the props without the trees, lamps and benches standing in the building site east of the park. */
export function clearVictoryLot(props: PropsData): PropsData {
  const p = props.precision;
  const inLot = (x: number, z: number) => x / p > LOT.x0 && x / p < LOT.x1 && z / p > LOT.z0 && z / p < LOT.z1;
  const keep = (flat: number[], stride: number) => {
    const out: number[] = [];
    for (let i = 0; i < flat.length; i += stride) if (!inLot(flat[i], flat[i + 1])) out.push(...flat.slice(i, i + stride));
    return out;
  };
  let beds = props.treeBeds;
  if (beds !== undefined) {
    let kept = '';
    for (let i = 0; i < props.trees.length; i += 4) if (!inLot(props.trees[i], props.trees[i + 1])) kept += beds[i / 4];
    beds = kept;
  }
  return { ...props, trees: keep(props.trees, 4), ...(beds !== undefined ? { treeBeds: beds } : {}), lamps: keep(props.lamps, 4), benches: keep(props.benches, 3) };
}
