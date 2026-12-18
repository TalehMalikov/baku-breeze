/**
 * Extracts Deniz Mall's outline from the raw OSM download: the eight-pointed
 * star its lotus petals draw from above, at the end of its pier on the
 * Boulevard. The landmark draws the mall by hand instead of as a generic block.
 * Writes public/data/deniz-mall.json.
 *
 * Run on its own with `node scripts/data/denizMall.ts [rawDir]` (it reads
 * area-a.json in data/raw/, or in rawDir if given).
 */
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { project } from '../../src/data/geo.ts';
import type { DenizMallData } from '../../src/data/denizMallData.ts';
import { OUT_DIR, RAW_DIR } from './config.ts';
import type { OsmElement, OverpassResult } from './osm.ts';

/** OSM id of Deniz Mall (stable; checked against the data on every run). */
const MALL_ID = 732972138;

const round = (v: number) => Math.round(v * 100) / 100;

export function processDenizMall(features: OverpassResult): DenizMallData {
  const el = features.elements.find((e): e is OsmElement & { type: 'way' } => e.type === 'way' && e.id === MALL_ID);
  if (!el?.geometry) throw new Error(`Deniz Mall (OSM way ${MALL_ID}) missing from the raw data`);
  const pts = el.geometry.map((g) => {
    const { x, z } = project(g.lat, g.lon);
    return [x, z] as [number, number];
  });
  const last = pts[pts.length - 1];
  if (pts.length > 1 && last[0] === pts[0][0] && last[1] === pts[0][1]) pts.pop();
  let area = 0;
  for (let i = 0; i < pts.length; i++) {
    const [ax, az] = pts[i];
    const [bx, bz] = pts[(i + 1) % pts.length];
    area += ax * bz - bx * az;
  }
  if (area < 0) pts.reverse();
  return { version: 1, replaces: [MALL_ID], ring: pts.flatMap(([x, z]) => [round(x), round(z)]) };
}

// Run directly: node scripts/data/denizMall.ts [rawDir]
if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const raw = process.argv[2] ?? RAW_DIR;
  const features = JSON.parse(await readFile(join(raw, 'area-a.json'), 'utf8')) as OverpassResult;
  const file = join(OUT_DIR, 'deniz-mall.json');
  const json = JSON.stringify(processDenizMall(features));
  await writeFile(file, json);
  console.log(`- wrote ${file} (${(json.length / 1024).toFixed(1)} KB)`);
}
