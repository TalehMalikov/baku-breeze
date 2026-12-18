/**
 * Trees and street furniture for public/data/props-a.json.
 *
 * - trees: mapped ones, park alleys and groves, lawns and street trees (see trees.ts);
 * - street lamps along streets and park paths (OSM maps none here);
 * - benches along park paths, plus the few OSM maps.
 * Fountains come straight from OSM.
 *
 * All randomness is seeded, so the output is the same on every run.
 */
import type { Road } from '../../src/data/cityData.ts';
import type { PropsData } from '../../src/data/propsData.ts';
import type { BuildingOut } from './buildings.ts';
import { pointInRing, type Pt } from './geometry.ts';
import { elementPolygons, type OsmElement, type PolyPts } from './osm.ts';
import { bboxToWorld, CITY_AREAS, project } from '../../src/data/geo.ts';
import { CORE, CORE_RADIUS } from './styles.ts';
import { Grid, inPoly, ringDist, rng, segDist } from './spatial.ts';
import { along, placeTrees, type KeepOut } from './trees.ts';
/** The city's boxes in world x/z; street trees and lamps go inside them (with a margin). */
const CITY_RECTS = CITY_AREAS.map(bboxToWorld);
const TOWN_MARGIN = 150;
const inTown = (p: Pt) => CITY_RECTS.some((r) => p[0] > r.minX - TOWN_MARGIN && p[0] < r.maxX + TOWN_MARGIN && -p[1] > r.minZ - TOWN_MARGIN && -p[1] < r.maxZ + TOWN_MARGIN);
/** Promenade lanterns along the sea wall within this distance of the Maiden Tower. */
const SHORE_RADIUS = 3200;
const SHORE_LAMP_SPACING = 24;
const SHORE_LAMP_SETBACK = 1.3; // meters inland of the shore, clear of the railing

/** Street lamp spacing in meters by road class. */
const LAMPS: Record<string, number> = {
  motorway: 36, trunk: 32, primary: 30, secondary: 30, tertiary: 28, residential: 30, unclassified: 30, living_street: 24,
  motorway_link: 32, trunk_link: 30, primary_link: 30, secondary_link: 30, tertiary_link: 28,
  pedestrian: 18, footway: 22, path: 26,
};

/**
 * The roads as they are drawn, in [x, north] meters: the stored line moved
 * sideways by its shift (dual carriageways), with its real half width.
 * `outer` is the side away from the other carriageway (1 left, -1 right of
 * the line's direction), or 0 for an ordinary road.
 */
function drawnRoads(stored: Road[], classes: string[]): { cls: string; pts: Pt[]; half: number; outer: number }[] {
  return stored.map(([ci, width, line, , shiftDm]) => {
    const shift = (shiftDm ?? 0) / 10;
    const pts: Pt[] = [];
    for (let i = 0; i < line.length; i += 2) pts.push([line[i] / 10, -line[i + 1] / 10]);
    if (shift) {
      // Shift each point to the right of the direction of travel, along the averaged normal.
      const moved = pts.map((p, i) => {
        const a = pts[Math.max(i - 1, 0)];
        const b = pts[Math.min(i + 1, pts.length - 1)];
        const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
        return [p[0] + ((b[1] - a[1]) / len) * shift, p[1] - ((b[0] - a[0]) / len) * shift] as Pt;
      });
      pts.splice(0, pts.length, ...moved);
    }
    return { cls: classes[ci], pts, half: width / 20, outer: shift > 0 ? -1 : shift < 0 ? 1 : 0 };
  });
}

interface Segment {
  a: Pt;
  b: Pt;
  half: number;
}

export function processProps(
  features: OsmElement[],
  extra: OsmElement[],
  buildings: BuildingOut[],
  land: PolyPts[],
  oldCity: Pt[] | null,
  storedRoads: Road[],
  roadClasses: string[],
  keepOut: KeepOut[] = [],
): PropsData {
  const random = rng(20261216);

  // Indexes: buildings, road segments, trees placed so far.
  const buildingGrid = new Grid<PolyPts>();
  for (const b of buildings) {
    if (b.minHeight > 2) continue; // canopies and bridges don't block trees
    const xs = b.poly[0].map((p) => p[0]);
    const ys = b.poly[0].map((p) => p[1]);
    buildingGrid.add(b.poly, Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys));
  }
  const roads = drawnRoads(storedRoads, roadClasses);
  const segGrid = new Grid<Segment>();
  for (const { pts, half } of roads) {
    for (let i = 1; i < pts.length; i++) {
      const s = { a: pts[i - 1], b: pts[i], half };
      segGrid.add(s, Math.min(s.a[0], s.b[0]) - half, Math.min(s.a[1], s.b[1]) - half, Math.max(s.a[0], s.b[0]) + half, Math.max(s.a[1], s.b[1]) + half);
    }
  }
  const treeGrid = new Grid<Pt>();

  const onLand = (p: Pt) => land.some((poly) => inPoly(p, poly));
  const clearOfRoads = (p: Pt, margin: number) => {
    for (const s of segGrid.near(p[0], p[1], 10)) if (segDist(p, s.a, s.b) < s.half + margin) return false;
    return true;
  };
  const clearOfBuildings = (p: Pt, margin: number) => {
    for (const poly of buildingGrid.near(p[0], p[1], margin + 1)) {
      if (pointInRing(p, poly[0]) || ringDist(p, poly[0]) < margin) return false;
    }
    return true;
  };
  const clearOfTrees = (p: Pt, d: number) => {
    for (const q of treeGrid.near(p[0], p[1], d)) if (Math.hypot(p[0] - q[0], p[1] - q[1]) < d) return false;
    return true;
  };

  // Trees first: everything else keeps clear of them.
  const placed = placeTrees({ features, extra, buildings, land, oldCity, roads, keepOut, inTown });
  const trees = placed.trees;
  for (const p of placed.points) treeGrid.add(p, p[0], p[1], p[0], p[1]);
  const counts = placed.counts;
  // Parks and gardens, whose paths get lanterns and benches.
  const parks: PolyPts[] = [];
  for (const el of features) {
    const t = el.tags;
    if (t && el.type !== 'node' && !t.building && (t.leisure === 'park' || t.leisure === 'garden')) parks.push(...elementPolygons(el));
  }

  // 4. Street lamps: classic cast-iron lanterns in the historic center, on
  // pedestrian streets and in parks; tall modern poles on the other roads.
  const lamps: number[] = [];
  const lampGrid = new Grid<Pt>();
  const inPark = (p: Pt) => parks.some((poly) => inPoly(p, poly));
  // Degrees about +Y that turn +Z (south) toward q; [x, north] points, so world dz = -(dy).
  const towards = (p: Pt, q: Pt) => Math.round((Math.atan2(q[0] - p[0], -(q[1] - p[1])) * 180) / Math.PI);
  for (const road of roads) {
    const spec = LAMPS[road.cls];
    if (!spec) continue;
    const mid = road.pts[Math.floor(road.pts.length / 2)];
    if (!inTown(mid)) continue;
    const path = road.cls === 'footway' || road.cls === 'path';
    const inOldCity = oldCity !== null && pointInRing(mid, oldCity);
    // Sidewalks are already lit by their streets; in the Old City the footways are the streets.
    if (path && !inPark(mid) && !inOldCity) continue;
    // Lanterns in the historic center, but the wide avenues there get proper street lights.
    const historic = Math.hypot(mid[0] - CORE[0], mid[1] - CORE[1]) < CORE_RADIUS || inOldCity;
    const classic = path || road.cls === 'pedestrian' || (historic && road.half < 5);
    const offset = road.half + (path ? 0.5 : 0.45);
    const both = road.half >= 5;
    let k = 0;
    along(road.pts, spec, spec * 0.4, (p, dx, dy) => {
      // A dual carriageway is lit from its outer curb (the median is the other carriageway's).
      const sides = road.outer ? [road.outer] : both ? [1, -1] : [k++ % 2 ? 1 : -1];
      for (const side of sides) {
        const q: Pt = [p[0] - dy * offset * side, p[1] + dx * offset * side];
        if (!clearOfRoads(q, 0.15) || !clearOfBuildings(q, 0.8) || !onLand(q)) continue;
        let near = false;
        for (const o of lampGrid.near(q[0], q[1], spec * 0.6)) if (Math.hypot(o[0] - q[0], o[1] - q[1]) < spec * 0.6) near = true;
        if (near) continue;
        lamps.push(Math.round(q[0] * 10), Math.round(-q[1] * 10), classic ? 0 : 1, towards(q, p));
        lampGrid.add(q, q[0], q[1], q[0], q[1]);
      }
    });
  }

  // The promenade: classic lanterns along the sea wall near the center,
  // just inland of the railing. Land rings run along the box's edge too,
  // which isn't a shore, so those edges are skipped.
  let [bx0, by0, bx1, by1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const poly of land) for (const ring of poly) for (const [x, y] of ring) {
    [bx0, by0, bx1, by1] = [Math.min(bx0, x), Math.min(by0, y), Math.max(bx1, x), Math.max(by1, y)];
  }
  const onBox = (a: Pt, b: Pt) =>
    [[0, bx0], [0, bx1], [1, by0], [1, by1]].some(([k, v]) => Math.abs(a[k] - v) < 0.1 && Math.abs(b[k] - v) < 0.1);
  let shoreLamps = 0;
  for (const poly of land) {
    for (const ring of poly) {
      const closed = [...ring, ring[0]];
      along(closed, SHORE_LAMP_SPACING, SHORE_LAMP_SPACING / 2, (p, dx, dy, a, b) => {
        if (Math.hypot(p[0], p[1]) > SHORE_RADIUS || onBox(a, b)) return;
        // Inland is whichever side is on land; the other side must be sea.
        for (const side of [1, -1]) {
          const q: Pt = [p[0] - dy * SHORE_LAMP_SETBACK * side, p[1] + dx * SHORE_LAMP_SETBACK * side];
          const out: Pt = [p[0] + dy * 1.5 * side, p[1] - dx * 1.5 * side];
          if (!onLand(q) || onLand(out)) continue;
          if (!clearOfRoads(q, 0.1) || !clearOfBuildings(q, 1) || !clearOfTrees(q, 1)) return;
          for (const o of lampGrid.near(q[0], q[1], 12)) if (Math.hypot(o[0] - q[0], o[1] - q[1]) < 12) return;
          lamps.push(Math.round(q[0] * 10), Math.round(-q[1] * 10), 0, towards(q, p) + 180);
          lampGrid.add(q, q[0], q[1], q[0], q[1]);
          shoreLamps++;
          return;
        }
      });
    }
  }

  // 5. Benches along park paths, facing the path.
  const benches: number[] = [];
  const benchGrid = new Grid<Pt>();
  for (const road of roads) {
    if (road.cls !== 'footway' && road.cls !== 'path' && road.cls !== 'pedestrian') continue;
    let k = 0;
    along(road.pts, 16, 5, (p, dx, dy) => {
      if (random() < 0.35) return;
      const side = k++ % 2 ? 1 : -1;
      const q: Pt = [p[0] - dy * (road.half + 0.6) * side, p[1] + dx * (road.half + 0.6) * side];
      if (!inPark(q) || !clearOfRoads(q, 0.3) || !clearOfBuildings(q, 1.5) || !clearOfTrees(q, 1.2)) return;
      for (const o of benchGrid.near(q[0], q[1], 8)) if (Math.hypot(o[0] - q[0], o[1] - q[1]) < 8) return;
      benches.push(Math.round(q[0] * 10), Math.round(-q[1] * 10), towards(q, p));
      benchGrid.add(q, q[0], q[1], q[0], q[1]);
    });
  }

  // Fountains, and the benches OSM maps (facing the nearest path).
  const fountains: number[][] = [];
  for (const el of extra) {
    const t = el.tags ?? {};
    if (t.amenity === 'fountain') {
      if (el.type === 'node') {
        const n = el as unknown as { lat: number; lon: number };
        const { x, z } = project(n.lat, n.lon);
        fountains.push([Math.round(x * 10), Math.round(z * 10)]);
      } else {
        for (const poly of elementPolygons(el)) fountains.push(poly[0].flatMap(([x, n]) => [Math.round(x * 10), Math.round(-n * 10)]));
      }
    } else if (t.amenity === 'bench' && el.type === 'node') {
      const n = el as unknown as { lat: number; lon: number };
      const { x, z } = project(n.lat, n.lon);
      const q: Pt = [x, -z];
      let best: Pt = [q[0], q[1] + 1];
      let bestD = Infinity;
      for (const s of segGrid.near(q[0], q[1], 12)) {
        const d = segDist(q, s.a, s.b);
        if (d < bestD) {
          bestD = d;
          const dx = s.b[0] - s.a[0];
          const dy = s.b[1] - s.a[1];
          const l2 = dx * dx + dy * dy || 1;
          const tt = Math.min(Math.max(((q[0] - s.a[0]) * dx + (q[1] - s.a[1]) * dy) / l2, 0), 1);
          best = [s.a[0] + tt * dx, s.a[1] + tt * dy];
        }
      }
      benches.push(Math.round(x * 10), Math.round(z * 10), towards(q, best));
    }
  }

  console.log(`  trees: ${trees.length / 4} (${Object.entries(counts).map(([k, v]) => `${k} ${v}`).join(', ')}); ` +
    `lamps ${lamps.length / 4} (promenade ${shoreLamps}), benches ${benches.length / 3}, fountains ${fountains.length}`);
  return { version: 1, precision: 10, trees, treeBeds: placed.beds, lamps, benches, fountains };
}
