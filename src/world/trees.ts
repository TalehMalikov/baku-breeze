import {
  BufferGeometry,
  Color,
  CylinderGeometry,
  Float32BufferAttribute,
  Group,
  IcosahedronGeometry,
  InstancedBufferAttribute,
  InstancedMesh,
  Matrix4,
  MeshStandardMaterial,
  PerspectiveCamera,
  Quaternion,
  Vector3,
  type Camera,
} from 'three';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { TREE_BEDS, TREE_SPECIES, type PropsData, type TreeBed, type TreeSpecies } from '../data/propsData';
import { QUALITY } from '../render/quality';
import { propCleared } from './propClearings';
import type { Terrain } from './terrain';
import { bedGeometry, bedMaterial } from './treeBeds';
import { treeMaterials, treeUniforms } from './treeMaterials';
import { DECIDUOUS, FORMS, formWeights, treeModels, type TreeModel } from './treeModels';

/*
 * The city's 43,000 trees and bushes in three levels of detail:
 *
 * - near (to NEAR m): every branch and leaf cluster of the tree's form;
 * - mid (to MID m): its trunk and limbs under fewer, bigger cards over the
 *   same outline;
 * - far (to FAR m): one lumpy crown on a stub of trunk, fitted to the form.
 *
 * Trees are filed in CELL-sized cells. The near and mid trees are copied, cell
 * by cell, nearest first, into one instanced mesh per form and level (so a
 * whole street of plane trees is a couple of draw calls) whenever the camera
 * has moved or turned enough; cells out of view (and out of reach of their
 * shadows) are left out. The far crowns stay put in 250 m chunks and hide, in
 * their vertex shader, in the cells the near and mid trees are drawn in. Only
 * the near trees cast their own shadows; beyond them the far crowns cast the
 * shadows (a little shrunk), the mid trees' too.
 */
const CHUNK = 250;
const CELL = 40;
const NEAR = QUALITY.low ? 55 : 95;
const MID = QUALITY.low ? 240 : 380;
/** Flying higher than this above the ground, the mid range shrinks by MID_DROP m per meter climbed (seen from high up, the far crowns do). */
const MID_HIGH = QUALITY.low ? 100 : 150;
const MID_DROP = 0.8;
/** Beyond this, trees are lost in the haze and not drawn at all. */
const FAR = QUALITY.low ? 1700 : 2200;
/** Bushes are small: beyond this they aren't drawn either. */
const SHRUB_FAR = QUALITY.low ? 150 : 420;
/** Bushes are drawn in full this far (phones draw them in full all the way, with one draw call fewer). */
const SHRUB_NEAR = QUALITY.low ? SHRUB_FAR : Math.min(NEAR, SHRUB_FAR);
/** Tree beds (grates, curbs, planters) are drawn in chunks within this of the camera. */
const BEDS_NEAR = QUALITY.low ? 120 : 155;

/**
 * A tree to plant at a spot: the species, where (world meters), its size
 * relative to the species' usual (TREE_SIZE), the ground height if it isn't
 * the terrain's (a courtyard, a terrace), and what it stands in.
 */
export interface TreeSpot {
  species: TreeSpecies;
  x: number;
  z: number;
  scale?: number;
  y?: number;
  bed?: TreeBed;
  /** The bed's turn about +Y in radians (it lines up with the street). */
  bedTurn?: number;
}

/** How far each species' trees lean at most (as a share of their height): olives and locusts most, cypresses hardly. */
const LEAN: Record<TreeSpecies, number> = { broadleaf: 0.035, pine: 0.03, cypress: 0.012, olive: 0.07, mulberry: 0.045, acacia: 0.06, palm: 0, shrub: 0 };

function hash(x: number, z: number, k: number): number {
  const s = Math.sin(x * 12.9898 + z * 78.233 + k * 37.719) * 43758.5453;
  return s - Math.floor(s);
}

// ---------------------------------------------------------------------------
// Far crowns.

function colored(g: BufferGeometry, color: (p: Vector3) => Color): BufferGeometry {
  g.deleteAttribute('uv');
  const pos = g.getAttribute('position');
  const colors = new Float32Array(pos.count * 3);
  const p = new Vector3();
  for (let i = 0; i < pos.count; i++) {
    const c = color(p.fromBufferAttribute(pos, i));
    colors.set([c.r, c.g, c.b], i * 3);
  }
  g.setAttribute('color', new Float32BufferAttribute(colors, 3));
  return g;
}

function hash3(x: number, y: number, z: number): number {
  let h = Math.imul((Math.floor(x) * 73856093) ^ (Math.floor(y) * 19349663) ^ (Math.floor(z) * 83492791), 0x27d4eb2d);
  h ^= h >>> 15;
  return ((h >>> 0) % 10000) / 10000;
}

function noise3(x: number, y: number, z: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const iz = Math.floor(z);
  const s = (t: number) => t * t * (3 - 2 * t);
  const [u, v, w] = [s(x - ix), s(y - iy), s(z - iz)];
  const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
  const c = (dx: number, dy: number, dz: number) => hash3(ix + dx, iy + dy, iz + dz);
  return lerp(lerp(lerp(c(0, 0, 0), c(1, 0, 0), u), lerp(c(0, 1, 0), c(1, 1, 0), u), v), lerp(lerp(c(0, 0, 1), c(1, 0, 1), u), lerp(c(0, 1, 1), c(1, 1, 1), u), v), w);
}

const FAR_LEAF = new Color('#4f6b2a');

/**
 * The far crown: one lumpy blob over a stub of trunk spanning 0.5..1.5 in its own
 * units, scaled per tree to its form's crown. Normals lean out from the middle, so
 * light wraps round it; it darkens toward its underside and core.
 */
function farGeometry(): BufferGeometry {
  const bark = new Color('#5a4a3a');
  const trunk = new CylinderGeometry(0.021, 0.03, 1.1, 3, 1, true).translate(0, 0.25, 0);
  const g = new IcosahedronGeometry(1, 0);
  const pos = g.getAttribute('position');
  const nrm = g.getAttribute('normal');
  const p = new Vector3();
  const n = new Vector3();
  const center = new Vector3(0, 1, 0);
  for (let i = 0; i < pos.count; i++) {
    p.fromBufferAttribute(pos, i);
    const bump = 1 + 0.22 * (noise3(p.x * 1.8, p.y * 1.8, p.z * 1.8) - 0.5) * 2;
    p.multiplyScalar(0.5 * bump).add(center);
    pos.setXYZ(i, p.x, p.y, p.z);
    n.copy(p).sub(center).normalize().lerp(new Vector3().fromBufferAttribute(nrm, i), 0.35).normalize();
    nrm.setXYZ(i, n.x, n.y, n.z);
  }
  const merged = mergeGeometries([
    colored(trunk.toNonIndexed(), () => bark),
    colored(g, (q) => FAR_LEAF.clone().multiplyScalar(0.45 + 0.4 * Math.min(Math.max(q.y - 0.5, 0), 1) + 0.25 * Math.min(q.clone().sub(center).length() / 0.5, 1))),
  ]);
  if (!merged) throw new Error('Could not merge the far tree');
  return mergeVertices(merged);
}

/**
 * The far palm, in units of its form's fit (the heart's height up, the crown's reach across): a
 * thin trunk, the straw skirt (or pineapple) under the crown, and a flat head of fans hanging
 * at its rim.
 */
function farPalmGeometry(): BufferGeometry {
  // As few triangles as main's far palm (28): the trunk fades up into the straw of the skirt or boots under the head.
  const trunk = new CylinderGeometry(0.13, 0.15, 1.05, 4, 1, true).translate(0, 0.475, 0);
  const bark = new Color('#8a7f70');
  const straw = new Color('#6f5b3f');
  const head = new IcosahedronGeometry(1, 0);
  const leaf = new Color('#4d6331');
  const pos = head.getAttribute('position');
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i);
    const rim = Math.hypot(pos.getX(i), pos.getZ(i));
    // A flattened head whose rim droops: the old fans hang lower than the young ones stand.
    pos.setXYZ(i, pos.getX(i) * 0.95, 1.02 + (y > 0 ? y * 0.2 : y * 0.13) - rim * rim * 0.12, pos.getZ(i) * 0.95);
  }
  head.computeVertexNormals();
  const merged = mergeGeometries([
    colored(trunk.toNonIndexed(), (p) => (p.y > 0.5 ? straw.clone() : bark.clone().multiplyScalar(0.75))),
    colored(head, (p) => leaf.clone().multiplyScalar(0.62 + 0.38 * Math.min(Math.max((p.y - 0.85) / 0.35, 0), 1))),
  ]);
  if (!merged) throw new Error('Could not merge the far palm');
  return merged;
}

// ---------------------------------------------------------------------------
// The trees, filed by form and cell.

/** One form of one species: its trees' instance data in cell order, and its near and mid meshes. */
interface Form {
  model: TreeModel;
  shrub: boolean;
  matrices: Float32Array;
  colors: Float32Array;
  count: number;
  pools: [Pool, Pool] | null;
}

interface Pool {
  mesh: InstancedMesh;
  matrix: InstancedBufferAttribute;
  color: InstancedBufferAttribute;
  filled: number;
}

interface Cell {
  ix: number;
  iz: number;
  x: number;
  y: number;
  z: number;
  /** [form, first, count] triples. */
  runs: number[];
  /** Nearest-edge distance from the camera at the last fill. */
  d: number;
}

interface Chunk {
  cx: number;
  cz: number;
  far: InstancedMesh[];
  beds: InstancedMesh[];
}

let forms: Form[] = [];
let cells = new Map<number, Cell>();
let chunks: Chunk[] = [];
const cellKey = (ix: number, iz: number) => (ix + 32768) * 65536 + (iz + 32768);

let planted: { group: Group; terrain: Terrain; spots: TreeSpot[] } | null = null;
const waiting: TreeSpot[] = [];
const cleared: ((x: number, z: number) => boolean)[] = [];

/**
 * Keeps the processed props' trees out of where a landmark built before them
 * stands (its walls, paving or pools): those for which `test` is true aren't
 * planted. Trees it plants itself (plantTrees) still are.
 */
export function clearTrees(test: (x: number, z: number) => boolean): void {
  cleared.push(test);
}

/**
 * Plants extra trees (a landmark's garden, say) with the same models and
 * levels of detail as the city's. Before the city's trees are made, the spots
 * wait and go in with them; after, the trees are filed again.
 */
export function plantTrees(spots: readonly TreeSpot[]): void {
  if (!planted) {
    waiting.push(...spots);
    return;
  }
  planted.spots.push(...spots);
  for (const o of [...planted.group.children]) planted.group.remove(o);
  build(planted.spots, planted.group, planted.terrain);
  last.valid = false;
}

/** The processed props' trees as spots. */
function propsSpots(props: PropsData): TreeSpot[] {
  const s = 1 / props.precision;
  const t = props.trees;
  const beds = props.treeBeds ?? '';
  const spots: TreeSpot[] = [];
  for (let i = 0, k = 0; i < t.length; i += 4, k++) {
    // A landmark that plants its own trees (Fountain Square) clears the processed ones.
    if (propCleared(t[i] * s, t[i + 1] * s, 'trees')) continue;
    // One base-36 digit per tree: the bed times 9, plus its turn in 10 degree steps.
    const code = beds ? Number.parseInt(beds[k], 36) : 0;
    spots.push({
      species: TREE_SPECIES[t[i + 2]] ?? 'broadleaf',
      x: t[i] * s,
      z: t[i + 1] * s,
      scale: t[i + 3] / 100,
      bed: TREE_BEDS[Math.floor(code / 9)] ?? 'ground',
      bedTurn: ((code % 9) * 10 * Math.PI) / 180,
    });
  }
  return spots;
}

/** Instanced trees from the processed props, filed by form, cell and chunk. */
export function createTrees(props: PropsData, terrain: Terrain): Group {
  const group = new Group();
  group.name = 'trees';
  const spots = [...propsSpots(props).filter((t) => !cleared.some((test) => test(t.x, t.z))), ...waiting];
  waiting.length = 0;
  build(spots, group, terrain);
  planted = { group, terrain, spots };
  return group;
}

/** Keeps a coordinate a little off the cell borders, so the far crowns' shader puts each tree in the same cell as here. */
function offBorder(v: number): number {
  const b = Math.round(v / CELL) * CELL;
  return Math.abs(v - b) < 0.02 ? (v < b ? b - 0.02 : b + 0.02) : v;
}

function build(all: readonly TreeSpot[], group: Group, terrain: Terrain): void {
  const spots = all.map((t) => ({ ...t, x: offBorder(t.x), z: offBorder(t.z) }));
  const mats = treeMaterials();
  treeUniforms.treeCell.value = CELL;
  const models = treeModels(TREE_SPECIES);
  const farGeo = (built.far ??= farGeometry());
  const farPalmGeo = (built.farPalm ??= farPalmGeometry());
  const beds = (built.beds ??= new Map(TREE_BEDS.filter((b) => b !== 'ground').map((b) => [b, bedGeometry(b)])));
  const bedMat = (built.bedMat ??= bedMaterial());

  // Each spot's form: by its species' weights, park or street.
  const formList: { model: TreeModel; species: TreeSpecies; si: number; fi: number }[] = [];
  const formIndex: number[][] = TREE_SPECIES.map((sp, si) => models[si].map((model, fi) => (formList.push({ model, species: sp, si, fi }), formList.length - 1)));
  const weights = TREE_SPECIES.map((sp) => formWeights(sp));
  const pick = (t: TreeSpot): number => {
    const si = TREE_SPECIES.indexOf(t.species);
    const w = weights[si].map((v) => v[t.bed && t.bed !== 'ground' ? 1 : 0]);
    let u = hash(t.x, t.z, 3) * w.reduce((a, b) => a + b, 0);
    for (let k = 0; k < w.length; k++) if ((u -= w[k]) <= 0) return formIndex[si][k];
    return formIndex[si][w.length - 1];
  };

  // Each tree's instance: placed, turned, sized a little differently in each direction, leaning, tinted.
  const m = new Matrix4();
  const shear = new Matrix4();
  const q = new Quaternion();
  const up = new Vector3(0, 1, 0);
  const pos = new Vector3();
  const scale = new Vector3();
  type Tree = { spot: TreeSpot; form: number; cell: number; ix: number; iz: number; ground: number; m: number[]; c: [number, number, number]; s: [number, number, number] };
  const trees: Tree[] = spots.map((t) => {
    const form = pick(t);
    const sp = t.species;
    const sc = t.scale ?? 1;
    const r = hash(t.x, t.z, 0);
    const stretch = 0.9 + 0.2 * hash(t.x, t.z, 1);
    const sx = sc * (0.92 + 0.16 * hash(t.x, t.z, 2));
    const sz = sc * (0.92 + 0.16 * hash(t.x, t.z, 4));
    const ground = (t.y ?? terrain.heightAt(t.x, t.z)) - 0.15;
    q.setFromAxisAngle(up, r * Math.PI * 2);
    m.compose(pos.set(t.x, ground, t.z), q, scale.set(sx, sc * stretch, sz));
    const la = hash(t.x, t.z, 5) * Math.PI * 2;
    const lean = LEAN[sp] * hash(t.x, t.z, 6);
    const kx = Math.cos(la) * lean;
    const kz = Math.sin(la) * lean;
    shear.set(1, kx, 0, -kx * ground, 0, 1, 0, 0, 0, kz, 1, -kz * ground, 0, 0, 0, 1);
    m.premultiply(shear);
    // Each tree a slightly different green: some sun-bleached and yellower, some darker and bluer.
    const b = 0.9 + 0.2 * hash(t.x, t.z, 7);
    const y = hash(t.x, t.z, 8) - 0.5;
    const c: [number, number, number] = [b * (1 + 0.12 * y), b * (1 + 0.04 * y), b * (1 - 0.16 * y)];
    const ix = Math.floor(t.x / CELL);
    const iz = Math.floor(t.z / CELL);
    return { spot: t, form, cell: cellKey(ix, iz), ix, iz, ground, m: m.toArray(), c, s: [sx, sc * stretch, sz] };
  });

  // File them by form, then cell.
  forms = formList.map(({ model, species }) => ({ model, shrub: species === 'shrub', matrices: new Float32Array(0), colors: new Float32Array(0), count: 0, pools: null }));
  cells = new Map();
  const byForm = formList.map(() => [] as Tree[]);
  for (const t of trees) byForm[t.form].push(t);
  byForm.forEach((list, fi) => {
    list.sort((a, b) => a.cell - b.cell);
    const f = forms[fi];
    f.count = list.length;
    f.matrices = new Float32Array(list.length * 16);
    f.colors = new Float32Array(list.length * 3);
    let run: Cell | null = null;
    list.forEach((t, k) => {
      f.matrices.set(t.m, k * 16);
      f.colors.set(t.c, k * 3);
      let cell = cells.get(t.cell);
      if (!cell) {
        cell = { ix: t.ix, iz: t.iz, x: (t.ix + 0.5) * CELL, y: terrain.heightAt((t.ix + 0.5) * CELL, (t.iz + 0.5) * CELL), z: (t.iz + 0.5) * CELL, runs: [], d: 0 };
        cells.set(t.cell, cell);
      }
      if (run !== cell) {
        cell.runs.push(fi, k, 0);
        run = cell;
      }
      cell.runs[cell.runs.length - 1]++;
    });
  });

  // Pools: as many instances as the most of a form there can be within reach.
  const ixs = trees.map((t) => t.ix);
  const izs = trees.map((t) => t.iz);
  const x0 = Math.min(...ixs, 0);
  const z0 = Math.min(...izs, 0);
  const W = Math.max(...ixs, 0) - x0 + 1;
  const H = Math.max(...izs, 0) - z0 + 1;
  const most = (list: Tree[], reach: number): number => {
    if (!list.length) return 0;
    const k = Math.ceil(reach / CELL) + 1;
    const sum = new Int32Array((W + 1) * (H + 1));
    for (const t of list) sum[(t.iz - z0 + 1) * (W + 1) + (t.ix - x0 + 1)]++;
    for (let j = 1; j <= H; j++) for (let i = 1; i <= W; i++) sum[j * (W + 1) + i] += sum[(j - 1) * (W + 1) + i] + sum[j * (W + 1) + i - 1] - sum[(j - 1) * (W + 1) + i - 1];
    // Wherever the camera is (over a lawn without trees, say), not only where trees are.
    let best = 0;
    for (let cj = 0; cj < H; cj++) {
      for (let ci = 0; ci < W; ci++) {
        const i0 = Math.max(ci - k, 0);
        const j0 = Math.max(cj - k, 0);
        const i1 = Math.min(ci + k + 1, W);
        const j1 = Math.min(cj + k + 1, H);
        best = Math.max(best, sum[j1 * (W + 1) + i1] - sum[j0 * (W + 1) + i1] - sum[j1 * (W + 1) + i0] + sum[j0 * (W + 1) + i0]);
      }
    }
    return best;
  };
  byForm.forEach((list, fi) => {
    const f = forms[fi];
    if (!list.length) return;
    const shrub = f.shrub;
    // Wood and leaves in one mesh per form and level: one draw call each.
    const make = (geo: BufferGeometry, capacity: number, level: string): Pool => {
      const mesh = new InstancedMesh(geo, mats.trees, capacity);
      const matrix = mesh.instanceMatrix;
      const color = new InstancedBufferAttribute(new Float32Array(capacity * 3), 3);
      matrix.setUsage(35048); // DynamicDrawUsage
      color.setUsage(35048);
      mesh.instanceColor = color;
      mesh.count = 0;
      mesh.frustumCulled = false;
      mesh.receiveShadow = true;
      // Bushes are many and low: their shadows would cost more than they show. The mid trees'
      // shadows are cast by their far crowns (cheaper, and as good at that distance).
      mesh.castShadow = !shrub && level === 'near';
      mesh.customDepthMaterial = mats.treesDepth;
      mesh.name = `trees-${level}-${f.model.name}`;
      group.add(mesh);
      return { mesh, matrix, color, filled: 0 };
    };
    const reachNear = shrub ? SHRUB_NEAR : NEAR;
    const reachMid = shrub ? (SHRUB_NEAR < SHRUB_FAR ? SHRUB_FAR : 0) : MID;
    f.pools = [make(f.model.near, most(list, reachNear), 'near'), make(f.model.mid, reachMid ? Math.max(most(list, reachMid), 1) : 1, 'mid')];
  });

  // Far crowns and tree beds, by chunk.
  chunks = [];
  const farTint = formList.map(({ model, species }) => {
    const c = model.leaf;
    return new Color(c.r / FAR_LEAF.r, c.g / FAR_LEAF.g, c.b / FAR_LEAF.b).multiplyScalar(species === 'palm' ? 0.9 : 0.78);
  });
  const buckets = new Map<string, Tree[]>();
  for (const t of trees) {
    const key = `${Math.floor(t.spot.x / CHUNK)},${Math.floor(t.spot.z / CHUNK)}`;
    let b = buckets.get(key);
    if (!b) buckets.set(key, (b = []));
    b.push(t);
  }
  const color = new Color();
  for (const [key, list] of buckets) {
    const [gx, gz] = key.split(',').map(Number);
    const chunk: Chunk = { cx: (gx + 0.5) * CHUNK, cz: (gz + 0.5) * CHUNK, far: [], beds: [] };
    for (const palms of [false, true]) {
      const these = list.filter((t) => (formList[t.form].species === 'palm') === palms && formList[t.form].species !== 'shrub');
      if (!these.length) continue;
      const mesh = new InstancedMesh(palms ? farPalmGeo : farGeo, mats.far, these.length);
      these.forEach((t, j) => {
        const [bottom, height, radius] = formList[t.form].model.fit;
        const [sx, sy, sz] = t.s;
        if (palms) m.fromArray(t.m).multiply(shear.makeScale(radius, bottom, radius));
        else {
          // The far crown spans 0.5..1.5 in its own units: fit it to the form's crown.
          const h = height * sy;
          q.setFromAxisAngle(up, hash(t.spot.x, t.spot.z, 0) * Math.PI * 2);
          m.compose(pos.set(t.spot.x, t.ground + bottom * sy - 0.5 * h, t.spot.z), q, scale.set(radius * 2 * sx, h, radius * 2 * sz));
        }
        mesh.setMatrixAt(j, m);
        color.setRGB(...t.c).multiply(farTint[t.form]);
        // A deciduous tree's far crown is marked 2 up on its blue, to stand bare in winter (treeMaterials.ts).
        if (DECIDUOUS.has(formList[t.form].species)) color.b += 2;
        mesh.setColorAt(j, color);
      });
      // The shader finds each crown's cell from where it stands.
      mesh.computeBoundingSphere();
      mesh.receiveShadow = true;
      mesh.castShadow = true;
      mesh.customDepthMaterial = palms ? mats.farPalmDepth : mats.farDepth;
      mesh.name = `${palms ? 'palms' : 'trees'}-far-${key}`;
      group.add(mesh);
      chunk.far.push(mesh);
    }
    // What the street trees stand in.
    for (const [bed, geometry] of beds) {
      const inBed = list.filter((t) => t.spot.bed === bed);
      if (!inBed.length) continue;
      const mesh = new InstancedMesh(geometry, bedMat, inBed.length);
      inBed.forEach((t, j) => {
        q.setFromAxisAngle(up, t.spot.bedTurn ?? 0);
        m.compose(pos.set(t.spot.x, t.spot.y ?? terrain.heightAt(t.spot.x, t.spot.z), t.spot.z), q, scale.set(1, 1, 1));
        mesh.setMatrixAt(j, m);
      });
      mesh.computeBoundingSphere();
      mesh.receiveShadow = true;
      mesh.name = `tree-beds-${key}-${bed}`;
      group.add(mesh);
      chunk.beds.push(mesh);
    }
    chunks.push(chunk);
  }
}

/** Geometries made once (the trees can be filed again in development). */
const built: { far?: BufferGeometry; farPalm?: BufferGeometry; beds?: Map<TreeBed, BufferGeometry>; bedMat?: MeshStandardMaterial } = {};

// ---------------------------------------------------------------------------
// Levels of detail.

/** Where the near and mid trees were last chosen from. */
const last = { valid: false, x: 0, y: 0, z: 0, above: 0, dir: new Vector3() };
const look = new Vector3();
const toCell = new Vector3();
let order: Cell[] = [];

/** Refill when the camera has moved this far (m) or turned this much (cosine). */
const MOVE = 6;
const TURN = Math.cos((7 * Math.PI) / 180);
/** Cells within this of the camera are always drawn (their shadows fall round you). */
const AROUND = 45;
/** Meters added round each cell when deciding whether it's in view: crowns spill out of their cells, and shadows reach farther. */
const SPILL = CELL * 0.75 + 12 + 25;

/** Shows detailed trees near the camera, simpler ones beyond, far crowns farther, and none in the far haze. */
export function updateTrees(camera: Camera, altitude: number): void {
  const p = camera.position;
  // Rounded to the shader's precision, so the far crowns' cutout agrees with the pools exactly.
  const x = Math.fround(p.x);
  const z = Math.fround(p.z);
  const above = Math.fround(Math.max(altitude - 10, 0)); // flying high drops detail too
  camera.getWorldDirection(look);
  const moved = !last.valid || Math.hypot(x - last.x, p.y - last.y, z - last.z) > MOVE || look.dot(last.dir) < TURN || Math.abs(above - last.above) > 4;
  if (moved) fill(camera, x, z, above);

  for (const c of chunks) {
    const dx = Math.max(Math.abs(x - c.cx) - CHUNK / 2, 0);
    const dz = Math.max(Math.abs(z - c.cz) - CHUNK / 2, 0);
    const d = Math.hypot(dx, dz, above);
    // Wholly inside the near range, a chunk's far crowns are all cut out, shadows too: don't draw it at all.
    const farthest = Math.hypot(Math.abs(last.x - c.cx) + CHUNK / 2, Math.abs(last.z - c.cz) + CHUNK / 2, last.above);
    const far = d < FAR && farthest >= NEAR;
    for (const mesh of c.far) mesh.visible = far;
    for (const mesh of c.beds) mesh.visible = d < BEDS_NEAR;
  }
}

function fill(camera: Camera, x: number, z: number, above: number): void {
  last.valid = true;
  last.x = x;
  last.y = camera.position.y;
  last.z = z;
  last.above = above;
  last.dir.copy(look);
  const mid = Math.fround(Math.max(MID - Math.max(above - MID_HIGH, 0) * MID_DROP, NEAR));
  treeUniforms.treeLod.value.set(x, z, above, mid);
  treeUniforms.treeShadowLod.value.set(x, z, above, NEAR);
  // The view cone, widened by what turning a little more would bring in.
  const cam = camera as PerspectiveCamera;
  const half = Math.atan(Math.tan(((cam.fov ?? 60) * Math.PI) / 360) * Math.hypot(1, cam.aspect ?? 1.8)) + 0.2;
  const k = Math.ceil(MID / CELL) + 1;
  const cx = Math.floor(x / CELL);
  const cz = Math.floor(z / CELL);
  order.length = 0;
  for (let iz = cz - k; iz <= cz + k; iz++) {
    for (let ix = cx - k; ix <= cx + k; ix++) {
      const cell = cells.get(cellKey(ix, iz));
      if (!cell) continue;
      const dx = Math.max(Math.abs(x - cell.x) - CELL / 2, 0);
      const dz = Math.max(Math.abs(z - cell.z) - CELL / 2, 0);
      cell.d = Math.hypot(dx, dz, above);
      if (cell.d >= mid) continue;
      toCell.set(cell.x - camera.position.x, cell.y + 6 - camera.position.y, cell.z - camera.position.z);
      const dist = toCell.length();
      if (dist > AROUND) {
        const angle = Math.acos(Math.min(Math.max(toCell.dot(look) / dist, -1), 1));
        if (angle > half + Math.asin(Math.min(SPILL / dist, 1))) continue;
      }
      order.push(cell);
    }
  }
  // Nearest first, so near crowns hide the ones behind them before those are shaded.
  order.sort((a, b) => a.d - b.d);
  for (const f of forms) if (f.pools) f.pools[0].filled = f.pools[1].filled = 0;
  for (const cell of order) {
    const runs = cell.runs;
    for (let r = 0; r < runs.length; r += 3) {
      const f = forms[runs[r]];
      if (!f.pools || (f.shrub && cell.d >= SHRUB_FAR)) continue;
      const pool = f.pools[cell.d < (f.shrub ? SHRUB_NEAR : NEAR) ? 0 : 1];
      const first = runs[r + 1];
      const n = Math.min(runs[r + 2], pool.matrix.count - pool.filled);
      if (n <= 0) continue;
      (pool.matrix.array as Float32Array).set(f.matrices.subarray(first * 16, (first + n) * 16), pool.filled * 16);
      (pool.color.array as Float32Array).set(f.colors.subarray(first * 3, (first + n) * 3), pool.filled * 3);
      pool.filled += n;
    }
  }
  for (const f of forms) {
    if (!f.pools) continue;
    for (const pool of f.pools) {
      pool.mesh.count = pool.filled;
      pool.mesh.visible = pool.filled > 0;
      if (!pool.filled) continue;
      pool.matrix.clearUpdateRanges();
      pool.matrix.addUpdateRange(0, pool.filled * 16);
      pool.matrix.needsUpdate = true;
      pool.color.clearUpdateRanges();
      pool.color.addUpdateRange(0, pool.filled * 3);
      pool.color.needsUpdate = true;
    }
  }
}

/** A trunk's radius at scale 1 (meters at a car's height), by species; a bush's whole body. */
const TRUNK: Record<TreeSpecies, number> = { broadleaf: 0.3, pine: 0.2, cypress: 0.17, olive: 0.2, mulberry: 0.22, acacia: 0.17, palm: 0.24, shrub: 0 };

/**
 * Every planted tree's trunk, for collisions: where it stands, how thick it is at a car's height
 * (a raised planter counts whole; a shrub has none: it doesn't block) and how far its foot is above the terrain there.
 */
export function forEachTrunk(fn: (x: number, z: number, r: number, above: number) => void): void {
  if (!planted) return;
  const { spots, terrain } = planted;
  for (const t of spots) {
    const s = Math.min(Math.max(t.scale ?? 1, 0.6), 1.6);
    const r = Math.max(TRUNK[t.species] * s, t.bed === 'planter' ? 0.85 : 0);
    fn(t.x, t.z, r, t.y === undefined ? 0 : t.y - terrain.heightAt(t.x, t.z));
  }
}

/** How many trees of each form there are (for the model sheet and stats in development). */
export function treeForms(): { name: string; species: TreeSpecies; count: number }[] {
  return forms.map((f) => ({ name: f.model.name, species: f.model.species, count: f.count }));
}

/**
 * Development: every form standing in a row at (x, z) facing +z, near level in front, mid
 * 120 m behind and the far crown 240 m behind, for a sheet of the models. (Set
 * treeUniforms.treeLod.w to 0 to keep the far row from being cut out near the camera.)
 */
function lineup(x: number, z: number, y: number, spacing = 14): Group {
  const mats = treeMaterials();
  const models = treeModels(TREE_SPECIES).flat();
  const farGeo = (built.far ??= farGeometry());
  const farPalmGeo = (built.farPalm ??= farPalmGeometry());
  const g = new Group();
  g.name = 'tree-lineup';
  const m = new Matrix4();
  models.forEach((model, i) => {
    for (const [geo, dz] of [[model.near, 0], [model.mid, -120]] as const) {
      const im = new InstancedMesh(geo, mats.trees, 1);
      im.setMatrixAt(0, m.makeTranslation(x + i * spacing, y, z + dz));
      im.setColorAt(0, new Color(1, 1, 1));
      im.castShadow = im.receiveShadow = true;
      im.customDepthMaterial = mats.treesDepth;
      im.frustumCulled = false;
      g.add(im);
    }
    if (model.species === 'shrub') return;
    const palm = model.species === 'palm';
    const im = new InstancedMesh(palm ? farPalmGeo : farGeo, mats.far, 1);
    const [bottom, height, radius] = model.fit;
    if (palm) m.makeTranslation(x + i * spacing, y, z - 240).multiply(new Matrix4().makeScale(radius, bottom, radius));
    else m.compose(new Vector3(x + i * spacing, y + bottom - 0.5 * height, z - 240), new Quaternion(), new Vector3(radius * 2, height, radius * 2));
    im.setMatrixAt(0, m);
    const c = model.leaf;
    im.setColorAt(0, new Color(c.r / FAR_LEAF.r, c.g / FAR_LEAF.g, c.b / FAR_LEAF.b).multiplyScalar(palm ? 0.9 : 0.78));
    im.castShadow = im.receiveShadow = true;
    im.customDepthMaterial = palm ? mats.farPalmDepth : mats.farDepth;
    im.frustumCulled = false;
    g.add(im);
  });
  return g;
}

// Handy in the browser console while developing: plant trees, or line every form up.
if (import.meta.env.DEV) Object.assign(window, { plantTrees, treeLineup: lineup, treeForms, treeFormSpecs: FORMS, treeUniforms });
