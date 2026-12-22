import {
  BoxGeometry,
  BufferGeometry,
  Color,
  CylinderGeometry,
  DoubleSide,
  Float32BufferAttribute,
  Group,
  InstancedMesh,
  LatheGeometry,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  Points,
  Quaternion,
  ShaderMaterial,
  ShapeUtils,
  Vector2,
  Vector3,
  type Camera,
} from 'three';
import type { PropsData } from '../data/propsData';
import { bakeLampLight } from '../render/lampLight';
import { cityLightUniforms, patchMaterial } from '../render/patches';
import { promenadeFurniture, promenadeGround, type PromenadeKind } from './boulevard';
import { FLOWERS, grandLamp, GRAND_GLOBE_HEIGHT, hedge, modernBench, planter, ringBin, thuja, TULIP_HEAD_HEIGHT, tulipLamp } from './boulevardProps';
import { carriageway } from './carriageway';
import { posts } from './posts';
import { propCleared } from './propClearings';
import { at, GALVANIZED, GLASS, globe, IRON, merge, part, tilted, WOOD } from './propKit';
import { tarqovuFurnished } from './tarqovu/layout';
import type { Terrain } from './terrain';

const CHUNK = 250;
const DRAW_DISTANCE = 420; // meters to a chunk's edge (in 3D); beyond it lamps are just far lights
/** Nearer limits for the small things, a few pixels across beyond them, by mesh name. */
const SMALL_DISTANCE: Record<string, number> = { bench: 220, benchModern: 220, barrel: 200, ringBin: 200, planter: 200, planterRed: 200, thuja: 240, hedge: 150 };

/**
 * The cast-iron lamp of Baku's center and the Boulevard: a fluted post on a
 * plinth, scrolled arms, and three frosted globes. Local +Z faces the road.
 */
function classicLamp(): BufferGeometry {
  // Open six-sided cylinders and twenty-face globes: there are thousands of these lamps.
  const tube = (top: number, bottom: number, h: number, capped = false) => new CylinderGeometry(top, bottom, h, 6, 1, !capped);
  const parts = [
    part(at(tube(0.2, 0.24, 0.55, true), 0, 0.27, 0), IRON),
    part(at(tube(0.14, 0.18, 0.25, true), 0, 0.67, 0), IRON),
    part(at(tube(0.055, 0.075, 3.3), 0, 2.4, 0), IRON),
    part(at(tube(0.1, 0.07, 0.18, true), 0, 4.05, 0), IRON),
    part(at(tube(0.025, 0.025, 1.2), 0, 4.15, 0, Math.PI / 2), IRON),
    part(at(tube(0.03, 0.05, 0.5), 0, 4.4, 0), IRON),
  ];
  for (const x of [-0.6, 0.6]) {
    parts.push(part(at(tube(0.03, 0.03, 0.3), x, 4.02, 0), IRON));
    parts.push(part(at(tube(0.06, 0.09, 0.08, true), x, 3.84, 0), IRON));
    parts.push(part(at(globe(0.19), x, 3.62, 0), GLASS, 1));
  }
  parts.push(part(at(tube(0.06, 0.09, 0.08, true), 0, 4.66, 0), IRON));
  parts.push(part(at(globe(0.21), 0, 4.9, 0), GLASS, 1));
  return merge(parts);
}

/** A tall galvanized street light with an arm reaching over the road (+Z) and an LED head. */
function modernLamp(): BufferGeometry {
  return merge([
    part(at(new CylinderGeometry(0.16, 0.18, 0.5, 8), 0, 0.25, 0), GALVANIZED),
    part(at(new CylinderGeometry(0.06, 0.1, 8.2, 8), 0, 4.35, 0), GALVANIZED),
    part(at(new CylinderGeometry(0.04, 0.05, 1.7, 6), 0, 8.45, 0.75, Math.PI / 2, Math.PI / 2), GALVANIZED),
    part(at(new BoxGeometry(0.3, 0.1, 0.7), 0, 8.45, 1.8), GALVANIZED),
    part(at(new BoxGeometry(0.24, 0.02, 0.58), 0, 8.39, 1.8), GLASS, 1),
  ]);
}

/**
 * A park bench, facing +Z: cast-iron side frames (front leg, a rear leg that
 * sweeps up into the reclined back, an armrest) carrying a slightly dished
 * seat of wooden slats and a slatted back.
 */
function bench(): BufferGeometry {
  const parts: BufferGeometry[] = [];
  const recline = -0.28; // radians the back leans away from the sitter
  for (const x of [-0.82, 0.82]) {
    parts.push(part(tilted(0.05, 0.42, 0.06, -0.08, x, 0.21, 0.2), IRON)); // front leg
    parts.push(part(tilted(0.05, 0.44, 0.06, 0.12, x, 0.22, -0.2), IRON)); // rear leg
    parts.push(part(tilted(0.05, 0.05, 0.5, 0.06, x, 0.41, 0), IRON)); // seat rail
    parts.push(part(tilted(0.05, 0.5, 0.05, recline, x, 0.68, -0.29), IRON)); // back support
    parts.push(part(tilted(0.06, 0.04, 0.5, 0, x, 0.66, 0.02), IRON)); // armrest
    parts.push(part(tilted(0.04, 0.22, 0.04, 0, x, 0.54, 0.22), IRON)); // armrest post
  }
  // Seat slats, front ones a touch higher, the front edge rounded down.
  for (let k = 0; k < 5; k++) parts.push(part(tilted(1.76, 0.032, 0.075, 0.06, 0, 0.455 - k * 0.006, 0.2 - k * 0.095), WOOD));
  parts.push(part(tilted(1.76, 0.03, 0.05, 0.7, 0, 0.44, 0.26), WOOD));
  // Back slats, following the recline.
  for (let k = 0; k < 3; k++) {
    const h = 0.58 + k * 0.13;
    parts.push(part(tilted(1.76, 0.085, 0.028, recline, 0, h, -0.235 - (h - 0.58) * Math.tan(-recline)), WOOD));
  }
  return merge(parts);
}

const BIN_WHITE = new Color('#ecebe6');
const BIN_STEEL = new Color('#7d8185');

/** The Boulevard's drum bin: a white barrel under a steel lid with a round opening. */
function drumBin(): BufferGeometry {
  const profile = [
    [0.0, 0.0],
    [0.22, 0.0],
    [0.27, 0.06],
    [0.3, 0.3],
    [0.3, 0.5],
    [0.27, 0.78],
    [0.24, 0.84],
  ].map(([r, y]) => new Vector2(r, y));
  const body = new LatheGeometry(profile, 14);
  return merge([
    part(body, BIN_WHITE),
    part(at(new CylinderGeometry(0.245, 0.245, 0.03, 14, 1, true), 0, 0.855, 0), BIN_STEEL),
    part(at(new CylinderGeometry(0.245, 0.245, 0.012, 14), 0, 0.845, 0), BIN_STEEL),
    part(at(new CylinderGeometry(0.11, 0.11, 0.01, 10), 0, 0.853, 0), new Color('#141516')),
  ]);
}

/**
 * Props are lit like everything else, and their lamp glass glows warm after
 * dark (lit = 1). Foliage (lit = -1: clipped shrubs; -2: flower beds) gets a
 * fine leafy texture in color and relief, fading out with distance.
 */
export function propMaterial(): MeshStandardMaterial {
  const material = new MeshStandardMaterial({ vertexColors: true, roughness: 0.55, metalness: 0.35 });
  patchMaterial(material, 'prop-lights', (shader) => {
    shader.uniforms.cityLights = cityLightUniforms.cityLights;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float lit;\nvarying float vLit;\nvarying vec3 vLeafPos;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvLit = lit;\nvLeafPos = position;');
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        /* glsl */ `#include <common>
uniform float cityLights;
varying float vLit;
varying vec3 vLeafPos;
float leafHash( vec3 p ) {
	return fract( sin( dot( p, vec3( 127.1, 311.7, 74.7 ) ) ) * 43758.5453 );
}
float leafNoise( vec3 p ) {
	vec3 i = floor( p );
	vec3 f = fract( p );
	f = f * f * ( 3.0 - 2.0 * f );
	return mix(
		mix( mix( leafHash( i ), leafHash( i + vec3( 1.0, 0.0, 0.0 ) ), f.x ), mix( leafHash( i + vec3( 0.0, 1.0, 0.0 ) ), leafHash( i + vec3( 1.0, 1.0, 0.0 ) ), f.x ), f.y ),
		mix( mix( leafHash( i + vec3( 0.0, 0.0, 1.0 ) ), leafHash( i + vec3( 1.0, 0.0, 1.0 ) ), f.x ), mix( leafHash( i + vec3( 0.0, 1.0, 1.0 ) ), leafHash( i + vec3( 1.0, 1.0, 1.0 ) ), f.x ), f.y ),
		f.z );
}`,
      )
      .replace(
        '#include <color_fragment>',
        /* glsl */ `#include <color_fragment>
float leafH = 0.0;
if ( vLit < -0.5 ) {
	// Sprays of leaves: two octaves of noise, the gaps between them dark.
	float near = 1.0 - smoothstep( 0.01, 0.04, length( fwidth( vLeafPos ) ) );
	leafH = ( 0.6 * leafNoise( vLeafPos * 11.0 ) + 0.4 * leafNoise( vLeafPos * 29.0 + 3.7 ) ) * near;
	if ( vLit < -1.5 ) {
		// Flower beds: the vertex color is the blooms', scattered among leaves; from afar, their average.
		float bloom = leafNoise( vLeafPos * 58.0 + 1.3 );
		float share = mix( 0.45, smoothstep( 0.52, 0.62, bloom ), near );
		diffuseColor.rgb = mix( vec3( 0.06, 0.15, 0.04 ), diffuseColor.rgb, share );
		leafH = max( leafH, bloom * near );
	}
	diffuseColor.rgb *= mix( 1.0, 0.45 + 1.1 * leafH, near );
}`,
      )
      .replace(
        '#include <normal_fragment_maps>',
        /* glsl */ `#include <normal_fragment_maps>
if ( vLit < -0.5 ) {
	// Relief from the leaves' height (surface gradient), so the sun picks out the sprays.
	vec3 sp = - vViewPosition;
	vec3 sx = dFdx( sp );
	vec3 sy = dFdy( sp );
	vec2 dh = vec2( dFdx( leafH ), dFdy( leafH ) ) * 0.06;
	vec3 r1 = cross( sy, normal );
	vec3 r2 = cross( normal, sx );
	float det = dot( sx, r1 );
	normal = normalize( abs( det ) * normal - sign( det ) * ( dh.x * r1 + dh.y * r2 ) );
}`,
      )
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nif ( vLit > 0.5 ) roughnessFactor = 0.2;\nif ( vLit < -0.5 ) roughnessFactor = 0.9;')
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nif ( vLit > 0.5 ) metalnessFactor = 0.0;\nif ( vLit < -0.5 ) metalnessFactor = 0.0;')
      .replace(
        '#include <emissivemap_fragment>',
        // Dimmer far away: dozens of lanterns a few pixels apart would bloom together into a haze.
        '#include <emissivemap_fragment>\ntotalEmissiveRadiance += vec3( 1.0, 0.78, 0.5 ) * max( vLit, 0.0 ) * cityLights * 2.4 * mix( 1.0, 0.25, smoothstep( 80.0, 350.0, length( vViewPosition ) ) );',
      );
  });
  return material;
}

/**
 * Pools a landmark draws itself, with its own jets (world x/z rings): fountains
 * whose middle lies inside one are skipped here. Filled in while the city is built.
 */
export const landmarkFountains: [number, number][][] = [];

/**
 * Where a landmark built before the furniture stands (its walls, pools or a
 * fountain's basin): the processed props' lamps and benches there are left out.
 */
const clearedFurniture: ((x: number, z: number) => boolean)[] = [];
export function clearFurniture(test: (x: number, z: number) => boolean): void {
  clearedFurniture.push(test);
}
const furnitureCleared = (x: number, z: number) => clearedFurniture.some((test) => test(x, z));

/** Lamps a landmark sets out itself (kind as in props.lamps), added while the city is built. */
const addedLamps: { x: number; z: number; heading: number; kind: number }[] = [];
export function addLamps(lamps: readonly { x: number; z: number; heading: number; kind: number }[]): void {
  addedLamps.push(...lamps);
}

function insideRing(x: number, z: number, ring: [number, number][]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, zi] = ring[i];
    const [xj, zj] = ring[j];
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

/** Fountain basins (stone rim, water) from OSM outlines or points, with jets of water. */
function fountains(list: number[][], scale: number, terrain: Terrain): Group {
  const group = new Group();
  group.name = 'fountains';
  const rimParts: BufferGeometry[] = [];
  const waterParts: BufferGeometry[] = [];
  const jets: { x: number; y: number; z: number; h: number }[] = [];
  const stone = new Color('#d9cfbd');
  for (const f of list) {
    let ring: Vector2[];
    if (f.length === 2) {
      const cx = f[0] * scale;
      const cz = f[1] * scale;
      ring = Array.from({ length: 24 }, (_, k) => new Vector2(cx + Math.cos((k / 24) * Math.PI * 2) * 2.4, cz + Math.sin((k / 24) * Math.PI * 2) * 2.4));
    } else {
      ring = [];
      for (let i = 0; i < f.length; i += 2) ring.push(new Vector2(f[i] * scale, f[i + 1] * scale));
    }
    if (ring.length < 3) continue;
    if (ShapeUtils.isClockWise(ring)) ring.reverse();
    const cx = ring.reduce((s, p) => s + p.x, 0) / ring.length;
    const cz = ring.reduce((s, p) => s + p.y, 0) / ring.length;
    if (landmarkFountains.some((r) => insideRing(cx, cz, r))) continue;
    const ground = Math.min(...ring.map((p) => terrain.heightAt(p.x, p.y)));
    const rimTop = ground + 0.5;
    // Rim: an outer wall, a flat top 0.35 m wide, and an inner wall down to the water.
    const inner = ring.map((p) => {
      const d = new Vector2(cx - p.x, cz - p.y);
      const l = d.length();
      return l > 0.7 ? p.clone().add(d.multiplyScalar(0.35 / l)) : p.clone();
    });
    const pos: number[] = [];
    const quad = (a: Vector3, b: Vector3, c: Vector3, d: Vector3) => pos.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z, a.x, a.y, a.z, c.x, c.y, c.z, d.x, d.y, d.z);
    for (let i = 0; i < ring.length; i++) {
      const j = (i + 1) % ring.length;
      const [a, b, ia, ib] = [ring[i], ring[j], inner[i], inner[j]];
      quad(new Vector3(a.x, ground - 0.3, a.y), new Vector3(b.x, ground - 0.3, b.y), new Vector3(b.x, rimTop, b.y), new Vector3(a.x, rimTop, a.y));
      quad(new Vector3(a.x, rimTop, a.y), new Vector3(b.x, rimTop, b.y), new Vector3(ib.x, rimTop, ib.y), new Vector3(ia.x, rimTop, ia.y));
      quad(new Vector3(ia.x, rimTop, ia.y), new Vector3(ib.x, rimTop, ib.y), new Vector3(ib.x, ground + 0.1, ib.y), new Vector3(ia.x, ground + 0.1, ia.y));
    }
    const rim = new BufferGeometry();
    rim.setAttribute('position', new Float32BufferAttribute(pos, 3));
    rim.computeVertexNormals();
    rimParts.push(part(rim, stone));
    const water: number[] = [];
    for (const [a, b, c] of ShapeUtils.triangulateShape(inner, [])) {
      for (const k of [a, c, b]) water.push(inner[k].x, ground + 0.32, inner[k].y);
    }
    const w = new BufferGeometry();
    w.setAttribute('position', new Float32BufferAttribute(water, 3));
    w.computeVertexNormals();
    waterParts.push(w);
    const size = Math.sqrt(Math.abs(ShapeUtils.area(ring)));
    jets.push({ x: cx, y: ground + 0.3, z: cz, h: Math.min(Math.max(size * 0.35, 1.2), 5) });
  }
  if (!rimParts.length) return group;
  const rim = new Mesh(merge(rimParts), new MeshStandardMaterial({ vertexColors: true, roughness: 0.8, metalness: 0 }));
  rim.castShadow = rim.receiveShadow = true;
  const water = new Mesh(merge(waterParts), new MeshStandardMaterial({ color: '#1d3f48', roughness: 0.04, metalness: 0.3 }));
  water.receiveShadow = true;
  group.add(rim, water);

  // Jets: tapered translucent columns whose streaks rise and fall.
  const jetGeo = new CylinderGeometry(0.04, 0.22, 1, 10, 1, true);
  jetGeo.translate(0, 0.5, 0);
  const jetMaterial = new ShaderMaterial({
    uniforms: { time: jetUniforms.jetTime, cityLights: cityLightUniforms.cityLights },
    vertexShader: /* glsl */ `
varying vec2 vUv;
void main() {
	vUv = uv;
	gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4( position, 1.0 );
}`,
    fragmentShader: /* glsl */ `
uniform float time;
uniform float cityLights;
varying vec2 vUv;
void main() {
	float streak = 0.55 + 0.45 * sin( vUv.x * 50.0 + sin( vUv.x * 13.0 ) * 3.0 ) * sin( vUv.y * 9.0 - time * 7.0 + vUv.x * 20.0 );
	float alpha = streak * ( 0.35 + 0.4 * vUv.y ) * smoothstep( 1.0, 0.85, vUv.y );
	// Unlit, so dim it at night (when the exposure is up): lit from below, not glowing.
	vec3 color = mix( vec3( 0.85, 0.9, 0.95 ), vec3( 1.0, 0.85, 0.6 ) * 0.3, clamp( cityLights / 0.7, 0.0, 1.0 ) );
	gl_FragColor = vec4( color, alpha );
	#include <tonemapping_fragment>
	#include <colorspace_fragment>
}`,
    transparent: true,
    depthWrite: false,
    side: DoubleSide,
  });
  const jetMesh = new InstancedMesh(jetGeo, jetMaterial, jets.length);
  const m = new Matrix4();
  jets.forEach((j, k) => jetMesh.setMatrixAt(k, m.makeScale(1, j.h, 1).setPosition(j.x, j.y, j.z)));
  jetMesh.computeBoundingSphere();
  group.add(jetMesh);
  return group;
}

export const jetUniforms = { jetTime: { value: 0 } };

/**
 * Every lamp as a small bright point for the night city seen from afar (the
 * pools of light they throw are in the lamp map). The points fade in where the
 * lamp models are about to be dropped, and fade out into the haze.
 */
function farLights(lamps: { x: number; z: number; kind: number; heading: number }[], terrain: Terrain): Points {
  const positions = new Float32Array(lamps.length * 3);
  lamps.forEach((l, k) => {
    const h = (l.heading * Math.PI) / 180;
    // At the lanterns: the classic lamp's globes, the modern lamp's head out over the road, the Boulevard lamps' heads and globes.
    const reach = l.kind === 1 ? 1.8 : 0;
    positions[k * 3] = l.x + Math.sin(h) * reach;
    positions[k * 3 + 1] = terrain.heightAt(l.x, l.z) + [3.7, 8.35, TULIP_HEAD_HEIGHT, GRAND_GLOBE_HEIGHT][l.kind];
    positions[k * 3 + 2] = l.z + Math.cos(h) * reach;
  });
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(positions, 3));
  g.computeBoundingSphere();
  const material = new ShaderMaterial({
    uniforms: { cityLights: cityLightUniforms.cityLights, pixelRatio: { value: Math.min(window.devicePixelRatio, 2) } },
    vertexShader: /* glsl */ `
uniform float pixelRatio;
varying float vFade;
void main() {
	vec4 mv = modelViewMatrix * vec4( position, 1.0 );
	float d = - mv.z;
	vFade = smoothstep( 200.0, 430.0, d ) * ( 1.0 - smoothstep( 2500.0, 6500.0, d ) );
	gl_PointSize = clamp( 1100.0 / d, 1.5, 3.0 ) * pixelRatio;
	gl_Position = projectionMatrix * mv;
}`,
    fragmentShader: /* glsl */ `
uniform float cityLights;
varying float vFade;
void main() {
	float r = length( gl_PointCoord - 0.5 ) * 2.0;
	float a = ( 1.0 - smoothstep( 0.35, 1.0, r ) ) * vFade * min( cityLights * 1.6, 1.0 );
	gl_FragColor = vec4( vec3( 1.0, 0.8, 0.55 ) * 1.1, a );
	#include <tonemapping_fragment>
	#include <colorspace_fragment>
}`,
    // Blended, not added: where rows of lamps line up in the distance they mustn't pile up into a blob.
    transparent: true,
    depthWrite: false,
  });
  const points = new Points(g, material);
  points.name = 'far-lamp-lights';
  points.renderOrder = 5;
  return points;
}

interface Chunk {
  cx: number;
  cz: number;
  meshes: InstancedMesh[];
  /** Each mesh's draw distance. */
  ranges: number[];
}
const chunks: Chunk[] = [];
const nightOnly: Points[] = []; // far lights, skipped by day

/** Lamp models by kind: classic lantern, modern pole, the Boulevard's double-arm LED lamp and its four-globe lamp. */
const LAMP_KIND: Partial<Record<PromenadeKind, number>> = { tulip: 2, grand: 3 };
/** The other models by name, in the order of their meshes. */
const OTHER = ['bench', 'benchModern', 'barrel', 'ringBin', 'planter', 'planterRed', 'thuja', 'hedge'] as const;

/** How thick each lamp is at a car's height (its plinth), by kind. */
const LAMP_FOOT = [0.2, 0.14, 0.12, 0.26];
/**
 * The others' feet, for collisions: half their length along their own X past which they are only
 * round, and their radius. Clipped shrubs and hedges have none: a car or a walker goes through them.
 */
const FOOT: Partial<Record<(typeof OTHER)[number], readonly [number, number]>> = {
  bench: [0.62, 0.3],
  benchModern: [0.75, 0.29],
  barrel: [0, 0.3],
  ringBin: [0.28, 0.16],
  planter: [0.6, 0.33],
  planterRed: [0.6, 0.33],
};

/** Street lamps (their light is baked into the lamp map), benches, the Boulevard's furniture, and fountains. */
export function createStreetFurniture(props: PropsData, terrain: Terrain): Group {
  const group = new Group();
  group.name = 'street-furniture';
  const s = 1 / props.precision;
  const material = propMaterial();
  const models = [classicLamp(), modernLamp(), tulipLamp(), grandLamp()];
  const others: Record<(typeof OTHER)[number], BufferGeometry> = {
    bench: bench(),
    benchModern: modernBench(),
    barrel: drumBin(),
    ringBin: ringBin(),
    planter: planter(FLOWERS[0]),
    planterRed: planter(FLOWERS[1]),
    thuja: thuja(),
    hedge: hedge(),
  };

  // y, when given, is the height to stand at.
  type Item = { x: number; z: number; heading: number; kind: number; y?: number };
  const buckets = new Map<string, { lamps: Item[][]; others: Map<string, Item[]> }>();
  const bucket = (x: number, z: number) => {
    const key = `${Math.floor(x / CHUNK)},${Math.floor(z / CHUNK)}`;
    let b = buckets.get(key);
    if (!b) buckets.set(key, (b = { lamps: [[], [], [], []], others: new Map() }));
    return b;
  };
  const addOther = (name: string, item: Item) => {
    const list = bucket(item.x, item.z).others;
    let found = list.get(name);
    if (!found) list.set(name, (found = []));
    found.push(item);
  };
  // The Boulevard's promenade has its own lamps and benches, so the generic ones are left off it.
  // So has Tarqovu (Nizami Street), down its middle (tarqovu/furniture.ts).
  const L = props.lamps;
  for (let i = 0; i < L.length; i += 4) {
    const x = L[i] * s;
    const z = L[i + 1] * s;
    // A landmark with lamps of its own (Fountain Square) clears these.
    if (promenadeGround.contains(x, z) || furnitureCleared(x, z) || tarqovuFurnished(x, z) || propCleared(x, z, 'lamps')) continue;
    // (Off the road, where another runs just there.)
    const spot = carriageway.clear(x, z);
    if (spot) bucket(x, z).lamps[L[i + 2]].push({ x: spot[0], z: spot[1], heading: L[i + 3], kind: L[i + 2] });
  }
  for (const lamp of addedLamps) bucket(lamp.x, lamp.z).lamps[lamp.kind].push({ ...lamp });
  const B = props.benches;
  for (let i = 0; i < B.length; i += 3) {
    const x = B[i] * s;
    const z = B[i + 1] * s;
    if (promenadeGround.contains(x, z) || furnitureCleared(x, z) || tarqovuFurnished(x, z)) continue;
    addOther('bench', { x, z, heading: B[i + 2], kind: 0 });
  }
  for (const item of promenadeFurniture()) {
    const lamp = LAMP_KIND[item.kind];
    if (lamp !== undefined) bucket(item.x, item.z).lamps[lamp].push({ ...item, kind: lamp });
    else addOther(item.kind, { ...item, kind: 0 });
  }

  const m = new Matrix4();
  const q = new Quaternion();
  const up = new Vector3(0, 1, 0);
  const one = new Vector3(1, 1, 1);
  const pos = new Vector3();
  // Headings turn the models' +Z toward the road (or path).
  const place = (item: Item, lift: number, scale = one) => {
    q.setFromAxisAngle(up, (item.heading * Math.PI) / 180);
    pos.set(item.x, (item.y ?? terrain.heightAt(item.x, item.z)) + lift, item.z);
    return m.compose(pos, q, scale);
  };
  // Solid where they stand (posts.ts), unless up on a terrace or a roof.
  const solid = (item: Item, foot: readonly [number, number]) => {
    if (item.y !== undefined && Math.abs(item.y - terrain.heightAt(item.x, item.z)) > 1) return;
    posts.across(item.x, item.z, (item.heading * Math.PI) / 180, foot[0], foot[1]);
  };
  const allLamps: Item[] = [];
  for (const [key, b] of buckets) {
    const [gx, gz] = key.split(',').map(Number);
    const chunk: Chunk = { cx: (gx + 0.5) * CHUNK, cz: (gz + 0.5) * CHUNK, meshes: [], ranges: [] };
    b.lamps.forEach((list, kind) => {
      if (!list.length) return;
      const mesh = new InstancedMesh(models[kind], material, list.length);
      mesh.name = 'street-lamps';
      list.forEach((item, k) => {
        mesh.setMatrixAt(k, place(item, -0.05));
        solid(item, [0, LAMP_FOOT[kind]]);
      });
      mesh.castShadow = true;
      chunk.meshes.push(mesh);
      allLamps.push(...list);
    });
    for (const name of OTHER) {
      const list = b.others.get(name);
      if (!list) continue;
      const mesh = new InstancedMesh(others[name], material, list.length);
      mesh.name = name;
      const foot = FOOT[name];
      list.forEach((item, k) => {
        mesh.setMatrixAt(k, place(item, 0));
        if (foot) solid(item, foot);
      });
      mesh.castShadow = true;
      chunk.meshes.push(mesh);
    }
    for (const mesh of chunk.meshes) {
      chunk.ranges.push(SMALL_DISTANCE[mesh.name] ?? DRAW_DISTANCE);
      mesh.computeBoundingSphere();
      mesh.receiveShadow = true;
      group.add(mesh);
    }
    chunks.push(chunk);
  }

  // Their pools of light are baked into one map that the ground and walls read.
  bakeLampLight(allLamps);
  const far = farLights(allLamps, terrain);
  nightOnly.push(far);
  group.add(far);

  group.add(fountains(props.fountains, s, terrain));
  return group;
}

/** Hides small props far from the camera and animates the fountains. */
export function updateStreetFurniture(camera: Camera, altitude: number, seconds: number): void {
  jetUniforms.jetTime.value = seconds;
  const night = cityLightUniforms.cityLights.value > 0.001;
  for (const o of nightOnly) o.visible = night;
  const { x, z } = camera.position;
  const above = Math.max(altitude - 20, 0);
  for (const c of chunks) {
    const dx = Math.max(Math.abs(x - c.cx) - CHUNK / 2, 0);
    const dz = Math.max(Math.abs(z - c.cz) - CHUNK / 2, 0);
    const d = Math.hypot(dx, dz, above);
    for (let i = 0; i < c.meshes.length; i++) c.meshes[i].visible = d < c.ranges[i];
  }
}
