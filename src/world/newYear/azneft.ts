import {
  AdditiveBlending,
  BoxGeometry,
  BufferGeometry,
  Color,
  CylinderGeometry,
  Float32BufferAttribute,
  Group,
  LOD,
  Mesh,
  MeshBasicMaterial,
  SphereGeometry,
  TorusGeometry,
  Vector3,
  Object3D,
} from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { cityLightUniforms, patchMaterial } from '../../render/patches';
import { QUALITY } from '../../render/quality';
import { nearOnly } from '../landmarks/nearOnly';
import { rng } from '../treeCrowns';
import type { Terrain } from '../terrain';
import { buildFir, type FirSpec } from './firTree';
import { LedBuilder, ledMaterial } from './leds';
import { decorMaterial, decorPart, firMaterial } from './materials';
import { nearAround } from './near';

/**
 * Baku's main New Year tree on the island of the Azneft roundabout, where it
 * has stood since 2019, as reported (20 m tall in 2023 and 2024, hung with
 * some 25 km of LED strings): tier on tier of fir boughs under a gold star,
 * drop lights from top to bottom over the tier tips with cool flash bulbs
 * among the warm ones, big red, gold and silver baubles and gold bead swags,
 * a red cloth round its foot on a granite drum, giant gift boxes round it, a
 * white fence with gold finials and a rope light along its rail, and the
 * lawn round it carpeted with net lights after dark, as on Baku's squares.
 */

/** The roundabout island's middle (OSM way 270087949) and its radius (12.9 to 14.2 m). */
export const AZNEFT = { x: -145.07, z: 395.1 } as const;
const ISLAND = 12.6;
const DRUM = 5.3; // the granite drum the tree stands on
const FENCE = 8.4;

const TREE: FirSpec = {
  height: 20,
  radius: 4.6,
  skirt: 1.35,
  tiers: 13,
  bough: 1.55,
  seed: 1939,
  strings: 72,
  ledSpacing: 0.2,
  baubles: 0.34,
  baubleSize: [0.2, 0.32],
  swagEvery: 3,
  star: 2.3,
};
/** Phones: fewer, bigger boughs, a sixth of the bulbs (each brighter), the star and no other decorations. */
const TREE_LOW: FirSpec = { ...TREE, radius: 5, tiers: 9, bough: 2.3, strings: 28, ledSpacing: 0.45, ledOut: 0.3, baubles: 0, swagEvery: 0 };
const LOW_GAIN = 1;
/** Desktops, from afar: the phone's coarser boughs, half the strings at twice the spacing, each bulb brighter. */
const TREE_FAR: FirSpec = { ...TREE_LOW, strings: 36, ledSpacing: 0.4, star: 0 };
const FAR_LOD = 260;
const FAR_GAIN = 3.6;

const RED = new Color(0.3, 0.012, 0.02);
const GOLD = new Color(1.0, 0.72, 0.33);
const WHITE = new Color(0.9, 0.9, 0.88);
const GRANITE = new Color(0.33, 0.31, 0.3);
const BLACK = new Color(0.04, 0.04, 0.045);

/** Box wrappings and their ribbons. */
const WRAPS: [Color, Color][] = [
  [new Color(0.28, 0.015, 0.02), GOLD],
  [GOLD.clone().multiplyScalar(0.75), new Color(0.28, 0.015, 0.02)],
  [new Color(0.62, 0.62, 0.64), new Color(0.28, 0.015, 0.02)],
  [new Color(0.03, 0.06, 0.2), new Color(0.7, 0.7, 0.72)],
  [new Color(0.7, 0.68, 0.64), GOLD],
  [new Color(0.28, 0.015, 0.02), new Color(0.7, 0.68, 0.64)],
];

/** A gift box w x h x d with a ribbon round it both ways and a bow on top, its foot at the origin. */
function giftBox(w: number, h: number, d: number, wrap: Color, ribbon: Color): BufferGeometry[] {
  const out: BufferGeometry[] = [];
  out.push(decorPart(new BoxGeometry(w, h, d).translate(0, h / 2, 0), wrap, 0.5, 0));
  const rw = Math.min(w, d) * 0.12;
  out.push(decorPart(new BoxGeometry(w + 0.02, h + 0.02, rw).translate(0, h / 2, 0), ribbon, 0.7, 0));
  out.push(decorPart(new BoxGeometry(rw, h + 0.02, d + 0.02).translate(0, h / 2, 0), ribbon, 0.7, 0));
  // The bow: two loops and two tails.
  const loop = Math.min(w, d) * 0.13;
  for (const side of [-1, 1]) {
    const t = new TorusGeometry(loop, loop * 0.32, 6, 12);
    t.scale(1, 0.8, 0.45);
    t.rotateZ(side * 0.35);
    t.translate(side * loop * 0.9, h + loop * 0.62, 0);
    out.push(decorPart(t, ribbon, 0.7, 0));
  }
  out.push(decorPart(new SphereGeometry(loop * 0.3, 8, 6).translate(0, h + loop * 0.2, 0), ribbon, 0.7, 0));
  return out;
}

/** Turns and places parts (local y up, foot at the origin) at (x, y, z), yaw radians. */
function place(parts: BufferGeometry[], x: number, y: number, z: number, yaw: number): BufferGeometry[] {
  for (const p of parts) p.rotateY(yaw).translate(x, y, z);
  return parts;
}

/** The net lights on the lawn: a lattice of bulbs drawn in the shader, and the tree's glow on the grass. Night only. */
function carpetMaterial(): MeshBasicMaterial {
  const m = new MeshBasicMaterial({ color: 0xffffff, transparent: true, depthWrite: false, blending: AdditiveBlending, fog: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 });
  patchMaterial(m, 'ny-carpet', (shader) => {
    shader.uniforms.cityLights = cityLightUniforms.cityLights;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vCarpet;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvCarpet = position.xz;');
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        /* glsl */ `#include <common>
uniform float cityLights;
varying vec2 vCarpet;
float carpetHash( vec2 p ) {
	return fract( sin( dot( p, vec2( 127.1, 311.7 ) ) ) * 43758.5453 );
}`,
      )
      .replace(
        '#include <opaque_fragment>',
        /* glsl */ `{
	float night = clamp( cityLights / 0.7, 0.0, 1.0 );
	float r = length( vCarpet );
	// Bulbs every 30 cm on a skewed lattice, each 2 cm across but at least a pixel, dimmed as they grow.
	vec2 q = vCarpet / 0.3;
	q.x += 0.5 * floor( q.y );
	vec2 cell = floor( q );
	vec2 f = fract( q ) - 0.5;
	float px = max( fwidth( q.x ), fwidth( q.y ) );
	float size = max( 0.035, px * 0.9 );
	float bulb = 1.0 - smoothstep( size * 0.5, size, length( f ) );
	float energy = min( 1.0, ( 0.035 * 0.035 ) / ( size * size ) );
	float h = carpetHash( cell );
	float edge = smoothstep( ${(DRUM + 0.3).toFixed(2)}, ${(DRUM + 0.9).toFixed(2)}, r ) * ( 1.0 - smoothstep( ${(ISLAND - 0.8).toFixed(2)}, ${ISLAND.toFixed(2)}, r ) );
	vec3 bulbColor = mix( vec3( 1.0, 0.78, 0.5 ), vec3( 0.85, 0.92, 1.0 ), step( 0.85, h ) );
	vec3 light = bulbColor * bulb * energy * ( 1.6 + 0.6 * h ) * edge;
	// The tree's light falling on the lawn round it.
	light += vec3( 1.0, 0.72, 0.45 ) * 0.09 * exp( - max( r - 4.5, 0.0 ) / 4.0 ) * ( 1.0 - smoothstep( ${(ISLAND - 1.5).toFixed(2)}, ${ISLAND.toFixed(2)}, r ) );
	outgoingLight = light * night;
}
#include <opaque_fragment>`,
      );
  });
  return m;
}

/** The lawn's disc (annulus) following the ground, local to the island's middle. */
function carpetGeometry(terrain: Terrain, y0: number): BufferGeometry {
  const rings = 14;
  const segs = 72;
  const pos: number[] = [];
  const idx: number[] = [];
  for (let i = 0; i <= rings; i++) {
    const r = DRUM + 0.2 + ((ISLAND - DRUM - 0.2) * i) / rings;
    for (let k = 0; k < segs; k++) {
      const a = (k / segs) * Math.PI * 2;
      const x = Math.cos(a) * r;
      const z = Math.sin(a) * r;
      pos.push(x, terrain.heightAt(AZNEFT.x + x, AZNEFT.z + z) - y0 + 0.05, z);
    }
  }
  for (let i = 0; i < rings; i++) {
    for (let k = 0; k < segs; k++) {
      const a = i * segs + k;
      const b = i * segs + ((k + 1) % segs);
      idx.push(a, a + segs, b, b, a + segs, b + segs);
    }
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeBoundingSphere();
  return g;
}

/** The tree complex at Azneft, built at startup. */
export function createAzneftTree(terrain: Terrain): { group: Group; carpet: Object3D | null } {
  const group = new Group();
  group.name = 'new-year-azneft';
  const low = QUALITY.low;
  const rand = rng(31);
  // The drum's top: level, a little over the highest ground under it.
  let top = -Infinity;
  for (let k = 0; k < 16; k++) {
    const a = (k / 16) * Math.PI * 2;
    top = Math.max(top, terrain.heightAt(AZNEFT.x + Math.cos(a) * DRUM, AZNEFT.z + Math.sin(a) * DRUM));
  }
  top = Math.max(top, terrain.heightAt(AZNEFT.x, AZNEFT.z)) + 0.45;
  const foot = new Vector3(AZNEFT.x, top, AZNEFT.z);

  const leds = new LedBuilder();
  const tree = buildFir(low ? TREE_LOW : TREE, leds, foot);
  const foliage = new Mesh(tree.foliage, firMaterial());
  foliage.name = 'azneft-tree-foliage';
  foliage.position.copy(foot);
  foliage.castShadow = !low;
  foliage.receiveShadow = true;
  // Desktops: from afar a coarser tree with a quarter of the bulbs, the same outline.
  const farLeds = low ? null : new LedBuilder();
  const far = farLeds ? buildFir(TREE_FAR, farLeds, foot) : null;
  const add = (o: Object3D) => group.add(o);

  const parts: BufferGeometry[] = [];
  if (!low) {
    // The granite drum and the red cloth gathered round the tree's foot, with a gold hem.
    parts.push(decorPart(new CylinderGeometry(DRUM, DRUM + 0.08, 2.2, 48).translate(foot.x, top - 1.1, foot.z), GRANITE, 0.25, 0));
    parts.push(decorPart(new CylinderGeometry(DRUM + 0.12, DRUM + 0.12, 0.1, 48).translate(foot.x, top - 0.02, foot.z), GRANITE.clone().multiplyScalar(1.15), 0.3, 0));
    const cloth = new CylinderGeometry(3.0, 4.3, 1.5, 64, 3, true);
    {
      const p = cloth.getAttribute('position');
      for (let i = 0; i < p.count; i++) {
        const x = p.getX(i);
        const z = p.getZ(i);
        const y = p.getY(i);
        const a = Math.atan2(z, x);
        const fold = 1 + 0.045 * Math.sin(a * 28) * (0.4 + (0.75 - y / 1.5));
        p.setXYZ(i, x * fold, y, z * fold);
      }
      cloth.computeVertexNormals();
    }
    parts.push(decorPart(cloth.translate(foot.x, top + 0.75, foot.z), RED, 0.05, 0));
    parts.push(decorPart(new TorusGeometry(4.32, 0.06, 6, 64).rotateX(Math.PI / 2).translate(foot.x, top + 0.06, foot.z), GOLD, 0.9, 0));

    // Giant gift boxes round the drum, and a few on it.
    const boxes: [number, number, number, number][] = [];
    for (let k = 0; k < 14; k++) {
      const a = (k / 14) * Math.PI * 2 + (rand() - 0.5) * 0.25;
      const onDrum = k % 3 === 0;
      const r = onDrum ? DRUM - 0.7 : DRUM + 0.9 + rand() * 0.7;
      const s = onDrum ? 0.6 + rand() * 0.35 : 0.75 + rand() * 0.8;
      boxes.push([a, r, s, onDrum ? 1 : 0]);
    }
    for (const [a, r, s, onDrum] of boxes) {
      const x = foot.x + Math.cos(a) * r;
      const z = foot.z + Math.sin(a) * r;
      const y = onDrum ? top : terrain.heightAt(x, z);
      const [wrap, ribbon] = WRAPS[Math.floor(rand() * WRAPS.length)];
      const w = s * (0.9 + rand() * 0.4);
      const d = s * (0.9 + rand() * 0.4);
      const h = s * (0.7 + rand() * 0.5);
      parts.push(...place(giftBox(w, h, d, wrap, ribbon), x, y - 0.02, z, rand() * Math.PI));
      // Now and then a smaller one stacked on top.
      if (!onDrum && rand() < 0.4) {
        const [w2, r2] = WRAPS[Math.floor(rand() * WRAPS.length)];
        const s2 = s * 0.55;
        parts.push(...place(giftBox(s2, s2 * 0.8, s2, w2, r2), x, y + h + Math.min(w, d) * 0.12, z, rand() * Math.PI));
      }
    }

    // Uplights at the drum's foot, aimed at the tree.
    for (let k = 0; k < 8; k++) {
      const a = ((k + 0.5) / 8) * Math.PI * 2;
      const x = foot.x + Math.cos(a) * (DRUM + 0.45);
      const z = foot.z + Math.sin(a) * (DRUM + 0.45);
      const y = terrain.heightAt(x, z);
      const fixture = new CylinderGeometry(0.16, 0.16, 0.34, 10).rotateZ(0.6).rotateY(-a);
      parts.push(decorPart(fixture.translate(x, y + 0.22, z), BLACK, 0.4, 0));
      const lens = new CylinderGeometry(0.13, 0.13, 0.02, 10).translate(0, 0.17, 0).rotateZ(0.6).rotateY(-a);
      parts.push(decorPart(lens.translate(x, y + 0.22, z), new Color(1, 0.9, 0.75), 0.2, 1.2));
      parts.push(decorPart(new BoxGeometry(0.1, 0.2, 0.1).translate(x, y + 0.08, z), BLACK, 0.3, 0));
    }

    // The fence: white posts with gold finials, two rails, the upper carrying a rope light.
    const posts = 36;
    for (let k = 0; k < posts; k++) {
      const a = (k / posts) * Math.PI * 2;
      const x = foot.x + Math.cos(a) * FENCE;
      const z = foot.z + Math.sin(a) * FENCE;
      const y = terrain.heightAt(x, z);
      parts.push(decorPart(new CylinderGeometry(0.045, 0.06, 1.05, 8).translate(x, y + 0.52, z), WHITE, 0.35, 0));
      parts.push(decorPart(new SphereGeometry(0.075, 10, 6).translate(x, y + 1.1, z), GOLD, 0.95, 0));
      parts.push(decorPart(new CylinderGeometry(0.09, 0.1, 0.06, 8).translate(x, y + 0.03, z), WHITE, 0.3, 0));
      // Rails to the next post.
      const a2 = ((k + 1) / posts) * Math.PI * 2;
      const x2 = foot.x + Math.cos(a2) * FENCE;
      const z2 = foot.z + Math.sin(a2) * FENCE;
      const y2 = terrain.heightAt(x2, z2);
      const len = Math.hypot(x2 - x, z2 - z);
      for (const [h, rr] of [
        [0.95, 0.028],
        [0.35, 0.022],
      ] as const) {
        const rail = new CylinderGeometry(rr, rr, len, 6).rotateZ(Math.PI / 2);
        const yaw = -Math.atan2(z2 - z, x2 - x);
        rail.rotateZ(Math.atan2(y2 - y, len)).rotateY(yaw);
        parts.push(decorPart(rail.translate((x + x2) / 2, (y + y2) / 2 + h, (z + z2) / 2), WHITE, 0.35, 0));
      }
      for (let s = 0; s < len; s += 0.14) {
        const t = s / len;
        const seed = rand();
        leds.add(x + (x2 - x) * t, y + (y2 - y) * t + 0.99, z + (z2 - z) * t, 3, seed);
        farLeds?.add(x + (x2 - x) * t, y + (y2 - y) * t + 0.99, z + (z2 - z) * t, 3, seed);
      }
    }
  }

  // Into the scene: the tree always (it's a landmark across the bay at night), its trimmings near only.
  const ledGeometry = leds.build();
  const bulbs = ledGeometry ? new Mesh(ledGeometry, ledMaterial(low ? LOW_GAIN : 1)) : null;
  if (bulbs) {
    bulbs.name = 'azneft-tree-leds';
    bulbs.renderOrder = 2;
  }
  if (low) {
    add(nearAround(foliage, 0, 650));
    if (bulbs) add(nearOnly(bulbs, 0, 650));
  } else if (far && farLeds) {
    // Near: the full tree and all its bulbs; beyond FAR_LOD meters the coarse one.
    const lod = new LOD();
    lod.name = 'azneft-tree-lod';
    lod.position.copy(foot);
    foliage.position.set(0, 0, 0);
    const near = new Group();
    near.add(foliage);
    if (bulbs) {
      bulbs.position.set(-foot.x, -foot.y, -foot.z);
      near.add(bulbs);
    }
    const farGroup = new Group();
    const farFoliage = new Mesh(far.foliage, foliage.material);
    farFoliage.name = 'azneft-tree-foliage-far';
    farFoliage.castShadow = true;
    farFoliage.receiveShadow = true;
    farGroup.add(farFoliage);
    const farGeometry = farLeds.build();
    if (farGeometry) {
      const farBulbs = new Mesh(farGeometry, ledMaterial(FAR_GAIN));
      farBulbs.name = 'azneft-tree-leds-far';
      farBulbs.renderOrder = 2;
      farBulbs.position.set(-foot.x, -foot.y, -foot.z);
      farGroup.add(farBulbs);
    }
    lod.addLevel(near, 0);
    lod.addLevel(farGroup, FAR_LOD);
    add(lod);
  }
  if (tree.star) {
    // The star, seen from across the bay.
    const star = new Mesh(tree.star, decorMaterial());
    star.name = 'azneft-tree-star';
    star.position.copy(foot);
    star.castShadow = !low;
    add(low ? nearAround(star, 0, 650) : star);
  }
  if (tree.decor) {
    // The baubles and beads, in the tree's own shadow (they cast none of their own).
    const ornaments = new Mesh(tree.decor, decorMaterial());
    ornaments.name = 'azneft-tree-ornaments';
    ornaments.position.copy(foot);
    ornaments.receiveShadow = true;
    add(nearAround(ornaments, 380, 0));
  }
  if (parts.length) {
    const merged = mergeGeometries(parts);
    if (merged) {
      const decor = new Mesh(merged, decorMaterial());
      decor.name = 'azneft-tree-base';
      decor.castShadow = true;
      decor.receiveShadow = true;
      add(nearOnly(decor, 380, 0));
    }
  }
  let carpet: Object3D | null = null;
  if (!low) {
    const lawn = new Mesh(carpetGeometry(terrain, top), carpetMaterial());
    lawn.name = 'azneft-net-lights';
    lawn.renderOrder = 1;
    const lod = new LOD();
    lod.name = 'azneft-net-lights-near';
    lod.position.copy(foot);
    lod.addLevel(lawn, 0);
    lod.addLevel(new Object3D(), ISLAND + 450);
    carpet = lod;
    add(lod);
  }
  return { group, carpet };
}
