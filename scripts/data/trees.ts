/**
 * Where Baku's trees stand, for public/data/props-a.json.
 *
 * OSM maps under a thousand of the city's trees, so most are placed here by
 * rules that follow how the city is planted:
 * - every mapped tree and tree row, with its species where tagged;
 * - park alleys: rows of one species along many park paths (plane trees,
 *   cypresses, pines), and oleander and boxwood bushes lining others;
 * - groves on the lawns between, thick in places and open in others, each
 *   grove mostly of one species: plane trees, mulberries, Eldar pines, olives
 *   and cypresses; Eldar pines on the wooded hills; palms on stretches of the
 *   Boulevard by the sea;
 * - single trees and bushes on the city's lawns;
 * - street trees: a street (its OSM pieces chained together) gets one species
 *   and one spacing along its length, in grated pits or curbed beds in the
 *   sidewalk, or in planters on pedestrian streets; many streets have none,
 *   and the Old City's lanes are bare.
 * Each tree is sized to the room it has: never into a wall, onto a road or a
 * landmark.
 *
 * All randomness is seeded, so the output is the same on every run.
 */
import type { TreeBed, TreeSpecies } from '../../src/data/propsData.ts';
import { TREE_BEDS, TREE_SIZE, TREE_SPECIES } from '../../src/data/propsData.ts';
import { project } from '../../src/data/geo.ts';
import type { LandmarkData } from '../../src/data/landmarkData.ts';
import type { BuildingOut } from './buildings.ts';
import { pointInRing, type Pt } from './geometry.ts';
import { elementPolygons, toPts, type OsmElement, type PolyPts, type Tags } from './osm.ts';
import { Grid, hash2, inPoly, ringDist, rng, segDist, valueNoise } from './spatial.ts';
import { CORE, CORE_RADIUS } from './styles.ts';

export interface DrawnRoad {
  cls: string;
  pts: Pt[];
  half: number;
  outer: number;
}

/** Where no tree may stand: a landmark's footprint (ring) or a wall (line), plus a margin. */
export interface KeepOut {
  ring?: Pt[];
  line?: Pt[];
  margin: number;
}

export interface TreeInput {
  features: OsmElement[];
  extra: OsmElement[];
  buildings: BuildingOut[];
  land: PolyPts[];
  oldCity: Pt[] | null;
  roads: DrawnRoad[];
  keepOut: KeepOut[];
  inTown: (p: Pt) => boolean;
}

export interface TreeOutput {
  /** Flat [x, z, species, scalePercent, ...] in decimeters (world z). */
  trees: number[];
  beds: string;
  /** Trunk positions in [x, north] meters, for keeping other props clear. */
  points: Pt[];
  counts: Record<string, number>;
}

type Mix = Partial<Record<TreeSpecies, number>>;

const MIX: Record<string, Mix> = {
  park: { broadleaf: 0.3, mulberry: 0.16, pine: 0.2, cypress: 0.12, acacia: 0.1, olive: 0.12 },
  seaside: { broadleaf: 0.26, mulberry: 0.1, pine: 0.22, cypress: 0.1, acacia: 0.08, olive: 0.16, palm: 0.08 },
  hill: { pine: 0.56, cypress: 0.16, broadleaf: 0.07, olive: 0.1, acacia: 0.11 },
  cemetery: { cypress: 0.5, pine: 0.2, broadleaf: 0.15, olive: 0.15 },
  lawn: { broadleaf: 0.3, mulberry: 0.2, olive: 0.2, cypress: 0.15, acacia: 0.15 },
  alley: { broadleaf: 0.42, cypress: 0.22, pine: 0.12, mulberry: 0.12, acacia: 0.12 },
  seasideAlley: { broadleaf: 0.3, cypress: 0.16, pine: 0.14, olive: 0.12, palm: 0.28 },
  avenue: { broadleaf: 0.62, mulberry: 0.14, acacia: 0.14, pine: 0.05, cypress: 0.05 },
  street: { mulberry: 0.34, broadleaf: 0.3, acacia: 0.2, olive: 0.1, cypress: 0.06 },
  pedestrian: { broadleaf: 0.5, mulberry: 0.2, acacia: 0.15, olive: 0.15 },
  row: { broadleaf: 0.55, mulberry: 0.25, acacia: 0.12, cypress: 0.08 },
};

/** Green areas trees are planted in, with the spacing of their grid of candidate spots. */
const GREEN: Record<string, { kind: string; spacing: number }> = {
  'leisure=park': { kind: 'park', spacing: 7 },
  'leisure=garden': { kind: 'park', spacing: 6.5 },
  'landuse=village_green': { kind: 'park', spacing: 9 },
  'landuse=recreation_ground': { kind: 'park', spacing: 10 },
  'landuse=forest': { kind: 'hill', spacing: 6 },
  'natural=wood': { kind: 'hill', spacing: 6 },
  'landuse=cemetery': { kind: 'cemetery', spacing: 7 },
  'landuse=grass': { kind: 'lawn', spacing: 11 },
};

/** Streets that get trees: the share of streets that have them, their mix and spacing. */
const STREETS: Record<string, { family: string; share: number; mix: Mix; spacing: [number, number] }> = {
  trunk: { family: 'avenue', share: 0.55, mix: MIX.avenue, spacing: [8, 10] },
  primary: { family: 'avenue', share: 0.8, mix: MIX.avenue, spacing: [7.5, 9.5] },
  secondary: { family: 'avenue', share: 0.8, mix: MIX.avenue, spacing: [7.5, 9.5] },
  tertiary: { family: 'street', share: 0.75, mix: MIX.street, spacing: [7, 9.5] },
  residential: { family: 'street', share: 0.6, mix: MIX.street, spacing: [7, 9.5] },
  unclassified: { family: 'street', share: 0.45, mix: MIX.street, spacing: [7, 9.5] },
  living_street: { family: 'street', share: 0.35, mix: MIX.street, spacing: [7, 9] },
  pedestrian: { family: 'pedestrian', share: 0.7, mix: MIX.pedestrian, spacing: [9, 12] },
};

const PATHS = new Set(['footway', 'path', 'cycleway', 'bridleway', 'track', 'steps', 'pedestrian']);

/** Trunk clearance from walls, in meters. */
const TRUNK_CLEAR: Partial<Record<TreeSpecies, number>> = { shrub: 0.45, cypress: 0.9, palm: 1.1 };

/** A species from a mapped tree's tags, if they say. */
function taggedSpecies(t: Tags): TreeSpecies | null {
  const s = [t.genus, t.species, t.taxon, t['species:en'], t['genus:en'], t.name].filter(Boolean).join(' ');
  if (/palm|washingtonia|trachycarpus|phoenix|chamaerops|butia/i.test(s)) return 'palm';
  if (/cupress|cypress|sərv|thuja|juniper|taxus/i.test(s)) return 'cypress';
  if (/pinus|pine|şam|cedrus|cedar|picea|abies/i.test(s)) return 'pine';
  if (/olea|olive|zeytun|elaeagnus/i.test(s)) return 'olive';
  if (/platanus|plane|chinar|çinar/i.test(s)) return 'broadleaf';
  if (/robinia|albizia|acacia|akasiya|sophora|gleditsia|catalpa/i.test(s)) return 'acacia';
  if (/morus|mulberry|\btut\b|ulmus|elm|qaraağac|celtis|tilia|quercus|acer|fraxinus|magnolia|baobab/i.test(s)) return 'mulberry';
  if (/nerium|oleander|buxus|boxwood|laurus|shrub/i.test(s)) return 'shrub';
  if (t.leaf_type === 'needleleaved') return 'pine';
  return null;
}

function pick(mix: Mix, r: number): TreeSpecies {
  const entries = Object.entries(mix) as [TreeSpecies, number][];
  let x = r * entries.reduce((a, [, w]) => a + w, 0);
  for (const [k, w] of entries) if ((x -= w) <= 0) return k;
  return entries[entries.length - 1][0];
}

/** Calls `fn` every `spacing` meters along a polyline (starting `start` in), with the unit direction there. */
export function along(pts: Pt[], spacing: number, start: number, fn: (p: Pt, dx: number, dy: number, a: Pt, b: Pt) => void): void {
  let carry = start;
  for (let i = 1; i < pts.length; i++) {
    const [a, b] = [pts[i - 1], pts[i]];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (len < 1e-6) continue;
    const dx = (b[0] - a[0]) / len;
    const dy = (b[1] - a[1]) / len;
    let d = carry;
    for (; d < len; d += spacing) fn([a[0] + dx * d, a[1] + dy * d], dx, dy, a, b);
    carry = d - len;
  }
}

const lengthOf = (pts: Pt[]) => pts.reduce((a, p, i) => (i ? a + Math.hypot(p[0] - pts[i - 1][0], p[1] - pts[i - 1][1]) : 0), 0);

function bbox(pts: Pt[]): [number, number, number, number] {
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [x, y] of pts) [x0, y0, x1, y1] = [Math.min(x0, x), Math.min(y0, y), Math.max(x1, x), Math.max(y1, y)];
  return [x0, y0, x1, y1];
}

export function placeTrees(input: TreeInput): TreeOutput {
  const { features, extra, buildings, land, oldCity, roads, keepOut, inTown } = input;
  const random = rng(20261218);

  // --- Indexes -------------------------------------------------------------
  const buildingGrid = new Grid<Pt[]>();
  for (const b of buildings) {
    if (b.minHeight > 2) continue; // canopies and bridges don't block trees
    const [x0, y0, x1, y1] = bbox(b.poly[0]);
    buildingGrid.add(b.poly[0], x0, y0, x1, y1);
  }
  /** Distance to the nearest wall (0 inside a building), up to `max`. */
  const buildingDist = (p: Pt, max: number): number => {
    let d = max;
    for (const ring of buildingGrid.near(p[0], p[1], max)) {
      if (pointInRing(p, ring)) return 0;
      d = Math.min(d, ringDist(p, ring));
    }
    return d;
  };

  interface Seg { a: Pt; b: Pt; half: number; road: number; path: boolean }
  const segGrid = new Grid<Seg>();
  roads.forEach(({ pts, half, cls }, road) => {
    for (let i = 1; i < pts.length; i++) {
      const s: Seg = { a: pts[i - 1], b: pts[i], half, road, path: PATHS.has(cls) };
      segGrid.add(s, Math.min(s.a[0], s.b[0]) - half, Math.min(s.a[1], s.b[1]) - half, Math.max(s.a[0], s.b[0]) + half, Math.max(s.a[1], s.b[1]) + half);
    }
  });
  /** True if p keeps `drive` meters off every carriageway and `path` off every footway (except road `own`). */
  const clearOfRoads = (p: Pt, drive: number, path: number, own = -1): boolean => {
    for (const s of segGrid.near(p[0], p[1], 12)) {
      if (s.road === own) continue;
      if (segDist(p, s.a, s.b) < s.half + (s.path ? path : drive)) return false;
    }
    return true;
  };
  /** Moves a point off any carriageway it falls on, to just past the curb (or null if it can't). */
  const offRoads = (p: Pt): Pt | null => {
    for (const s of segGrid.near(p[0], p[1], 12)) {
      if (s.path) continue;
      const d = segDist(p, s.a, s.b);
      if (d >= s.half + 0.8) continue;
      const dx = s.b[0] - s.a[0];
      const dy = s.b[1] - s.a[1];
      const len = Math.hypot(dx, dy) || 1;
      let side = ((p[0] - s.a[0]) * -dy + (p[1] - s.a[1]) * dx) / len;
      if (Math.abs(side) < 1e-3) side = 1;
      const push = s.half + 1.6 - Math.abs(side);
      const q: Pt = [p[0] + (-dy / len) * Math.sign(side) * push, p[1] + (dx / len) * Math.sign(side) * push];
      return clearOfRoads(q, 0.8, 0.2) ? q : null;
    }
    return p;
  };

  const treeGrid = new Grid<Pt>();
  const clearOfTrees = (p: Pt, d: number): boolean => {
    for (const q of treeGrid.near(p[0], p[1], d)) if (Math.hypot(p[0] - q[0], p[1] - q[1]) < d) return false;
    return true;
  };

  // Landmarks, with bounding boxes so most spots skip them at once.
  const keeps = keepOut.map((k) => {
    const [x0, y0, x1, y1] = bbox(k.ring ?? k.line ?? []);
    return { ...k, box: [x0 - k.margin - 8, y0 - k.margin - 8, x1 + k.margin + 8, y1 + k.margin + 8] };
  });
  const lineDist = (p: Pt, line: Pt[]) => {
    let d = Infinity;
    for (let i = 1; i < line.length; i++) d = Math.min(d, segDist(p, line[i - 1], line[i]));
    return d;
  };
  const keptOut = (p: Pt, extraMargin: number): boolean => {
    for (const k of keeps) {
      if (p[0] < k.box[0] || p[0] > k.box[2] || p[1] < k.box[1] || p[1] > k.box[3]) continue;
      if (k.ring && (pointInRing(p, k.ring) || ringDist(p, k.ring) < k.margin + extraMargin)) return true;
      if (k.line && lineDist(p, k.line) < k.margin + extraMargin) return true;
    }
    return false;
  };

  const onLand = (p: Pt) => land.some((poly) => inPoly(p, poly));

  // The shore: land outlines, less the edges that only run along the data's box.
  let [bx0, by0, bx1, by1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const poly of land) for (const ring of poly) for (const [x, y] of ring) [bx0, by0, bx1, by1] = [Math.min(bx0, x), Math.min(by0, y), Math.max(bx1, x), Math.max(by1, y)];
  const shoreGrid = new Grid<[Pt, Pt]>();
  for (const poly of land) for (const ring of poly) {
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i];
      const b = ring[(i + 1) % ring.length];
      const onBox = [[0, bx0], [0, bx1], [1, by0], [1, by1]].some(([k, v]) => Math.abs(a[k] - v) < 0.1 && Math.abs(b[k] - v) < 0.1);
      if (!onBox) shoreGrid.add([a, b], Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[0], b[0]), Math.max(a[1], b[1]));
    }
  }
  const shoreDist = (p: Pt, max: number): number => {
    let d = max;
    for (const [a, b] of shoreGrid.near(p[0], p[1], max)) d = Math.min(d, segDist(p, a, b));
    return d;
  };

  // Green areas and paved squares.
  interface Green { kind: string; spacing: number; poly: PolyPts; id: number }
  const greens: Green[] = [];
  const greenGrid = new Grid<Green>();
  const pavedGrid = new Grid<PolyPts>();
  for (const el of features) {
    const t = el.tags;
    if (!t || el.type === 'node' || t.building) continue;
    const key = ['leisure', 'landuse', 'natural'].map((k) => `${k}=${t[k]}`).find((k) => k in GREEN);
    const paved = !key && (t.place === 'square' || t['area:highway'] === 'pedestrian' || (t.highway === 'pedestrian' && t.area === 'yes'));
    if (!key && !paved) continue;
    for (const poly of elementPolygons(el)) {
      const [x0, y0, x1, y1] = bbox(poly[0]);
      if (paved) pavedGrid.add(poly, x0, y0, x1, y1);
      else {
        // A wood that is really a city garden (the Philharmonic Garden is mapped as forest) is planted as a park.
        const garden = GREEN[key!].kind === 'hill' && /ba[gğ]|park|garden|сад|парк/i.test(`${t.name ?? ''} ${t.designation ?? ''}`);
        const g: Green = { ...(garden ? GREEN['leisure=garden'] : GREEN[key!]), poly, id: greens.length };
        greens.push(g);
        greenGrid.add(g, x0, y0, x1, y1);
      }
    }
  }
  /** The green area at p, preferring a park over the lawns inside it. */
  const greenAt = (p: Pt): Green | null => {
    let best: Green | null = null;
    for (const g of greenGrid.near(p[0], p[1], 0)) if (inPoly(p, g.poly) && (!best || best.kind === 'lawn')) best = g;
    return best;
  };
  const pavedAt = (p: Pt): boolean => [...pavedGrid.near(p[0], p[1], 0)].some((poly) => inPoly(p, poly));
  const inCore = (p: Pt) => Math.hypot(p[0] - CORE[0], p[1] - CORE[1]) < CORE_RADIUS;
  const inOldCity = (p: Pt) => oldCity !== null && pointInRing(p, oldCity);

  // --- Placing -------------------------------------------------------------
  const trees: number[] = [];
  const beds: string[] = [];
  const points: Pt[] = [];
  const counts: Record<string, number> = { mapped: 0, rows: 0, alleys: 0, groves: 0, lawns: 0, bushes: 0, streets: 0 };
  const perSpecies: Record<string, number> = {};

  /** The scale a tree of species `sp` can have at p, at most `want`; 0 if it has no room there. */
  const fit = (p: Pt, sp: TreeSpecies, want: number, least: number): number => {
    const { radius } = TREE_SIZE[sp];
    const d = buildingDist(p, radius * want + 1.5);
    if (d < (TRUNK_CLEAR[sp] ?? 1.4)) return 0;
    // The crown may just brush a wall, as real ones do, but not grow into it.
    const s = Math.min(want, (d + 0.5) / radius);
    if (s < least) return 0;
    if (keptOut(p, radius * s * 0.6)) return 0;
    return s;
  };
  /** The direction of the nearest road, as a turn about +Y in 10 degree steps (0-8; a square bed repeats every 90). */
  const bedTurn = (p: Pt): number => {
    let best = Infinity;
    let turn = 0;
    for (const s of segGrid.near(p[0], p[1], 15)) {
      const d = segDist(p, s.a, s.b) - s.half;
      if (d >= best) continue;
      best = d;
      const deg = (Math.atan2(s.b[1] - s.a[1], s.b[0] - s.a[0]) * 180) / Math.PI;
      turn = Math.round((((deg % 90) + 90) % 90) / 10) % 9;
    }
    return turn;
  };
  const add = (p: Pt, sp: TreeSpecies, scale: number, bed: TreeBed, source: string): void => {
    trees.push(Math.round(p[0] * 10), Math.round(-p[1] * 10), TREE_SPECIES.indexOf(sp), Math.round(scale * 100));
    beds.push((TREE_BEDS.indexOf(bed) * 9 + (bed === 'ground' ? 0 : bedTurn(p))).toString(36));
    points.push(p);
    treeGrid.add(p, p[0], p[1], p[0], p[1]);
    counts[source]++;
    perSpecies[sp] = (perSpecies[sp] ?? 0) + 1;
  };
  /** A street tree's bed: planters and grates on squares, grates in the center, curbed soil beds farther out. */
  const streetBed = (p: Pt, r: number): TreeBed => {
    if (greenAt(p)) return 'ground';
    if (pavedAt(p)) return r < 0.45 ? 'planter' : 'grate';
    if (inCore(p)) return r < 0.7 ? 'grate' : 'pit';
    return r < 0.2 ? 'grate' : r < 0.75 ? 'pit' : 'ground';
  };
  /** Palms only on the seafront, along some stretches of it. */
  const palmOk = (p: Pt) => valueNoise(p[0], p[1], 260, 5) > 0.45 && shoreDist(p, 90) < 90;
  const settle = (sp: TreeSpecies, p: Pt): TreeSpecies => (sp === 'palm' && !palmOk(p) ? 'olive' : sp);

  // 1. Mapped trees, as mapped.
  for (const el of extra) {
    const t = el.tags ?? {};
    if (el.type !== 'node' || t.natural !== 'tree') continue;
    const n = el as unknown as { lat: number; lon: number };
    const { x, z } = project(n.lat, n.lon);
    // One mapped a little into the street (our carriageways are drawn wide) stands at the curb instead.
    const p = offRoads([x, -z]);
    if (!p) continue;
    const g = greenAt(p);
    const mix = g ? (g.kind === 'park' && shoreDist(p, 160) < 160 ? MIX.seaside : MIX[g.kind]) : MIX.street;
    const sp = taggedSpecies(t) ?? settle(pick(mix, random()), p);
    const h = Number.parseFloat(t.height ?? '');
    const want = h > 0 ? Math.min(Math.max(h / TREE_SIZE[sp].height, 0.35), 1.4) : 0.75 + random() * 0.4;
    const s = fit(p, sp, want, 0.3);
    if (!s || !clearOfTrees(p, 1.2)) continue;
    add(p, sp, s, g ? 'ground' : streetBed(p, random()), 'mapped');
  }

  // 2. Mapped tree rows: one species and one size along each, moved off any road they fall on.
  for (const el of extra) {
    const t = el.tags ?? {};
    if (el.type !== 'way' || t.natural !== 'tree_row' || !el.geometry) continue;
    const sp = taggedSpecies(t) ?? pick(MIX.row, random());
    const spacing = sp === 'cypress' ? 4.5 : 6.5 + random() * 1.5;
    const size = 0.8 + random() * 0.3;
    const bedRoll = random();
    along(toPts(el.geometry), spacing, spacing / 2, (at) => {
      const p = offRoads(at);
      if (!p || !clearOfTrees(p, spacing * 0.6)) return;
      const s = fit(p, sp, size * (0.92 + random() * 0.16), 0.4);
      if (!s || !onLand(p)) return;
      add(p, sp, s, streetBed(p, bedRoll), 'rows');
    });
  }

  // 3. Park alleys and bush-lined paths.
  roads.forEach((road, ri) => {
    if (!PATHS.has(road.cls) || road.cls === 'steps' || road.cls === 'pedestrian') return;
    const len = lengthOf(road.pts);
    if (len < 20) return;
    const mid = road.pts[Math.floor(road.pts.length / 2)];
    const g = greenAt(mid);
    if (!g || g.kind === 'lawn') return;
    const seaside = g.kind === 'park' && shoreDist(mid, 160) < 160;
    if (hash2(ri, 1, 77) < (g.kind === 'hill' ? 0.3 : 0.5)) {
      const sp = settle(pick(seaside ? MIX.seasideAlley : g.kind === 'hill' ? MIX.hill : g.kind === 'cemetery' ? MIX.cemetery : MIX.alley, hash2(ri, 2, 77)), mid);
      const spacing = sp === 'cypress' ? 4.2 + hash2(ri, 3, 77) * 1.2 : sp === 'palm' ? 8 + hash2(ri, 3, 77) * 2 : 7 + hash2(ri, 3, 77) * 2.5;
      const offset = road.half + (sp === 'cypress' ? 1.1 : sp === 'palm' ? 1.4 : 1.9);
      const size = 0.85 + hash2(ri, 4, 77) * 0.3;
      along(road.pts, spacing, spacing / 2, (p, dx, dy) => {
        for (const side of [1, -1]) {
          if (random() < 0.08) continue; // the odd gap where one has died
          const q: Pt = [p[0] - dy * offset * side, p[1] + dx * offset * side];
          if (!inPoly(q, g.poly) || !clearOfRoads(q, 1.6, 0.5, ri) || !clearOfTrees(q, spacing * 0.7)) continue;
          const s = fit(q, sp, size * (0.93 + random() * 0.14), 0.45);
          if (!s || !onLand(q)) continue;
          add(q, sp, s, 'ground', 'alleys');
        }
      });
    }
    // Oleander and boxwood along some paths, nearer the center.
    if (inTown(mid) && hash2(ri, 5, 77) < 0.22) {
      const spacing = 2.4 + hash2(ri, 6, 77) * 0.8;
      const offset = road.half + 0.75;
      along(road.pts, spacing, 1, (p, dx, dy) => {
        for (const side of [1, -1]) {
          if (random() < 0.28) continue;
          const q: Pt = [p[0] - dy * offset * side, p[1] + dx * offset * side];
          if (!inPoly(q, g.poly) || !clearOfRoads(q, 1, 0.25, ri) || !clearOfTrees(q, 1.0)) continue;
          const s = fit(q, 'shrub', 0.75 + random() * 0.45, 0.5);
          if (!s) continue;
          add(q, 'shrub', s, 'ground', 'bushes');
        }
      });
    }
  });

  // 4. Groves in the parks and woods, single trees and bushes on the lawns.
  for (const g of greens) {
    const [x0, y0, x1, y1] = bbox(g.poly[0]);
    const S = g.spacing;
    const lawn = g.kind === 'lawn';
    for (let y = y0; y < y1; y += S) {
      for (let x = x0; x < x1; x += S) {
        const p: Pt = [x + (random() - 0.5) * S * 0.9, y + (random() - 0.5) * S * 0.9];
        const roll = random();
        const n = valueNoise(p[0], p[1], 45, g.kind === 'hill' ? 3 : 1);
        // Thick groves and open lawns, rather than an even scatter.
        const density = lawn
          ? inOldCity(p) || inCore(p) ? (n > 0.5 ? 0.4 : 0.12) : n > 0.6 ? 0.25 : 0.04
          : g.kind === 'hill' ? 0.42 + (n - 0.5) * 0.8
          : g.kind === 'cemetery' ? 0.55
          // The center's old gardens (Fountains Square, the Philharmonic Garden, the Boulevard) are shady all over.
          : inCore(p) ? Math.min(Math.max(0.2 + (n - 0.3) * 1.2, 0.17), 0.9)
          : Math.min(Math.max(0.08 + (n - 0.3) * 1.35, 0.05), 0.9);
        if (roll > density) continue;
        if (!inPoly(p, g.poly) || (lawn && greenAt(p) !== g) || (lawn && !inTown(p))) continue;
        const seaside = g.kind === 'park' && shoreDist(p, 160) < 160;
        const mix = seaside ? MIX.seaside : MIX[g.kind];
        // Mostly one species to a grove, with strays.
        const cell = random() < 0.7 ? hash2(Math.floor(p[0] / 24), Math.floor(p[1] / 24), g.id) : random();
        let sp = settle(pick(mix, cell), p);
        // Bushes under and between the trees, more of them in the center's gardens.
        if (random() < (lawn ? 0.3 : inTown(p) ? 0.07 : 0.03)) sp = 'shrub';
        const big = sp !== 'shrub' && sp !== 'cypress';
        if (!clearOfRoads(p, big ? 1.6 : 0.9, big ? 0.7 : 0.35) || !clearOfTrees(p, sp === 'shrub' ? 1.2 : sp === 'cypress' ? 2.2 : Math.max(3, S * 0.55))) continue;
        const s = fit(p, sp, 0.72 + random() * 0.45, 0.45);
        if (!s || !onLand(p)) continue;
        add(p, sp, s, 'ground', sp === 'shrub' ? 'bushes' : lawn ? 'lawns' : 'groves');
      }
    }
  }

  // 5. Street trees. A street is its OSM pieces chained end to end, so it keeps one species and spacing.
  const parent = roads.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  const ends = new Grid<{ road: number; p: Pt; dir: Pt }>();
  roads.forEach((r, i) => {
    if (!STREETS[r.cls] || r.pts.length < 2) return;
    const n = r.pts.length;
    for (const [p, q] of [[r.pts[0], r.pts[1]], [r.pts[n - 1], r.pts[n - 2]]]) {
      const len = Math.hypot(p[0] - q[0], p[1] - q[1]) || 1;
      ends.add({ road: i, p, dir: [(p[0] - q[0]) / len, (p[1] - q[1]) / len] }, p[0], p[1], p[0], p[1]);
    }
  });
  roads.forEach((r, i) => {
    if (!STREETS[r.cls] || r.pts.length < 2) return;
    const n = r.pts.length;
    for (const [p, q] of [[r.pts[0], r.pts[1]], [r.pts[n - 1], r.pts[n - 2]]]) {
      const len = Math.hypot(p[0] - q[0], p[1] - q[1]) || 1;
      const dir: Pt = [(p[0] - q[0]) / len, (p[1] - q[1]) / len];
      for (const e of ends.near(p[0], p[1], 2)) {
        if (e.road === i || Math.hypot(e.p[0] - p[0], e.p[1] - p[1]) > 2) continue;
        if (STREETS[roads[e.road].cls].family !== STREETS[r.cls].family) continue;
        // Carrying straight on: the two ends point away from each other.
        if (dir[0] * e.dir[0] + dir[1] * e.dir[1] < -0.82) parent[find(i)] = find(e.road);
      }
    }
  });
  roads.forEach((road, ri) => {
    const spec = STREETS[road.cls];
    if (!spec) return;
    const mid = road.pts[Math.floor(road.pts.length / 2)];
    if (!inTown(mid) || inOldCity(mid)) return;
    const street = find(ri);
    if (hash2(street, 1, 31) > spec.share) return;
    const sp = pick(spec.mix, hash2(street, 2, 31));
    const spacing = spec.spacing[0] + hash2(street, 3, 31) * (spec.spacing[1] - spec.spacing[0]) * (sp === 'cypress' ? 0.6 : 1);
    const size = 0.75 + hash2(street, 4, 31) * 0.35;
    const bedRoll = hash2(street, 5, 31);
    const pedestrian = road.cls === 'pedestrian';
    // Some streets are planted on one side only.
    const sides = road.outer ? [road.outer] : [1, -1].filter((side) => hash2(street, 6 + side, 31) < 0.88);
    // Pedestrian streets are paved wall to wall: their trees stand inside them.
    const offsets = pedestrian ? (road.half >= 3.5 ? [road.half - 1.2] : []) : [road.half + 1.7, road.half + 2.5, road.half + 1.2];
    along(road.pts, spacing, spacing / 2, (p, dx, dy) => {
      for (const side of sides) {
        if (random() < 0.1) continue;
        for (const offset of offsets) {
          const q: Pt = [p[0] - dy * offset * side, p[1] + dx * offset * side];
          if (inOldCity(q) || !clearOfRoads(q, 3, 0.25, ri) || (!pedestrian && !clearOfRoads(q, 0.9, 0.25)) || !clearOfTrees(q, Math.min(5, spacing * 0.75))) continue;
          // A sidewalk too narrow for a tree has none.
          if (!pedestrian && buildingDist(q, 2.2) < 2.2) continue;
          const s = fit(q, sp, size * (0.9 + random() * 0.2), 0.45);
          if (!s || !onLand(q)) continue;
          add(q, sp, s, streetBed(q, bedRoll), 'streets');
          break;
        }
      }
    });
  });

  console.log(`  trees by species: ${Object.entries(perSpecies).map(([k, v]) => `${k} ${v}`).join(', ')}`);
  return { trees, beds: beds.join(''), points, counts };
}

/** The hand-built landmarks no tree may stand on, from their footprints in landmarks-a.json. */
export function landmarkKeepOut(lm: LandmarkData): KeepOut[] {
  // Flat [x, z] (z south) to [x, north].
  const pts = (flat: number[]): Pt[] => {
    const out: Pt[] = [];
    for (let i = 0; i < flat.length; i += 2) out.push([flat[i], -flat[i + 1]]);
    return out;
  };
  const keep: KeepOut[] = [
    { ring: pts(lm.maidenTower.outline), margin: 2.5 },
    // The palace's gardens are the palace's own to plant.
    { ring: pts(lm.palace.enclosure), margin: 1.5 },
    { line: pts(lm.oldCityWall.line), margin: lm.oldCityWall.thickness + 1.5 },
    { ring: pts(lm.flagSquare.platform), margin: 2 },
    { ring: pts(lm.eternalFlame.ring), margin: 4 },
    { ring: pts(lm.flamePodium.ring), margin: 1 },
    { ring: pts(lm.governmentHouse.ring), margin: 2 },
    { ring: pts(lm.marriott.ring), margin: 1 },
    { ring: pts(lm.crescentHotel.ring), margin: 2 },
    { ring: pts(lm.crystalHall.ring), margin: 3 },
    ...lm.flameTowers.map((t) => ({ ring: pts(t.ring), margin: 2 })),
    ...lm.sculpted.map((t) => ({ ring: pts(t.ring), margin: 1.5 })),
  ];
  for (const t of lm.oldCityWall.towers) {
    // A wall tower: its half disc as a short line out from the wall, padded by its radius.
    keep.push({ line: [[t.x, -t.z], [t.x + t.nx * t.depth, -(t.z + t.nz * t.depth)]], margin: t.r + 1.5 });
  }
  return keep;
}
