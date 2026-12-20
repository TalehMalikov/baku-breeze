import { BufferGeometry, Color, CylinderGeometry, Float32BufferAttribute, Group, IcosahedronGeometry, Matrix4, Mesh, Quaternion, Vector3 } from 'three';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import type { TreeSpecies } from '../../data/propsData';
import { QUALITY } from '../../render/quality';
import { thuja } from '../boulevardProps';
import { at, merge, part } from '../propKit';
import { propMaterial } from '../streetFurniture';
import type { Terrain } from '../terrain';
import { plantTrees, type TreeSpot } from '../trees';
import { nearOnly } from './nearOnly';
import { offsetRing } from './meshBuilder';
import { sahilFurniture } from './sahilFurniture';
import { gardenPaths, onPaving } from './sahilGround';
import { ccw } from './sahilKit';
import { C, inside, local, OUTLINE, PLAZA_R, POOLS, world } from './sahilLayout';

/**
 * The garden's planting, after the photos (Commons' "Sahil bağı 01" and "02",
 * 2019, and the view toward Üzeyir Hacıbəyov and Bülbül): between the
 * promenade loop and the edge a close grove of old trees, tall dark Italian
 * cypresses and Eldar pines over plane trees, mulberries and locusts, with
 * olives and a few fan palms where there is light; inside the loop, along
 * the pools, open lawn with olives, fan palms, clipped thujas and boxwood
 * balls; and round the fountain's plaza a ring of big clipped boxwood balls,
 * golden euonymus standards at the paths' mouths.
 */

type Kind = TreeSpecies | 'ball' | 'standard' | 'thuja';

/** Room each kind takes (crown radius at scale 1, meters), how close its trunk comes to paving, its sizes. */
const KINDS: Record<Kind, { room: number; margin: number; scale: [number, number] }> = {
  pine: { room: 3.3, margin: 1.4, scale: [0.95, 1.35] },
  cypress: { room: 1.7, margin: 1.0, scale: [1.15, 1.6] },
  broadleaf: { room: 4.2, margin: 1.8, scale: [0.85, 1.15] },
  mulberry: { room: 3.0, margin: 1.5, scale: [0.85, 1.1] },
  acacia: { room: 3.3, margin: 1.5, scale: [0.85, 1.1] },
  olive: { room: 2.2, margin: 1.1, scale: [0.85, 1.25] },
  palm: { room: 2.0, margin: 1.0, scale: [0.55, 0.85] },
  shrub: { room: 1.0, margin: 0.6, scale: [0.8, 1.1] },
  ball: { room: 1.0, margin: 0.55, scale: [0.6, 1.0] },
  standard: { room: 0.8, margin: 0.55, scale: [0.85, 1.1] },
  thuja: { room: 0.9, margin: 0.6, scale: [0.9, 1.3] },
};

/** The mix in the grove round the loop, and inside it along the pools. */
const GROVE: [Kind, number][] = [
  ['cypress', 0.3],
  ['pine', 0.26],
  ['broadleaf', 0.17],
  ['mulberry', 0.06],
  ['acacia', 0.07],
  ['olive', 0.06],
  ['palm', 0.03],
  ['thuja', 0.05],
];
const INNER: [Kind, number][] = [
  ['olive', 0.22],
  ['palm', 0.1],
  ['cypress', 0.16],
  ['pine', 0.08],
  ['thuja', 0.16],
  ['ball', 0.24],
  ['standard', 0.04],
];
/** On the axis beyond the pools, where the view down the garden stays open: only clipped shrubs. */
const AXIS: [Kind, number][] = [
  ['ball', 0.6],
  ['thuja', 0.3],
  ['standard', 0.1],
];

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface Plant {
  kind: Kind;
  x: number;
  z: number;
  scale: number;
}

/** Plants the garden: its trees join the city's (plantTrees); the clipped shrubs come back as a mesh. */
export function plantSahilGarden(terrain: Terrain): Group {
  const paths = gardenPaths();
  const loop = paths[1].pts;
  const furniture = sahilFurniture();
  const fixtures = [...furniture.lamps, ...furniture.benches, ...furniture.bins, ...furniture.cams];
  const within = offsetRing(ccw(OUTLINE), -4.6);
  const r = mulberry32(20261220);
  const plants: Plant[] = [];
  const room = (p: Plant) => KINDS[p.kind].room * p.scale;
  const fits = (p: Plant, overlap: number) => {
    const k = KINDS[p.kind];
    if (!inside(p.x, p.z, within) || onPaving(p.x, p.z, k.margin * Math.max(p.scale, 1), paths)) return false;
    const [a, b] = local(p.x, p.z);
    if (POOLS.some((q) => a > q.a0 - 1.2 && a < q.a1 + 1.2 && Math.abs(b) < q.half + 1.2)) return false;
    if (fixtures.some((f) => Math.hypot(f.x - p.x, f.z - p.z) < 1.4)) return false;
    const mine = room(p);
    return plants.every((o) => Math.hypot(o.x - p.x, o.z - p.z) > (mine + room(o)) * overlap);
  };
  const pick = (mix: [Kind, number][]) => {
    let u = r() * mix.reduce((s, [, w]) => s + w, 0);
    for (const [kind, w] of mix) if ((u -= w) <= 0) return kind;
    return mix[mix.length - 1][0];
  };
  const sized = (kind: Kind) => {
    const [lo, hi] = KINDS[kind].scale;
    return lo + (hi - lo) * r();
  };

  // Round the plaza: big boxwood balls in the lawn at its rim, golden standards where the paths come in.
  const rim = PLAZA_R + 1.7;
  for (let k = 0; k < 40; k++) {
    const t = (k / 40) * Math.PI * 2;
    const p: Plant = { kind: 'ball', x: C[0] + Math.cos(t) * rim, z: C[1] + Math.sin(t) * rim, scale: 1.05 };
    if (fits(p, 1.0)) plants.push(p);
  }
  for (let k = 0; k < 120; k++) {
    const t = (k / 120) * Math.PI * 2;
    const p: Plant = { kind: 'standard', x: C[0] + Math.cos(t) * (PLAZA_R + 1.1), z: C[1] + Math.sin(t) * (PLAZA_R + 1.1), scale: 1 };
    // Only right beside a path's mouth.
    if (!onPaving(p.x, p.z, 1.25, paths) || onPaving(p.x, p.z, 0.55, paths)) continue;
    if (fits(p, 1.6)) plants.push(p);
  }

  // Everywhere else, darts thrown at the lawns: the grove outside the loop, the sparse lawns inside it.
  const [a0, a1, b0, b1] = [-126, 119, -42, 47];
  for (let i = 0; i < 26000; i++) {
    const [a, b] = [a0 + (a1 - a0) * r(), b0 + (b1 - b0) * r()];
    const [x, z] = world(a, b);
    const inner = inside(x, z, loop);
    if (inner && Math.hypot(x - C[0], z - C[1]) < PLAZA_R + 4) continue;
    // Inside the loop, sparsely: trees on the lawns either side of the pools' paths, shrubs on the axis.
    const axis = inner && Math.abs(b) < 9;
    const kind = pick(axis ? AXIS : inner ? INNER : GROVE);
    const p: Plant = { kind, x, z, scale: sized(kind) };
    if (fits(p, axis ? 3.2 : inner ? 1.7 : 0.82)) plants.push(p);
  }

  const trees: TreeSpot[] = [];
  for (const p of plants) {
    if (p.kind === 'ball' || p.kind === 'standard' || p.kind === 'thuja') continue;
    trees.push({ species: p.kind, x: p.x, z: p.z, scale: p.scale });
  }
  plantTrees(trees);

  // The clipped shrubs, merged into one mesh.
  const models = { ball: boxwoodBall(), standard: goldenStandard(), thuja: thuja() };
  const m = new Matrix4();
  const q = new Quaternion();
  const up = new Vector3(0, 1, 0);
  const pos = new Vector3();
  const s = new Vector3();
  const parts: BufferGeometry[] = [];
  for (const p of plants) {
    if (p.kind !== 'ball' && p.kind !== 'standard' && p.kind !== 'thuja') continue;
    q.setFromAxisAngle(up, r() * Math.PI * 2);
    const sc = p.scale;
    m.compose(pos.set(p.x, terrain.heightAt(p.x, p.z) - 0.05, p.z), q, s.set(sc, sc * (p.kind === 'ball' ? 0.9 : 1), sc));
    parts.push(models[p.kind].clone().applyMatrix4(m));
  }
  const group = new Group();
  group.name = 'sahil-planting';
  const merged = mergeGeometries(parts);
  if (merged) {
    const mesh = new Mesh(merged, propMaterial());
    mesh.name = 'sahil-shrubs';
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(nearOnly(mesh, 320, 170));
  }
  return group;
}

const BOX = new Color('#33521f');
const BOX_TOP = new Color('#56782f');
const GOLD = new Color('#78822f');
const GOLD_TOP = new Color('#aeb04c');

/** A lumpy clipped ball of leaves, radius about 1, sitting on the ground, darker below and lighter on top. */
function clippedBall(dark: Color, light: Color, detail: number): BufferGeometry {
  const g = mergeVertices(new IcosahedronGeometry(1, detail).deleteAttribute('normal').deleteAttribute('uv'));
  const pos = g.getAttribute('position');
  const n = pos.count;
  const colors = new Float32Array(n * 3);
  const c = new Color();
  for (let i = 0; i < n; i++) {
    const [x, y, z] = [pos.getX(i), pos.getY(i), pos.getZ(i)];
    const k = 1 + 0.05 * Math.sin(x * 6.1 + y * 4.3) * Math.sin(z * 5.7 - y * 3.9) + 0.03 * Math.sin(x * 17.3 + z * 13.1 + y * 9.7);
    pos.setXYZ(i, x * k, (y + 1) * k * 0.98, z * k);
    c.copy(dark).lerp(light, Math.min(Math.max((y + 0.6) / 1.6, 0), 1) ** 1.5);
    colors.set([c.r, c.g, c.b], i * 3);
  }
  g.computeVertexNormals();
  g.setAttribute('color', new Float32BufferAttribute(colors, 3));
  g.setAttribute('lit', new Float32BufferAttribute(new Float32Array(n).fill(-1), 1));
  return g;
}

/** A big clipped boxwood ball, about 1.6 m across. */
function boxwoodBall(): BufferGeometry {
  const g = clippedBall(BOX, BOX_TOP, QUALITY.low ? 1 : 2);
  g.scale(0.85, 0.85, 0.85);
  return g;
}

/** A golden euonymus standard: a clipped yellow-green ball on a short clean stem. */
function goldenStandard(): BufferGeometry {
  const head = clippedBall(GOLD, GOLD_TOP, QUALITY.low ? 1 : 2);
  head.scale(0.62, 0.55, 0.62);
  head.translate(0, 1.05, 0);
  return merge([head.toNonIndexed(), part(at(new CylinderGeometry(0.035, 0.05, 1.15, 5, 1, true), 0, 0.575, 0), new Color('#5a4a38'))]);
}
