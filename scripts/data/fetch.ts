/**
 * Downloads Area A from the Overpass API and elevation tiles from AWS Terrain
 * Tiles into data/raw/ (gitignored), then runs the processing step that writes
 * compact files to public/data/.
 *
 *   npm run data:fetch            download if missing, then process
 *   npm run data:fetch -- --force re-download even if raw files exist
 */
import { existsSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { CITY_AREAS } from '../../src/data/geo.ts';
import { coastlineQuery, CONTEXT, featuresQuery, junctionsQuery, landmarksQuery, OLD_CITY, OVERPASS_URL, propsQuery, RAW_DIR } from './config.ts';
import { processAll } from './process.ts';
import { fetchTerrainTiles } from './terrain.ts';

const force = process.argv.includes('--force');

async function overpass(query: string): Promise<string> {
  for (let attempt = 1; ; attempt++) {
    const res = await fetch(OVERPASS_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        'User-Agent': 'baku-breeze-data/0.1 (hobby 3D city project)',
      },
      body: new URLSearchParams({ data: query }),
    });
    if (res.ok) return res.text();
    // 429/502/503/504 mean the server is busy; back off exponentially and retry.
    if ([429, 502, 503, 504].includes(res.status) && attempt < 6) {
      const wait = 10 * 2 ** (attempt - 1);
      console.warn(`  Overpass returned ${res.status}, retrying in ${wait}s...`);
      await new Promise((r) => setTimeout(r, wait * 1000));
      continue;
    }
    throw new Error(`Overpass request failed: ${res.status} ${res.statusText}\n${(await res.text()).slice(0, 500)}`);
  }
}

async function download(name: string, query: string): Promise<void> {
  const file = join(RAW_DIR, name);
  if (existsSync(file) && !force) {
    console.log(`- ${file} exists, skipping download (use --force to refresh)`);
    return;
  }
  console.log(`- downloading ${file} from ${OVERPASS_URL} ...`);
  const t0 = performance.now();
  const text = await overpass(query);
  await writeFile(file, text);
  const mb = (text.length / 1e6).toFixed(1);
  console.log(`  ${mb} MB in ${((performance.now() - t0) / 1000).toFixed(1)}s`);
}

await mkdir(RAW_DIR, { recursive: true });
await download('area-a.json', featuresQuery(CITY_AREAS));
await download('context-coastline.json', coastlineQuery(CONTEXT));
await download('landmarks.json', landmarksQuery(OLD_CITY));
await download('props-a.json', propsQuery(CITY_AREAS));
await download('junctions-a.json', junctionsQuery(CITY_AREAS));
await fetchTerrainTiles(force);
await processAll();
