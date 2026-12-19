/**
 * The DriveAtBaku district (see CREDITS.md): cuts their converted BeamNG
 * level to a district, drops the Formula 1 dressing, fits it onto our map and
 * writes a compact GLB (meshopt-compressed geometry, WebP textures, texture
 * coordinates in 16 bits where that's sharp enough) plus the height of their
 * walkable ground, to public/data/dab/. Their Government House, shown only
 * with `?dab-gh=1`, goes in a file of its own (district-gh.glb).
 *
 *   npm run data:dab          (both variants: the circuit for desktops, then --low)
 *
 * Desktop: the district follows his whole circuit (his carriageway, curbs and
 * pavements and the buildings facing them), worked out here from his map and
 * written to src/world/driveAtBakuOutline.ts, leaving out our own landmarks,
 * the Old City and the Boulevard. `--low` (phones): the Government House
 * district only (DAB_REGION in src/world/driveAtBakuRegion.ts), smaller textures, no trees.
 * Both leave out Azadliq Square and the avenue in front of Government House
 * (AZADLIQ_OUTLINE in src/world/azadliqLayout.ts), which the app draws itself.
 *
 * Fitting: one similarity transform (DAB_TRANSFORM), then a smooth field of a
 * few meters that moves his roads onto OpenStreetMap's (least squares on
 * offsets measured across OSM's carriageways). His heights are taken relative
 * to a smoothed copy of his own road surface, so on the slopes round the Old
 * City his curbs and pavements lie on our terrain as they do on the flat.
 * Buildings are kept or dropped whole: the pieces of one building (its
 * materials, windows and fittings) go together.
 *
 * Reads baku.glb, buildings.glb, route.json and cityMapAudit.json from
 * data/raw/driveatbaku/ (or DAB_DIR), and public/data/area-a.json and the
 * landmark files. The GLBs are large, so only their JSON is parsed whole;
 * vertex data and textures are read one buffer view at a time.
 */
import { createHash } from 'node:crypto';
import { closeSync, mkdirSync, openSync, readFileSync, readSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Document, NodeIO, type Material, type Node, type Texture } from '@gltf-transform/core';
import { EXTMeshoptCompression, EXTTextureWebP, KHRMeshQuantization, KHRTextureTransform } from '@gltf-transform/extensions';
import { cloneDocument, prune, quantize, reorder, weld } from '@gltf-transform/functions';
import { MeshoptEncoder } from 'meshoptimizer';
import sharp from 'sharp';
import { AZADLIQ_OUTLINE } from '../../src/world/azadliqLayout.ts';
import { makeDabArea, type DabArea } from '../../src/world/driveAtBakuArea.ts';
import { DAB_EDGE_FADE, DAB_REGION, DAB_TRANSFORM } from '../../src/world/driveAtBakuRegion.ts';
import {
  dilate,
  distanceTo,
  erode,
  fillRing,
  fitWarp,
  Grid,
  roadSamples,
  scanTriangle,
  smoothMask,
  strokeLine,
  tidy,
  traceMask,
  warpAt,
  type Warp,
} from './driveAtBakuFit.ts';

const SRC = process.env.DAB_DIR ?? 'data/raw/driveatbaku';
const OUT = 'public/data/dab';
const OUTLINE_FILE = 'src/world/driveAtBakuOutline.ts';
/** `--low`: a lighter variant for phones (the Government House district, smaller textures, no trees). */
const LOW = process.argv.includes('--low');

// ---------------------------------------------------------------------------
// Reading a GLB piece by piece

interface GltfJson {
  meshes: { name?: string; primitives: { attributes: Record<string, number>; indices: number; material?: number; mode?: number }[] }[];
  accessors: { bufferView: number; byteOffset?: number; componentType: number; count: number; type: string; min?: number[]; max?: number[] }[];
  bufferViews: { byteOffset?: number; byteLength: number; byteStride?: number }[];
  materials: {
    name?: string;
    alphaMode?: string;
    alphaCutoff?: number;
    doubleSided?: boolean;
    pbrMetallicRoughness?: { baseColorTexture?: { index: number }; baseColorFactor?: number[]; roughnessFactor?: number; metallicFactor?: number };
  }[];
  textures: { source: number }[];
  images: { bufferView: number; mimeType?: string }[];
}

const COMPONENTS: Record<string, number> = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 };

class Glb {
  readonly json: GltfJson;
  private readonly fd: number;
  private readonly bin: number;

  constructor(path: string) {
    this.fd = openSync(path, 'r');
    const head = Buffer.alloc(20);
    readSync(this.fd, head, 0, 20, 0);
    const jsonLength = head.readUInt32LE(12);
    const json = Buffer.alloc(jsonLength);
    readSync(this.fd, json, 0, jsonLength, 20);
    this.json = JSON.parse(json.toString('utf8')) as GltfJson;
    this.bin = 20 + jsonLength + 8;
  }

  view(index: number): Buffer {
    const v = this.json.bufferViews[index];
    const out = Buffer.alloc(v.byteLength);
    readSync(this.fd, out, 0, v.byteLength, this.bin + (v.byteOffset ?? 0));
    return out;
  }

  /** An accessor's values as floats (vertex data) or integers (indices), tightly packed. */
  accessor(index: number): Float32Array | Uint32Array {
    const a = this.json.accessors[index];
    const v = this.json.bufferViews[a.bufferView];
    const n = COMPONENTS[a.type];
    const size = a.componentType === 5126 || a.componentType === 5125 ? 4 : a.componentType === 5123 ? 2 : 1;
    const stride = v.byteStride ?? n * size;
    const raw = this.view(a.bufferView);
    const out = a.componentType === 5126 ? new Float32Array(a.count * n) : new Uint32Array(a.count * n);
    for (let i = 0; i < a.count; i++) {
      for (let k = 0; k < n; k++) {
        const o = (a.byteOffset ?? 0) + i * stride + k * size;
        out[i * n + k] =
          a.componentType === 5126 ? raw.readFloatLE(o) : a.componentType === 5125 ? raw.readUInt32LE(o) : a.componentType === 5123 ? raw.readUInt16LE(o) : raw.readUInt8(o);
      }
    }
    return out;
  }

  close(): void {
    closeSync(this.fd);
  }
}

// ---------------------------------------------------------------------------
// What to keep

type Kind = 'ground' | 'decal' | 'building' | 'tree' | 'gh';

const audit = JSON.parse(readFileSync(join(SRC, 'cityMapAudit.json'), 'utf8')) as Record<string, Record<string, number>>;
/** Formula 1 dressing, as audited by the map's author: barriers, fences, sponsor boards, grandstands, pit buildings, race paint. */
const RACE = new Set(Object.values(audit).flatMap((m) => Object.keys(m).map((k) => k.replace(/-material$/, ''))));
/** Also left out: their sea and seabed (ours stays), the low-detail skyline, neon strips, race-week bunting and tree lights, the flag-painted runoff. */
const OTHER_DROPS = [/^BAK_WATER_/, /^sand$/, /^bak_(dist|med_dist|building_dist)_/, /^bak_neon_/, /^bak_buntin_/, /^BAK_TREE_LIGHTS_/, /^ROAD_AZER$/];
/** Ground surfaces, cut exactly at the district's edge and laid on the terrain. */
const GROUND = new Set([
  'ROADA_MAIN', 'ROAD_OFFTRACK_A', 'ROAD_OFFTRACK_B', 'BAK_OFFTRACK_B', 'BAK_KERB_A', 'BAK_PAVEMENT_A', 'BAK_PAVEMENT_B', 'BAK_PAVEMENT_C',
  'BAK_PAVEMENT_D', 'BAK_COBBLES_A', 'BAK_GRASS_A', 'BAK_GRASS_BRIDGE', 'BAK_GRASS_BRICK', 'BAK_CONCRETE_A', 'BAK_TREE_BASE_A', 'BAK_TREE_BASE_B',
  'BAK_LANDSCAPE_A', 'BAK_LANDSCAPE_B', 'BAK_BUILDING_HIGH_19_A_01', 'BAK_FEATURE_P_HEDGES_A_01',
]);
/** Paint and covers lying on the ground: drawn over it. */
const DECALS = new Set(['BAK_YELLOWLINE', 'MARKINGS_A', 'MARKINGS_B', 'MARKINGS_C', 'BAK_ROAD_MARKINGS_A', 'BAK_ROAD_MARKINGS_B', 'ROAD_MARKINGS_C', 'BAK_MANHOLES_A']);
/** Ground the player and the people walk on (for the height map). */
const WALKABLE = /^(ROAD|BAK_OFFTRACK|BAK_KERB|BAK_PAVEMENT|BAK_COBBLES|BAK_GRASS_A|BAK_CONCRETE|BAK_TREE_BASE|BAK_BUILDING_HIGH_19_A_01|BAK_LANDSCAPE)/;
/** The circuit's carriageway, and his other carriageways. */
const TRACK = 'ROADA_MAIN';
const ROADS = /^(ROADA_MAIN|ROAD_OFFTRACK_A|ROAD_OFFTRACK_B|BAK_OFFTRACK_B)$/;

function classify(file: string, name: string): Kind | null {
  if (RACE.has(name) || OTHER_DROPS.some((r) => r.test(name))) return null;
  if (file === 'buildings' && name.startsWith('bak_building_high_19_')) return 'gh';
  if (GROUND.has(name)) return 'ground';
  if (DECALS.has(name)) return 'decal';
  if (name === 'TREEC') return LOW ? null : 'tree';
  return 'building';
}

/** A building's materials share a name up to the last number (bak_building_high_02_i_01, _02, ...). */
const familyOf = (name: string) => name.replace(/_\d+$/, '');
/** Materials of whole buildings; the rest (windows, walls, fittings) belong to the building they touch. */
const isBuildingFamily = (name: string) => /^bak_building_/i.test(name);

// ---------------------------------------------------------------------------
// His frame to ours

const T = DAB_TRANSFORM;
const COS = Math.cos((T.rotation * Math.PI) / 180) * T.scale;
const SIN = Math.sin((T.rotation * Math.PI) / 180) * T.scale;
const toWorldX = (x: number, z: number) => COS * x - SIN * z + T.tx;
const toWorldZ = (x: number, z: number) => SIN * x + COS * z + T.tz;

/** The box everything is worked out in: his circuit and a margin (world meters). */
const SURVEY = new Grid(-760, -1380, 1780, 580);

const smoothstep = (a: number, b: number, x: number) => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

// ---------------------------------------------------------------------------
// Primitives

interface Prim {
  file: string;
  glb: Glb;
  mesh: number;
  prim: GltfJson['meshes'][number]['primitives'][number];
  name: string;
  kind: Kind;
  /** For buildings: the global component index of each vertex (see pass 1). */
  comp?: Int32Array;
}

/** World box of a primitive from its accessor bounds (unwarped). */
function primBox(glb: Glb, prim: Prim['prim']): [number, number, number, number] | null {
  const acc = glb.json.accessors[prim.attributes.POSITION];
  if (!acc.min || !acc.max) return null;
  const cx = [acc.min[0], acc.max[0]];
  const cz = [acc.min[2], acc.max[2]];
  const wxs = cx.flatMap((x) => cz.map((z) => toWorldX(x, z)));
  const wzs = cx.flatMap((x) => cz.map((z) => toWorldZ(x, z)));
  return [Math.min(...wxs), Math.min(...wzs), Math.max(...wxs), Math.max(...wzs)];
}

// ---------------------------------------------------------------------------
// Pass 0: his ground in a raster (unwarped), for the fit, the base heights and the outline

const CLS = { none: 0, track: 1, road: 2, kerb: 3, pavement: 4, grass: 5, landscape: 6 } as const;

function groundClass(name: string): number {
  if (name === TRACK) return CLS.track;
  if (ROADS.test(name)) return CLS.road;
  if (/^BAK_KERB/.test(name)) return CLS.kerb;
  if (/^BAK_LANDSCAPE/.test(name)) return CLS.landscape;
  if (/^(BAK_GRASS|BAK_FEATURE_P_HEDGES)/.test(name)) return CLS.grass;
  return CLS.pavement;
}

/** Ground class per cell (higher-priority surfaces win) and the lowest carriageway height. */
function rasterGround(prims: Prim[]): { cls: Uint8Array; roadY: Float32Array } {
  const g = SURVEY;
  const cls = new Uint8Array(g.size);
  const roadY = new Float32Array(g.size).fill(Infinity);
  const rank = [0, 6, 5, 4, 3, 2, 1]; // track > road > kerb > pavement > grass > landscape
  for (const p of prims) {
    if (p.kind !== 'ground') continue;
    const c = groundClass(p.name);
    const pos = p.glb.accessor(p.prim.attributes.POSITION) as Float32Array;
    const idx = p.glb.accessor(p.prim.indices) as Uint32Array;
    for (let t = 0; t < idx.length; t += 3) {
      const a = idx[t] * 3;
      const b = idx[t + 1] * 3;
      const d = idx[t + 2] * 3;
      const [ya, yb, yd] = [pos[a + 1], pos[b + 1], pos[d + 1]];
      scanTriangle(g, toWorldX(pos[a], pos[a + 2]), toWorldZ(pos[a], pos[a + 2]), toWorldX(pos[b], pos[b + 2]), toWorldZ(pos[b], pos[b + 2]), toWorldX(pos[d], pos[d + 2]), toWorldZ(pos[d], pos[d + 2]), (k, wa, wb) => {
        if (rank[c] > rank[cls[k]]) cls[k] = c;
        if (c === CLS.track || c === CLS.road) roadY[k] = Math.min(roadY[k], wa * ya + wb * yb + (1 - wa - wb) * yd);
      });
    }
  }
  return { cls, roadY };
}

/** A smooth surface through his carriageways (8 m blocks, gaps filled, blurred): the base his relief is measured from. */
function baseHeights(roadY: Float32Array): (x: number, z: number) => number {
  const g = SURVEY;
  const B = 8;
  const bw = Math.ceil(g.w / B);
  const bh = Math.ceil(g.h / B);
  const val = new Float64Array(bw * bh);
  const known = new Uint8Array(bw * bh);
  for (let bj = 0; bj < bh; bj++) {
    for (let bi = 0; bi < bw; bi++) {
      const ys: number[] = [];
      for (let j = bj * B; j < Math.min(g.h, bj * B + B); j++) for (let i = bi * B; i < Math.min(g.w, bi * B + B); i++) if (Number.isFinite(roadY[j * g.w + i])) ys.push(roadY[j * g.w + i]);
      if (ys.length < 6) continue;
      ys.sort((a, b) => a - b);
      val[bj * bw + bi] = ys[ys.length >> 1];
      known[bj * bw + bi] = 1;
    }
  }
  let mean = 0;
  let n = 0;
  for (let k = 0; k < val.length; k++) if (known[k]) (mean += val[k]), n++;
  mean = n ? mean / n : T.y0;
  for (let k = 0; k < val.length; k++) if (!known[k]) val[k] = mean;
  // Fill the gaps by relaxation from the known blocks.
  const tmp = new Float64Array(val.length);
  for (let it = 0; it < 400; it++) {
    for (let bj = 0; bj < bh; bj++) {
      for (let bi = 0; bi < bw; bi++) {
        const k = bj * bw + bi;
        if (known[k]) {
          tmp[k] = val[k];
          continue;
        }
        let s = 0;
        let c = 0;
        if (bi > 0) (s += val[k - 1]), c++;
        if (bi < bw - 1) (s += val[k + 1]), c++;
        if (bj > 0) (s += val[k - bw]), c++;
        if (bj < bh - 1) (s += val[k + bw]), c++;
        tmp[k] = s / c;
      }
    }
    val.set(tmp);
  }
  // Blur twice (3 x 3).
  for (let pass = 0; pass < 2; pass++) {
    for (let bj = 0; bj < bh; bj++) {
      for (let bi = 0; bi < bw; bi++) {
        let s = 0;
        let c = 0;
        for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
          const i = bi + di;
          const j = bj + dj;
          if (i >= 0 && j >= 0 && i < bw && j < bh) (s += val[j * bw + i]), c++;
        }
        tmp[bj * bw + bi] = s / c;
      }
    }
    val.set(tmp);
  }
  return (x, z) => {
    const u = Math.max(0, Math.min(bw - 1.0001, (x - g.x0) / B - 0.5));
    const v = Math.max(0, Math.min(bh - 1.0001, (z - g.z0) / B - 0.5));
    const i = Math.floor(u);
    const j = Math.floor(v);
    const fu = u - i;
    const fv = v - j;
    const k = j * bw + i;
    return (val[k] * (1 - fu) + val[k + 1] * fu) * (1 - fv) + (val[k + bw] * (1 - fu) + val[k + bw + 1] * fu) * fv;
  };
}

// ---------------------------------------------------------------------------
// The alignment field

interface CityJson {
  precision: number;
  roadClasses: string[];
  roads: [number, number, number[], (1 | -1)?, number?][];
  areas: [number, number[][]][];
}
const city = JSON.parse(readFileSync('public/data/area-a.json', 'utf8')) as CityJson;
const S = 1 / city.precision;
const CAR_ROADS = new Set(['tertiary', 'primary', 'trunk_link', 'trunk', 'residential', 'secondary', 'primary_link', 'unclassified', 'living_street', 'secondary_link', 'tertiary_link']);

/** His circuit (checkpoints) in world space. */
function circuit(): number[][] {
  const route = JSON.parse(readFileSync(join(SRC, 'route.json'), 'utf8')) as { checkpoints: number[][] };
  // The route is in the source's Z-up frame: glTF x = x, z = -y.
  return route.checkpoints.map(([x, y]) => [toWorldX(x, -y), toWorldZ(x, -y)]);
}

function circuitDistance(cp: number[][], x: number, z: number): number {
  let best = Infinity;
  for (let k = 0; k < cp.length; k++) {
    const [ax, az] = cp[k];
    const [bx, bz] = cp[(k + 1) % cp.length];
    const dx = bx - ax;
    const dz = bz - az;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz)));
    best = Math.min(best, Math.hypot(x - ax - dx * t, z - az - dz * t));
  }
  return best;
}

function fitAlignment(cls: Uint8Array, cp: number[][]): Warp {
  const road = Uint8Array.from(cls, (c) => (c === CLS.track || c === CLS.road ? 1 : 0));
  const roads = city.roads
    .filter(([c]) => CAR_ROADS.has(city.roadClasses[c]))
    .map(([, w, line, , shift]) => ({ line: line.map((v) => v * S), width: w * S, shift: (shift ?? 0) * S }));
  const samples = roadSamples(SURVEY, road, roads, (x, z) => circuitDistance(cp, x, z) < 300);
  const warp = fitWarp(samples, { x0: SURVEY.x0 - 40, z0: SURVEY.z0 - 20, x1: SURVEY.x0 + SURVEY.w + 40, z1: SURVEY.z0 + SURVEY.h + 20 }, 100, 4);
  // How well his roads meet OSM's before and after.
  const d = [0, 0];
  let before = 0;
  let after = 0;
  const off: number[] = [];
  for (const [x, z, nx, nz, o] of samples) {
    warpAt(warp, x, z, d);
    const r = o - nx * d[0] - nz * d[1];
    if (Math.abs(o) < 1) before++;
    if (Math.abs(r) < 1) after++;
    off.push(Math.abs(r));
  }
  off.sort((a, b) => a - b);
  let max = 0;
  for (let k = 0; k < warp.dx.length; k++) max = Math.max(max, Math.hypot(warp.dx[k], warp.dz[k]));
  console.log(
    `alignment: ${samples.length} road samples; within 1 m of OSM ${((before / samples.length) * 100).toFixed(0)}% -> ${((after / samples.length) * 100).toFixed(0)}%, ` +
      `median offset ${off[off.length >> 1].toFixed(2)} m, 90% ${off[Math.floor(off.length * 0.9)].toFixed(2)} m; field up to ${max.toFixed(1)} m`,
  );
  return warp;
}

// ---------------------------------------------------------------------------
// Pass 1: buildings as connected pieces, grouped into whole buildings

interface Comp {
  prim: number;
  family: string;
  /** Joins a building it touches rather than standing alone (windows, fittings). */
  attach: boolean;
  /** Clustered with other pieces of its family (whole buildings); trees stand alone. */
  group: boolean;
  area: number;
  sx: number;
  sz: number;
  box: [number, number, number, number, number, number]; // x0, z0, y0, x1, z1, y1 (unwarped world)
  cluster: number;
}

function findComponents(p: Prim, pi: number, comps: Comp[], roofs: Int32Array, base: (x: number, z: number) => number): void {
  const pos = p.glb.accessor(p.prim.attributes.POSITION) as Float32Array;
  const idx = p.glb.accessor(p.prim.indices) as Uint32Array;
  const n = pos.length / 3;
  const parent = new Int32Array(n).map((_, i) => i);
  const find = (i: number): number => {
    while (parent[i] !== i) {
      parent[i] = parent[parent[i]];
      i = parent[i];
    }
    return i;
  };
  const union = (a: number, b: number) => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent[ra] = rb;
  };
  // Vertices at the same spot (split for normals or UVs) belong together.
  const seen = new Map<string, number>();
  for (let i = 0; i < n; i++) {
    const key = `${Math.round(pos[i * 3] * 100)},${Math.round(pos[i * 3 + 1] * 100)},${Math.round(pos[i * 3 + 2] * 100)}`;
    const j = seen.get(key);
    if (j === undefined) seen.set(key, i);
    else union(i, j);
  }
  for (let t = 0; t < idx.length; t += 3) {
    union(idx[t], idx[t + 1]);
    union(idx[t], idx[t + 2]);
  }
  const wx = new Float64Array(n);
  const wz = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    wx[i] = toWorldX(pos[i * 3], pos[i * 3 + 2]);
    wz[i] = toWorldZ(pos[i * 3], pos[i * 3 + 2]);
  }
  const local = new Map<number, number>();
  const comp = new Int32Array(n).fill(-1);
  const family = familyOf(p.name);
  const attach = p.kind === 'building' && !isBuildingFamily(p.name);
  for (let i = 0; i < n; i++) {
    const r = find(i);
    let c = local.get(r);
    if (c === undefined) {
      c = comps.length;
      local.set(r, c);
      comps.push({ prim: pi, family, attach, group: p.kind !== 'tree', area: 0, sx: 0, sz: 0, box: [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity], cluster: c });
    }
    comp[i] = c;
    const b = comps[c].box;
    b[0] = Math.min(b[0], wx[i]);
    b[1] = Math.min(b[1], wz[i]);
    b[2] = Math.min(b[2], pos[i * 3 + 1]);
    b[3] = Math.max(b[3], wx[i]);
    b[4] = Math.max(b[4], wz[i]);
    b[5] = Math.max(b[5], pos[i * 3 + 1]);
  }
  for (let t = 0; t < idx.length; t += 3) {
    const [a, b, c] = [idx[t], idx[t + 1], idx[t + 2]];
    const ux = pos[b * 3] - pos[a * 3];
    const uy = pos[b * 3 + 1] - pos[a * 3 + 1];
    const uz = pos[b * 3 + 2] - pos[a * 3 + 2];
    const vx = pos[c * 3] - pos[a * 3];
    const vy = pos[c * 3 + 1] - pos[a * 3 + 1];
    const vz = pos[c * 3 + 2] - pos[a * 3 + 2];
    const nx = uy * vz - uz * vy;
    const ny = uz * vx - ux * vz;
    const nz = ux * vy - uy * vx;
    const len = Math.hypot(nx, ny, nz);
    const area = len / 2 + 1e-6;
    const k = comp[a];
    comps[k].area += area;
    comps[k].sx += ((wx[a] + wx[b] + wx[c]) / 3) * area;
    comps[k].sz += ((wz[a] + wz[b] + wz[c]) / 3) * area;
    // Roofs (faces turned up, well above his ground) mark the building's footprint.
    if (!attach && p.kind !== 'tree' && Math.abs(ny) > 0.6 * len) {
      const y = (pos[a * 3 + 1] + pos[b * 3 + 1] + pos[c * 3 + 1]) / 3;
      const cx = (wx[a] + wx[b] + wx[c]) / 3;
      const cz = (wz[a] + wz[b] + wz[c]) / 3;
      if (y - base(cx, cz) > 2.5) scanTriangle(SURVEY, wx[a], wz[a], wx[b], wz[b], wx[c], wz[c], (cell) => (roofs[cell] = k + 1));
    }
  }
  p.comp = comp;
}

/** Groups the pieces into whole buildings: a family's pieces that touch, plus the fittings touching them. */
function cluster(comps: Comp[]): void {
  const parent = Int32Array.from(comps, (_, i) => i);
  const find = (i: number): number => {
    while (parent[i] !== i) {
      parent[i] = parent[parent[i]];
      i = parent[i];
    }
    return i;
  };
  const M = 0.5;
  const overlap = (a: Comp['box'], b: Comp['box'], m: number) => a[0] - m <= b[3] && b[0] - m <= a[3] && a[1] - m <= b[4] && b[1] - m <= a[4] && a[2] - m <= b[5] && b[2] - m <= a[5];
  const byFamily = new Map<string, number[]>();
  comps.forEach((c, i) => {
    if (c.attach || !c.group) return;
    const l = byFamily.get(c.family);
    if (l) l.push(i);
    else byFamily.set(c.family, [i]);
  });
  for (const list of byFamily.values()) {
    list.sort((a, b) => comps[a].box[0] - comps[b].box[0]);
    for (let p = 0; p < list.length; p++) {
      const a = comps[list[p]].box;
      for (let q = p + 1; q < list.length && comps[list[q]].box[0] - M <= a[3]; q++) {
        if (overlap(a, comps[list[q]].box, M)) {
          const ra = find(list[p]);
          const rb = find(list[q]);
          if (ra !== rb) parent[ra] = rb;
        }
      }
    }
  }
  // Fittings join the building piece they overlap most (on a 16 m grid of building boxes).
  const G = 16;
  const grid = new Map<string, number[]>();
  comps.forEach((c, i) => {
    if (c.attach || !c.group) return;
    for (let gx = Math.floor(c.box[0] / G); gx <= Math.floor(c.box[3] / G); gx++) {
      for (let gz = Math.floor(c.box[1] / G); gz <= Math.floor(c.box[4] / G); gz++) {
        const key = `${gx},${gz}`;
        const l = grid.get(key);
        if (l) l.push(i);
        else grid.set(key, [i]);
      }
    }
  });
  comps.forEach((c, i) => {
    if (!c.attach) return;
    let best = -1;
    let bv = 0;
    const cand = grid.get(`${Math.floor((c.box[0] + c.box[3]) / 2 / G)},${Math.floor((c.box[1] + c.box[4]) / 2 / G)}`) ?? [];
    for (const j of cand) {
      const b = comps[j].box;
      const v =
        Math.max(0, Math.min(c.box[3], b[3]) - Math.max(c.box[0], b[0]) + 0.2) *
        Math.max(0, Math.min(c.box[4], b[4]) - Math.max(c.box[1], b[1]) + 0.2) *
        Math.max(0, Math.min(c.box[5], b[5]) - Math.max(c.box[2], b[2]) + 0.2);
      if (v > bv) {
        bv = v;
        best = j;
      }
    }
    if (best >= 0) parent[i] = find(best);
  });
  comps.forEach((c, i) => (c.cluster = find(i)));
}

// ---------------------------------------------------------------------------
// The district outline (desktop): his circuit, less our landmarks, the Old City and the Boulevard

interface LandmarksJson {
  governmentHouse: { ring: number[] };
  marriott: { ring: number[] };
  maidenTower: { outline: number[] };
  oldCity: number[];
  oldCityWall: { line: number[] };
  palace: { enclosure: number[] };
  sculpted?: { ring: number[] }[];
  crescentHotel?: { ring: number[] };
}

/** Fountain Square and its edges: ours (world meters). */
const FOUNTAIN_SQUARE = [-120, -405, 45, -400, 175, -560, 175, -770, -90, -770];
/** How far the district reaches from his carriageway: the pavements, and the buildings whose fronts face it. */
const STREET = 20;
const FACING = 14;

/** Resamples a raster from his frame into ours (the field moves him by up to a few meters). */
function warpRaster<A extends Uint8Array | Int32Array>(src: A, warp: Warp): A {
  const g = SURVEY;
  const out = new (src.constructor as { new (n: number): A })(g.size);
  const d = [0, 0];
  for (let j = 0; j < g.h; j++) {
    for (let i = 0; i < g.w; i++) {
      const x = g.x0 + i + 0.5;
      const z = g.z0 + j + 0.5;
      // His point that lands here: x = xu - d(xu), so xu ~ x + d(x).
      warpAt(warp, x, z, d);
      const k = g.at(x + d[0], z + d[1]);
      if (k >= 0) out[j * g.w + i] = src[k];
    }
  }
  return out;
}

function outline(cls: Uint8Array, roofs: Int32Array, comps: Comp[], osm: Uint8Array): number[][][] {
  const g = SURVEY;
  const { w, h } = g;
  const track = Uint8Array.from(cls, (c) => (c === CLS.track ? 1 : 0));
  const dTrack = distanceTo(track, w, h);
  // Buildings facing the circuit: any roof within FACING meters of his carriageway.
  const nearest = new Map<number, number>();
  for (let k = 0; k < g.size; k++) {
    if (!roofs[k]) continue;
    const c = comps[roofs[k] - 1].cluster;
    nearest.set(c, Math.min(nearest.get(c) ?? Infinity, dTrack[k]));
  }
  const facing = new Set([...nearest].filter(([, d]) => d <= FACING).map(([c]) => c));
  const facingRoofs = new Uint8Array(g.size);
  const otherRoofs = new Uint8Array(g.size);
  for (let k = 0; k < g.size; k++) {
    if (!roofs[k]) continue;
    if (facing.has(comps[roofs[k] - 1].cluster)) facingRoofs[k] = 1;
    else otherRoofs[k] = 1;
  }
  const otherNear = dilate(otherRoofs, w, h, 2);
  let mask: Uint8Array = new Uint8Array(g.size);
  for (let k = 0; k < g.size; k++) mask[k] = facingRoofs[k] || (dTrack[k] <= STREET && !otherNear[k]) ? 1 : 0;
  mask = dilate(mask, w, h, 1); // walls and eaves round the roofs

  // Ours: the Old City with its walls, towers and gates; the Maiden Tower; the other landmarks; Fountain Square.
  const keep = new Uint8Array(g.size);
  const lm = JSON.parse(readFileSync('public/data/landmarks-a.json', 'utf8')) as LandmarksJson;
  fillRing(g, keep, lm.oldCity);
  strokeLine(g, keep, [...lm.oldCityWall.line], 6);
  fillRing(g, keep, lm.palace.enclosure);
  let keepAll: Uint8Array = dilate(keep, w, h, 5);
  const more = new Uint8Array(g.size);
  fillRing(g, more, lm.maidenTower.outline);
  strokeLine(g, more, [...lm.maidenTower.outline, lm.maidenTower.outline[0], lm.maidenTower.outline[1]], 16);
  for (const ring of [lm.marriott.ring, ...(lm.sculpted ?? []).map((s) => s.ring), ...(lm.crescentHotel ? [lm.crescentHotel.ring] : [])]) fillRing(g, more, ring);
  const deniz = JSON.parse(readFileSync('public/data/deniz-mall.json', 'utf8')) as { ring: number[] };
  fillRing(g, more, deniz.ring);
  fillRing(g, more, FOUNTAIN_SQUARE);
  const moreD = dilate(more, w, h, 3);
  for (let k = 0; k < g.size; k++) keepAll[k] = keepAll[k] || moreD[k] ? 1 : 0;

  // The Boulevard: everything reached from the sea without crossing his carriageway, near the sea. His
  // carriageway here is the track with the lanes and curbs beside it (and OSM's), and a meter and a
  // half round them, so the district takes in its whole width and its edge runs along it rather than
  // through it.
  const sea = new Uint8Array(g.size);
  for (const [kind, polygon] of city.areas) if (kind === 0) for (const r of polygon.slice(0, 1)) fillRing(g, sea, r.map((v) => v * S));
  const dSea = distanceTo(sea, w, h);
  // OSM's carriageways beside his count too (our lanes, where his road is narrower, would show past his).
  const carriage = Uint8Array.from(cls, (c, k) => (c === CLS.track || ((c === CLS.road || c === CLS.kerb || osm[k]) && dTrack[k] <= 12) ? 1 : 0));
  const barrier = dilate(carriage, w, h, 1.5);
  const reached = new Uint8Array(g.size);
  const stack: number[] = [];
  for (let k = 0; k < g.size; k++) if (sea[k]) (reached[k] = 1), stack.push(k);
  while (stack.length) {
    const k = stack.pop() as number;
    const i = k % w;
    const j = (k - i) / w;
    for (const n of [i > 0 ? k - 1 : -1, i < w - 1 ? k + 1 : -1, j > 0 ? k - w : -1, j < h - 1 ? k + w : -1]) {
      if (n < 0 || reached[n] || barrier[n] || dSea[n] > 420) continue;
      if (g.x0 + (n % w) > 1180) continue; // east of Azadliq Square: the city, not the Boulevard
      reached[n] = 1;
      stack.push(n);
    }
  }
  for (let k = 0; k < g.size; k++) if (reached[k]) keepAll[k] = 1;
  keepAll = tidy(keepAll, w, h, 50, 50);

  for (let k = 0; k < g.size; k++) if (keepAll[k]) mask[k] = 0;
  // No slivers: open by 1.5 m, close by 3 m, drop crumbs and pinholes.
  mask = dilate(erode(mask, w, h, 1.5), w, h, 1.5);
  mask = erode(dilate(mask, w, h, 3), w, h, 3);
  for (let k = 0; k < g.size; k++) if (keepAll[k]) mask[k] = 0;
  mask = smoothMask(mask, w, h, 2);
  for (let k = 0; k < g.size; k++) if (keepAll[k]) mask[k] = 0;
  mask = tidy(mask, w, h, 400, 300);
  // The Government House district stays whole.
  fillRing(g, mask, DAB_REGION);
  writeDebug(mask, keepAll, cls, facingRoofs, osm);
  console.log(`outline: ${facing.size} buildings face the circuit; district ${(mask.reduce((s, v) => s + v, 0) / 1e6).toFixed(3)} km2`);
  return traceMask(g, mask, 0.35, 1.5);
}

/** OSM's car roads at their mapped widths, or `half` meters either side of their middle (1 m raster on the survey grid). */
function osmRoads(half?: number): Uint8Array {
  const out = new Uint8Array(SURVEY.size);
  for (const [c, wd, line, , shift] of city.roads) {
    if (!CAR_ROADS.has(city.roadClasses[c])) continue;
    const pts = line.map((v) => v * S);
    const sh = (shift ?? 0) * S;
    const moved: number[] = [];
    for (let k = 0; k < pts.length; k += 2) {
      const a = Math.max(0, k - 2);
      const b = Math.min(pts.length - 2, k + 2);
      const dx = pts[b] - pts[a];
      const dz = pts[b + 1] - pts[a + 1];
      const l = Math.hypot(dx, dz) || 1;
      moved.push(pts[k] - (dz / l) * sh, pts[k + 1] + (dx / l) * sh);
    }
    strokeLine(SURVEY, out, moved, half ?? (wd * S) / 2);
  }
  return out;
}

/** A picture of the outline over his ground, for checking by eye (DAB_DEBUG=path.png). */
function writeDebug(mask: Uint8Array, keep: Uint8Array, cls: Uint8Array, facing: Uint8Array, osm: Uint8Array): void {
  const file = process.env.DAB_DEBUG;
  if (!file) return;
  const g = SURVEY;
  const rgb = new Uint8Array(g.size * 3);
  const pal = [
    [0, 0, 0],
    [60, 60, 70],
    [100, 100, 110],
    [200, 70, 70],
    [190, 175, 150],
    [70, 140, 60],
    [140, 130, 115],
  ];
  for (let k = 0; k < g.size; k++) {
    let c = pal[cls[k]];
    if (facing[k]) c = [210, 130, 60];
    const m = mask[k] ? [255, 0, 255] : keep[k] ? [0, 200, 255] : null;
    rgb[k * 3] = m ? (c[0] + m[0]) / 2 : c[0];
    rgb[k * 3 + 1] = m ? (c[1] + m[1]) / 2 : c[1];
    rgb[k * 3 + 2] = m ? (c[2] + m[2]) / 2 : c[2];
    // OSM's carriageways' edges in yellow.
    if (osm[k] && !(osm[k - 1] && osm[k + 1] && osm[k - g.w] && osm[k + g.w])) rgb.set([255, 230, 0], k * 3);
  }
  void sharp(rgb, { raw: { width: g.w, height: g.h, channels: 3 } }).png().toFile(file);
}

/**
 * His carriageways in and round the district (the track and his other roads, gaps under a meter
 * and a half closed, crumbs dropped), traced: our trees, lamps and benches that OSM puts in them
 * step aside onto his pavements in the app.
 */
function carriageways(cls: Uint8Array, polygons: number[][][]): number[][][] {
  const g = SURVEY;
  const { w, h } = g;
  const district = new Uint8Array(g.size);
  for (const p of polygons) {
    fillRing(g, district, p[0]);
    for (const hole of p.slice(1)) fillRing(g, district, hole, 0);
  }
  const near = dilate(district, w, h, 3);
  let road: Uint8Array = Uint8Array.from(cls, (c, k) => ((c === CLS.track || c === CLS.road) && near[k] ? 1 : 0));
  road = erode(dilate(road, w, h, 1.5), w, h, 1.5);
  road = tidy(road, w, h, 30, 12);
  return traceMask(g, road, 0.3, 1);
}

/**
 * Where his kept buildings stand on the middle of an OSM car road (a street he built over): the
 * app's traffic keeps off those lanes. Roofs only (not trees, not his Government House, which
 * ours replaces), a meter in from their edges.
 */
function closedRoads(roofs: Int32Array, comps: Comp[], prims: Prim[], keep: Set<number>): number[][][] {
  const g = SURVEY;
  const { w, h } = g;
  const built = Uint8Array.from(roofs, (r) => {
    if (!r) return 0;
    const c = comps[r - 1];
    return keep.has(c.cluster) && prims[c.prim].kind === 'building' ? 1 : 0;
  });
  const solid = erode(built, w, h, 1);
  const middle = osmRoads(1);
  const hit = Uint8Array.from(solid, (v, k) => (v && middle[k] ? 1 : 0));
  return traceMask(g, dilate(hit, w, h, 2), 0.5);
}

/** Whether a point lies inside a ring (flat x, z; even-odd). */
function inRing(x: number, z: number, r: readonly number[]): boolean {
  let inside = false;
  for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) {
    if (r[i + 1] > z !== r[j + 1] > z && x < ((r[j] - r[i]) * (z - r[i + 1])) / (r[j + 1] - r[i + 1]) + r[i]) inside = !inside;
  }
  return inside;
}

/**
 * Azadliq Square and the avenue before Government House are ours (azadliqSquare.ts): the outline
 * goes in as a hole, exactly, in the polygon round it (the Government House district is filled
 * whole, so nothing else lies there).
 */
function withAzadliqHole(polygons: number[][][]): number[][][] {
  const [x, z] = AZADLIQ_OUTLINE;
  const holder = polygons.find((p) => inRing(x, z, p[0]) && !p.slice(1).some((r) => inRing(x, z, r)));
  if (!holder) throw new Error('Azadliq Square lies outside the district');
  for (let k = 0; k < AZADLIQ_OUTLINE.length; k += 2) {
    if (!inRing(AZADLIQ_OUTLINE[k], AZADLIQ_OUTLINE[k + 1], holder[0])) throw new Error('Azadliq Square reaches out of the district');
  }
  holder.push([...AZADLIQ_OUTLINE]);
  return polygons;
}

function writeOutlineModule(polys: number[][][], roads: number[][][], closed: number[][][]): void {
  // Decimeters, each point as base-36 steps from the one before: compact in the bundle.
  const encode = (r: number[]) => {
    let px = 0;
    let pz = 0;
    const out: string[] = [];
    for (let k = 0; k < r.length; k += 2) {
      const x = Math.round(r[k] * 10);
      const z = Math.round(r[k + 1] * 10);
      out.push((x - px).toString(36), (z - pz).toString(36));
      px = x;
      pz = z;
    }
    return `'${out.join(',')}'`;
  };
  const body = polys.map((p) => `  [${p.map(encode).join(', ')}],`).join('\n');
  const verts = polys.reduce((s, p) => s + p.reduce((t, r) => t + r.length / 2, 0), 0);
  const roadBody = roads.map((p) => `  [${p.map(encode).join(', ')}],`).join('\n');
  const roadVerts = roads.reduce((s, p) => s + p.reduce((t, r) => t + r.length / 2, 0), 0);
  const closedBody = closed.map((p) => `  [${p.map(encode).join(', ')}],`).join('\n');
  writeFileSync(
    OUTLINE_FILE,
    `// Generated by \`npm run data:dab\` (scripts/data/driveAtBaku.ts). Do not edit by hand.\n\n` +
      `/** Rings as base-36 steps in decimeters, x and z in turn, from the previous point. */\n` +
      `const ring = (s: string): number[] => {\n  const p = s.split(',');\n  const out: number[] = [];\n  let x = 0;\n  let z = 0;\n` +
      `  for (let k = 0; k < p.length; k += 2) {\n    x += parseInt(p[k], 36);\n    z += parseInt(p[k + 1], 36);\n    out.push(x, z);\n  }\n  return out;\n};\n\n` +
      `/**\n * The DriveAtBaku district on desktops: his circuit's carriageway, curbs and pavements and the\n` +
      ` * buildings facing them, less our landmarks, the Old City and the Boulevard. Polygons (outer ring,\n` +
      ` * then holes), world x/z in decimeters. ${polys.length} polygons, ${verts} points.\n */\n` +
      `export const DAB_OUTLINE: number[][][] = [\n${body}\n].map((p) => p.map(ring));\n\n` +
      `/**\n * His carriageways in and round the district, where our trees, lamps and benches don't stand.\n` +
      ` * Polygons as above. ${roads.length} polygons, ${roadVerts} points.\n */\n` +
      `export const DAB_ROADS: number[][][] = [\n${roadBody}\n].map((p) => p.map(ring));\n\n` +
      `/** Where his buildings stand on our streets' middles, where our cars don't drive. Polygons as above. */\n` +
      `export const DAB_CLOSED: number[][][] = [\n${closedBody}\n].map((p) => p.map(ring));\n`,
  );
  console.log(`outline module: ${roads.length} carriageway polygons (${roadVerts} points), ${closed.length} closed to traffic`);
}

// ---------------------------------------------------------------------------
// Geometry kept from one source mesh

class Piece {
  readonly positions: number[] = [];
  readonly normals: number[] = [];
  readonly uvs: number[] = [];
  readonly indices: number[] = [];
  private readonly map = new Map<number, number>();
  private readonly d = [0, 0];
  private readonly pos: Float32Array;
  private readonly nrm: Float32Array | null;
  private readonly uv: Float32Array | null;
  private readonly warp: Warp;
  private readonly base: (x: number, z: number) => number;

  constructor(pos: Float32Array, nrm: Float32Array | null, uv: Float32Array | null, warp: Warp, base: (x: number, z: number) => number) {
    this.pos = pos;
    this.nrm = nrm;
    this.uv = uv;
    this.warp = warp;
    this.base = base;
  }

  /** A source vertex, moved into world space (shared between triangles). */
  source(i: number): number {
    let o = this.map.get(i);
    if (o === undefined) {
      o = this.push([[i, 1]]);
      this.map.set(i, o);
    }
    return o;
  }

  /** A new vertex blended from source vertices (weights sum to 1). */
  push(w: [number, number][]): number {
    let x = 0;
    let y = 0;
    let z = 0;
    let nx = 0;
    let ny = 0;
    let nz = 0;
    let u = 0;
    let v = 0;
    for (const [i, k] of w) {
      x += this.pos[i * 3] * k;
      y += this.pos[i * 3 + 1] * k;
      z += this.pos[i * 3 + 2] * k;
      if (this.nrm) {
        nx += this.nrm[i * 3] * k;
        ny += this.nrm[i * 3 + 1] * k;
        nz += this.nrm[i * 3 + 2] * k;
      }
      if (this.uv) {
        u += this.uv[i * 2] * k;
        v += this.uv[i * 2 + 1] * k;
      }
    }
    const nl = Math.hypot(nx, ny, nz) || 1;
    const xu = toWorldX(x, z);
    const zu = toWorldZ(x, z);
    warpAt(this.warp, xu, zu, this.d);
    // Heights relative to his own ground, at his road level y0 on the flat.
    this.positions.push(xu - this.d[0], y - this.base(xu, zu) + T.y0, zu - this.d[1]);
    this.normals.push((COS * nx - SIN * nz) / T.scale / nl, ny / nl, (SIN * nx + COS * nz) / T.scale / nl);
    this.uvs.push(u, v);
    return this.positions.length / 3 - 1;
  }

  /** Where a source vertex lands on our map (x, z), without keeping it. */
  where(i: number, out: number[]): number[] {
    const x = this.pos[i * 3];
    const z = this.pos[i * 3 + 2];
    const xu = toWorldX(x, z);
    const zu = toWorldZ(x, z);
    warpAt(this.warp, xu, zu, this.d);
    out[0] = xu - this.d[0];
    out[1] = zu - this.d[1];
    return out;
  }

  /** A new vertex blended from kept vertices (already in world space). */
  blend(v: readonly number[], w: readonly number[]): number {
    for (let c = 0; c < 3; c++) this.positions.push(w[0] * this.positions[v[0] * 3 + c] + w[1] * this.positions[v[1] * 3 + c] + w[2] * this.positions[v[2] * 3 + c]);
    const n = [0, 1, 2].map((c) => w[0] * this.normals[v[0] * 3 + c] + w[1] * this.normals[v[1] * 3 + c] + w[2] * this.normals[v[2] * 3 + c]);
    const l = Math.hypot(n[0], n[1], n[2]) || 1;
    this.normals.push(n[0] / l, n[1] / l, n[2] / l);
    for (let c = 0; c < 2; c++) this.uvs.push(w[0] * this.uvs[v[0] * 2 + c] + w[1] * this.uvs[v[1] * 2 + c] + w[2] * this.uvs[v[2] * 2 + c]);
    return this.positions.length / 3 - 1;
  }
}

/** The ground's triangles cut to the district (positions already in world space). */
function clipGround(piece: Piece, idx: Uint32Array, area: DabArea, side: SideField): void {
  const v = [0, 0, 0];
  const q = [0, 0];
  const xs = [0, 0, 0];
  const zs = [0, 0, 0];
  for (let t = 0; t < idx.length; t += 3) {
    for (let k = 0; k < 3; k++) {
      piece.where(idx[t + k], q);
      xs[k] = q[0];
      zs[k] = q[1];
    }
    if (Math.max(...xs) < area.box.x0 || Math.min(...xs) > area.box.x1 || Math.max(...zs) < area.box.z0 || Math.min(...zs) > area.box.z1) continue;
    const L = Math.max(Math.hypot(xs[1] - xs[0], zs[1] - zs[0]), Math.hypot(xs[2] - xs[1], zs[2] - zs[1]), Math.hypot(xs[0] - xs[2], zs[0] - zs[2]));
    const sd = [side.at(xs[0], zs[0]), side.at(xs[1], zs[1]), side.at(xs[2], zs[2])];
    // Well inside or well outside (distances on the 1 m raster, which follows the outline to a meter).
    if (Math.max(...sd) < -(L + 1.5)) continue;
    for (let k = 0; k < 3; k++) v[k] = piece.source(idx[t + k]);
    if (Math.min(...sd) > L + 1.5) {
      piece.indices.push(v[0], v[1], v[2]);
      continue;
    }
    const tri = [xs[0], zs[0], xs[1], zs[1], xs[2], zs[2]];
    const det = (zs[1] - zs[2]) * (xs[0] - xs[2]) + (xs[2] - xs[1]) * (zs[0] - zs[2]);
    if (Math.abs(det) < 1e-9) continue;
    for (const poly of area.inner(tri)) {
      const verts: number[] = [];
      for (let k = 0; k < poly.length; k += 2) {
        const x = poly[k];
        const z = poly[k + 1];
        const wa = ((zs[1] - zs[2]) * (x - xs[2]) + (xs[2] - xs[1]) * (z - zs[2])) / det;
        const wb = ((zs[2] - zs[0]) * (x - xs[2]) + (xs[0] - xs[2]) * (z - zs[2])) / det;
        const wc = 1 - wa - wb;
        verts.push(wa > 1 - 1e-9 ? v[0] : wb > 1 - 1e-9 ? v[1] : wc > 1 - 1e-9 ? v[2] : piece.blend(v, [wa, wb, wc]));
      }
      for (let k = 1; k + 1 < verts.length; k++) piece.indices.push(verts[0], verts[k], verts[k + 1]);
    }
  }
}

/** Signed distance to the district's edge (positive inside), from a 1 m raster, exact near the edge. */
class SideField {
  readonly grid: Grid;
  private readonly sd: Float32Array;
  private readonly segs: number[] = [];
  private readonly cells = new Map<number, number[]>();

  constructor(area: DabArea) {
    const b = area.box;
    const g = new Grid(Math.floor(b.x0) - 20, Math.floor(b.z0) - 20, Math.ceil(b.x1) + 20, Math.ceil(b.z1) + 20);
    this.grid = g;
    const inside = new Uint8Array(g.size);
    for (let j = 0; j < g.h; j++) for (let i = 0; i < g.w; i++) inside[j * g.w + i] = area.inside(g.x0 + i + 0.5, g.z0 + j + 0.5) ? 1 : 0;
    const dIn = distanceTo(Uint8Array.from(inside, (v) => 1 - v), g.w, g.h);
    const dOut = distanceTo(inside, g.w, g.h);
    this.sd = new Float32Array(g.size);
    for (let k = 0; k < g.size; k++) this.sd[k] = inside[k] ? dIn[k] - 0.5 : -(dOut[k] - 0.5);
    for (const p of area.polygons) {
      for (const r of p) {
        for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) {
          const s = this.segs.length / 4;
          this.segs.push(r[j], r[j + 1], r[i], r[i + 1]);
          for (let cx = Math.floor(Math.min(r[i], r[j]) / 16); cx <= Math.floor(Math.max(r[i], r[j]) / 16); cx++) {
            for (let cz = Math.floor(Math.min(r[i + 1], r[j + 1]) / 16); cz <= Math.floor(Math.max(r[i + 1], r[j + 1]) / 16); cz++) {
              const key = cx * 100003 + cz;
              const l = this.cells.get(key);
              if (l) l.push(s);
              else this.cells.set(key, [s]);
            }
          }
        }
      }
    }
  }

  /** Approximate signed distance (raster). */
  at(x: number, z: number): number {
    return this.grid.sample(this.sd, x, z, -1e9);
  }

  /** Exact distance to the edge (meters), for points within a few meters of it; `far` beyond 16 m. */
  edge(x: number, z: number, far = 1e9): number {
    let best = far;
    const cx = Math.floor(x / 16);
    const cz = Math.floor(z / 16);
    for (let i = cx - 1; i <= cx + 1; i++) {
      for (let j = cz - 1; j <= cz + 1; j++) {
        for (const s of this.cells.get(i * 100003 + j) ?? []) {
          const [ax, az, bx, bz] = [this.segs[s * 4], this.segs[s * 4 + 1], this.segs[s * 4 + 2], this.segs[s * 4 + 3]];
          const dx = bx - ax;
          const dz = bz - az;
          const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)));
          best = Math.min(best, Math.hypot(x - ax - dx * t, z - az - dz * t));
        }
      }
    }
    return best;
  }
}

// ---------------------------------------------------------------------------
// The height of their walkable ground, relative to their road level

const CELL = 1; // meters

class Relief {
  readonly grid: Grid;
  readonly relief: Float32Array;
  readonly covered: Uint8Array;
  /** The lowest of their ground per cell (its middle), for tucking the filler under it. */
  readonly low: Float32Array;
  constructor(area: DabArea) {
    const b = area.box;
    this.grid = new Grid(Math.floor(b.x0) - 2, Math.floor(b.z0) - 2, Math.ceil(b.x1) + 2, Math.ceil(b.z1) + 2);
    this.relief = new Float32Array(this.grid.size).fill(-Infinity);
    this.covered = new Uint8Array(this.grid.size);
    this.low = new Float32Array(this.grid.size).fill(Infinity);
  }

  rasterize(p: Piece): void {
    const P = p.positions;
    const g = this.grid;
    for (let t = 0; t < p.indices.length; t += 3) {
      const [a, b, c] = [p.indices[t] * 3, p.indices[t + 1] * 3, p.indices[t + 2] * 3];
      const ax = P[a];
      const az = P[a + 2];
      const bx = P[b];
      const bz = P[b + 2];
      const cx = P[c];
      const cz = P[c + 2];
      const det = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz);
      if (Math.abs(det) < 1e-6) continue; // vertical: kerb faces, walls
      const ux = bx - ax;
      const uy = P[b + 1] - P[a + 1];
      const uz = bz - az;
      const vx = cx - ax;
      const vy = P[c + 1] - P[a + 1];
      const vz = cz - az;
      const ny = Math.abs(uz * vx - ux * vz) / (Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) || 1);
      if (ny < 0.7) continue;
      // Grid points (cell corners at whole meters), as the app samples them.
      const i0 = Math.max(0, Math.floor(Math.min(ax, bx, cx) - g.x0));
      const i1 = Math.min(g.w - 1, Math.ceil(Math.max(ax, bx, cx) - g.x0));
      const j0 = Math.max(0, Math.floor(Math.min(az, bz, cz) - g.z0));
      const j1 = Math.min(g.h - 1, Math.ceil(Math.max(az, bz, cz) - g.z0));
      for (let j = j0; j <= j1; j++) {
        const z = g.z0 + j * CELL;
        for (let i = i0; i <= i1; i++) {
          const x = g.x0 + i * CELL;
          const wa = ((bz - cz) * (x - cx) + (cx - bx) * (z - cz)) / det;
          const wb = ((cz - az) * (x - cx) + (ax - cx) * (z - cz)) / det;
          const wc = 1 - wa - wb;
          if (wa < -1e-6 || wb < -1e-6 || wc < -1e-6) continue;
          const y = wa * P[a + 1] + wb * P[b + 1] + wc * P[c + 1] - T.y0;
          const k = j * g.w + i;
          if (y > this.relief[k]) this.relief[k] = y;
        }
      }
    }
  }

  /** Cells (by their middle) under any of their ground; the rest gets filler. */
  cover(p: Piece): void {
    const P = p.positions;
    for (let t = 0; t < p.indices.length; t += 3) {
      const [a, b, c] = [p.indices[t] * 3, p.indices[t + 1] * 3, p.indices[t + 2] * 3];
      scanTriangle(this.grid, P[a], P[a + 2], P[b], P[b + 2], P[c], P[c + 2], (k, wa, wb) => {
        this.covered[k] = 1;
        this.low[k] = Math.min(this.low[k], wa * P[a + 1] + wb * P[b + 1] + (1 - wa - wb) * P[c + 1]);
      });
    }
  }

  /**
   * Flat filler a few centimeters under their ground wherever it has none (it
   * stood on the level's terrain, which isn't kept): runs of cells, grown by a
   * cell so they tuck under the neighbouring surfaces, cut to the district.
   * Cells on one of OSM's carriageways (`onRoad`) get asphalt, the rest concrete.
   */
  filler(area: DabArea, side: SideField, onRoad: (x: number, z: number) => boolean): Record<'concrete' | 'asphalt', { positions: number[]; indices: number[] }> {
    const g = this.grid;
    const grow = new Uint8Array(g.size);
    for (let j = 0; j < g.h; j++) {
      for (let i = 0; i < g.w; i++) {
        if (this.covered[j * g.w + i]) continue;
        if (side.at(g.x0 + i + 0.5, g.z0 + j + 0.5) < -1.5) continue;
        for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
          const ii = i + di;
          const jj = j + dj;
          if (ii >= 0 && jj >= 0 && ii < g.w && jj < g.h) grow[jj * g.w + ii] = 1;
        }
      }
    }
    const out = { concrete: { positions: [] as number[], indices: [] as number[] }, asphalt: { positions: [] as number[], indices: [] as number[] } };
    // A few centimeters under the road level, or under the lowest of their ground within 3 m (gutters
    // dip below it; no deeper than 25 cm), so it never shows through where it tucks under.
    const lowNear = new Float32Array(g.size).fill(Infinity);
    {
      const R = 3;
      const tmp = new Float32Array(g.size).fill(Infinity);
      for (let j = 0; j < g.h; j++) for (let i = 0; i < g.w; i++) {
        let m = Infinity;
        for (let d = -R; d <= R; d++) if (i + d >= 0 && i + d < g.w) m = Math.min(m, this.low[j * g.w + i + d]);
        tmp[j * g.w + i] = m;
      }
      for (let j = 0; j < g.h; j++) for (let i = 0; i < g.w; i++) {
        let m = Infinity;
        for (let d = -R; d <= R; d++) if (j + d >= 0 && j + d < g.h) m = Math.min(m, tmp[(j + d) * g.w + i]);
        lowNear[j * g.w + i] = m;
      }
    }
    const fillY = (x: number, z: number) => {
      // The four cells round a corner (vertices sit on cell corners or on the district's edge).
      let m = Infinity;
      for (const [dx, dz] of [[-0.5, -0.5], [0.5, -0.5], [-0.5, 0.5], [0.5, 0.5]]) {
        const k = g.at(x + dx, z + dz);
        if (k >= 0) m = Math.min(m, lowNear[k]);
      }
      return Math.max(T.y0 - 0.25, Math.min(T.y0 - 0.05, m - 0.04));
    };
    const MAX_RUN = 6; // cells: short quads follow the terrain closely once laid onto it
    const road = (i: number, j: number) => onRoad(g.x0 + i + 0.5, g.z0 + j + 0.5);
    /** Rectangle of cells [i0, i1) x [j0, j1), whole when well inside the district, else cut to it. */
    const emit = (i0: number, i1: number, j0: number, j1: number, asphalt: boolean, inside: boolean) => {
      const [x0, x1, z0, z1] = [g.x0 + i0, g.x0 + i1, g.z0 + j0, g.z0 + j1];
      const quad = [x0, z0, x0, z1, x1, z1, x1, z0];
      const { positions, indices } = asphalt ? out.asphalt : out.concrete;
      for (const poly of inside ? [quad] : area.inner(quad)) {
        const base = positions.length / 3;
        for (let k = 0; k < poly.length; k += 2) positions.push(poly[k], fillY(poly[k], poly[k + 1]), poly[k + 1]);
        // Counterclockwise seen from above (x east, z south): faces up.
        for (let k = 1; k + 1 < poly.length / 2; k++) indices.push(base, base + k, base + k + 1);
      }
    };
    // Runs along each row; runs well inside the district stack into rectangles with the same run in
    // the rows below (up to MAX_RUN rows).
    const clear = (x0: number, x1: number, z0: number, z1: number) =>
      Math.min(side.at(x0, z0), side.at(x0, z1), side.at(x1, z0), side.at(x1, z1), side.at((x0 + x1) / 2, (z0 + z1) / 2)) > 3.2;
    let open = new Map<number, { i0: number; i1: number; j0: number; asphalt: boolean }>();
    for (let j = 0; j <= g.h; j++) {
      const next = new Map<number, { i0: number; i1: number; j0: number; asphalt: boolean }>();
      for (let i = 0; j < g.h && i < g.w; ) {
        if (!grow[j * g.w + i]) {
          i++;
          continue;
        }
        const asphalt = road(i, j);
        let e = i;
        while (e + 1 < g.w && grow[j * g.w + e + 1] && e + 1 - i < MAX_RUN && road(e + 1, j) === asphalt) e++;
        const key = (i * 8192 + e) * 2 + (asphalt ? 1 : 0);
        const r = open.get(key);
        if (r && j - r.j0 < MAX_RUN && clear(g.x0 + i, g.x0 + e + 1, g.z0 + r.j0, g.z0 + j + 1)) {
          open.delete(key);
          next.set(key, r);
        } else if (clear(g.x0 + i, g.x0 + e + 1, g.z0 + j, g.z0 + j + 1)) {
          next.set(key, { i0: i, i1: e + 1, j0: j, asphalt });
        } else {
          emit(i, e + 1, j, j + 1, asphalt, false);
        }
        i = e + 1;
      }
      // Rectangles that stop at this row.
      for (const r of open.values()) emit(r.i0, r.i1, r.j0, j, r.asphalt, true);
      open = next;
    }
    return out;
  }
}

// ---------------------------------------------------------------------------
// Textures: re-encoded as WebP, smaller where they don't need to be sharp

/** Longest side per kind, before the budget below scales buildings down. */
const MAX_SIZE: Record<Kind, number> = LOW
  ? { ground: 512, decal: 512, building: 256, tree: 256, gh: 512 }
  : { ground: 1024, decal: 1024, building: 512, tree: 512, gh: 1024 };
/** Desktop GPU budget for the district's textures (texels; RGBA8 with mipmaps is about 5.3 bytes each). */
const TEXEL_BUDGET = LOW ? Infinity : Number(process.env.DAB_TEXELS ?? 18.5e6);
/** The ground's sharpest surfaces keep their size; the rest of the ground is halved first when over budget. */
const SHARP_GROUND = /^(ROADA_MAIN|BAK_PAVEMENT_A|BAK_KERB_A|BAK_YELLOWLINE|MARKINGS_A)$/;

interface Made {
  texture: Texture;
  w: number;
  h: number;
  /** The alpha channel carries no cutout (their roads keep other data there): drawn opaque. */
  opaque: boolean;
}

/** The surfaces the filler copies: plain concrete, and asphalt on OSM's carriageways. */
const FILL_LIKE = { concrete: 'BAK_CONCRETE_A', asphalt: 'ROAD_OFFTRACK_A' } as const;

/** How fast a piece's texture coordinates run per meter, on average. */
function uvPerMeter(p: Piece): number {
  let duv = 0;
  let dm = 0;
  for (let t = 0; t < p.indices.length; t += 3) {
    const [a, b] = [p.indices[t], p.indices[t + 1]];
    duv += Math.hypot(p.uvs[a * 2] - p.uvs[b * 2], p.uvs[a * 2 + 1] - p.uvs[b * 2 + 1]);
    dm += Math.hypot(p.positions[a * 3] - p.positions[b * 3], p.positions[a * 3 + 2] - p.positions[b * 3 + 2]);
  }
  return dm > 0 ? duv / dm : 0.25;
}

/** Welds, orders and quantizes a document's geometry, compresses it and writes it as a GLB; returns its size in bytes. */
async function writeGlb(doc: Document, file: string): Promise<number> {
  await doc.transform(
    weld(),
    reorder({ encoder: MeshoptEncoder, target: 'size' }),
    // Texture coordinates are packed by packUVs (roads' repeat hundreds of times and stay floats).
    quantize({ pattern: /^(POSITION|NORMAL)$/, quantizePosition: 16, quantizeNormal: 8 }),
  );
  doc.createExtension(EXTMeshoptCompression).setRequired(true).setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.FILTER });
  doc.createExtension(KHRMeshQuantization).setRequired(true);
  doc.createExtension(EXTTextureWebP).setRequired(true);
  const io = new NodeIO()
    .registerExtensions([EXTMeshoptCompression, KHRMeshQuantization, EXTTextureWebP, KHRTextureTransform])
    .registerDependencies({ 'meshopt.encoder': MeshoptEncoder });
  const bytes = await io.writeBinary(doc);
  writeFileSync(file, bytes);
  return bytes.byteLength;
}

/** Offset and size of a piece's texture coordinates (u0, v0, su, sv; sizes never zero). */
function uvRange(uv: readonly number[]): [number, number, number, number] {
  let [u0, v0, u1, v1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (let k = 0; k < uv.length; k += 2) {
    u0 = Math.min(u0, uv[k]);
    u1 = Math.max(u1, uv[k]);
    v0 = Math.min(v0, uv[k + 1]);
    v1 = Math.max(v1, uv[k + 1]);
  }
  return [u0, v0, u1 - u0 || 1, v1 - v0 || 1];
}

/** Largest error (texels) allowed when texture coordinates go into 16 bits. */
const UV_TEXEL_ERROR = 0.1;

/**
 * A piece's texture coordinates in 16 bits across their range where that keeps
 * them within a tenth of a texel (buildings: atlases and short repeats), as
 * floats where it doesn't (roads, whose textures repeat hundreds of times).
 */
function packUVs(uv: readonly number[], w: number, h: number): Float32Array<ArrayBuffer> | Uint16Array<ArrayBuffer> {
  const [u0, v0, su, sv] = uvRange(uv);
  if ((su * w) / 65535 / 2 > UV_TEXEL_ERROR || (sv * h) / 65535 / 2 > UV_TEXEL_ERROR) return new Float32Array(uv);
  const out = new Uint16Array(uv.length);
  for (let k = 0; k < uv.length; k += 2) {
    out[k] = Math.round(((uv[k] - u0) / su) * 65535);
    out[k + 1] = Math.round(((uv[k + 1] - v0) / sv) * 65535);
  }
  return out;
}

async function makeTexture(doc: Document, png: Buffer, size: number, kind: Kind, name: string, cutoff: number | null, cache: Map<string, Made>): Promise<Made> {
  const key = `${createHash('sha1').update(png).digest('hex')}:${size}:${cutoff}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const meta = await sharp(png).metadata();
  let opaque = !meta.hasAlpha || cutoff === null;
  if (!opaque) {
    const alpha = await sharp(png).extractChannel('alpha').raw().toBuffer();
    let below = 0;
    for (let i = 0; i < alpha.length; i++) if (alpha[i] < (cutoff ?? 0.5) * 255) below++;
    opaque = below / alpha.length < 0.05;
  }
  const w0 = meta.width ?? 1;
  const h0 = meta.height ?? 1;
  const k = Math.min(1, size / Math.max(w0, h0));
  const w = Math.max(1, Math.round(w0 * k));
  const h = Math.max(1, Math.round(h0 * k));
  let img = sharp(png).resize(w, h, { kernel: 'lanczos3' });
  if (opaque) img = img.removeAlpha();
  const webp = await img.webp({ quality: kind === 'building' || kind === 'gh' ? 80 : 84, alphaQuality: 90, effort: 5 }).toBuffer();
  const texture = doc.createTexture(name).setImage(new Uint8Array(webp)).setMimeType('image/webp');
  const made = { texture, w, h, opaque };
  cache.set(key, made);
  return made;
}

// ---------------------------------------------------------------------------

async function main(): Promise<void> {
  await MeshoptEncoder.ready;
  mkdirSync(OUT, { recursive: true });

  // Every primitive worth looking at, in both files.
  const glbs = ['baku', 'buildings'].map((f) => [f, new Glb(join(SRC, `${f}.glb`))] as const);
  const prims: Prim[] = [];
  const dropped = new Map<string, number>();
  for (const [file, glb] of glbs) {
    glb.json.meshes.forEach((mesh, mi) => {
      for (const prim of mesh.primitives) {
        const mat = glb.json.materials[prim.material ?? 0];
        const name = (mat.name ?? mesh.name ?? 'mesh').replace(/-material$/, '');
        const kind = classify(file, name);
        if (!kind) {
          dropped.set(name, glb.json.accessors[prim.indices].count / 3);
          continue;
        }
        const box = primBox(glb, prim);
        if (box && (box[2] < SURVEY.x0 || box[0] > SURVEY.x0 + SURVEY.w || box[3] < SURVEY.z0 || box[1] > SURVEY.z0 + SURVEY.h)) continue;
        prims.push({ file, glb, mesh: mi, prim, name, kind });
      }
    });
  }

  // Pass 0: his ground, the fit and the base heights.
  const { cls, roadY } = rasterGround(prims);
  const cp = circuit();
  const warp = fitAlignment(cls, cp);
  const base = baseHeights(roadY);
  const osm = osmRoads();

  // Pass 1: buildings in pieces, then whole buildings.
  const comps: Comp[] = [];
  const roofs = new Int32Array(SURVEY.size);
  prims.forEach((p, i) => {
    if (p.kind === 'building' || p.kind === 'gh' || p.kind === 'tree') findComponents(p, i, comps, roofs, base);
  });
  cluster(comps);

  // The district.
  let polygons: number[][][];
  const ours = LOW ? null : warpRaster(cls, warp);
  const oursRoofs = LOW ? null : warpRaster(roofs, warp);
  if (!ours || !oursRoofs) {
    polygons = [[[...DAB_REGION]]];
  } else {
    polygons = outline(ours, oursRoofs, comps, osm);
  }
  polygons = withAzadliqHole(polygons);
  const area = makeDabArea(polygons);
  const side = new SideField(area);

  // Whole buildings whose middle (area-weighted, moved onto our map) lies inside.
  const sums = new Map<number, [number, number, number]>();
  for (const c of comps) {
    const s = sums.get(c.cluster) ?? [0, 0, 0];
    s[0] += c.area;
    s[1] += c.sx;
    s[2] += c.sz;
    sums.set(c.cluster, s);
  }
  const keepCluster = new Set<number>();
  const d = [0, 0];
  for (const [c, [a, sx, sz]] of sums) {
    const x = sx / a;
    const z = sz / a;
    warpAt(warp, x, z, d);
    if (area.inside(x - d[0], z - d[1])) keepCluster.add(c);
  }
  console.log(`buildings: ${comps.length} pieces in ${sums.size} groups, ${keepCluster.size} kept`);
  if (ours && oursRoofs) writeOutlineModule(polygons, carriageways(ours, polygons), closedRoads(oursRoofs, comps, prims, keepCluster));

  // Pass 2: write what's kept.
  const doc = new Document();
  const buffer = doc.createBuffer();
  const scene = doc.createScene('dab');
  const root = doc.createNode('dab');
  scene.addChild(root);
  const groups: Record<Kind, Node> = {
    ground: doc.createNode('ground'),
    decal: doc.createNode('decals'),
    building: doc.createNode('buildings'),
    tree: doc.createNode('trees'),
    gh: doc.createNode('governmentHouse'),
  };
  for (const g of Object.values(groups)) root.addChild(g);
  const relief = new Relief(area);
  const fillLike: Partial<Record<keyof typeof FILL_LIKE, { material: Material; perMeter: number }>> = {};
  const stats: Record<string, { tris: number; verts: number }> = {};

  interface Kept {
    name: string;
    kind: Kind;
    piece: Piece;
    mat: GltfJson['materials'][number];
    glb: Glb;
  }
  const kept: Kept[] = [];
  for (const p of prims) {
    const pos = p.glb.accessor(p.prim.attributes.POSITION) as Float32Array;
    const nrm = p.prim.attributes.NORMAL !== undefined ? (p.glb.accessor(p.prim.attributes.NORMAL) as Float32Array) : null;
    const uv = p.prim.attributes.TEXCOORD_0 !== undefined ? (p.glb.accessor(p.prim.attributes.TEXCOORD_0) as Float32Array) : null;
    const idx = p.glb.accessor(p.prim.indices) as Uint32Array;
    const piece = new Piece(pos, nrm, uv, warp, base);
    if (p.kind === 'ground' || p.kind === 'decal') {
      clipGround(piece, idx, area, side);
    } else if (p.comp) {
      for (let t = 0; t < idx.length; t += 3) {
        if (!keepCluster.has(comps[p.comp[idx[t]]].cluster)) continue;
        piece.indices.push(piece.source(idx[t]), piece.source(idx[t + 1]), piece.source(idx[t + 2]));
      }
      p.comp = undefined;
    }
    if (!piece.indices.length) continue;
    if (p.kind === 'ground' || p.kind === 'decal') {
      // Ease the ground's relief down to the road level near the edge, so it meets ours flush.
      for (let v = 0; v < piece.positions.length; v += 3) {
        const x = piece.positions[v];
        const z = piece.positions[v + 2];
        const approx = side.at(x, z);
        const dist = approx > DAB_EDGE_FADE + 2 ? approx : side.edge(x, z, DAB_EDGE_FADE + 2);
        const f = smoothstep(0, DAB_EDGE_FADE, dist);
        piece.positions[v + 1] = T.y0 + (piece.positions[v + 1] - T.y0) * f;
      }
      if (p.kind === 'ground' && WALKABLE.test(p.name)) relief.rasterize(piece);
      if (p.kind === 'ground') relief.cover(piece);
    }
    const mat = p.glb.json.materials[p.prim.material ?? 0];
    kept.push({ name: p.name, kind: p.kind, piece, mat, glb: p.glb });
  }

  // Texture sizes within the budget: count each distinct image once at its capped size, then halve
  // the ground's softer surfaces and then the buildings until it fits.
  // The same picture is often embedded more than once: count (and size) it by its contents.
  const images = new Map<string, { kind: Kind; name: string; w0: number; h0: number; size: number }>();
  const imageKey = new Map<string, string>();
  for (const k of kept) {
    const tex = k.mat.pbrMetallicRoughness?.baseColorTexture;
    if (!tex) continue;
    const image = k.glb.json.textures[tex.index].source;
    const cutoff = k.mat.alphaMode === 'MASK' || k.mat.alphaMode === 'BLEND' ? (k.mat.alphaCutoff ?? 0.5) : null;
    const ref = `${k.glb === glbs[0][1] ? 'b' : 'u'}:${image}:${cutoff}`;
    if (imageKey.has(ref)) continue;
    const png = k.glb.view(k.glb.json.images[image].bufferView);
    const key = `${createHash('sha1').update(png).digest('hex')}:${cutoff}`;
    imageKey.set(ref, key);
    const known = images.get(key);
    if (known) {
      // Shown by default if any user is.
      if ((known.kind === 'gh' || known.kind === 'tree') && k.kind !== 'gh' && k.kind !== 'tree') known.kind = k.kind;
      continue;
    }
    const meta = await sharp(png).metadata();
    images.set(key, { kind: k.kind, name: k.name, w0: meta.width ?? 1, h0: meta.height ?? 1, size: MAX_SIZE[k.kind] });
  }
  const texels = () => {
    let s = 0;
    for (const im of images.values()) {
      if (im.kind === 'gh' || im.kind === 'tree') continue; // hidden unless asked for: never uploaded
      const f = Math.min(1, im.size / Math.max(im.w0, im.h0));
      s += Math.round(im.w0 * f) * Math.round(im.h0 * f);
    }
    return s;
  };
  // Largest first: the ground's softer surfaces down to 512, then buildings down to 256.
  const shown = (kind: Kind) => kind !== 'gh' && kind !== 'tree';
  const current = (im: { w0: number; h0: number; size: number }) => Math.min(im.size, Math.max(im.w0, im.h0));
  for (const [test, floor] of [
    [(im: { kind: Kind; name: string }) => (im.kind === 'ground' || im.kind === 'decal') && !SHARP_GROUND.test(im.name), 512],
    [(im: { kind: Kind; name: string }) => im.kind === 'building', 256],
  ] as const) {
    while (texels() > TEXEL_BUDGET) {
      let pick: { w0: number; h0: number; size: number } | null = null;
      for (const im of images.values()) if (shown(im.kind) && test(im) && current(im) > floor && (!pick || current(im) > current(pick))) pick = im;
      if (!pick) break;
      pick.size = current(pick) / 2;
    }
  }
  const sizeOf = (glb: Glb, image: number, cutoff: number | null) => images.get(imageKey.get(`${glb === glbs[0][1] ? 'b' : 'u'}:${image}:${cutoff}`) ?? '')?.size ?? 512;

  const textures = new Map<string, Made>();
  const transforms = doc.createExtension(KHRTextureTransform);
  let uvQuantized = 0;
  for (const { name, kind, piece, mat, glb } of kept) {
    const pbr = mat.pbrMetallicRoughness ?? {};
    const material: Material = doc
      .createMaterial(name)
      .setDoubleSided(mat.doubleSided ?? false)
      .setRoughnessFactor(kind === 'ground' ? 0.95 : 0.85)
      .setMetallicFactor(0)
      .setExtras({ kind });
    if (pbr.baseColorFactor) material.setBaseColorFactor(pbr.baseColorFactor as [number, number, number, number]);
    const cutout = mat.alphaMode === 'MASK' || mat.alphaMode === 'BLEND' ? (mat.alphaCutoff ?? 0.5) : null;
    let opaque = cutout === null;
    let uvs: Float32Array<ArrayBuffer> | Uint16Array<ArrayBuffer> | null = null;
    if (pbr.baseColorTexture) {
      const image = glb.json.textures[pbr.baseColorTexture.index].source;
      const made = await makeTexture(doc, glb.view(glb.json.images[image].bufferView), sizeOf(glb, image, cutout), kind, name, cutout, textures);
      material.setBaseColorTexture(made.texture);
      opaque = made.opaque;
      uvs = packUVs(piece.uvs, made.w, made.h);
      if (uvs instanceof Uint16Array) {
        // 16 bits across the piece's range, scaled back by the texture transform.
        const [u0, v0, su, sv] = uvRange(piece.uvs);
        material.getBaseColorTextureInfo()?.setExtension(KHRTextureTransform.EXTENSION_NAME, transforms.createTransform().setOffset([u0, v0]).setScale([su, sv]));
        uvQuantized++;
      }
      for (const surface of ['concrete', 'asphalt'] as const) if (name === FILL_LIKE[surface] && !fillLike[surface]) fillLike[surface] = { material, perMeter: uvPerMeter(piece) };
    }
    // Cutouts, not blending (which sorts badly and skips the depth buffer).
    if (!opaque) material.setAlphaMode('MASK').setAlphaCutoff(cutout ?? 0.5);
    const prim = doc
      .createPrimitive()
      .setMaterial(material)
      .setAttribute('POSITION', doc.createAccessor().setType('VEC3').setArray(new Float32Array(piece.positions)).setBuffer(buffer))
      .setAttribute('NORMAL', doc.createAccessor().setType('VEC3').setArray(new Float32Array(piece.normals)).setBuffer(buffer))
      .setIndices(doc.createAccessor().setType('SCALAR').setArray(new Uint32Array(piece.indices)).setBuffer(buffer));
    // Untextured pieces need no texture coordinates.
    if (uvs) prim.setAttribute('TEXCOORD_0', doc.createAccessor().setType('VEC2').setArray(uvs).setNormalized(uvs instanceof Uint16Array).setBuffer(buffer));
    groups[kind].addChild(doc.createNode(name).setMesh(doc.createMesh(name).addPrimitive(prim)));
    const st = (stats[`${kind}:${name}`] ??= { tris: 0, verts: 0 });
    st.tris += piece.indices.length / 3;
    st.verts += piece.positions.length / 3;
  }
  for (const [, glb] of glbs) glb.close();

  // Their ground has gaps where the level's own terrain showed (courtyards, under the dropped race buildings).
  const fills = relief.filler(area, side, (x, z) => osm[SURVEY.at(x, z)] === 1);
  for (const surface of ['concrete', 'asphalt'] as const) {
    const fill = fills[surface];
    const like = fillLike[surface] ?? fillLike.concrete;
    if (!fill.indices.length || !like) continue;
    const k = like.perMeter;
    const name = surface === 'concrete' ? 'DAB_FILL' : 'DAB_FILL_ROAD';
    // Its texture coordinates run with the world (x, z times uvPerMeter): the app works them out.
    const material = like.material.clone().setName(name).setExtras({ kind: 'ground', uvPerMeter: k });
    material.getBaseColorTextureInfo()?.setExtension(KHRTextureTransform.EXTENSION_NAME, null);
    const n = fill.positions.length / 3;
    const normals = new Float32Array(n * 3);
    for (let v = 0; v < n; v++) normals[v * 3 + 1] = 1;
    const prim = doc
      .createPrimitive()
      .setMaterial(material)
      .setAttribute('POSITION', doc.createAccessor().setType('VEC3').setArray(new Float32Array(fill.positions)).setBuffer(buffer))
      .setAttribute('NORMAL', doc.createAccessor().setType('VEC3').setArray(normals).setBuffer(buffer))
      .setIndices(doc.createAccessor().setType('SCALAR').setArray(new Uint32Array(fill.indices)).setBuffer(buffer));
    groups.ground.addChild(doc.createNode(name).setMesh(doc.createMesh(name).addPrimitive(prim)));
    stats[`ground:${name}`] = { tris: fill.indices.length / 3, verts: n };
  }

  const gpuTexels = texels();

  if (!uvQuantized) transforms.dispose();
  // Their Government House goes in a file of its own, fetched only when asked for (`?dab-gh=1`).
  const dropTree = (n: Node) => {
    for (const c of n.listChildren()) dropTree(c);
    n.getMesh()?.dispose();
    n.dispose();
  };
  if (!LOW && groups.gh.listChildren().length) {
    const ghDoc = cloneDocument(doc);
    for (const n of ghDoc.getRoot().listNodes()) if (n.getName() === 'dab') for (const c of n.listChildren()) if (c.getName() !== 'governmentHouse') dropTree(c);
    await ghDoc.transform(prune());
    const ghBytes = await writeGlb(ghDoc, join(OUT, 'district-gh.glb'));
    console.log(`${join(OUT, 'district-gh.glb')}: ${(ghBytes / 1e6).toFixed(1)} MB`);
  }
  dropTree(groups.gh);
  await doc.transform(prune());
  const suffix = LOW ? '-low' : '';
  const file = join(OUT, `district${suffix}.glb`);
  const bytes = { byteLength: await writeGlb(doc, file) };

  // The walkable ground's height above their road level, 5 cm steps around 128, as a gray PNG
  // (grid points at whole meters from x0, z0).
  const g = relief.grid;
  const px = new Uint8Array(g.size);
  for (let k = 0; k < px.length; k++) px[k] = Number.isFinite(relief.relief[k]) ? Math.max(0, Math.min(255, Math.round(relief.relief[k] / 0.05) + 128)) : 128;
  await sharp(px, { raw: { width: g.w, height: g.h, channels: 1 } }).png({ compressionLevel: 9 }).toFile(join(OUT, `relief${suffix}.png`));
  writeFileSync(join(OUT, `district${suffix}.json`), `${JSON.stringify({ version: 2, relief: { x0: g.x0, z0: g.z0, cell: CELL, w: g.w, h: g.h, step: 0.05 } })}\n`);

  const total = Object.values(stats).reduce((s, v) => ({ tris: s.tris + v.tris, verts: s.verts + v.verts }), { tris: 0, verts: 0 });
  const byKind: Record<string, number> = {};
  for (const [k, v] of Object.entries(stats)) byKind[k.split(':')[0]] = (byKind[k.split(':')[0]] ?? 0) + v.tris;
  console.log(`${file}: ${(bytes.byteLength / 1e6).toFixed(1)} MB, ${Object.keys(stats).length} meshes, ${total.tris} triangles, ${total.verts} vertices`);
  console.log('triangles by kind', byKind);
  console.log(`texture coordinates in 16 bits for ${uvQuantized} of ${kept.length} pieces`);
  console.log(`${textures.size} textures; drawn by default ${(gpuTexels / 1e6).toFixed(1)} Mtexels (about ${((gpuTexels * 4 * 1.33) / 1e6).toFixed(0)} MB on the GPU with mipmaps)`);
  if (process.env.DAB_VERBOSE) {
    for (const [k, v] of Object.entries(stats).sort((a, b) => b[1].tris - a[1].tris)) console.log(k, v.tris);
  }
}

await main();
