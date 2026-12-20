import { BufferGeometry, Color, CylinderGeometry, Float32BufferAttribute, IcosahedronGeometry, Matrix4, Quaternion, Vector3 } from 'three';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import type { TreeSpecies } from '../../data/propsData';
import { QUALITY } from '../../render/quality';
import { thuja } from '../boulevardProps';
import { at, merge, part } from '../propKit';
import type { Terrain } from '../terrain';
import { plantTrees, type TreeSpot } from '../trees';
import { offsetRing } from './meshBuilder';
import { sahilFurniture } from './sahilFurniture';
import { gardenPaths, onPaving } from './sahilGround';
import { ccw } from './sahilKit';
import { C, inside, local, OUTLINE, PLAZA_R, POOLS, world } from './sahilLayout';

/**
 * The garden's planting, after the photos (Commons' "Sahil bağı 01" and "02",
 * 2019, and the view toward Üzeyir Hacıbəyov and Bülbül): between the
 * promenade loop and the edge a close grove of old trees, tall dark Italian
 * cypresses and Eldar pines among plane trees, with olives, thujas and a few
 * fan palms where there is light (the species the photos show, and few tree
 * forms to draw); inside the loop, along
 * the pools, open lawn with olives, fan palms, clipped thujas and boxwood
 * balls; and round the fountain's plaza a ring of big clipped boxwood balls,
 * golden euonymus standards at the paths' mouths.
 */

type Kind = TreeSpecies | 'ball' | 'standard' | 'thuja';

/** Room each kind takes (crown radius at scale 1, meters), how close its trunk comes to paving, its sizes. */
const KINDS: Record<Kind, { room: number; margin: number; scale: [number, number] }> = {
  pine: { room: 3.3, margin: 1.4, scale: [1.05, 1.45] },
  cypress: { room: 1.6, margin: 1.0, scale: [1.3, 1.75] },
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

/**
 * The planting in passes, biggest first, each on its own ground: darts thrown
 * at the lawns, kept where they have room. Caps keep the small kinds (which
 * always find room) from crowding in. Phones leave the palms out: three more
 * tree forms to draw for a handful of trees.
 */
type Zone = 'grove' | 'inner' | 'axis' | 'corner';
const PASSES: { zone: Zone; mix: [Kind, number][]; tries: number; overlap: number }[] = [
  { zone: 'grove', mix: [['broadleaf', 0.3], ['pine', 0.7]], tries: 9000, overlap: 0.85 },
  { zone: 'grove', mix: [['cypress', 1]], tries: 7000, overlap: 0.72 },
  { zone: 'inner', mix: [['olive', 0.45], ['cypress', 0.35], ['pine', 0.2]], tries: 4000, overlap: 1.35 },
  { zone: 'grove', mix: [['olive', 0.55], ['thuja', 0.3], ['palm', 0.15]], tries: 3000, overlap: 0.8 },
  { zone: 'inner', mix: [['ball', 0.55], ['thuja', 0.25], ['standard', 0.08], ['palm', 0.12]], tries: 3000, overlap: 1.5 },
  { zone: 'axis', mix: [['ball', 0.6], ['thuja', 0.3], ['standard', 0.1]], tries: 2000, overlap: 3.2 },
  // The corners, where the diagonal paths come in from the crossings: open lawn, clipped shrubs, a few trees.
  { zone: 'corner', mix: [['broadleaf', 0.2], ['cypress', 0.15], ['ball', 0.35], ['thuja', 0.22], ['standard', 0.08]], tries: 2500, overlap: 1.5 },
];
const CAPS: Partial<Record<Kind, number>> = { cypress: 130, olive: 45, thuja: 50, ball: 95, standard: 26, palm: QUALITY.low ? 0 : 10 };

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

/** Plants the garden: its trees join the city's (plantTrees); the clipped shrubs come back as geometry in place. */
export function plantSahilGarden(terrain: Terrain): BufferGeometry[] {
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

  // Everywhere else, the passes.
  const count: Partial<Record<Kind, number>> = {};
  for (const p of plants) count[p.kind] = (count[p.kind] ?? 0) + 1;
  const [a0, a1, b0, b1] = [-126, 119, -42, 47];
  for (const pass of PASSES) {
    for (let i = 0; i < pass.tries; i++) {
      const [a, b] = [a0 + (a1 - a0) * r(), b0 + (b1 - b0) * r()];
      const [x, z] = world(a, b);
      const inner = inside(x, z, loop);
      if (inner && Math.hypot(x - C[0], z - C[1]) < PLAZA_R + 4) continue;
      // Inside the loop: trees either side of the pools' paths, only shrubs on the axis between them.
      const corner = OUTLINE.some(([cx, cz]) => Math.hypot(x - cx, z - cz) < 24);
      const zone: Zone = corner && !inner ? 'corner' : !inner ? 'grove' : Math.abs(b) < 9 && Math.abs(a) < 98 ? 'axis' : 'inner';
      if (zone !== pass.zone) continue;
      const kind = pick(pass.mix);
      if ((count[kind] ?? 0) >= (CAPS[kind] ?? Infinity)) continue;
      const p: Plant = { kind, x, z, scale: sized(kind) };
      if (!fits(p, pass.overlap)) continue;
      plants.push(p);
      count[kind] = (count[kind] ?? 0) + 1;
    }
  }

  const trees: TreeSpot[] = [];
  for (const p of plants) {
    if (p.kind === 'ball' || p.kind === 'standard' || p.kind === 'thuja') continue;
    trees.push({ species: p.kind, x: p.x, z: p.z, scale: p.scale });
  }
  plantTrees(trees);
  if (import.meta.env.DEV) console.debug(`sahil planting: ${trees.length} trees, ${plants.length - trees.length} shrubs`, JSON.stringify(plants.reduce<Record<string, number>>((o, p) => ((o[p.kind] = (o[p.kind] ?? 0) + 1), o), {})));

  // The clipped shrubs, placed, for the garden's one mesh of small things (sahilGarden).
  const models = { ball: boxwoodBall(), standard: goldenStandard(), thuja: clippedThuja() };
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
  return parts;
}

const BOX = new Color('#33521f');
const BOX_TOP = new Color('#56782f');
const THUJA_DARK = new Color('#2c4a22');
const THUJA_TOP = new Color('#4c6e2c');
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

/** A clipped thuja: a narrow, lumpy dark cone with a rounded tip, about 2.3 m tall (as boulevardProps' thuja, lighter on phones). */
function clippedThuja(): BufferGeometry {
  if (!QUALITY.low) return thuja();
  const g = clippedBall(THUJA_DARK, THUJA_TOP, 1);
  const pos = g.getAttribute('position');
  for (let i = 0; i < pos.count; i++) {
    const h = pos.getY(i) / 2;
    pos.setXYZ(i, pos.getX(i) * 0.4 * (1.15 - 0.7 * h), h * 2.3, pos.getZ(i) * 0.4 * (1.15 - 0.7 * h));
  }
  g.computeVertexNormals();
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
