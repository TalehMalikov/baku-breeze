import { AdditiveBlending, BoxGeometry, BufferGeometry, Color, CylinderGeometry, Float32BufferAttribute, Group, LOD, Mesh, MeshBasicMaterial, Object3D, Vector3 } from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { cityLightUniforms, patchMaterial } from '../../render/patches';
import { QUALITY } from '../../render/quality';
import { nearOnly } from '../landmarks/nearOnly';
import type { Terrain } from '../terrain';
import { curtainMaterial } from './curtain';
import { LedBuilder, ledMaterial } from './leds';
import { buildLightCone, type LightConeSpec } from './lightCone';
import { nearAround } from './near';
import { decorMaterial, decorPart } from './materials';

/**
 * Baku's main New Year tree on the island of the Azneft roundabout, where it
 * has stood since 2019: since 2023 a cone of light rather than a fir (20 m in
 * 2023 and 2024, reported 38 m in 2025, when photos show it going up and lit):
 * a white steel frame of ribs and rings round a mast, hung tier on tier with
 * skirts of cool-white drop strings, warm rope lights along the frame, giant
 * red baubles inside, magenta neon diamonds and a gold star (lightCone.ts),
 * standing straight on the lawn, which is carpeted with net lights after dark
 * as on Baku's squares, and lit from its foot by floodlights.
 */

/** The roundabout island's middle (OSM way 270087949) and its radius (12.9 to 14.2 m). */
export const AZNEFT = { x: -145.07, z: 395.1 } as const;
const ISLAND = 12.6;
const CONE = 7.6; // the frame's base ring

const TREE: LightConeSpec = {
  height: 38,
  radius: CONE,
  ribs: 16,
  rings: [0.35, 6.6, 12.3, 17.5, 22.2, 26.5, 30.3, 33.6],
  skirt: 0.74,
  segments: 96,
  baubles: 24,
  diamonds: 6,
  rope: 0.32,
  star: 3.4,
  seed: 1939,
};
/** Phones: fewer ribs and segments, coarser tubes, fewer baubles, and no bulbs but the strings' (no rope lights, diamonds or star bulbs). */
const TREE_LOW: LightConeSpec = { ...TREE, ribs: 12, segments: 48, baubles: 10, diamonds: 0, rope: 0, coarse: true };
/** Phones draw the tree within this many meters of it (computers always: it's seen across the bay). */
const PHONE_NEAR = 650;

const BLACK = new Color(0.04, 0.04, 0.045);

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
	float edge = smoothstep( 0.9, 1.3, r ) * ( 1.0 - smoothstep( ${(ISLAND - 0.8).toFixed(2)}, ${ISLAND.toFixed(2)}, r ) );
	vec3 bulbColor = mix( vec3( 1.0, 0.78, 0.5 ), vec3( 0.85, 0.92, 1.0 ), step( 0.85, h ) );
	vec3 light = bulbColor * bulb * energy * ( 1.6 + 0.6 * h ) * edge;
	// The tree's light falling on the lawn round it.
	light += vec3( 0.9, 0.9, 1.0 ) * 0.07 * exp( - max( r - ${CONE.toFixed(1)}, 0.0 ) / 4.0 ) * ( 1.0 - smoothstep( ${(ISLAND - 1.5).toFixed(2)}, ${ISLAND.toFixed(2)}, r ) );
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
    const r = 0.8 + ((ISLAND - 0.8) * i) / rings;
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

/** The tree at Azneft, built at startup. */
export function createAzneftTree(terrain: Terrain): { group: Group; carpet: Object3D | null } {
  const group = new Group();
  group.name = 'new-year-azneft';
  const low = QUALITY.low;
  // The frame stands level on its footings, on the highest ground under its base ring.
  let top = terrain.heightAt(AZNEFT.x, AZNEFT.z);
  for (let k = 0; k < 16; k++) {
    const a = (k / 16) * Math.PI * 2;
    top = Math.max(top, terrain.heightAt(AZNEFT.x + Math.cos(a) * CONE, AZNEFT.z + Math.sin(a) * CONE));
  }
  const foot = new Vector3(AZNEFT.x, top, AZNEFT.z);
  const leds = new LedBuilder();
  const tree = buildLightCone(low ? TREE_LOW : TREE, low ? null : leds, foot);

  // The frame, baubles and star: seen from across the bay, so always drawn.
  const frame = new Mesh(tree.frame, decorMaterial());
  frame.name = 'azneft-tree-frame';
  frame.position.copy(foot);
  frame.castShadow = !low;
  frame.receiveShadow = true;
  group.add(low ? nearAround(frame, 0, PHONE_NEAR) : frame);
  // The skirts of strings: their cables by day, their bulbs after dark.
  const strings = new Mesh(tree.curtain, curtainMaterial());
  strings.name = 'azneft-tree-strings';
  strings.position.copy(foot);
  strings.renderOrder = 2;
  group.add(low ? nearAround(strings, 0, PHONE_NEAR) : strings);

  // Floodlights in the lawn round the foot, aimed up the frame (computers only).
  const parts: BufferGeometry[] = [];
  if (!low) {
    for (let k = 0; k < 8; k++) {
      const a = ((k + 0.5) / 8) * Math.PI * 2;
      const x = foot.x + Math.cos(a) * (CONE + 1.1);
      const z = foot.z + Math.sin(a) * (CONE + 1.1);
      const y = terrain.heightAt(x, z);
      const fixture = new CylinderGeometry(0.16, 0.16, 0.34, 10).rotateZ(0.6).rotateY(-a);
      parts.push(decorPart(fixture.translate(x, y + 0.22, z), BLACK, 0.4, 0));
      const lens = new CylinderGeometry(0.13, 0.13, 0.02, 10).translate(0, 0.17, 0).rotateZ(0.6).rotateY(-a);
      parts.push(decorPart(lens.translate(x, y + 0.22, z), new Color(1, 0.9, 0.75), 0.2, 1.2));
      parts.push(decorPart(new BoxGeometry(0.1, 0.2, 0.1).translate(x, y + 0.08, z), BLACK, 0.3, 0));
    }
    const merged = mergeGeometries(parts);
    if (merged) {
      const lamps = new Mesh(merged, decorMaterial());
      lamps.name = 'azneft-tree-floods';
      lamps.castShadow = true;
      lamps.receiveShadow = true;
      group.add(nearOnly(lamps, 220, 0));
    }
  }
  const ledGeometry = leds.build();
  if (ledGeometry) {
    const rope = new Mesh(ledGeometry, ledMaterial());
    rope.name = 'azneft-tree-leds';
    rope.renderOrder = 3;
    group.add(rope);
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
    group.add(lod);
  }
  return { group, carpet };
}
