/**
 * The Government House district from DriveAtBaku's map (see CREDITS.md):
 * cuts their converted BeamNG level to the district outline in
 * src/world/driveAtBakuRegion.ts, drops the Formula 1 dressing, moves it into
 * our world frame and writes a compact GLB (meshopt-compressed geometry, WebP
 * textures) plus the height of their walkable ground, to public/data/dab/.
 *
 *   npm run data:dab
 *
 * Reads baku.glb, buildings.glb and cityMapAudit.json from data/raw/driveatbaku/
 * (or DAB_DIR). The GLBs are large, so only their JSON is parsed whole; vertex
 * data and textures are read one buffer view at a time.
 */
import { createHash } from 'node:crypto';
import { closeSync, mkdirSync, openSync, readFileSync, readSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Document, NodeIO, type Material, type Node, type Texture } from '@gltf-transform/core';
import { EXTMeshoptCompression, EXTTextureWebP, KHRMeshQuantization } from '@gltf-transform/extensions';
import { quantize, reorder, weld } from '@gltf-transform/functions';
import { MeshoptEncoder } from 'meshoptimizer';
import sharp from 'sharp';
import { DAB_EDGE_FADE, DAB_TRANSFORM, dabEdgeDistance, dabRegionParts } from '../../src/world/driveAtBakuRegion.ts';

const SRC = process.env.DAB_DIR ?? 'data/raw/driveatbaku';
const OUT = 'public/data/dab';
/** `--low`: a lighter variant for phones (smaller textures, no trees). */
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

function classify(file: string, name: string): Kind | null {
  if (RACE.has(name) || OTHER_DROPS.some((r) => r.test(name))) return null;
  if (file === 'buildings' && name.startsWith('bak_building_high_19_')) return 'gh';
  if (GROUND.has(name)) return 'ground';
  if (DECALS.has(name)) return 'decal';
  if (name === 'TREEC') return LOW ? null : 'tree';
  return 'building';
}

// ---------------------------------------------------------------------------
// The district outline, in convex pieces

const T = DAB_TRANSFORM;
const COS = Math.cos((T.rotation * Math.PI) / 180) * T.scale;
const SIN = Math.sin((T.rotation * Math.PI) / 180) * T.scale;
const toWorldX = (x: number, z: number) => COS * x - SIN * z + T.tx;
const toWorldZ = (x: number, z: number) => SIN * x + COS * z + T.tz;

const { planes: PLANES, box: BOX } = dabRegionParts();
const insidePart = (p: number, x: number, z: number) => PLANES[p].every(([a, b, c]) => a * x + b * z + c >= -1e-9);
const insideRegion = (x: number, z: number) => PLANES.some((_, p) => insidePart(p, x, z));

// ---------------------------------------------------------------------------
// Geometry kept from one source mesh

class Piece {
  readonly positions: number[] = [];
  readonly normals: number[] = [];
  readonly uvs: number[] = [];
  readonly indices: number[] = [];
  private readonly map = new Map<number, number>();
  private readonly pos: Float32Array;
  private readonly nrm: Float32Array | null;
  private readonly uv: Float32Array | null;

  constructor(pos: Float32Array, nrm: Float32Array | null, uv: Float32Array | null) {
    this.pos = pos;
    this.nrm = nrm;
    this.uv = uv;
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
    this.positions.push(toWorldX(x, z), y, toWorldZ(x, z));
    this.normals.push((COS * nx - SIN * nz) / T.scale / nl, ny / nl, (SIN * nx + COS * nz) / T.scale / nl);
    this.uvs.push(u, v);
    return this.positions.length / 3 - 1;
  }
}

/** Sutherland-Hodgman on a polygon of barycentric points [wa, wb, wc] with world x/z. */
function clipPoly(poly: number[][], a: number, b: number, c: number): number[][] {
  const out: number[][] = [];
  for (let k = 0; k < poly.length; k++) {
    const p = poly[k];
    const q = poly[(k + 1) % poly.length];
    const dp = a * p[3] + b * p[4] + c;
    const dq = a * q[3] + b * q[4] + c;
    if (dp >= 0) out.push(p);
    if (dp >= 0 !== dq >= 0) {
      const s = dp / (dp - dq);
      out.push(p.map((v, i) => v + (q[i] - v) * s));
    }
  }
  return out;
}

/** Ground: every triangle cut exactly to the district. */
function clipGround(piece: Piece, idx: Uint32Array, wx: Float64Array, wz: Float64Array): void {
  for (let t = 0; t < idx.length; t += 3) {
    const [i0, i1, i2] = [idx[t], idx[t + 1], idx[t + 2]];
    const xs = [wx[i0], wx[i1], wx[i2]];
    const zs = [wz[i0], wz[i1], wz[i2]];
    if (Math.max(...xs) < BOX.x0 || Math.min(...xs) > BOX.x1 || Math.max(...zs) < BOX.z0 || Math.min(...zs) > BOX.z1) continue;
    const whole = PLANES.findIndex((_, p) => insidePart(p, xs[0], zs[0]) && insidePart(p, xs[1], zs[1]) && insidePart(p, xs[2], zs[2]));
    if (whole >= 0) {
      piece.indices.push(piece.source(i0), piece.source(i1), piece.source(i2));
      continue;
    }
    for (const planes of PLANES) {
      let poly = [
        [1, 0, 0, xs[0], zs[0]],
        [0, 1, 0, xs[1], zs[1]],
        [0, 0, 1, xs[2], zs[2]],
      ];
      for (const [a, b, c] of planes) {
        poly = clipPoly(poly, a, b, c);
        if (poly.length < 3) break;
      }
      if (poly.length < 3) continue;
      const verts = poly.map((p) =>
        p[0] > 1 - 1e-9 ? piece.source(i0) : p[1] > 1 - 1e-9 ? piece.source(i1) : p[2] > 1 - 1e-9 ? piece.source(i2) : piece.push([[i0, p[0]], [i1, p[1]], [i2, p[2]]]),
      );
      for (let k = 1; k + 1 < verts.length; k++) piece.indices.push(verts[0], verts[k], verts[k + 1]);
    }
  }
}

/** Buildings and trees: whole connected pieces whose middle lies inside the district. */
function keepComponents(piece: Piece, idx: Uint32Array, pos: Float32Array, wx: Float64Array, wz: Float64Array): void {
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
  const weld = new Map<string, number>();
  for (let i = 0; i < n; i++) {
    const key = `${Math.round(pos[i * 3] * 100)},${Math.round(pos[i * 3 + 1] * 100)},${Math.round(pos[i * 3 + 2] * 100)}`;
    const j = weld.get(key);
    if (j === undefined) weld.set(key, i);
    else union(i, j);
  }
  for (let t = 0; t < idx.length; t += 3) {
    union(idx[t], idx[t + 1]);
    union(idx[t], idx[t + 2]);
  }
  // Area-weighted middle of each piece.
  const sums = new Map<number, [number, number, number]>();
  for (let t = 0; t < idx.length; t += 3) {
    const [a, b, c] = [idx[t], idx[t + 1], idx[t + 2]];
    const ux = pos[b * 3] - pos[a * 3];
    const uy = pos[b * 3 + 1] - pos[a * 3 + 1];
    const uz = pos[b * 3 + 2] - pos[a * 3 + 2];
    const vx = pos[c * 3] - pos[a * 3];
    const vy = pos[c * 3 + 1] - pos[a * 3 + 1];
    const vz = pos[c * 3 + 2] - pos[a * 3 + 2];
    const area = Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) / 2 + 1e-6;
    const r = find(a);
    const s = sums.get(r) ?? [0, 0, 0];
    s[0] += area;
    s[1] += ((wx[a] + wx[b] + wx[c]) / 3) * area;
    s[2] += ((wz[a] + wz[b] + wz[c]) / 3) * area;
    sums.set(r, s);
  }
  const keep = new Set<number>();
  for (const [r, [area, sx, sz]] of sums) if (insideRegion(sx / area, sz / area)) keep.add(r);
  for (let t = 0; t < idx.length; t += 3) {
    if (!keep.has(find(idx[t]))) continue;
    piece.indices.push(piece.source(idx[t]), piece.source(idx[t + 1]), piece.source(idx[t + 2]));
  }
}

const smoothstep = (a: number, b: number, x: number) => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

// ---------------------------------------------------------------------------
// The height of their walkable ground, relative to their road level

const CELL = 1; // meters
const GRID = {
  x0: Math.floor(BOX.x0) - 2,
  z0: Math.floor(BOX.z0) - 2,
  w: Math.ceil((BOX.x1 - BOX.x0) / CELL) + 4,
  h: Math.ceil((BOX.z1 - BOX.z0) / CELL) + 4,
};
const relief = new Float32Array(GRID.w * GRID.h).fill(-Infinity);

function rasterize(p: Piece): void {
  const P = p.positions;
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
    // Only surfaces facing up enough to stand on.
    const ux = bx - ax;
    const uy = P[b + 1] - P[a + 1];
    const uz = bz - az;
    const vx = cx - ax;
    const vy = P[c + 1] - P[a + 1];
    const vz = cz - az;
    const ny = Math.abs(uz * vx - ux * vz) / (Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) || 1);
    if (ny < 0.7) continue;
    const i0 = Math.max(0, Math.floor((Math.min(ax, bx, cx) - GRID.x0) / CELL));
    const i1 = Math.min(GRID.w - 1, Math.ceil((Math.max(ax, bx, cx) - GRID.x0) / CELL));
    const j0 = Math.max(0, Math.floor((Math.min(az, bz, cz) - GRID.z0) / CELL));
    const j1 = Math.min(GRID.h - 1, Math.ceil((Math.max(az, bz, cz) - GRID.z0) / CELL));
    for (let j = j0; j <= j1; j++) {
      const z = GRID.z0 + j * CELL;
      for (let i = i0; i <= i1; i++) {
        const x = GRID.x0 + i * CELL;
        const wa = ((bz - cz) * (x - cx) + (cx - bx) * (z - cz)) / det;
        const wb = ((cz - az) * (x - cx) + (ax - cx) * (z - cz)) / det;
        const wc = 1 - wa - wb;
        if (wa < -1e-6 || wb < -1e-6 || wc < -1e-6) continue;
        const y = wa * P[a + 1] + wb * P[b + 1] + wc * P[c + 1] - T.y0;
        const k = j * GRID.w + i;
        if (y > relief[k]) relief[k] = y;
      }
    }
  }
}

/** Cells (by their middle) under any of their ground; the rest gets filler (courtyards, under dropped race buildings). */
const covered = new Uint8Array(GRID.w * GRID.h);

function cover(p: Piece): void {
  const P = p.positions;
  for (let t = 0; t < p.indices.length; t += 3) {
    const [a, b, c] = [p.indices[t] * 3, p.indices[t + 1] * 3, p.indices[t + 2] * 3];
    const [ax, az, bx, bz, cx, cz] = [P[a], P[a + 2], P[b], P[b + 2], P[c], P[c + 2]];
    const det = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz);
    if (Math.abs(det) < 1e-6) continue;
    const i0 = Math.max(0, Math.floor((Math.min(ax, bx, cx) - GRID.x0) / CELL - 0.5));
    const i1 = Math.min(GRID.w - 1, Math.ceil((Math.max(ax, bx, cx) - GRID.x0) / CELL));
    const j0 = Math.max(0, Math.floor((Math.min(az, bz, cz) - GRID.z0) / CELL - 0.5));
    const j1 = Math.min(GRID.h - 1, Math.ceil((Math.max(az, bz, cz) - GRID.z0) / CELL));
    for (let j = j0; j <= j1; j++) {
      const z = GRID.z0 + (j + 0.5) * CELL;
      for (let i = i0; i <= i1; i++) {
        const x = GRID.x0 + (i + 0.5) * CELL;
        const wa = ((bz - cz) * (x - cx) + (cx - bx) * (z - cz)) / det;
        const wb = ((cz - az) * (x - cx) + (ax - cx) * (z - cz)) / det;
        if (wa >= -1e-6 && wb >= -1e-6 && 1 - wa - wb >= -1e-6) covered[j * GRID.w + i] = 1;
      }
    }
  }
}

/**
 * Flat filler a few centimeters under their ground wherever it has none (it
 * stood on the level's terrain, which isn't kept): runs of grid cells, grown by
 * a cell so they tuck under the neighbouring surfaces, cut to the district.
 */
function filler(): { positions: number[]; indices: number[] } {
  const grow = new Uint8Array(GRID.w * GRID.h);
  for (let j = 0; j < GRID.h; j++) {
    for (let i = 0; i < GRID.w; i++) {
      if (covered[j * GRID.w + i]) continue;
      for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
        const ii = i + di;
        const jj = j + dj;
        if (ii >= 0 && jj >= 0 && ii < GRID.w && jj < GRID.h) grow[jj * GRID.w + ii] = 1;
      }
    }
  }
  const positions: number[] = [];
  const indices: number[] = [];
  const y = T.y0 - 0.05;
  const MAX_RUN = 6; // cells: short quads follow the terrain closely once laid onto it
  for (let j = 0; j < GRID.h; j++) {
    for (let i = 0; i < GRID.w; ) {
      if (!grow[j * GRID.w + i]) {
        i++;
        continue;
      }
      let e = i;
      while (e + 1 < GRID.w && grow[j * GRID.w + e + 1] && e + 1 - i < MAX_RUN) e++;
      const [x0, x1] = [GRID.x0 + i * CELL, GRID.x0 + (e + 1) * CELL];
      const [z0, z1] = [GRID.z0 + j * CELL, GRID.z0 + (j + 1) * CELL];
      for (const planes of PLANES) {
        let poly = [
          [0, 0, 0, x0, z0],
          [0, 0, 0, x0, z1],
          [0, 0, 0, x1, z1],
          [0, 0, 0, x1, z0],
        ];
        for (const [a, b, c] of planes) {
          poly = clipPoly(poly, a, b, c);
          if (poly.length < 3) break;
        }
        if (poly.length < 3) continue;
        const base = positions.length / 3;
        for (const p of poly) positions.push(p[3], y, p[4]);
        // Counterclockwise seen from above (x east, z south): faces up.
        for (let k = 1; k + 1 < poly.length; k++) indices.push(base, base + k, base + k + 1);
      }
      i = e + 1;
    }
  }
  return { positions, indices };
}

// ---------------------------------------------------------------------------
// Textures: re-encoded as WebP, smaller where they don't need to be sharp

const MAX_SIZE: Record<Kind, number> = LOW
  ? { ground: 512, decal: 512, building: 256, tree: 256, gh: 512 }
  : { ground: 1024, decal: 1024, building: 512, tree: 512, gh: 1024 };

interface Made {
  texture: Texture;
  w: number;
  h: number;
  /** The alpha channel carries no cutout (their roads keep other data there): drawn opaque. */
  opaque: boolean;
}

/** The surface the filler copies: plain concrete. */
const FILL_LIKE = 'BAK_CONCRETE_A';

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

async function makeTexture(doc: Document, png: Buffer, kind: Kind, name: string, cutoff: number | null, cache: Map<string, Made>): Promise<Made> {
  const key = `${createHash('sha1').update(png).digest('hex')}:${MAX_SIZE[kind]}:${cutoff}`;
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
  const k = Math.min(1, MAX_SIZE[kind] / Math.max(w0, h0));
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
  const textures = new Map<string, Made>();
  let fillLike: { material: Material; perMeter: number } | null = null;
  const stats: Record<string, { tris: number; verts: number; texels: number }> = {};
  const dropped = new Map<string, number>();
  let texels = 0;

  for (const file of ['baku', 'buildings']) {
    const glb = new Glb(join(SRC, `${file}.glb`));
    const { json } = glb;
    for (const mesh of json.meshes) {
      for (const prim of mesh.primitives) {
        const mat = json.materials[prim.material ?? 0];
        const name = (mat.name ?? mesh.name ?? 'mesh').replace(/-material$/, '');
        const tris = json.accessors[prim.indices].count / 3;
        const kind = classify(file, name);
        if (!kind) {
          dropped.set(name, tris);
          continue;
        }
        // Quick reject from the accessor bounds.
        const acc = json.accessors[prim.attributes.POSITION];
        if (acc.min && acc.max) {
          const cx = [acc.min[0], acc.max[0]];
          const cz = [acc.min[2], acc.max[2]];
          const wxs = cx.flatMap((x) => cz.map((z) => toWorldX(x, z)));
          const wzs = cx.flatMap((x) => cz.map((z) => toWorldZ(x, z)));
          if (Math.max(...wxs) < BOX.x0 || Math.min(...wxs) > BOX.x1 || Math.max(...wzs) < BOX.z0 || Math.min(...wzs) > BOX.z1) continue;
        }
        const pos = glb.accessor(prim.attributes.POSITION) as Float32Array;
        const nrm = prim.attributes.NORMAL !== undefined ? (glb.accessor(prim.attributes.NORMAL) as Float32Array) : null;
        const uv = prim.attributes.TEXCOORD_0 !== undefined ? (glb.accessor(prim.attributes.TEXCOORD_0) as Float32Array) : null;
        const idx = glb.accessor(prim.indices) as Uint32Array;
        const n = pos.length / 3;
        const wx = new Float64Array(n);
        const wz = new Float64Array(n);
        for (let i = 0; i < n; i++) {
          wx[i] = toWorldX(pos[i * 3], pos[i * 3 + 2]);
          wz[i] = toWorldZ(pos[i * 3], pos[i * 3 + 2]);
        }
        const piece = new Piece(pos, nrm, uv);
        if (kind === 'ground' || kind === 'decal') clipGround(piece, idx, wx, wz);
        else keepComponents(piece, idx, pos, wx, wz);
        if (!piece.indices.length) continue;

        if (kind === 'ground' || kind === 'decal') {
          // Ease the ground's relief down to the road level near the edge, so it meets ours flush.
          for (let v = 0; v < piece.positions.length; v += 3) {
            const f = smoothstep(0, DAB_EDGE_FADE, dabEdgeDistance(piece.positions[v], piece.positions[v + 2]));
            piece.positions[v + 1] = T.y0 + (piece.positions[v + 1] - T.y0) * f;
          }
          if (kind === 'ground' && WALKABLE.test(name)) rasterize(piece);
          if (kind === 'ground') cover(piece);
        }

        // Material and texture.
        const pbr = mat.pbrMetallicRoughness ?? {};
        const material: Material = doc
          .createMaterial(name)
          .setDoubleSided(mat.doubleSided ?? false)
          .setRoughnessFactor(kind === 'ground' ? 0.95 : 0.85)
          .setMetallicFactor(0)
          .setExtras({ kind });
        if (pbr.baseColorFactor) material.setBaseColorFactor(pbr.baseColorFactor as [number, number, number, number]);
        const cutout = mat.alphaMode === 'MASK' || mat.alphaMode === 'BLEND' ? (mat.alphaCutoff ?? 0.5) : null;
        let tex = 0;
        let opaque = cutout === null;
        if (pbr.baseColorTexture) {
          const image = json.images[json.textures[pbr.baseColorTexture.index].source];
          const made = await makeTexture(doc, glb.view(image.bufferView), kind, name, cutout, textures);
          material.setBaseColorTexture(made.texture);
          tex = made.w * made.h;
          opaque = made.opaque;
          if (name === FILL_LIKE) fillLike = { material, perMeter: uvPerMeter(piece) };
        }
        // Cutouts, not blending (which sorts badly and skips the depth buffer).
        if (!opaque) material.setAlphaMode('MASK').setAlphaCutoff(cutout ?? 0.5);

        const prim2 = doc
          .createPrimitive()
          .setMaterial(material)
          .setAttribute('POSITION', doc.createAccessor().setType('VEC3').setArray(new Float32Array(piece.positions)).setBuffer(buffer))
          .setAttribute('NORMAL', doc.createAccessor().setType('VEC3').setArray(new Float32Array(piece.normals)).setBuffer(buffer))
          .setAttribute('TEXCOORD_0', doc.createAccessor().setType('VEC2').setArray(new Float32Array(piece.uvs)).setBuffer(buffer))
          .setIndices(doc.createAccessor().setType('SCALAR').setArray(new Uint32Array(piece.indices)).setBuffer(buffer));
        const out = doc.createMesh(name).addPrimitive(prim2);
        groups[kind].addChild(doc.createNode(name).setMesh(out));
        stats[`${kind}:${name}`] = { tris: piece.indices.length / 3, verts: piece.positions.length / 3, texels: tex };
      }
    }
    glb.close();
  }

  // Their ground has gaps where the level's own terrain showed (courtyards, under the dropped race buildings).
  const fill = filler();
  if (fill.indices.length && fillLike) {
    const k = fillLike.perMeter;
    const material = fillLike.material.clone().setName('DAB_FILL');
    const n = fill.positions.length / 3;
    const normals = new Float32Array(n * 3);
    const uvs = new Float32Array(n * 2);
    for (let v = 0; v < n; v++) {
      normals[v * 3 + 1] = 1;
      uvs[v * 2] = fill.positions[v * 3] * k;
      uvs[v * 2 + 1] = fill.positions[v * 3 + 2] * k;
    }
    const prim = doc
      .createPrimitive()
      .setMaterial(material)
      .setAttribute('POSITION', doc.createAccessor().setType('VEC3').setArray(new Float32Array(fill.positions)).setBuffer(buffer))
      .setAttribute('NORMAL', doc.createAccessor().setType('VEC3').setArray(normals).setBuffer(buffer))
      .setAttribute('TEXCOORD_0', doc.createAccessor().setType('VEC2').setArray(uvs).setBuffer(buffer))
      .setIndices(doc.createAccessor().setType('SCALAR').setArray(new Uint32Array(fill.indices)).setBuffer(buffer));
    groups.ground.addChild(doc.createNode('DAB_FILL').setMesh(doc.createMesh('DAB_FILL').addPrimitive(prim)));
    stats['ground:DAB_FILL'] = { tris: fill.indices.length / 3, verts: n, texels: 0 };
  }

  // Count each texture once.
  for (const t of textures.values()) texels += t.w * t.h;

  await doc.transform(
    weld(),
    reorder({ encoder: MeshoptEncoder, target: 'size' }),
    // UVs repeat over hundreds of tiles on the roads: they stay floats.
    quantize({ pattern: /^(POSITION|NORMAL)$/, quantizePosition: 16, quantizeNormal: 8 }),
  );
  doc.createExtension(EXTMeshoptCompression).setRequired(true).setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.FILTER });
  doc.createExtension(KHRMeshQuantization).setRequired(true);
  doc.createExtension(EXTTextureWebP).setRequired(true);
  const io = new NodeIO()
    .registerExtensions([EXTMeshoptCompression, KHRMeshQuantization, EXTTextureWebP])
    .registerDependencies({ 'meshopt.encoder': MeshoptEncoder });
  const file = join(OUT, LOW ? 'district-low.glb' : 'district.glb');
  const bytes = await io.writeBinary(doc);
  writeFileSync(file, bytes);

  if (!LOW) {
    // The walkable ground's height above their road level, 5 cm steps around 128, as a gray PNG.
    const px = new Uint8Array(GRID.w * GRID.h);
    for (let k = 0; k < px.length; k++) px[k] = Number.isFinite(relief[k]) ? Math.max(0, Math.min(255, Math.round(relief[k] / 0.05) + 128)) : 128;
    await sharp(px, { raw: { width: GRID.w, height: GRID.h, channels: 1 } }).png({ compressionLevel: 9 }).toFile(join(OUT, 'relief.png'));
    writeFileSync(join(OUT, 'district.json'), `${JSON.stringify({ version: 1, relief: { x0: GRID.x0, z0: GRID.z0, cell: CELL, w: GRID.w, h: GRID.h, step: 0.05 } })}\n`);
  }

  const total = Object.values(stats).reduce((s, v) => ({ tris: s.tris + v.tris, verts: s.verts + v.verts }), { tris: 0, verts: 0 });
  const byKind: Record<string, number> = {};
  for (const [k, v] of Object.entries(stats)) byKind[k.split(':')[0]] = (byKind[k.split(':')[0]] ?? 0) + v.tris;
  console.log(`${file}: ${(bytes.byteLength / 1e6).toFixed(1)} MB, ${Object.keys(stats).length} meshes, ${total.tris} triangles, ${total.verts} vertices`);
  console.log('triangles by kind', byKind);
  console.log(`${textures.size} textures, ${(texels / 1e6).toFixed(1)} Mtexels (about ${((texels * 4 * 1.33) / 1e6).toFixed(0)} MB on the GPU with mipmaps)`);
  if (process.env.DAB_VERBOSE) {
    for (const [k, v] of Object.entries(stats).sort((a, b) => b[1].tris - a[1].tris)) console.log(k, v.tris, v.texels);
  }
}

await main();
