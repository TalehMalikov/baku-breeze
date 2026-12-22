import { DynamicDrawUsage, Matrix4, NormalBlending, type BufferGeometry, type InstancedMesh, type Material, type Mesh, type Object3D } from 'three';
import type { Terrain } from './terrain';

/**
 * Everything solid at a car's height, as a fine grid of occupied cells: what a
 * car (or a bike) must not drive through beyond the buildings' walls, which the
 * collision world (collision.ts) already has, and the posts, trunks and street
 * furniture registered where they stand (posts.ts). It is filled by scanning the
 * city's static meshes (the landmarks, fountains, railings, the district's
 * buildings and walls, the New Year fair): every steep face with a part between
 * BAND[0] and BAND[1] above the ground marks the cells it stands in. So the
 * Maiden Tower, a bollard, a market stall's wall and the Boulevard's balustrade
 * all block, while kerbs, paving and lawns don't, nor do hedges, shrubs, flower
 * beds and grass.
 *
 * Cells are SOLID_CELL meters, kept as bits in TILE x TILE tiles (only where
 * something stands). Queries read the cells round a car: a few hundred bits.
 */
export const SOLID_CELL = 0.4;
/** Meters above the ground that count: a car's body from just over a kerb to its roof. */
const BAND: readonly [number, number] = [0.3, 1.45];
/** Faces whose normal is closer to vertical than this (|n.y|) are floors and roofs: they don't block. */
const STEEP = 0.8;
/** Meters between samples on a face (under half a cell, so a thin post can't slip between them). */
const STEP = 0.17;
const TILE = 64;
const WORDS = (TILE * TILE) / 32;

const tileKey = (tx: number, tz: number) => (tx + 32768) * 65536 + (tz + 32768);
const IDENTITY = new Matrix4().elements;

/** Development: milliseconds spent on each mesh scanned. */
export const SCAN_STATS: [string, number][] = [];

/** Seasonal things (the New Year fair) go in their own layer, counted only while they're shown. */
export type SolidLayer = 'base' | 'season';

export class SolidGrid {
  private readonly base = new Map<number, Uint32Array>();
  private readonly season = new Map<number, Uint32Array>();
  /** Whether the seasonal layer stands (the New Year decorations are up). */
  seasonOn = false;
  /** Cells marked so far (for the record). */
  marked = 0;

  private tile(map: Map<number, Uint32Array>, tx: number, tz: number): Uint32Array {
    const k = tileKey(tx, tz);
    let t = map.get(k);
    if (!t) map.set(k, (t = new Uint32Array(WORDS)));
    return t;
  }

  /** Marks the cell (ix, iz) solid. */
  setCell(ix: number, iz: number, layer: SolidLayer = 'base'): void {
    const tx = Math.floor(ix / TILE);
    const tz = Math.floor(iz / TILE);
    const t = this.tile(layer === 'base' ? this.base : this.season, tx, tz);
    const bit = (iz - tz * TILE) * TILE + (ix - tx * TILE);
    const w = bit >> 5;
    const m = 1 << (bit & 31);
    if (!(t[w] & m)) {
      t[w] |= m;
      this.marked++;
    }
  }

  /** Marks the cell containing the point (x, z). */
  set(x: number, z: number, layer: SolidLayer = 'base'): void {
    this.setCell(Math.floor(x / SOLID_CELL), Math.floor(z / SOLID_CELL), layer);
  }

  /** Whether cell (ix, iz) is solid. */
  solidCell(ix: number, iz: number): boolean {
    const tx = Math.floor(ix / TILE);
    const tz = Math.floor(iz / TILE);
    const bit = (iz - tz * TILE) * TILE + (ix - tx * TILE);
    const k = tileKey(tx, tz);
    const a = this.base.get(k);
    if (a && a[bit >> 5] & (1 << (bit & 31))) return true;
    if (!this.seasonOn) return false;
    const b = this.season.get(k);
    return !!b && (b[bit >> 5] & (1 << (bit & 31))) !== 0;
  }

  /** Whether the point (x, z) is in a solid cell. */
  solidAt(x: number, z: number): boolean {
    return this.solidCell(Math.floor(x / SOLID_CELL), Math.floor(z / SOLID_CELL));
  }

  /** Calls fn with the middle of every solid cell in the box (no allocation). */
  forEach(minX: number, minZ: number, maxX: number, maxZ: number, fn: (x: number, z: number) => void): void {
    const ix0 = Math.floor(minX / SOLID_CELL);
    const ix1 = Math.floor(maxX / SOLID_CELL);
    const iz0 = Math.floor(minZ / SOLID_CELL);
    const iz1 = Math.floor(maxZ / SOLID_CELL);
    for (let iz = iz0; iz <= iz1; iz++) {
      for (let ix = ix0; ix <= ix1; ix++) {
        if (this.solidCell(ix, iz)) fn((ix + 0.5) * SOLID_CELL, (iz + 0.5) * SOLID_CELL);
      }
    }
  }
}

/** Whether a material draws something solid (not a glow, a light beam, spray or a reflection). */
function solidMaterial(m: Material | Material[]): boolean {
  const list = Array.isArray(m) ? m : [m];
  return list.some((x) => !(x.transparent && (!x.depthWrite || x.blending !== NormalBlending)) && x.visible !== false);
}

/** Hedges, shrubs, flower beds and grass, by name: a car or a walker goes through them (see also `leafy`). */
const PLANTS = /hedge|shrub|grass|planting|carnation|flower|-leaves$/i;
/** Drawn only near the camera, so registered where they stand instead (posts.ts); and the clipped thujas. */
const POSTED = /^(traffic-light-poles|traffic-light-heads|pedestrian-lights|road-sign-poles|road-signs|bus-shelters|bus-shelter-glass|bus-stop-poles|street-lamps|bench|benchModern|barrel|ringBin|planter|planterRed|thuja)$/;
/** Names of meshes that look solid but aren't there to bump into (water, light, cloth, things that move). */
const NOT_SOLID = /water|jet|spray|glow|beam|cone|flood|led|light-|lights|strings|shadow|cloth|state-flag|snow|wake|halo|ray|funicular-cars|night|fog|mist|haze/i;

/**
 * Fills the grid from static meshes under each root, a few milliseconds at a time
 * (`budget` per frame), nearest to `near` first. Meshes `skip` rejects (and
 * everything under them) are left out, as are moving instanced meshes.
 */
export async function scanSolids(
  grid: SolidGrid,
  roots: readonly { root: Object3D; layer: SolidLayer }[],
  terrain: Terrain,
  skip: (o: Object3D) => boolean,
  near: { x: number; z: number },
  budget: () => number,
): Promise<void> {
  const jobs: { mesh: Mesh; layer: SolidLayer; d: number }[] = [];
  for (const { root, layer } of roots) {
    root.updateMatrixWorld(true);
    const visit = (o: Object3D) => {
      if (skip(o)) return;
      const mesh = o as Mesh;
      if ((mesh.isMesh || (o as InstancedMesh).isInstancedMesh) && !(o as { isPoints?: boolean }).isPoints && mesh.geometry?.getAttribute('position')) {
        const inst = (o as InstancedMesh).isInstancedMesh ? (o as InstancedMesh) : null;
        const moving = inst && inst.instanceMatrix.usage === DynamicDrawUsage;
        if (!moving && solidMaterial(mesh.material) && !NOT_SOLID.test(o.name) && !PLANTS.test(o.name) && !POSTED.test(o.name)) {
          const g = mesh.geometry;
          if (!g.boundingSphere) g.computeBoundingSphere();
          const s = g.boundingSphere!;
          const e = mesh.matrixWorld.elements;
          const cx = e[0] * s.center.x + e[4] * s.center.y + e[8] * s.center.z + e[12];
          const cz = e[2] * s.center.x + e[6] * s.center.y + e[10] * s.center.z + e[14];
          // Instanced props spread over a chunk: by the chunk's middle (their sphere is the prop's).
          jobs.push({ mesh, layer, d: Math.hypot(cx - near.x, cz - near.z) });
        }
      }
      for (const c of o.children) visit(c);
    };
    visit(root);
  }
  jobs.sort((a, b) => a.d - b.d);
  const scanner = new Scanner(grid, terrain);
  let start = performance.now();
  for (const job of jobs) {
    const steps = scanner.mesh(job.mesh, job.layer);
    let spent = 0;
    let from = performance.now();
    while (!steps.next().done) {
      if (performance.now() - start > budget()) {
        spent += performance.now() - from;
        await new Promise((r) => requestAnimationFrame(() => r(undefined)));
        start = from = performance.now();
      }
    }
    spent += performance.now() - from;
    if (import.meta.env.DEV) SCAN_STATS.push([job.mesh.name || job.mesh.parent?.name || '?', Math.round(spent * 10) / 10]);
  }
}

/**
 * Which vertices of a mesh of many things are leaves or blooms: the props' material marks them
 * with a negative `lit`, and Victory Park's stone tints its box hedges green. Null if none are.
 */
function leafy(g: BufferGeometry): ((i: number) => boolean) | null {
  const lit = g.getAttribute('lit');
  if (lit) return (i) => lit.getX(i) < -0.5;
  const tag = g.getAttribute('tag');
  if (tag && tag.itemSize === 4) return (i) => tag.getW(i) > 1.5 && tag.getY(i) > 1.8 * tag.getX(i) && tag.getY(i) > 1.8 * tag.getZ(i);
  return null;
}

/** A prop's solid columns in its own space: x, z, lowest and highest y of its steep faces there. */
type Profile = Float32Array;
/** Props bigger than this (bounding radius, m) are scanned face by face even when instanced. */
const PROFILE_MAX = 6;
/** The span of a prop's own height that may reach the band (its origin is at its foot). */
const PROFILE_Y: readonly [number, number] = [-0.6, 3.5];
const COLUMN = 0.1;

/** Rasterizes meshes into the grid; `mesh()` yields now and then so it can be spread over frames. */
class Scanner {
  private readonly m = new Matrix4();
  private readonly im = new Matrix4();
  // The face being sampled, clipped to the band: up to 5 corners (x, y, z).
  private readonly poly = new Float64Array(24);
  private readonly tmp = new Float64Array(24);
  private layer: SolidLayer = 'base';
  private readonly profiles = new Map<BufferGeometry, Profile | null>();
  /** While profiling a prop: its columns by key, and whether samples go there instead of the grid. */
  private columns: Map<number, number[]> | null = null;

  constructor(
    private readonly grid: SolidGrid,
    private readonly terrain: Terrain,
  ) {}

  *mesh(mesh: Mesh, layer: SolidLayer): Generator<void> {
    this.layer = layer;
    const inst = (mesh as unknown as InstancedMesh).isInstancedMesh ? (mesh as unknown as InstancedMesh) : null;
    if (inst) yield* this.instances(inst);
    else yield* this.faces(mesh.geometry, mesh.matrixWorld.elements);
  }

  /** Copies of one prop: its columns, placed copy by copy (or face by face for big or tilted ones). */
  private *instances(inst: InstancedMesh): Generator<void> {
    const g = inst.geometry;
    if (!g.boundingSphere) g.computeBoundingSphere();
    let profile = this.profiles.get(g);
    if (profile === undefined) {
      profile = g.boundingSphere!.radius > PROFILE_MAX ? null : this.profile(g);
      this.profiles.set(g, profile);
    }
    const grid = this.grid;
    let work = 0;
    for (let c = 0; c < inst.count; c++) {
      inst.getMatrixAt(c, this.im);
      this.m.multiplyMatrices(inst.matrixWorld, this.im);
      const e = this.m.elements;
      // Hidden copies (scaled to nothing) don't count.
      if (e[0] * e[0] + e[1] * e[1] + e[2] * e[2] < 1e-10) continue;
      const upright = Math.abs(e[4]) + Math.abs(e[6]) < 0.05 * Math.abs(e[5]);
      if (!profile || !upright) {
        yield* this.faces(g, e);
        continue;
      }
      const ground = this.terrain.heightAt(e[12], e[14]);
      const lo = ground + BAND[0];
      const hi = ground + BAND[1];
      for (let k = 0; k < profile.length; k += 4) {
        const x = profile[k];
        const z = profile[k + 1];
        const y0 = e[1] * x + e[5] * profile[k + 2] + e[9] * z + e[13];
        const y1 = e[1] * x + e[5] * profile[k + 3] + e[9] * z + e[13];
        if (Math.max(y0, y1) < lo || Math.min(y0, y1) > hi) continue;
        grid.set(e[0] * x + e[8] * z + e[12], e[2] * x + e[10] * z + e[14], this.layer);
      }
      work += 4 + profile.length / 8;
      if (work > 4000) {
        work = 0;
        yield;
      }
    }
  }

  /** A prop's solid columns in its own space (its foot at y 0), from its steep faces. */
  private profile(g: BufferGeometry): Profile {
    const cols = new Map<number, number[]>();
    this.columns = cols;
    const steps = this.faces(g, IDENTITY);
    while (!steps.next().done);
    this.columns = null;
    const out = new Float32Array(cols.size * 4);
    let k = 0;
    for (const [key, [y0, y1]] of cols) {
      const ix = Math.floor(key / 65536) - 32768;
      const iz = (key % 65536) - 32768;
      out.set([(ix + 0.5) * COLUMN, (iz + 0.5) * COLUMN, y0, y1], k);
      k += 4;
    }
    return out;
  }

  /** Every face of a geometry placed by e (all its vertices placed once first). */
  private *faces(g: BufferGeometry, e: ArrayLike<number>): Generator<void> {
    const pos = g.getAttribute('position');
    const n = pos.count;
    const w = new Float32Array(n * 3);
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (let i = 0; i < n; i++) {
      const x = pos.getX(i);
      const y = pos.getY(i);
      const z = pos.getZ(i);
      const wx = e[0] * x + e[4] * y + e[8] * z + e[12];
      const wz = e[2] * x + e[6] * y + e[10] * z + e[14];
      w[i * 3] = wx;
      w[i * 3 + 1] = e[1] * x + e[5] * y + e[9] * z + e[13];
      w[i * 3 + 2] = wz;
      if (wx < minX) minX = wx;
      if (wx > maxX) maxX = wx;
      if (wz < minZ) minZ = wz;
      if (wz > maxZ) maxZ = wz;
    }
    // The ground's range under the whole mesh, sampled on a grid: faces wholly above or below the band over it are skipped at once.
    let lo = PROFILE_Y[0];
    let hi = PROFILE_Y[1];
    if (!this.columns) {
      let gmin = Infinity;
      let gmax = -Infinity;
      const nx = Math.min(Math.ceil((maxX - minX) / 20), 24);
      const nz = Math.min(Math.ceil((maxZ - minZ) / 20), 24);
      for (let i = 0; i <= nx; i++) {
        for (let j = 0; j <= nz; j++) {
          const h = this.terrain.heightAt(minX + ((maxX - minX) * i) / Math.max(nx, 1), minZ + ((maxZ - minZ) * j) / Math.max(nz, 1));
          if (h < gmin) gmin = h;
          if (h > gmax) gmax = h;
        }
      }
      lo = gmin + BAND[0] - 0.5;
      hi = gmax + BAND[1] + 0.5;
    }
    const index = g.index;
    const tris = index ? index.count / 3 : n / 3;
    const range = g.drawRange;
    const first = Math.max(0, Math.floor(range.start / 3));
    const last = Math.min(tris, Number.isFinite(range.count) ? first + Math.floor(range.count / 3) : tris);
    const idx = index ? index.array : null;
    const leaves = leafy(g);
    let work = 0;
    for (let t = first; t < last; t++) {
      const a = (idx ? idx[t * 3] : t * 3) * 3;
      const b = (idx ? idx[t * 3 + 1] : t * 3 + 1) * 3;
      const c = (idx ? idx[t * 3 + 2] : t * 3 + 2) * 3;
      const ay = w[a + 1];
      const by = w[b + 1];
      const cy = w[c + 1];
      work++;
      if (leaves?.(a / 3)) continue;
      if ((ay > hi && by > hi && cy > hi) || (ay < lo && by < lo && cy < lo)) continue;
      work += this.face(w[a], ay, w[a + 2], w[b], by, w[b + 2], w[c], cy, w[c + 2]);
      if (work > 6000) {
        work = 0;
        yield;
      }
    }
  }

  /** One face in world space (or a prop's own, while profiling): marks the cells its steep part within the band stands in. Returns rough work done. */
  private face(ax: number, ay: number, az: number, bx: number, by: number, bz: number, cx: number, cy: number, cz: number): number {
    // Steep faces only.
    const ux = bx - ax;
    const uy = by - ay;
    const uz = bz - az;
    const vx = cx - ax;
    const vy = cy - ay;
    const vz = cz - az;
    const nx = uy * vz - uz * vy;
    const ny = uz * vx - ux * vz;
    const nz = ux * vy - uy * vx;
    const nl = Math.sqrt(nx * nx + ny * ny + nz * nz);
    if (!(nl > 1e-9) || Math.abs(ny) > STEEP * nl) return 0;
    let lo: number;
    let hi: number;
    let ga = 0;
    let gb = 0;
    let gc = 0;
    if (this.columns) {
      [lo, hi] = PROFILE_Y;
    } else {
      // Within reach of the band over the ground under its corners?
      const t = this.terrain;
      ga = t.heightAt(ax, az);
      gb = t.heightAt(bx, bz);
      gc = t.heightAt(cx, cz);
      lo = Math.min(ga, gb, gc) + BAND[0];
      hi = Math.max(ga, gb, gc) + BAND[1];
    }
    if (Math.max(ay, by, cy) < lo || Math.min(ay, by, cy) > hi) return 1;
    // Clip to the slab lo..hi, then sample what's left.
    const p = this.poly;
    p[0] = ax; p[1] = ay; p[2] = az;
    p[3] = bx; p[4] = by; p[5] = bz;
    p[6] = cx; p[7] = cy; p[8] = cz;
    let n = this.clip(p, 3, lo, 1);
    if (n < 3) return 1;
    n = this.clip(p, n, hi, -1);
    if (n < 3) return 1;
    let work = 1;
    const ground = this.columns ? 0 : Math.max(ga, gb, gc) - Math.min(ga, gb, gc) < 0.15 ? (ga + gb + gc) / 3 : NaN;
    for (let k = 1; k + 1 < n; k++) work += this.sample(p[0], p[1], p[2], p[k * 3], p[k * 3 + 1], p[k * 3 + 2], p[k * 3 + 3], p[k * 3 + 4], p[k * 3 + 5], ground);
    return work;
  }

  /** Clips the polygon (n corners in p) to y >= level (side 1) or y <= level (side -1), in place; returns the new count. */
  private clip(p: Float64Array, n: number, level: number, side: number): number {
    const q = this.tmp;
    let m = 0;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const di = (p[i * 3 + 1] - level) * side;
      const dj = (p[j * 3 + 1] - level) * side;
      if (di >= 0 && m < 7) {
        q[m * 3] = p[i * 3];
        q[m * 3 + 1] = p[i * 3 + 1];
        q[m * 3 + 2] = p[i * 3 + 2];
        m++;
      }
      if (di >= 0 !== dj >= 0 && m < 7) {
        const f = di / (di - dj);
        q[m * 3] = p[i * 3] + (p[j * 3] - p[i * 3]) * f;
        q[m * 3 + 1] = p[i * 3 + 1] + (p[j * 3 + 1] - p[i * 3 + 1]) * f;
        q[m * 3 + 2] = p[i * 3 + 2] + (p[j * 3 + 2] - p[i * 3 + 2]) * f;
        m++;
      }
    }
    for (let i = 0; i < m * 3; i++) p[i] = q[i];
    return m;
  }

  /**
   * Samples a triangle in rows parallel to its longest edge, STEP meters apart each way, and marks the
   * cells of the samples within the band (`ground`: one height for all, or NaN to look it up).
   */
  private sample(ax: number, ay: number, az: number, bx: number, by: number, bz: number, cx: number, cy: number, cz: number, ground: number): number {
    // Make AB the longest edge.
    const ab = Math.hypot(bx - ax, by - ay, bz - az);
    const bc = Math.hypot(cx - bx, cy - by, cz - bz);
    const ca = Math.hypot(ax - cx, ay - cy, az - cz);
    if (bc > ab && bc >= ca) return this.sample(bx, by, bz, cx, cy, cz, ax, ay, az, ground);
    if (ca > ab && ca > bc) return this.sample(cx, cy, cz, ax, ay, az, bx, by, bz, ground);
    if (!(ab > 1e-6)) return 0;
    const ux = bx - ax;
    const uy = by - ay;
    const uz = bz - az;
    const vx = cx - ax;
    const vy = cy - ay;
    const vz = cz - az;
    const area2 = Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx);
    const rows = Math.min(Math.max(1, Math.ceil(area2 / ab / STEP)), 200);
    const grid = this.grid;
    const terrain = this.terrain;
    const cols = this.columns;
    let work = 0;
    for (let j = 0; j <= rows; j++) {
      const v = j / rows;
      // The row runs from A + v(C - A) to B + v(C - B).
      const px = ax + vx * v;
      const py = ay + vy * v;
      const pz = az + vz * v;
      const qx = bx + (cx - bx) * v;
      const qy = by + (cy - by) * v;
      const qz = bz + (cz - bz) * v;
      const n = Math.min(Math.max(1, Math.ceil(((1 - v) * ab) / STEP)), 2000);
      work += n;
      let lastX = NaN;
      let lastZ = NaN;
      for (let i = 0; i <= n; i++) {
        const u = i / n;
        const x = px + (qx - px) * u;
        const z = pz + (qz - pz) * u;
        const y = py + (qy - py) * u;
        if (cols) {
          // Profiling a prop: the column's height range.
          const key = (Math.floor(x / COLUMN) + 32768) * 65536 + (Math.floor(z / COLUMN) + 32768);
          const col = cols.get(key);
          if (!col) cols.set(key, [y, y]);
          else {
            if (y < col[0]) col[0] = y;
            if (y > col[1]) col[1] = y;
          }
          continue;
        }
        const ix = Math.floor(x / SOLID_CELL);
        const iz = Math.floor(z / SOLID_CELL);
        if (ix === lastX && iz === lastZ) continue;
        const h = y - (Number.isNaN(ground) ? terrain.heightAt(x, z) : ground);
        if (h < BAND[0] || h > BAND[1]) continue;
        grid.setCell(ix, iz, this.layer);
        lastX = ix;
        lastZ = iz;
      }
    }
    return work >> 3;
  }
}
