/**
 * Terrain: downloads elevation tiles (AWS Terrain Tiles, Terrarium encoding)
 * for the context box, then turns them into the compact heightfield the app
 * loads (public/data/terrain-a.bin).
 *
 * The source data near Baku is SRTM, a surface model: in the city it includes
 * buildings and trees. Processing removes those bumps (a morphological opening),
 * smooths, measures heights from the Caspian's surface, and keeps land just
 * above the water so the shoreline reads as a low embankment.
 */
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { bboxToWorld, CITY_BOUNDS, project, unproject } from '../../src/data/geo.ts';
import { encodeTerrain } from '../../src/data/terrainData.ts';
import { CONTEXT, RAW_DIR, TERRAIN_TILE_URL, TERRAIN_ZOOM } from './config.ts';
import type { Pt } from './geometry.ts';
import { decodePng } from './png.ts';

const TILE_DIR = join(RAW_DIR, 'terrain', String(TERRAIN_ZOOM));
const TILE = 256;

const RASTER = 20; // working raster cell, meters
const OPENING_RADIUS = 3; // cells: removes bumps narrower than about 120 m (buildings, tree rows)
const BLUR_SIGMA = 1.5; // cells
const MIN_LAND = 0.8; // meters above the sea: the lowest the land gets, a low embankment
const EDGE_FADE = 1500; // meters: heights ease down to MIN_LAND at the context box edge
const DOMAIN_MARGIN = 200; // meters past the context box, so the land's box edges sit inside cells

// Output grid: fine over Area A, growing coarser toward the edges.
const CORE_MARGIN = 700;
const CORE_STEP = 25;
const GROWTH = 1.15;
const MAX_STEP = 400;
// Grid lines sit off the 0.1 m lattice the vector data uses, so no vertex ever lies exactly on one.
const GRID_OFFSET = 0.0137;

const n = 2 ** TERRAIN_ZOOM;
const mercX = (lon: number) => ((lon + 180) / 360) * n;
const mercY = (lat: number) => {
  const r = (lat * Math.PI) / 180;
  return ((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * n;
};

interface Domain {
  xs: number[];
  zs: number[];
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

function axis(min: number, max: number, coreMin: number, coreMax: number): number[] {
  const start = Math.floor(coreMin / CORE_STEP) * CORE_STEP;
  const end = Math.ceil(coreMax / CORE_STEP) * CORE_STEP;
  const core: number[] = [];
  for (let v = start; v <= end; v += CORE_STEP) core.push(v);
  const grow = (from: number, dir: number, limit: number) => {
    const out: number[] = [];
    let step = CORE_STEP;
    let v = from;
    while (dir < 0 ? v > limit : v < limit) {
      step = Math.min(step * GROWTH, MAX_STEP);
      v = Math.round(v + dir * step);
      out.push(v);
    }
    return out;
  };
  return [...grow(start, -1, min).reverse(), ...core, ...grow(end, 1, max)].map((v) => v + GRID_OFFSET);
}

function domain(): Domain {
  const ctx = bboxToWorld(CONTEXT);
  const area = bboxToWorld(CITY_BOUNDS);
  const xs = axis(ctx.minX - DOMAIN_MARGIN, ctx.maxX + DOMAIN_MARGIN, area.minX - CORE_MARGIN, area.maxX + CORE_MARGIN);
  const zs = axis(ctx.minZ - DOMAIN_MARGIN, ctx.maxZ + DOMAIN_MARGIN, area.minZ - CORE_MARGIN, area.maxZ + CORE_MARGIN);
  return { xs, zs, minX: xs[0], maxX: xs[xs.length - 1], minZ: zs[0], maxZ: zs[zs.length - 1] };
}

function tileRange(d: Domain) {
  const nw = unproject(d.minX, d.minZ);
  const se = unproject(d.maxX, d.maxZ);
  return {
    x0: Math.floor(mercX(nw.lon)),
    x1: Math.floor(mercX(se.lon)),
    y0: Math.floor(mercY(nw.lat)),
    y1: Math.floor(mercY(se.lat)),
  };
}

/** Downloads any missing elevation tiles into data/raw/terrain/. */
export async function fetchTerrainTiles(force: boolean): Promise<void> {
  const r = tileRange(domain());
  await mkdir(TILE_DIR, { recursive: true });
  const todo: [number, number][] = [];
  for (let y = r.y0; y <= r.y1; y++) {
    for (let x = r.x0; x <= r.x1; x++) {
      if (force || !existsSync(join(TILE_DIR, `${x}-${y}.png`))) todo.push([x, y]);
    }
  }
  const total = (r.x1 - r.x0 + 1) * (r.y1 - r.y0 + 1);
  if (!todo.length) {
    console.log(`- ${total} terrain tiles present in ${TILE_DIR}, skipping download`);
    return;
  }
  console.log(`- downloading ${todo.length} of ${total} terrain tiles (zoom ${TERRAIN_ZOOM}) ...`);
  const worker = async () => {
    for (let job = todo.pop(); job; job = todo.pop()) {
      const [x, y] = job;
      const url = TERRAIN_TILE_URL.replace('{z}', String(TERRAIN_ZOOM)).replace('{x}', String(x)).replace('{y}', String(y));
      for (let attempt = 1; ; attempt++) {
        const res = await fetch(url, { headers: { 'User-Agent': 'baku-breeze-data/0.1 (hobby 3D city project)' } });
        if (res.ok) {
          await writeFile(join(TILE_DIR, `${x}-${y}.png`), new Uint8Array(await res.arrayBuffer()));
          break;
        }
        if (res.status >= 500 && attempt < 5) {
          await new Promise((done) => setTimeout(done, 2000 * attempt));
          continue;
        }
        throw new Error(`Terrain tile ${url} failed: ${res.status} ${res.statusText}`);
      }
    }
  };
  await Promise.all([worker(), worker(), worker(), worker()]);
}

/** Elevation in meters (above the geoid) at any lat/lon covered by the tiles, bilinear. */
async function loadElevation(d: Domain): Promise<(lat: number, lon: number) => number> {
  const r = tileRange(d);
  const tiles = new Map<number, Float32Array>();
  const cols = r.x1 - r.x0 + 1;
  for (let y = r.y0; y <= r.y1; y++) {
    for (let x = r.x0; x <= r.x1; x++) {
      const file = join(TILE_DIR, `${x}-${y}.png`);
      if (!existsSync(file)) throw new Error(`Missing terrain tile ${file}; run npm run data:fetch`);
      const img = decodePng(await readFile(file));
      const elev = new Float32Array(TILE * TILE);
      for (let i = 0; i < TILE * TILE; i++) {
        const p = i * img.channels;
        // Terrarium: (R * 256 + G + B / 256) - 32768
        elev[i] = img.data[p] * 256 + img.data[p + 1] + img.data[p + 2] / 256 - 32768;
      }
      tiles.set((y - r.y0) * cols + (x - r.x0), elev);
    }
  }
  const pixel = (gx: number, gy: number) => {
    const tx = Math.floor(gx / TILE);
    const ty = Math.floor(gy / TILE);
    const t = tiles.get((ty - r.y0) * cols + (tx - r.x0));
    return t ? t[(gy - ty * TILE) * TILE + (gx - tx * TILE)] : NaN;
  };
  return (lat, lon) => {
    const fx = mercX(lon) * TILE - 0.5;
    const fy = mercY(lat) * TILE - 0.5;
    const ix = Math.floor(fx);
    const iy = Math.floor(fy);
    const tx = fx - ix;
    const ty = fy - iy;
    const top = pixel(ix, iy) * (1 - tx) + pixel(ix + 1, iy) * tx;
    const bottom = pixel(ix, iy + 1) * (1 - tx) + pixel(ix + 1, iy + 1) * tx;
    return top * (1 - ty) + bottom * ty;
  };
}

/** Marks raster cells whose centers are inside the polygons (even-odd rule). */
function rasterize(polygons: Pt[][][], w: number, h: number, x0: number, z0: number): Uint8Array {
  const mask = new Uint8Array(w * h);
  const edges: number[] = []; // ax, az, bx, bz
  for (const poly of polygons) {
    for (const ring of poly) {
      for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        edges.push(ring[j][0], -ring[j][1], ring[i][0], -ring[i][1]);
      }
    }
  }
  const xs: number[] = [];
  for (let row = 0; row < h; row++) {
    const zc = z0 + (row + 0.5) * RASTER;
    xs.length = 0;
    for (let e = 0; e < edges.length; e += 4) {
      const az = edges[e + 1];
      const bz = edges[e + 3];
      if (az > zc === bz > zc) continue;
      xs.push(edges[e] + ((zc - az) / (bz - az)) * (edges[e + 2] - edges[e]));
    }
    xs.sort((a, b) => a - b);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const c0 = Math.max(0, Math.ceil((xs[k] - x0) / RASTER - 0.5));
      const c1 = Math.min(w - 1, Math.floor((xs[k + 1] - x0) / RASTER - 0.5));
      for (let c = c0; c <= c1; c++) mask[row * w + c] = 1;
    }
  }
  return mask;
}

/** Square-window min (erode) or max (dilate) over land cells only, separable. */
function landFilter(src: Float32Array, land: Uint8Array, w: number, h: number, radius: number, pick: 'min' | 'max'): Float32Array {
  const none = pick === 'min' ? Infinity : -Infinity;
  const better = pick === 'min' ? (a: number, b: number) => a < b : (a: number, b: number) => a > b;
  const tmp = new Float32Array(w * h);
  for (let row = 0; row < h; row++) {
    for (let c = 0; c < w; c++) {
      let best = none;
      for (let k = Math.max(0, c - radius); k <= Math.min(w - 1, c + radius); k++) {
        const i = row * w + k;
        if (land[i] && better(src[i], best)) best = src[i];
      }
      tmp[row * w + c] = best;
    }
  }
  const out = Float32Array.from(src);
  for (let row = 0; row < h; row++) {
    for (let c = 0; c < w; c++) {
      if (!land[row * w + c]) continue;
      let best = none;
      for (let k = Math.max(0, row - radius); k <= Math.min(h - 1, row + radius); k++) {
        const v = tmp[k * w + c];
        if (better(v, best)) best = v;
      }
      out[row * w + c] = best;
    }
  }
  return out;
}

/** Gaussian blur of land heights, weighted so sea cells don't pull the shore down. */
function landBlur(src: Float32Array, land: Uint8Array, w: number, h: number, sigma: number): Float32Array {
  const radius = Math.ceil(sigma * 3);
  const kernel = Array.from({ length: radius * 2 + 1 }, (_, k) => Math.exp(-((k - radius) ** 2) / (2 * sigma * sigma)));
  let num = new Float32Array(w * h);
  let den = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) {
    num[i] = land[i] ? src[i] : 0;
    den[i] = land[i];
  }
  const pass = (a: Float32Array, horizontal: boolean) => {
    const out = new Float32Array(w * h);
    for (let row = 0; row < h; row++) {
      for (let c = 0; c < w; c++) {
        let s = 0;
        for (let k = -radius; k <= radius; k++) {
          const cc = horizontal ? c + k : c;
          const rr = horizontal ? row : row + k;
          if (cc < 0 || cc >= w || rr < 0 || rr >= h) continue;
          s += a[rr * w + cc] * kernel[k + radius];
        }
        out[row * w + c] = s;
      }
    }
    return out;
  };
  num = pass(pass(num, true), false);
  den = pass(pass(den, true), false);
  const out = Float32Array.from(src);
  for (let i = 0; i < w * h; i++) if (land[i] && den[i] > 1e-6) out[i] = num[i] / den[i];
  return out;
}

/**
 * Builds the heightfield. `land` holds the land polygons inside the context box
 * as [x, north] rings, the same ones written to the city data.
 */
/**
 * A paved area to level: heights inside the ring are set to a low percentile
 * of what was there, easing back to the surroundings over FLAT_BLEND.
 */
export interface Flat {
  name: string;
  ring: Pt[];
  /**
   * A raised platform behind retaining walls: the ground around it is not
   * blended up to its level but kept as if the platform weren't there, so it
   * stands up out of it at its edge.
   */
  walled?: boolean;
}
const FLAT_BLEND = 80; // meters
const FLAT_PERCENTILE = 0.25;
const WALL_BAND = 140; // meters around a walled flat whose ground is refilled from beyond it (past the survey's smoothing)
const WALL_GRID = 6; // meters between the extra grid lines over a walled flat, so its edge stays sharp
const WALL_GRID_MARGIN = 30; // meters past the flat the extra lines reach

/** Point in polygon for a ring of Pt ([x, -z]), in world x and z. */
function inRing(x: number, z: number, ring: Pt[]): boolean {
  let hit = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const zi = -ring[i][1];
    const zj = -ring[j][1];
    if (zi > z !== zj > z && x < ((ring[j][0] - ring[i][0]) * (z - zi)) / (zj - zi) + ring[i][0]) hit = !hit;
  }
  return hit;
}

/** Adds grid lines every `step` meters over [from, to] to a sorted axis, skipping any too close to an existing line. */
function densify(axis: number[], from: number, to: number, step: number): number[] {
  const out = [...axis];
  for (let v = Math.ceil(from / step) * step; v <= to; v += step) {
    const x = v + GRID_OFFSET;
    if (out.every((a) => Math.abs(a - x) > step * 0.4)) out.push(x);
  }
  return out.sort((a, b) => a - b);
}

export async function buildTerrain(land: Pt[][][], flats: Flat[] = []): Promise<{ bytes: Uint8Array; summary: string[] }> {
  const d = domain();
  // Finer grid lines over walled flats, so their edges are steps, not long slopes.
  for (const flat of flats) {
    if (!flat.walled) continue;
    const xs = flat.ring.map((p) => p[0]);
    const zs = flat.ring.map((p) => -p[1]);
    d.xs = densify(d.xs, Math.min(...xs) - WALL_GRID_MARGIN, Math.max(...xs) + WALL_GRID_MARGIN, WALL_GRID);
    d.zs = densify(d.zs, Math.min(...zs) - WALL_GRID_MARGIN, Math.max(...zs) + WALL_GRID_MARGIN, WALL_GRID);
  }
  const walls: { ring: Pt[]; level: number; base: Float32Array }[] = [];
  const elevation = await loadElevation(d);
  const w = Math.ceil((d.maxX - d.minX) / RASTER);
  const h = Math.ceil((d.maxZ - d.minZ) / RASTER);
  const cx = (c: number) => d.minX + (c + 0.5) * RASTER;
  const cz = (row: number) => d.minZ + (row + 0.5) * RASTER;

  const dem = new Float32Array(w * h);
  for (let row = 0; row < h; row++) {
    for (let c = 0; c < w; c++) {
      const { lat, lon } = unproject(cx(c), cz(row));
      dem[row * w + c] = elevation(lat, lon);
    }
  }
  const isLand = rasterize(land, w, h, d.minX, d.minZ);

  // Nearest land cell for every sea cell (breadth-first from the shore), and how far it is.
  const nearest = new Int32Array(w * h).fill(-1);
  const dist = new Uint16Array(w * h);
  const queue = new Int32Array(w * h);
  let head = 0;
  let tail = 0;
  for (let i = 0; i < w * h; i++) {
    if (isLand[i]) {
      nearest[i] = i;
      queue[tail++] = i;
    }
  }
  while (head < tail) {
    const i = queue[head++];
    const c = i % w;
    for (const j of [c > 0 ? i - 1 : -1, c < w - 1 ? i + 1 : -1, i - w, i + w]) {
      if (j < 0 || j >= w * h || nearest[j] >= 0) continue;
      nearest[j] = nearest[i];
      dist[j] = dist[i] + 1;
      queue[tail++] = j;
    }
  }

  // The Caspian sits about 27 m below the ocean; measure it from open water at least 300 m out.
  const water: number[] = [];
  for (let i = 0; i < w * h; i++) if (!isLand[i] && dist[i] > 15 && Number.isFinite(dem[i])) water.push(dem[i]);
  water.sort((a, b) => a - b);
  const seaLevel = water.length ? water[water.length >> 1] : -27;

  let hf: Float32Array = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) hf[i] = Number.isFinite(dem[i]) ? dem[i] - seaLevel : 0;
  hf = landFilter(hf, isLand, w, h, OPENING_RADIUS, 'min');
  hf = landFilter(hf, isLand, w, h, OPENING_RADIUS, 'max');
  hf = landBlur(hf, isLand, w, h, BLUR_SIGMA);

  const flatLines: string[] = [];
  for (const flat of flats) {
    const mask = rasterize([[flat.ring]], w, h, d.minX, d.minZ);
    const inside: number[] = [];
    for (let i = 0; i < w * h; i++) if (mask[i]) inside.push(hf[i]);
    if (!inside.length) continue;
    inside.sort((a, b) => a - b);
    const level = inside[Math.floor(inside.length * FLAT_PERCENTILE)];
    // Distance in cells from the flat (breadth-first), for the blend.
    const far = Math.ceil((flat.walled ? WALL_BAND : FLAT_BLEND) / RASTER);
    const steps = new Int16Array(w * h).fill(-1);
    const queue: number[] = [];
    for (let i = 0; i < w * h; i++) if (mask[i]) (steps[i] = 0), queue.push(i);
    for (let q = 0; q < queue.length; q++) {
      const i = queue[q];
      if (steps[i] >= far + 1) continue;
      const c = i % w;
      for (const j of [c > 0 ? i - 1 : -1, c < w - 1 ? i + 1 : -1, i - w, i + w]) {
        if (j < 0 || j >= w * h || steps[j] >= 0) continue;
        steps[j] = steps[i] + 1;
        queue.push(j);
      }
    }
    if (flat.walled) {
      // The ground as if the platform weren't there: a smooth (harmonic) fill over the
      // platform and the band around it, from the ground just beyond the band.
      const base = Float32Array.from(hf);
      const fill = queue.filter((i) => steps[i] <= far);
      let edge = 0;
      let edgeCount = 0;
      for (const i of queue) if (steps[i] === far + 1) (edge += hf[i]), edgeCount++;
      for (const i of fill) base[i] = edge / Math.max(edgeCount, 1);
      for (let iter = 0; iter < 400; iter++) {
        for (const i of fill) {
          const c = i % w;
          let sum = 0;
          let n = 0;
          for (const j of [c > 0 ? i - 1 : -1, c < w - 1 ? i + 1 : -1, i - w >= 0 ? i - w : -1, i + w < w * h ? i + w : -1]) {
            if (j < 0) continue;
            sum += base[j];
            n++;
          }
          base[i] = sum / n;
        }
      }
      for (const i of fill) hf[i] = steps[i] === 0 ? level : base[i];
      walls.push({ ring: flat.ring, level, base });
      flatLines.push(`${flat.name} raised to ${level.toFixed(1)} m behind walls`);
      continue;
    }
    for (let i = 0; i < w * h; i++) {
      if (steps[i] < 0 || steps[i] > far) continue;
      const t = steps[i] / far;
      const k = 1 - t * t * (3 - 2 * t);
      hf[i] = hf[i] + (level - hf[i]) * k;
    }
    flatLines.push(`${flat.name} leveled at ${level.toFixed(1)} m`);
  }

  const ctx = bboxToWorld(CONTEXT);
  for (let row = 0; row < h; row++) {
    for (let c = 0; c < w; c++) {
      const i = row * w + c;
      let v = isLand[i] ? hf[i] : nearest[i] >= 0 ? hf[nearest[i]] : MIN_LAND;
      v = Math.max(v, MIN_LAND);
      // Ease down toward the box edge, where the flat world outside takes over.
      const inside = Math.min(cx(c) - ctx.minX, ctx.maxX - cx(c), cz(row) - ctx.minZ, ctx.maxZ - cz(row));
      const t = Math.min(Math.max(inside / EDGE_FADE, 0), 1);
      hf[i] = MIN_LAND + (v - MIN_LAND) * t * t * (3 - 2 * t);
    }
  }

  // Summed-area table, for averaging the raster over each output cell.
  const sat = new Float64Array((w + 1) * (h + 1));
  for (let row = 0; row < h; row++) {
    let line = 0;
    for (let c = 0; c < w; c++) {
      line += hf[row * w + c];
      sat[(row + 1) * (w + 1) + c + 1] = sat[row * (w + 1) + c + 1] + line;
    }
  }
  const boxMean = (x0: number, x1: number, z0: number, z1: number) => {
    const c0 = Math.max(0, Math.min(w - 1, Math.floor((x0 - d.minX) / RASTER)));
    const c1 = Math.max(c0 + 1, Math.min(w, Math.ceil((x1 - d.minX) / RASTER)));
    const r0 = Math.max(0, Math.min(h - 1, Math.floor((z0 - d.minZ) / RASTER)));
    const r1 = Math.max(r0 + 1, Math.min(h, Math.ceil((z1 - d.minZ) / RASTER)));
    const s = sat[r1 * (w + 1) + c1] - sat[r0 * (w + 1) + c1] - sat[r1 * (w + 1) + c0] + sat[r0 * (w + 1) + c0];
    return s / ((c1 - c0) * (r1 - r0));
  };
  const halfGap = (a: number[], i: number) => Math.max((a[Math.min(i + 1, a.length - 1)] - a[Math.max(i - 1, 0)]) / 4, RASTER / 2);

  const nx = d.xs.length;
  const nz = d.zs.length;
  const heights = new Float32Array(nx * nz);
  for (let j = 0; j < nz; j++) {
    const hz = halfGap(d.zs, j);
    for (let i = 0; i < nx; i++) {
      const hx = halfGap(d.xs, i);
      heights[j * nx + i] = boxMean(d.xs[i] - hx, d.xs[i] + hx, d.zs[j] - hz, d.zs[j] + hz);
    }
  }
  // Walled flats: exactly level inside, and the refilled ground right up to the edge outside.
  for (const wall of walls) {
    const xs = wall.ring.map((p) => p[0]);
    const zs = wall.ring.map((p) => -p[1]);
    const [x0, x1, z0, z1] = [Math.min(...xs) - WALL_GRID_MARGIN, Math.max(...xs) + WALL_GRID_MARGIN, Math.min(...zs) - WALL_GRID_MARGIN, Math.max(...zs) + WALL_GRID_MARGIN];
    const sample = (x: number, z: number) => {
      // Bilinear in the raster, between cell centers.
      const fc = Math.min(Math.max((x - d.minX) / RASTER - 0.5, 0), w - 1.001);
      const fr = Math.min(Math.max((z - d.minZ) / RASTER - 0.5, 0), h - 1.001);
      const c = Math.floor(fc);
      const r = Math.floor(fr);
      const u = fc - c;
      const v = fr - r;
      const b = wall.base;
      return (b[r * w + c] * (1 - u) + b[r * w + c + 1] * u) * (1 - v) + (b[(r + 1) * w + c] * (1 - u) + b[(r + 1) * w + c + 1] * u) * v;
    };
    for (let j = 0; j < nz; j++) {
      if (d.zs[j] < z0 || d.zs[j] > z1) continue;
      for (let i = 0; i < nx; i++) {
        if (d.xs[i] < x0 || d.xs[i] > x1) continue;
        heights[j * nx + i] = inRing(d.xs[i], d.zs[j], wall.ring) ? wall.level : Math.max(sample(d.xs[i], d.zs[j]), MIN_LAND);
      }
    }
  }

  const at = (lat: number, lon: number) => {
    const p = project(lat, lon);
    const c = Math.min(w - 1, Math.max(0, Math.floor((p.x - d.minX) / RASTER)));
    const row = Math.min(h - 1, Math.max(0, Math.floor((p.z - d.minZ) / RASTER)));
    return hf[row * w + c].toFixed(1);
  };
  let max = 0;
  for (const v of heights) max = Math.max(max, v);
  return {
    bytes: encodeTerrain(d.xs, d.zs, heights),
    summary: [
      `terrain: ${nx} x ${nz} grid, sea level ${seaLevel.toFixed(1)} m (geoid), highest ${max.toFixed(0)} m above the sea`,
      `  heights above the sea: Maiden Tower ${at(40.3661, 49.8372)} m, Shirvanshahs Palace ${at(40.3665, 49.8333)} m, ` +
        `Flame Towers ${at(40.3594, 49.8263)} m, Martyrs' Lane ${at(40.3558, 49.8289)} m`,
      ...flatLines.map((l) => `  ${l}`),
    ],
  };
}
