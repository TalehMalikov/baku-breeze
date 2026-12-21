import { Group, Mesh, Vector3, type BufferGeometry } from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { QUALITY } from '../../render/quality';
import { nearOnly } from '../landmarks/nearOnly';
import { tarqovuStations } from '../tarqovu/furniture';
import { rng } from '../treeCrowns';
import type { Terrain } from '../terrain';
import { buildFir, type FirSpec } from './firTree';
import { LedBuilder, ledMaterial } from './leds';
import { decorMaterial, firMaterial } from './materials';
import { fenceRing, giftBox, place, WRAPS } from './gifts';
import { nearAround } from './near';

/**
 * New Year on Fountain Square and Tarqovu: a decorated fir on the square, as
 * Baku's squares and Old City corners get (red and gold baubles, gold beads,
 * a star, warm lights), and on Tarqovu, whose winter chandeliers already hang
 * over the street (tarqovu/garlands.ts), every clipped thuja in the planters
 * down the middle wound with a string of warm fairy lights. Computers get
 * everything; phones get the square's tree, plain, near only.
 */

/** The square's tree: in the open granite east of the big fountain, on the walk from the Double Gates. */
export const FOUNTAIN_TREE = { x: -14, z: -533 } as const;
/** Where Tarqovu's music plays from: the middle of its first run and of its last. */
export const TARQOVU_MUSIC: readonly [number, number][] = [
  [216, -742],
  [640, -897],
];

const FOUNTAIN_FIR: FirSpec = {
  height: 11,
  radius: 2.9,
  skirt: 0.9,
  tiers: 10,
  bough: 1.15,
  seed: 1893,
  strings: 44,
  ledSpacing: 0.16,
  baubles: 0.45,
  baubleSize: [0.13, 0.21],
  swagEvery: 3,
  star: 1.25,
};
const FOUNTAIN_FIR_LOW: FirSpec = { ...FOUNTAIN_FIR, tiers: 7, bough: 1.9, strings: 0, baubles: 0, swagEvery: 0, star: 0 };

const FENCE = 3.9; // the low fence round the square's tree
const PLANTER_AT = 9; // meters past each lamp to its planter (tarqovu/furniture.ts)

/** A string of bulbs wound round one of Tarqovu's thujas (their shape: thuja() in boulevardProps.ts, scaled 0.75 on a 0.5 m planter). */
function windThuja(leds: LedBuilder, x: number, y: number, z: number, rand: () => number): void {
  const turns = 7;
  const h0 = 0.62;
  const h1 = 2.12;
  const steps = 150;
  const phase = rand() * Math.PI * 2;
  for (let i = 0; i < steps; i++) {
    const t = i / steps;
    const h = (t * (h1 - h0)) / 1.725 + (h0 - 0.5) / 1.725;
    const r = 0.75 * 0.4 * (1.15 - 0.7 * h) * 0.98 + 0.02;
    const a = phase + t * turns * Math.PI * 2;
    leds.add(x + Math.cos(a) * r, y + h0 + t * (h1 - h0), z + Math.sin(a) * r, 0, rand());
  }
}

export function createStreetDecorations(terrain: Terrain): Group | null {
  const group = new Group();
  group.name = 'new-year-streets';
  const low = QUALITY.low;
  const rand = rng(77);

  // Fountain Square's tree.
  const ground = terrain.heightAt(FOUNTAIN_TREE.x, FOUNTAIN_TREE.z);
  const foot = new Vector3(FOUNTAIN_TREE.x, ground, FOUNTAIN_TREE.z);
  const leds = new LedBuilder();
  const fir = buildFir(low ? FOUNTAIN_FIR_LOW : FOUNTAIN_FIR, low ? null : leds, foot);
  const foliage = new Mesh(fir.foliage, firMaterial());
  foliage.name = 'fountain-tree-foliage';
  foliage.position.copy(foot);
  foliage.castShadow = !low;
  foliage.receiveShadow = true;
  group.add(nearAround(foliage, 1500, 450));
  const parts: BufferGeometry[] = [];
  if (fir.decor) parts.push(fir.decor.translate(foot.x, foot.y, foot.z));
  if (!low) {
    // Gift boxes under the lowest boughs, and a low fence with a rope light round them.
    for (let k = 0; k < 8; k++) {
      const a = ((k + rand() * 0.5) / 8) * Math.PI * 2;
      const r = 2.3 + rand() * 0.7;
      const x = foot.x + Math.cos(a) * r;
      const z = foot.z + Math.sin(a) * r;
      const sz = 0.38 + rand() * 0.3;
      const [wrap, ribbon] = WRAPS[Math.floor(rand() * WRAPS.length)];
      parts.push(...place(giftBox(sz * (0.9 + rand() * 0.4), sz * (0.75 + rand() * 0.4), sz * (0.9 + rand() * 0.4), wrap, ribbon), x, terrain.heightAt(x, z) - 0.01, z, rand() * Math.PI));
    }
    parts.push(...fenceRing(terrain, foot.x, foot.z, FENCE, 22, 0.72, [leds], rand));
  }
  if (parts.length) {
    const merged = mergeGeometries(parts);
    if (merged) {
      const decor = new Mesh(merged, decorMaterial());
      decor.name = 'fountain-tree-decor';
      decor.receiveShadow = true;
      group.add(nearOnly(decor, 320, 0));
    }
  }
  if (fir.star) {
    const star = new Mesh(fir.star, decorMaterial());
    star.name = 'fountain-tree-star';
    star.position.copy(foot);
    star.castShadow = true;
    group.add(nearAround(star, 700, 0));
  }
  const treeLeds = leds.build();
  if (treeLeds) {
    const bulbs = new Mesh(treeLeds, ledMaterial());
    bulbs.name = 'fountain-tree-leds';
    bulbs.renderOrder = 2;
    group.add(nearOnly(bulbs, 1500, 0));
  }

  // Tarqovu's thujas, wound with lights (computers only, like the street's furniture).
  tarqovuStations().forEach((run, r) => {
    const strings = new LedBuilder();
    for (const p of run) {
      const x = p.x + p.dx * PLANTER_AT;
      const z = p.z + p.dz * PLANTER_AT;
      windThuja(strings, x, terrain.heightAt(x, z) - 0.03, z, rand);
    }
    const g = strings.build();
    if (!g) return;
    const mesh = new Mesh(g, ledMaterial());
    mesh.name = `tarqovu-thuja-lights-${r}`;
    mesh.renderOrder = 2;
    group.add(nearOnly(mesh, 320, 0));
  });
  return group.children.length ? group : null;
}
