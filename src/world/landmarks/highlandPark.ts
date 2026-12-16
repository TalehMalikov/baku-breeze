import {
  AdditiveBlending,
  BufferGeometry,
  Color,
  DoubleSide,
  Float32BufferAttribute,
  Group,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  Object3D,
  OctahedronGeometry,
  ShaderMaterial,
} from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { LandmarkData } from '../../data/landmarkData';
import { addFloodlight } from '../../render/patches';
import type { Footprint } from '../buildings';
import { footprintFromRing } from '../collision';
import type { Terrain } from '../terrain';
import { MeshBuilder, type ProfilePoint, type V2 } from './meshBuilder';
import { stoneMaterial } from './stone';

/** Animation time for the Eternal Flame, seconds. */
export const flameUniforms = { flameTime: { value: 0 } };

const COLUMN_RADIUS = 3.6;
const COLUMN_HEIGHT = 12;

/**
 * Highland Park (Dağüstü Park): the Eternal Flame memorial at the end of
 * Martyrs' Lane, and the lane's rows of black granite graves, each with a
 * portrait on its headstone and red carnations on its slab.
 */
export function createHighlandPark(data: LandmarkData, terrain: Terrain): { group: Group; footprints: Footprint[] } {
  const group = new Group();
  group.name = 'highland-park';
  const flame = createEternalFlame(data.eternalFlame, terrain);
  group.add(flame.group);
  group.add(createGraves(data.martyrsGraves, terrain));
  return { group, footprints: flame.footprints };
}

/** An eight-pointed star of two overlapping squares: points at radius r. */
function star(cx: number, cz: number, r: number, phase = 0): V2[] {
  const inner = (r * Math.cos(Math.PI / 4)) / Math.cos(Math.PI / 8);
  const out: V2[] = [];
  for (let i = 0; i < 16; i++) {
    const a = phase + (i / 16) * Math.PI * 2;
    const rr = i % 2 === 0 ? r : inner;
    out.push([cx + rr * Math.cos(a), cz + rr * Math.sin(a)]);
  }
  return out;
}

/**
 * The Eternal Flame: a stepped eight-pointed star in granite, eight white
 * columns carrying a ring and a gilded, eight-sided dome, and the flame
 * burning in a bronze star-shaped basin in the middle.
 */
function createEternalFlame(memorial: LandmarkData['eternalFlame'], terrain: Terrain): { group: Group; footprints: Footprint[] } {
  const group = new Group();
  group.name = 'eternal-flame';
  const [cx, cz] = memorial.center;
  const y0 = terrain.minHeightUnder(memorial.ring) - 0.1;

  const granite = stoneMaterial('granite', { tint: 0x9a8a84, roughness: 0.5 });
  const base = new MeshBuilder();
  base.ground = y0;
  const steps = [7.6, 6.6, 5.6];
  steps.forEach((r, i) => {
    const ring = star(cx, cz, r);
    base.prism(ring, y0 + i * 0.32 - (i === 0 ? 0.6 : 0), y0 + (i + 1) * 0.32);
    base.cap(ring, y0 + (i + 1) * 0.32);
  });
  const top = y0 + steps.length * 0.32;
  const baseMesh = new Mesh(base.build(), granite);
  baseMesh.receiveShadow = true;
  baseMesh.castShadow = true;
  group.add(baseMesh);

  // Columns stand on the star's points, under a ring beam.
  const marble = stoneMaterial('marble', { roughness: 0.4 });
  const frame = new MeshBuilder();
  frame.ground = top;
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    const x = cx + Math.cos(a) * COLUMN_RADIUS;
    const z = cz + Math.sin(a) * COLUMN_RADIUS;
    frame.box(x, z, top, top + 0.5, 0.95, 0.95, a);
    frame.lathe(x, z, [
      { r: 0.3, y: top + 0.5 },
      { r: 0.26, y: top + COLUMN_HEIGHT - 0.6 },
      { r: 0.38, y: top + COLUMN_HEIGHT - 0.2 },
      { r: 0.38, y: top + COLUMN_HEIGHT },
    ], 8, { faceted: true, phase: a });
  }
  const beamOuter = star(cx, cz, COLUMN_RADIUS + 0.7, 0);
  frame.prism(beamOuter, top + COLUMN_HEIGHT, top + COLUMN_HEIGHT + 1.1);
  frame.cap(beamOuter, top + COLUMN_HEIGHT + 1.1);
  frame.cap(beamOuter, top + COLUMN_HEIGHT, false);
  const frameMesh = new Mesh(frame.build(), marble);
  frameMesh.castShadow = true;
  frameMesh.receiveShadow = true;
  group.add(frameMesh);

  // The gilded dome with its spire, and the basin.
  const gold = new MeshStandardMaterial({ color: 0xd8aa48, metalness: 1, roughness: 0.28 });
  addFloodlight(gold, 0.35, 12);
  const dome = new MeshBuilder();
  dome.ground = top;
  const d0 = top + COLUMN_HEIGHT + 1.1;
  const profile: ProfilePoint[] = [];
  for (let i = 0; i <= 10; i++) {
    const t = (i / 10) * (Math.PI / 2);
    profile.push({ r: (COLUMN_RADIUS + 0.4) * Math.cos(t) ** 0.9, y: d0 + 4.2 * Math.sin(t) ** 1.2 });
  }
  profile.push({ r: 0.18, y: d0 + 4.4 }, { r: 0.12, y: d0 + 6.2 }, { r: 0, y: d0 + 6.6 });
  dome.lathe(cx, cz, profile, 8, { faceted: true });
  dome.lathe(cx, cz, [
    { r: 1.7, y: top },
    { r: 1.9, y: top + 0.55 },
    { r: 1.5, y: top + 0.75 },
    { r: 0, y: top + 0.75 },
  ], 16, { faceted: true });
  const domeMesh = new Mesh(dome.build(), gold);
  domeMesh.castShadow = true;
  group.add(domeMesh);

  const fire = new Mesh(flameGeometry(cx, top + 0.7, cz), flameMaterial());
  fire.frustumCulled = false;
  fire.renderOrder = 10;
  fire.name = 'eternal-flame-fire';
  group.add(fire);

  return { group, footprints: [footprintFromRing(star(cx, cz, steps[steps.length - 1]))] };
}

/** Three crossed upright quads around the flame's axis; uv.y runs up. */
function flameGeometry(x: number, y: number, z: number): BufferGeometry {
  const pos: number[] = [];
  const uv: number[] = [];
  const w = 1.0;
  const h = 3.4;
  for (let k = 0; k < 3; k++) {
    const a = (k / 3) * Math.PI;
    const dx = Math.cos(a) * w;
    const dz = Math.sin(a) * w;
    const quad = [
      [x - dx, y, z - dz, 0, 0],
      [x + dx, y, z + dz, 1, 0],
      [x + dx, y + h, z + dz, 1, 1],
      [x - dx, y, z - dz, 0, 0],
      [x + dx, y + h, z + dz, 1, 1],
      [x - dx, y + h, z - dz, 0, 1],
    ];
    for (const [px, py, pz, u, v] of quad) {
      pos.push(px, py, pz);
      uv.push(u + k * 1.7, v);
    }
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new Float32BufferAttribute(uv, 2));
  return g;
}

function flameMaterial(): ShaderMaterial {
  return new ShaderMaterial({
    uniforms: { flameTime: flameUniforms.flameTime },
    vertexShader: /* glsl */ `
varying vec2 vUv;
void main() {
	vUv = uv;
	gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );
}`,
    fragmentShader: /* glsl */ `
uniform float flameTime;
varying vec2 vUv;
float h21( vec2 p ) { return fract( sin( dot( p, vec2( 127.1, 311.7 ) ) ) * 43758.5453 ); }
float vnoise( vec2 p ) {
	vec2 i = floor( p );
	vec2 f = fract( p );
	f = f * f * ( 3.0 - 2.0 * f );
	return mix( mix( h21( i ), h21( i + vec2( 1, 0 ) ), f.x ), mix( h21( i + vec2( 0, 1 ) ), h21( i + vec2( 1, 1 ) ), f.x ), f.y );
}
void main() {
	float x = fract( vUv.x ) - 0.5;
	float y = vUv.y;
	float t = flameTime;
	float n = vnoise( vec2( vUv.x * 5.0, y * 4.0 - t * 3.2 ) ) * 0.65 + vnoise( vec2( vUv.x * 11.0, y * 9.0 - t * 5.5 ) ) * 0.35;
	x += ( n - 0.5 ) * 0.35 * y;
	float width = 0.42 * ( 1.0 - y ) * ( 0.75 + 0.5 * n );
	float body = smoothstep( width, width * 0.25, abs( x ) ) * smoothstep( 1.0, 0.55, y + ( n - 0.5 ) * 0.45 ) * smoothstep( 0.0, 0.06, y );
	vec3 c = mix( vec3( 1.0, 0.28, 0.03 ), vec3( 1.0, 0.86, 0.45 ), body * body );
	gl_FragColor = vec4( c * body * 2.4, 1.0 );
	#include <tonemapping_fragment>
	#include <colorspace_fragment>
}`,
    transparent: true,
    blending: AdditiveBlending,
    depthWrite: false,
    side: DoubleSide,
  });
}

/**
 * Graves in two rows along each walk: a polished black slab with red
 * carnations, and a headstone at its head (local -Z) with the portrait facing
 * the path (local +Z).
 */
function createGraves(graves: number[], terrain: Terrain): Group {
  const group = new Group();
  group.name = 'martyrs-lane-graves';
  const count = graves.length / 3;
  if (!count) return group;

  const slab = boxGeometry(0.95, 0.24, 1.85, 0, 0.12, 0.1);
  const head = boxGeometry(0.82, 1.3, 0.16, 0, 0.78, -0.86);
  const portrait = boxGeometry(0.42, 0.55, 0.02, 0, 0.95, -0.775);
  const black = new Color(0x0d0d0f);
  const light = new Color(0x6e6a66);
  paint(slab, black);
  paint(head, black);
  paint(portrait, light);
  const stone = mergeGeometries([slab, head, portrait])!;
  const granite = new MeshStandardMaterial({ vertexColors: true, roughness: 0.22, metalness: 0.05 });
  const stones = new InstancedMesh(stone, granite, count);
  stones.name = 'graves';
  stones.castShadow = true;
  stones.receiveShadow = true;

  // A bunch of carnations on each slab: a few blooms on short stems.
  const blooms: BufferGeometry[] = [];
  for (let k = 0; k < 9; k++) {
    const a = k * 2.4;
    const r = 0.05 + 0.045 * (k % 3);
    const bloom = new OctahedronGeometry(0.042, 0);
    bloom.scale(1, 0.7, 1);
    bloom.translate(Math.cos(a) * r, 0.265 + 0.018 * (k % 2), 0.2 + Math.sin(a) * r * 1.8);
    blooms.push(bloom);
  }
  const flowers = new InstancedMesh(mergeGeometries(blooms)!, new MeshStandardMaterial({ color: 0xb3121c, roughness: 0.7 }), count);
  flowers.name = 'carnations';

  const o = new Object3D();
  const m = new Matrix4();
  for (let i = 0; i < count; i++) {
    const x = graves[i * 3];
    const z = graves[i * 3 + 1];
    o.position.set(x, terrain.heightAt(x, z), z);
    o.rotation.set(0, (graves[i * 3 + 2] * Math.PI) / 180, 0);
    o.updateMatrix();
    m.copy(o.matrix);
    stones.setMatrixAt(i, m);
    flowers.setMatrixAt(i, m);
  }
  stones.computeBoundingSphere();
  flowers.computeBoundingSphere();
  group.add(stones, flowers);
  return group;
}

/** An axis-aligned box of size (w, h, d) centered at (x, y, z), non-indexed. */
function boxGeometry(w: number, h: number, d: number, x: number, y: number, z: number): BufferGeometry {
  const mb = new MeshBuilder();
  mb.floodlit = false;
  mb.box(x, z, y - h / 2, y + h / 2, w, d, 0, true);
  const g = mb.build();
  g.deleteAttribute('glow');
  return g;
}

function paint(g: BufferGeometry, c: Color): void {
  const n = g.getAttribute('position').count;
  const colors = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) colors.set([c.r, c.g, c.b], i * 3);
  g.setAttribute('color', new Float32BufferAttribute(colors, 3));
}
