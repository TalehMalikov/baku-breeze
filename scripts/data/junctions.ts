/**
 * The junctions' details for public/data/junctions.json: crossings on the
 * carriageways (from the footpaths mapped across them, footway=crossing, and
 * from highway=crossing nodes), traffic signals (highway=traffic_signals
 * nodes), and street name plates on the corner buildings where named streets
 * meet. The nodes come from data/raw/junctions-a.json (downloaded by
 * `npm run data:fetch`); without it, the crossings come from the footpaths alone.
 *
 * Runs as part of `npm run data:process`, or on its own:
 *   node scripts/data/junctions.ts
 */
import { existsSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { JunctionsData } from '../../src/data/junctionsData.ts';
import { project } from '../../src/data/geo.ts';
import { OUT_DIR, RAW_DIR } from './config.ts';
import { elementPolygons, parseLength, type OsmElement, type OsmWay, type OverpassResult, type Tags } from './osm.ts';

const PRECISION = 10;

/** Carriageways a crossing can cross and a junction can join (not service roads or paths). */
const CARRIAGEWAY = new Set([
  'motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'unclassified', 'residential', 'living_street',
  'motorway_link', 'trunk_link', 'primary_link', 'secondary_link', 'tertiary_link',
]);

/** Default carriageway widths in meters (as process.ts draws them). */
const ROAD_WIDTH: Record<string, number> = {
  motorway: 16, trunk: 14, primary: 12, secondary: 10, tertiary: 8,
  motorway_link: 7, trunk_link: 7, primary_link: 7, secondary_link: 6, tertiary_link: 6,
  unclassified: 6, residential: 6, living_street: 5,
};

type Way = OsmWay & { tags: Tags; nodes: number[]; geometry: { lat: number; lon: number }[] };

const isWay = (el: OsmElement): el is Way =>
  el.type === 'way' && !!el.tags && !!el.nodes && !!el.geometry && el.nodes.length === el.geometry.length;

function roadWidth(t: Tags): number {
  const oneway = t.oneway === 'yes' || t.oneway === '1' || t.oneway === '-1' || t.junction === 'roundabout';
  const lanes = Math.min(Number.parseInt(t.lanes ?? '', 10) || 0, oneway ? 6 : 8);
  return Math.min(Math.max(parseLength(t.width) ?? (lanes ? lanes * 3.3 : ROAD_WIDTH[t.highway] ?? 6), 1), 40);
}

/** 0 unmarked (no paint: the footpath's paving is only kept off the road), 1 a zebra, 2 at traffic lights. */
function crossingKind(t: Tags): number {
  const c = t.crossing;
  if (c === 'traffic_signals' || t.crossing_ref === 'traffic_signals' || t['crossing:signals'] === 'yes') return 2;
  if (c === 'unmarked' || c === 'informal' || c === 'no' || t['crossing:markings'] === 'no') return 0;
  return 1;
}

interface Edge {
  ax: number;
  az: number;
  bx: number;
  bz: number;
}

export function processJunctions(features: OsmElement[], nodes: OsmElement[] | null): JunctionsData {
  const ways = features.filter(isWay);
  const roads = ways.filter((w) => CARRIAGEWAY.has(w.tags.highway) && w.tags.area !== 'yes' && w.tags.tunnel !== 'yes');
  const pos = new Map<number, { x: number; z: number }>();
  const roadsAt = new Map<number, Way[]>();
  for (const w of roads) {
    w.nodes.forEach((id, i) => {
      pos.set(id, project(w.geometry[i].lat, w.geometry[i].lon));
      const list = roadsAt.get(id);
      if (list) {
        if (!list.includes(w)) list.push(w);
      } else roadsAt.set(id, [w]);
    });
  }
  const dm = (v: number) => Math.round(v * PRECISION);

  // Crossings: where a footpath tagged as a crossing meets a carriageway, then the crossing nodes.
  const crossings = new Map<number, { kind: number; tactile: number }>();
  const decide = (id: number, t: Tags, fallback?: Tags) => {
    const kind = crossingKind(t.crossing || t['crossing:markings'] ? t : (fallback ?? t));
    const tp = t.tactile_paving ?? fallback?.tactile_paving;
    const tactile = tp === 'yes' ? 1 : tp === 'no' ? 0 : kind === 2 ? 1 : 0;
    crossings.set(id, { kind, tactile });
  };
  const nodeTags = new Map<number, Tags>();
  for (const el of nodes ?? []) if (el.type === 'node' && el.tags) nodeTags.set(el.id, el.tags);
  for (const w of ways) {
    if (w.tags.footway !== 'crossing' && w.tags.cycleway !== 'crossing') continue;
    for (const id of w.nodes) if (roadsAt.has(id)) decide(id, nodeTags.get(id) ?? {}, w.tags);
  }
  for (const [id, t] of nodeTags) {
    if (t.highway === 'crossing' && roadsAt.has(id) && !crossings.has(id)) decide(id, t);
  }
  const crossingOut: number[] = [];
  for (const [id, c] of crossings) {
    const p = pos.get(id)!;
    crossingOut.push(dm(p.x), dm(p.z), c.kind, c.tactile);
  }

  const signals: number[] = [];
  for (const el of nodes ?? []) {
    if (el.type !== 'node' || el.tags?.highway !== 'traffic_signals') continue;
    const n = el as unknown as { lat: number; lon: number };
    const p = project(n.lat, n.lon);
    signals.push(dm(p.x), dm(p.z));
  }

  // Building walls, for the street name plates: a grid of their edges.
  const CELL = 20;
  const grid = new Map<string, Edge[]>();
  for (const el of features) {
    if (!el.tags?.building || el.tags.building === 'roof') continue;
    for (const poly of elementPolygons(el)) {
      const ring = poly[0];
      for (let i = 0; i < ring.length; i++) {
        const [ax, an] = ring[i];
        const [bx, bn] = ring[(i + 1) % ring.length];
        const e = { ax, az: -an, bx, bz: -bn };
        if (Math.hypot(e.bx - e.ax, e.bz - e.az) < 1.5) continue;
        for (let gx = Math.floor(Math.min(e.ax, e.bx) / CELL); gx <= Math.floor(Math.max(e.ax, e.bx) / CELL); gx++) {
          for (let gz = Math.floor(Math.min(e.az, e.bz) / CELL); gz <= Math.floor(Math.max(e.az, e.bz) / CELL); gz++) {
            const k = `${gx},${gz}`;
            const list = grid.get(k);
            if (list) list.push(e);
            else grid.set(k, [e]);
          }
        }
      }
    }
  }
  const edgesNear = (x: number, z: number, r: number): Set<Edge> => {
    const out = new Set<Edge>();
    for (let gx = Math.floor((x - r) / CELL); gx <= Math.floor((x + r) / CELL); gx++) {
      for (let gz = Math.floor((z - r) / CELL); gz <= Math.floor((z + r) / CELL); gz++) for (const e of grid.get(`${gx},${gz}`) ?? []) out.add(e);
    }
    return out;
  };

  // Plates: where two or more named streets meet, each name on a corner building facing its street.
  const names: string[] = [];
  const plates: number[] = [];
  const placed: { x: number; z: number; name: number }[] = [];
  for (const [id, list] of roadsAt) {
    const named = list.filter((w) => w.tags.name);
    const distinct = new Set(named.map((w) => w.tags.name));
    if (distinct.size < 2) continue;
    const p = pos.get(id)!;
    const widest = Math.max(...list.map((w) => roadWidth(w.tags))) / 2;
    for (const name of distinct) {
      // The street's arms leaving the junction.
      const arms: { dx: number; dz: number; half: number }[] = [];
      for (const w of named) {
        if (w.tags.name !== name) continue;
        const half = roadWidth(w.tags) / 2;
        w.nodes.forEach((n, i) => {
          if (n !== id) return;
          for (const j of [i - 1, i + 1]) {
            if (j < 0 || j >= w.nodes.length) continue;
            // A point some way along, for a steadier direction.
            let k = j;
            while (k > 0 && k < w.nodes.length - 1 && Math.hypot(pos.get(w.nodes[k])!.x - p.x, pos.get(w.nodes[k])!.z - p.z) < 12) k += j > i ? 1 : -1;
            const q = pos.get(w.nodes[k])!;
            const l = Math.hypot(q.x - p.x, q.z - p.z);
            if (l > 0.5) arms.push({ dx: (q.x - p.x) / l, dz: (q.z - p.z) / l, half });
          }
        });
      }
      let best: { x: number; z: number; h: number; score: number } | null = null;
      for (const arm of arms) {
        for (const e of edgesNear(p.x, p.z, 45)) {
          const ex = e.bx - e.ax;
          const ez = e.bz - e.az;
          const len = Math.hypot(ex, ez);
          if (Math.abs((ex * arm.dx + ez * arm.dz) / len) < 0.85) continue;
          // Along the street from the junction, and across it (+ to the right of the arm).
          const along = (x: number, z: number) => (x - p.x) * arm.dx + (z - p.z) * arm.dz;
          const across = (x: number, z: number) => (x - p.x) * -arm.dz + (z - p.z) * arm.dx;
          const sa = along(e.ax, e.az);
          const sb = along(e.bx, e.bz);
          const lat = (across(e.ax, e.az) + across(e.bx, e.bz)) / 2;
          if (Math.abs(lat) < arm.half + 1.5 || Math.abs(lat) > arm.half + 16) continue;
          // The plate goes near the corner: just past the cross street, at least a meter in from the wall's ends.
          const lo = Math.min(sa, sb) + 1;
          const hi = Math.max(sa, sb) - 1;
          if (hi < lo) continue;
          const want = widest + 2.5;
          const s = Math.min(Math.max(want, lo), hi);
          if (s < widest || s > widest + 22) continue;
          const t = (s - sa) / (sb - sa);
          const wx = e.ax + ex * t;
          const wz = e.az + ez * t;
          // Facing the street: the wall's normal toward the street's middle.
          let nx = -ez / len;
          let nz = ex / len;
          if ((p.x + arm.dx * s - wx) * nx + (p.z + arm.dz * s - wz) * nz < 0) [nx, nz] = [-nx, -nz];
          const score = Math.abs(lat) - arm.half + Math.abs(s - want) + (lat > 0 ? 0 : 1.5);
          if (!best || score < best.score) best = { x: wx + nx * 0.06, z: wz + nz * 0.06, h: (Math.atan2(nx, nz) * 180) / Math.PI, score };
        }
      }
      if (!best) continue;
      let ni = names.indexOf(name);
      if (ni < 0) ni = names.push(name) - 1;
      // One plate per street and corner (a street's ways often meet at several nodes of one junction).
      if (placed.some((q) => q.name === ni && Math.hypot(q.x - best.x, q.z - best.z) < 25)) continue;
      placed.push({ x: best.x, z: best.z, name: ni });
      plates.push(dm(best.x), dm(best.z), Math.round(best.h), ni);
    }
  }
  // Only the names that got a plate, in order of use.
  const used = [...new Set(placed.map((q) => q.name))];
  const remap = new Map(used.map((n, i) => [n, i]));
  for (let i = 3; i < plates.length; i += 4) plates[i] = remap.get(plates[i])!;
  const kinds = [0, 0, 0]; // unmarked, zebras, at lights
  for (let i = 2; i < crossingOut.length; i += 4) kinds[crossingOut[i]]++;
  console.log(`  junctions: ${kinds[1]} zebras, ${kinds[0]} unmarked crossings, ${kinds[2]} crossings at lights, ${signals.length / 2} traffic signals, ${plates.length / 4} street name plates (${used.length} names)`);
  return { version: 1, precision: PRECISION, crossings: crossingOut, signals, plates, names: used.map((n) => names[n]) };
}

/** Reads the raw downloads and writes public/data/junctions.json. */
export async function writeJunctions(features?: OsmElement[]): Promise<void> {
  const raw = features ?? (JSON.parse(await readFile(join(RAW_DIR, 'area-a.json'), 'utf8')) as OverpassResult).elements;
  const nodesFile = join(RAW_DIR, 'junctions-a.json');
  const nodes = existsSync(nodesFile) ? (JSON.parse(await readFile(nodesFile, 'utf8')) as OverpassResult).elements : null;
  if (!nodes) console.warn('- no data/raw/junctions-a.json; run npm run data:fetch for crossing and traffic signal nodes');
  const data = processJunctions(raw, nodes);
  const file = join(OUT_DIR, 'junctions.json');
  const json = JSON.stringify(data);
  await writeFile(file, json);
  console.log(`- wrote ${file} (${(json.length / 1024).toFixed(0)} KB)`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) await writeJunctions();
