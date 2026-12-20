/**
 * Extracts the rest of the Crescent Development around the Crescent Hotel
 * from the raw OSM downloads: the Crescent Mall and the City Tower on it (drawn
 * by hand instead of as generic blocks), the bridge that carries the hotel's
 * drive up to its podium, and the fountain pool and planted beds in the plaza
 * between them.
 * Writes public/data/crescent.json.
 *
 * Run on its own with `node scripts/data/crescent.ts` (it reads data/raw/ only).
 */
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { project } from '../../src/data/geo.ts';
import type { CrescentData } from '../../src/data/crescentData.ts';
import { OUT_DIR, RAW_DIR } from './config.ts';
import { parseLength, type OsmElement, type OverpassResult } from './osm.ts';

/** OSM ids (stable; checked against the data on every run). */
const IDS = {
  mall: 793956928,
  cityTower: 388388715,
  /** The hotel's drive, mapped as a service road on a bridge. */
  bridge: 1123436801,
  /** The plaza's fountain pool. */
  pool: 1310829482,
  /** The zigzag paths either side of the plaza's cycleway, with planted beds between their bends. */
  bedEdges: [1426332768, 1334471686],
  /** The two-way cycleway across the plaza, between the mall and the fountain pool. */
  cycleway: 1447551319,
};

/** Meters per storey of the mall: tall shop floors under a deep roof. */
const MALL_STOREY = 4.6;
/** The drive's deck: two lanes with walkways (the photos show about this). */
const BRIDGE_WIDTH = 11;

type XZ = [number, number];
const round = (v: number) => Math.round(v * 100) / 100;
const flat = (pts: XZ[]) => pts.flatMap(([x, z]) => [round(x), round(z)]);

function points(el: OsmElement | undefined, what: string): XZ[] {
  if (!el || el.type !== 'way' || !el.geometry) throw new Error(`${what} (OSM way) missing from the raw data`);
  return el.geometry.map((g) => {
    const { x, z } = project(g.lat, g.lon);
    return [x, z];
  });
}

/** An open ring, counterclockwise in x/z (positive shoelace area), like the rest of the data. */
function ring(el: OsmElement | undefined, what: string): XZ[] {
  const pts = points(el, what);
  const last = pts[pts.length - 1];
  if (pts.length > 1 && last[0] === pts[0][0] && last[1] === pts[0][1]) pts.pop();
  let area = 0;
  for (let i = 0; i < pts.length; i++) {
    const [ax, az] = pts[i];
    const [bx, bz] = pts[(i + 1) % pts.length];
    area += ax * bz - bx * az;
  }
  return area < 0 ? pts.reverse() : pts;
}

export function processCrescent(features: OverpassResult, props: OverpassResult): CrescentData {
  const byId = new Map<number, OsmElement>();
  for (const el of [...features.elements, ...props.elements]) byId.set(el.id, el);
  const get = (id: number) => byId.get(id);
  const mall = get(IDS.mall);
  const tower = get(IDS.cityTower);
  const levels = Number.parseInt(mall?.tags?.['building:levels'] ?? '', 10) || 5;
  const towerHeight = parseLength(tower?.tags?.height);
  if (!towerHeight) throw new Error(`City Tower ${IDS.cityTower} has no height`);
  return {
    version: 1,
    replaces: [IDS.mall, IDS.cityTower],
    mall: { ring: flat(ring(mall, 'Crescent Mall')), height: levels * MALL_STOREY },
    cityTower: { ring: flat(ring(tower, 'City Tower')), height: towerHeight },
    bridge: { line: flat(points(get(IDS.bridge), 'The Crescent Hotel bridge')), width: BRIDGE_WIDTH },
    pool: flat(ring(get(IDS.pool), 'The Crescent plaza fountain')),
    bedEdges: IDS.bedEdges.map((id) => flat(points(get(id), 'A Crescent plaza path'))),
    cycleway: flat(points(get(IDS.cycleway), 'The Crescent plaza cycleway')),
  };
}

// Run directly: node scripts/data/crescent.ts
if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const features = JSON.parse(await readFile(join(RAW_DIR, 'area-a.json'), 'utf8')) as OverpassResult;
  const props = JSON.parse(await readFile(join(RAW_DIR, 'props-a.json'), 'utf8')) as OverpassResult;
  const data = processCrescent(features, props);
  const file = join(OUT_DIR, 'crescent.json');
  const json = JSON.stringify(data);
  await writeFile(file, json);
  console.log(`- wrote ${file} (${(json.length / 1024).toFixed(1)} KB)`);
}
