/**
 * Turns the raw downloads in data/raw/ into public/data/area-a.json (vector
 * data), public/data/props-a.json (trees and street furniture),
 * public/data/busStops.json (bus stops), public/data/landmarks-a.json
 * (landmark footprints), public/data/crescent.json (the Crescent Development),
 * public/data/deniz-mall.json (Deniz Mall's outline),
 * public/data/victory-park.json (Victory Park) and public/data/terrain-a.bin (heightfield).
 * Run on its own with `npm run data:process`.
 */
import { existsSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { AREA_KINDS, type Area, type AreaKind, type Building, type CityData, type Polygon, type Road } from '../../src/data/cityData.ts';
import { CITY_BOUNDS, ORIGIN, project } from '../../src/data/geo.ts';
import { processBuildings } from './buildings.ts';
import { CONTEXT, OUT_DIR, RAW_DIR } from './config.ts';
import { cleanRing, joinWays, signedArea, simplifyLine, simplifyRing, type Pt } from './geometry.ts';
import { elementPolygons, orient, parseLength, toPts, type OsmElement, type OsmWay, type OverpassResult, type PolyPts, type Tags } from './osm.ts';
import { OLD_CITY_ID, processLandmarks } from './landmarks.ts';
import { infillOldCity } from './infill.ts';
import { classifyBuildings } from './styles.ts';
import { processProps } from './props.ts';
import { landmarkKeepOut } from './trees.ts';
import { processBusStops } from './busStops.ts';
import { processCrescent } from './crescent.ts';
import { processDenizMall } from './denizMall.ts';
import { writeJunctions } from './junctions.ts';
import { clearVictoryLot, inVictoryLot, processVictoryPark, thinVictoryTrees, underMuseum, victoryKeepOut } from './victoryPark.ts';
import { buildLand, buildSea, dropSpikes, extendPastBoundary } from './sea.ts';
import { buildTerrain, type Flat } from './terrain.ts';

const PRECISION = 10; // decimeters
const SEA_EXTENSION = 15000; // meters past the sea context box

/** Default carriageway widths in meters by highway class. */
const ROAD_WIDTH: Record<string, number> = {
  motorway: 16, trunk: 14, primary: 12, secondary: 10, tertiary: 8,
  motorway_link: 7, trunk_link: 7, primary_link: 7, secondary_link: 6, tertiary_link: 6,
  unclassified: 6, residential: 6, living_street: 5, service: 4, track: 3,
  pedestrian: 6, footway: 2.5, path: 2, cycleway: 2, bridleway: 2, steps: 3,
};

/** Width of one traffic lane, m: roads tagged with a lane count are this wide per lane. */
const LANE_WIDTH = 3.3;
const LANE_CLASSES = new Set(['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'motorway_link', 'trunk_link', 'primary_link', 'secondary_link', 'tertiary_link', 'unclassified', 'residential']);

const GREEN = {
  leisure: new Set(['park', 'garden', 'playground', 'pitch', 'dog_park']),
  landuse: new Set(['grass', 'recreation_ground', 'forest', 'village_green', 'cemetery', 'meadow']),
  natural: new Set(['wood', 'scrub', 'grassland']),
};

function areaKind(t: Tags): AreaKind | null {
  if (t.natural === 'water' || t.waterway === 'riverbank') return 'water';
  if (GREEN.leisure.has(t.leisure) || GREEN.landuse.has(t.landuse) || GREEN.natural.has(t.natural)) return 'green';
  if (t.place === 'square' || t['area:highway'] || (t.highway && t.area === 'yes')) return 'plaza';
  return null;
}

/**
 * Converts an oriented [x, north] polygon to stored world x/z decimeter rings,
 * optionally simplified to the given tolerance in meters.
 */
function toStored(poly: PolyPts, tolerance = 0): Polygon | null {
  const rings: Polygon = [];
  for (const [i, ring] of poly.entries()) {
    // Flipping north to +Z mirrors the winding, so reverse to keep outer rings positive in x/z.
    let world: Pt[] = ring.map(([x, n]) => [x, -n] as Pt).reverse();
    if (tolerance > 0) world = simplifyRing(world, tolerance);
    const clean = cleanRing(world, PRECISION);
    if (!clean) {
      if (i === 0) return null;
      continue;
    }
    rings.push(clean.flat());
  }
  return rings;
}

function processRoads(elements: OsmElement[], classes: string[]): Road[] {
  const roads: Road[] = [];
  const kept = (el: OsmElement): el is OsmElement & { type: 'way'; geometry: NonNullable<OsmWay['geometry']>; tags: Tags } => {
    if (el.type !== 'way' || !el.tags?.highway || !el.geometry) return false;
    const t = el.tags;
    if (!(t.highway in ROAD_WIDTH)) return false; // skips raceway, proposed, construction, platform, ...
    return !(t.area === 'yes' || t.tunnel === 'yes' || t.tunnel === 'building_passage' || t.indoor === 'yes');
  };
  // Nodes shared by two or more ways are junctions: simplification must keep
  // them so traffic and pedestrians can find where streets and paths connect.
  const uses = new Map<number, number>();
  for (const el of elements) {
    if (!kept(el)) continue;
    for (const id of new Set(el.nodes ?? [])) uses.set(id, (uses.get(id) ?? 0) + 1);
  }
  for (const el of elements) {
    if (!kept(el)) continue;
    const t = el.tags;
    const cls = t.highway;
    const oneway = t.oneway === 'yes' || t.oneway === '1' || t.oneway === 'true' || t.junction === 'roundabout' || cls === 'motorway' ? 1 : t.oneway === '-1' ? -1 : 0;
    const lanes = LANE_CLASSES.has(cls) ? Math.min(Number.parseInt(t.lanes ?? '', 10) || 0, oneway ? 6 : 8) : 0;
    const width = Math.min(Math.max(parseLength(t.width) ?? (lanes ? lanes * LANE_WIDTH : ROAD_WIDTH[cls]), 1), 40);
    const all = toPts(el.geometry);
    const ids = el.nodes && el.nodes.length === all.length ? el.nodes : null;
    // Simplify between junctions, so the junction points themselves survive.
    const pts: Pt[] = [];
    let start = 0;
    for (let i = 1; i < all.length; i++) {
      if (i < all.length - 1 && !(ids && (uses.get(ids[i]) ?? 0) > 1)) continue;
      const piece = simplifyLine(all.slice(start, i + 1), 0.3);
      pts.push(...(pts.length ? piece.slice(1) : piece));
      start = i;
    }
    const line: number[] = [];
    for (const [x, n] of pts) {
      const qx = Math.round(x * PRECISION);
      const qz = Math.round(-n * PRECISION);
      if (line.length && line[line.length - 2] === qx && line[line.length - 1] === qz) continue;
      line.push(qx, qz);
    }
    if (line.length < 4) continue;
    let ci = classes.indexOf(cls);
    if (ci < 0) ci = classes.push(cls) - 1;
    roads.push(oneway ? [ci, Math.round(width * PRECISION), line, oneway] : [ci, Math.round(width * PRECISION), line]);
  }
  fitDualCarriageways(roads);
  // Wide roads first so paths and crossings draw on top of them.
  return roads.sort((a, b) => b[1] - a[1]);
}

/**
 * A dual carriageway is mapped as two one-way lines, often closer together
 * than the roads are wide, so their surfaces would overlap and the opposing
 * lanes cross. Each one is shifted sideways, away from its partner, until the
 * two meet along the middle. The stored line keeps its junction points; the
 * shift (to the right of the stored direction) is applied when drawing.
 */
function fitDualCarriageways(roads: Road[]): void {
  interface Seg { r: number; ax: number; az: number; bx: number; bz: number; dx: number; dz: number }
  const CELL = 300; // dm
  const grid = new Map<string, Seg[]>();
  const segsOf: Seg[][] = roads.map(() => []);
  roads.forEach(([, , line, dir], r) => {
    if (!dir) return;
    for (let i = 0; i + 3 < line.length; i += 2) {
      let [ax, az, bx, bz] = [line[i], line[i + 1], line[i + 2], line[i + 3]];
      if (dir === -1) [ax, az, bx, bz] = [bx, bz, ax, az];
      const len = Math.hypot(bx - ax, bz - az);
      if (len < 1) continue;
      const seg = { r, ax, az, bx, bz, dx: (bx - ax) / len, dz: (bz - az) / len };
      segsOf[r].push(seg);
      for (let cx = Math.floor(Math.min(ax, bx) / CELL); cx <= Math.floor(Math.max(ax, bx) / CELL); cx++) {
        for (let cz = Math.floor(Math.min(az, bz) / CELL); cz <= Math.floor(Math.max(az, bz) / CELL); cz++) {
          const key = `${cx},${cz}`;
          const cell = grid.get(key);
          if (cell) cell.push(seg);
          else grid.set(key, [seg]);
        }
      }
    }
  });
  const distance = (px: number, pz: number, o: Seg): number => {
    const t = Math.max(0, Math.min(1, ((px - o.ax) * (o.bx - o.ax) + (pz - o.az) * (o.bz - o.az)) / ((o.bx - o.ax) ** 2 + (o.bz - o.az) ** 2)));
    return Math.hypot(px - (o.ax + (o.bx - o.ax) * t), pz - (o.az + (o.bz - o.az) * t));
  };
  const shifts = roads.map(([, width, , dir], r) => {
    const found: number[] = [];
    let side = 0;
    let samples = 0;
    for (const s of segsOf[r]) {
      const n = Math.max(1, Math.ceil(Math.hypot(s.bx - s.ax, s.bz - s.az) / 50));
      for (let k = 0; k < n; k++) {
        const px = s.ax + ((s.bx - s.ax) * (k + 0.5)) / n;
        const pz = s.az + ((s.bz - s.az) * (k + 0.5)) / n;
        samples++;
        let best = Infinity;
        let bestSide = 0;
        const seen = new Set<Seg>();
        for (let cx = Math.floor((px - width) / CELL); cx <= Math.floor((px + width) / CELL); cx++) {
          for (let cz = Math.floor((pz - width) / CELL); cz <= Math.floor((pz + width) / CELL); cz++) {
            for (const o of grid.get(`${cx},${cz}`) ?? []) {
              if (o.r === r || seen.has(o) || s.dx * o.dx + s.dz * o.dz > -0.85) continue;
              seen.add(o);
              const d = distance(px, pz, o);
              if (d < best) {
                best = d;
                // Which side of the direction of travel the partner is on: + right, - left.
                bestSide = Math.sign(((o.ax + o.bx) / 2 - px) * -s.dz + ((o.az + o.bz) / 2 - pz) * s.dx);
              }
            }
          }
        }
        if (best < width) {
          found.push(best);
          side += bestSide;
        }
      }
    }
    if (found.length < Math.max(3, samples * 0.3)) return 0;
    found.sort((a, b) => a - b);
    const gap = found[Math.floor(found.length / 2)];
    // Away from the partner, in travel terms, then in terms of the stored point order.
    const travel = (side > 0 ? -1 : 1) * Math.max(width / 2 - gap / 2, 0);
    return Math.round(dir === -1 ? -travel : travel);
  });
  let shifted = 0;
  roads.forEach((road, r) => {
    if (!shifts[r]) return;
    shifted++;
    road[4] = shifts[r];
  });
  console.log(`  dual carriageways: ${shifted} one-way roads shifted away from their partner`);
}

function processAreas(elements: OsmElement[], coastline: OsmElement[]): { areas: Area[]; land: PolyPts[] } {
  const areas: { kind: AreaKind; poly: Polygon; size: number }[] = [];
  const add = (kind: AreaKind, poly: PolyPts) => {
    const stored = toStored(orient(poly), 0.3);
    if (stored) areas.push({ kind, poly: stored, size: Math.abs(signedArea(poly[0])) });
  };

  for (const el of elements) {
    if (!el.tags || el.type === 'node' || el.tags.building || el.tags['building:part'] || el.tags.place === 'sea') continue;
    const kind = areaKind(el.tags);
    if (!kind) continue;
    for (const poly of elementPolygons(el)) add(kind, poly);
  }

  const coastWays = coastline.flatMap((el) => (el.type === 'way' && el.geometry ? [dropSpikes(toPts(el.geometry))] : []));
  const { closed, open } = joinWays(coastWays);
  const sw = project(CONTEXT.south, CONTEXT.west);
  const ne = project(CONTEXT.north, CONTEXT.east);
  const rect = { minX: sw.x, minY: -sw.z, maxX: ne.x, maxY: -ne.z };
  const land = buildLand(open, closed, rect);
  const sea = buildSea(open, closed, rect);
  extendPastBoundary(sea, rect, SEA_EXTENSION);
  for (const poly of sea) add('sea', poly);
  console.log(`  coastline: ${coastWays.length} ways -> ${open.length} open chains, ${closed.length} closed rings -> ` +
    `${sea.length} sea polygons, ${land.length} land polygons`);

  // Largest first: smaller areas (a pond in a park, a lawn on a square) draw on top.
  areas.sort((a, b) => b.size - a.size);
  return { areas: areas.map((a) => [AREA_KINDS.indexOf(a.kind), a.poly]), land };
}

export async function processAll(): Promise<void> {
  console.log('- processing');
  const features = JSON.parse(await readFile(join(RAW_DIR, 'area-a.json'), 'utf8')) as OverpassResult;
  const coast = JSON.parse(await readFile(join(RAW_DIR, 'context-coastline.json'), 'utf8')) as OverpassResult;

  const landmarksRaw = join(RAW_DIR, 'landmarks.json');
  const extra = existsSync(landmarksRaw) ? (JSON.parse(await readFile(landmarksRaw, 'utf8')) as OverpassResult) : null;

  const { buildings: raw, stats } = processBuildings(features.elements);
  const outline = extra?.elements.find((e) => e.id === OLD_CITY_ID);
  const oldCity = outline?.type === 'way' && outline.geometry ? toPts(outline.geometry).slice(0, -1) : null;

  const roadClasses: string[] = [];
  const roads = processRoads(features.elements, roadClasses);
  const { areas, land } = processAreas(features.elements, coast.elements);
  const landmarks = extra ? processLandmarks(features, extra) : null;

  // Victory Park's museum roof is raised by the landmark: the paths and lawns mapped on it go.
  let victory: ReturnType<typeof processVictoryPark> | null = null;
  try {
    victory = processVictoryPark(features);
  } catch (err) {
    console.warn(`- Victory Park skipped: ${(err as Error).message}`);
  }
  if (victory) {
    const park = victory;
    const onRoof = (dm: number[]) => underMuseum(park, dm.map((v) => v / PRECISION));
    const before = [roads.length, areas.length];
    roads.splice(0, roads.length, ...roads.filter(([, , line]) => !onRoof(line)));
    areas.splice(0, areas.length, ...areas.filter(([, poly]) => !onRoof(poly[0])));
    console.log(`  Victory Park: ${before[0] - roads.length} paths and ${before[1] - areas.length} areas under the museum's roof left out`);

  }

  // Fill the Old City's unmapped gaps with houses (see infill.ts).
  let infillCount = 0;
  if (oldCity) {
    const flatToPts = (flat: number[], scale = 1): Pt[] => {
      const pts: Pt[] = [];
      for (let i = 0; i < flat.length; i += 2) pts.push([flat[i] * scale, -flat[i + 1] * scale]);
      return pts;
    };
    const infill = infillOldCity({
      oldCity,
      buildings: raw,
      roads: roads.map(([, width, line]) => ({ width: width / PRECISION, pts: flatToPts(line, 1 / PRECISION) })),
      open: areas.filter(([kind]) => AREA_KINDS[kind] !== 'sea').map(([, poly]) => flatToPts(poly[0], 1 / PRECISION)),
      keepOut: landmarks
        ? [
            { ring: flatToPts(landmarks.palace.enclosure), margin: 1 },
            { ring: flatToPts(landmarks.maidenTower.outline), margin: 8 },
          ]
        : [],
    });
    raw.push(...infill);
    infillCount = infill.length;
  }
  const { styles, counts } = classifyBuildings(raw, oldCity);
  const kinds: string[] = [];
  const buildings: Building[] = [];
  for (const [i, b] of raw.entries()) {
    const poly = toStored(b.poly);
    if (!poly) continue;
    let ki = kinds.indexOf(b.kind);
    if (ki < 0) ki = kinds.push(b.kind) - 1;
    buildings.push([b.id, Math.round(b.height * PRECISION), Math.round(b.minHeight * PRECISION), ki, poly, styles[i]]);
  }

  const landStored = land.flatMap((poly) => {
    const stored = toStored(orient(poly), 0.3);
    return stored ? [stored] : [];
  });

  // The footpaths mapped across the building site east of Victory Park are left out of the
  // city (nobody walks there); the trees, furniture and bus stops are placed as before.
  const lotPaths = new Set(['footway', 'path', 'pedestrian']);
  const cityRoads = victory ? roads.filter(([cls, , line]) => !(lotPaths.has(roadClasses[cls]) && inVictoryLot(line.map((v) => v / PRECISION)))) : roads;
  if (victory) console.log(`  Victory Park: ${roads.length - cityRoads.length} footpaths across the building site east of it left out`);
  const data: CityData = {
    version: 3,
    precision: PRECISION,
    origin: ORIGIN,
    bbox: CITY_BOUNDS,
    context: CONTEXT,
    generated: new Date().toISOString().slice(0, 10),
    kinds,
    buildings,
    roadClasses,
    roads: cityRoads,
    areas,
    land: landStored,
  };
  const file = join(OUT_DIR, 'area-a.json');
  const json = JSON.stringify(data);
  await writeFile(file, json);

  console.log(`  buildings: ${buildings.length} (height tag ${stats.height}, levels ${stats.levels}, ` +
    `neighborhood estimate ${stats.neighbors}, type estimate ${stats.type}; ${stats.hiddenOutlines} outlines replaced by parts; ` +
    `${infillCount} Old City infill houses)`);
  console.log(`  facade styles: ${Object.entries(counts).map(([k, n]) => `${k} ${n}`).join(', ')}${oldCity ? '' : ' (no Old City outline: run data:fetch)'}`);
  console.log(`  roads: ${cityRoads.length}, areas: ${areas.length}, land polygons: ${landStored.length}`);
  console.log(`- wrote ${file} (${(json.length / 1024).toFixed(0)} KB)`);

  const propsRaw = join(RAW_DIR, 'props-a.json');
  if (existsSync(propsRaw)) {
    const extraProps = (JSON.parse(await readFile(propsRaw, 'utf8')) as OverpassResult).elements;
    const keepOut = [...(landmarks ? landmarkKeepOut(landmarks) : []), ...(victory ? victoryKeepOut(victory) : [])];
    const props = processProps(features.elements, extraProps, raw, land, oldCity, roads, roadClasses, keepOut);
    if (victory) console.log(`  Victory Park: ${thinVictoryTrees(features, extraProps, props)} generic trees left out of the young park`);
    const propsFile = join(OUT_DIR, 'props-a.json');
    const propsJson = JSON.stringify(victory ? clearVictoryLot(props) : props);
    await writeFile(propsFile, propsJson);
    console.log(`- wrote ${propsFile} (${(propsJson.length / 1024).toFixed(0)} KB)`);

    // Bus stops keep clear of the trees, lamps and benches just placed.
    const busStops = processBusStops(roads, roadClasses, raw, land, props, extraProps);
    const busStopsFile = join(OUT_DIR, 'busStops.json');
    const busStopsJson = JSON.stringify(busStops);
    await writeFile(busStopsFile, busStopsJson);
    console.log(`- wrote ${busStopsFile} (${(busStopsJson.length / 1024).toFixed(0)} KB)`);
  } else {
    console.warn('- no data/raw/props-a.json; run npm run data:fetch for trees and street furniture');
  }

  const flats: Flat[] = [];
  if (landmarks) {
    const platform: Pt[] = [];
    for (let i = 0; i < landmarks.flagSquare.platform.length; i += 2) {
      platform.push([landmarks.flagSquare.platform[i], -landmarks.flagSquare.platform[i + 1]]);
    }
    flats.push({ name: 'State Flag Square', ring: platform, walled: true });
    const landmarksFile = join(OUT_DIR, 'landmarks-a.json');
    const landmarksJson = JSON.stringify(landmarks);
    await writeFile(landmarksFile, landmarksJson);
    const wall = landmarks.oldCityWall;
    console.log(`  landmarks: ${landmarks.flameTowers.length} Flame Towers, ${landmarks.sculpted.length} skyline towers, ${landmarks.martyrsGraves.length / 3} graves on Martyrs' Lane, Old City wall with ${wall.towers.length} towers and ` +
      `${wall.openings.length} openings, ${landmarks.palace.buildings.length} palace buildings`);
    console.log(`- wrote ${landmarksFile} (${(landmarksJson.length / 1024).toFixed(0)} KB)`);
  } else {
    console.warn('- no data/raw/landmarks.json; run npm run data:fetch to build the landmarks');
  }
  if (existsSync(propsRaw)) {
    const crescentFile = join(OUT_DIR, 'crescent.json');
    const crescentJson = JSON.stringify(processCrescent(features, JSON.parse(await readFile(propsRaw, 'utf8')) as OverpassResult));
    await writeFile(crescentFile, crescentJson);
    console.log(`- wrote ${crescentFile} (${(crescentJson.length / 1024).toFixed(0)} KB)`);
  }
  const denizFile = join(OUT_DIR, 'deniz-mall.json');
  const denizJson = JSON.stringify(processDenizMall(features));
  await writeFile(denizFile, denizJson);
  console.log(`- wrote ${denizFile} (${(denizJson.length / 1024).toFixed(1)} KB)`);
  if (victory) {
    const victoryFile = join(OUT_DIR, 'victory-park.json');
    const victoryJson = JSON.stringify(victory);
    await writeFile(victoryFile, victoryJson);
    console.log(`- wrote ${victoryFile} (${(victoryJson.length / 1024).toFixed(1)} KB): ${victory.plazas.length} plazas, ${victory.terraces.length} terraces`);
  }

  if (!existsSync(join(RAW_DIR, 'terrain'))) {
    console.warn('- no terrain tiles in data/raw/terrain; run npm run data:fetch to build the terrain');
    return;
  }
  // The terrain uses the land exactly as stored, so heights and shoreline agree.
  const terrain = await buildTerrain(
    landStored.map((poly) => poly.map((ring) => {
      const pts: Pt[] = [];
      for (let i = 0; i < ring.length; i += 2) pts.push([ring[i] / PRECISION, -ring[i + 1] / PRECISION]);
      return pts;
    })),
    flats,
  );
  const terrainFile = join(OUT_DIR, 'terrain-a.bin');
  await writeFile(terrainFile, terrain.bytes);
  for (const line of terrain.summary) console.log(`  ${line}`);
  console.log(`- wrote ${terrainFile} (${(terrain.bytes.length / 1024).toFixed(0)} KB)`);

  await writeJunctions(features.elements);
}

// Allow running this file directly: node scripts/data/process.ts
if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) await processAll();
