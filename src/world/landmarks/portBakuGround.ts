import {
  AdditiveBlending,
  BufferGeometry,
  DoubleSide,
  Float32BufferAttribute,
  type Group,
  InstancedBufferAttribute,
  InstancedMesh,
  Matrix4,
  MeshStandardMaterial,
  ShaderMaterial,
  ShapeUtils,
  Vector2,
} from 'three';
import { addLandmarkLamps } from '../../render/lampLight';
import { addSkyReflection, cityLightUniforms, patchMaterial } from '../../render/patches';
import type { Footprint } from '../buildings';
import { footprintFromRing } from '../collision';
import { DrapeBuilder } from '../drape';
import { clearFurniture, jetUniforms } from '../streetFurniture';
import { LAYER, surfaceMesh } from '../surfaces';
import type { Terrain } from '../terrain';
import { clearTrees, plantTrees, type TreeSpot } from '../trees';
import { type MeshBuilder, offsetRing, type V2 } from './meshBuilder';
import { nearOnly } from './nearOnly';
import { PB } from './portBakuMaterial';
import { ccw, GALLERY_RING, hash1, insideRing, PARK_PLAZA, PARK_POOLS, PARK_RING, POOL_CENTER, segDist } from './portBakuSite';

/**
 * Port Baku's streets and park, after "Call Heather 100000 - panoramio.jpg"
 * and the other photos on Wikimedia Commons:
 *
 * - Fashion Avenue, the walk along the gallery's shop fronts: a row of young
 *   trees in square grates, stone benches between them and the area's dark
 *   lamps with flat square heads near the kerb.
 * - Port Baku Park: the ring of curved pools round a lawn island, in pale
 *   travertine copings, each pool with a line of umbrella fountains (thin
 *   jets arching out into a bell); tall cypresses and pines on the island;
 *   the park's planting young and mixed (pines, cypresses, olives, locusts
 *   and plane-like broadleaves) instead of a dense wood; the same square-head
 *   lamps and stone benches round the pools and the square.
 *
 * Phones keep the city's own trees, lamps and plain water: nothing here is
 * drawn there.
 */

type TreeSpecies = TreeSpot['species'];

const POOL_RIM = 0.45;
const POOL_TOP = 0.42;
const POOL_WATER = 0.28;
const LAMP_H = 5.6;

/** Lamps and benches go into `b` (Port Baku's material); the water and the fountains are added to `group`. */
export function buildPortBakuGround(b: MeshBuilder, terrain: Terrain, group: Group): Footprint[] {
  b.floodlit = false;
  const footprints: Footprint[] = [];
  const lamps: { x: number; z: number; kind: number; heading: number }[] = [];
  const lamp = (x: number, z: number) => {
    const g = terrain.heightAt(x, z);
    b.ground = g;
    lampPost(b, x, z, g);
    lamps.push({ x, z, kind: 1, heading: 0 });
  };
  const bench = (x: number, z: number, angle: number) => {
    const g = terrain.heightAt(x, z);
    b.tag = [PB.stone, 1, 0, 0];
    b.box(x, z, g - 0.1, g + 0.46, 2.2, 0.62, angle);
  };
  const trees: TreeSpot[] = [];

  // --- Fashion Avenue: along the gallery's front onto the park ---
  const fa = GALLERY_RING[0];
  const fb = GALLERY_RING[1];
  const len = Math.hypot(fb[0] - fa[0], fb[1] - fa[1]);
  const along: V2 = [(fb[0] - fa[0]) / len, (fb[1] - fa[1]) / len];
  const out: V2 = [-along[1], along[0]];
  // Toward the street (away from the gallery's middle).
  if (out[0] * (2120 - fa[0]) + out[1] * (-1060 - fa[1]) > 0) [out[0], out[1]] = [-out[0], -out[1]];
  const at = (s: number, d: number): V2 => [fa[0] + along[0] * s + out[0] * d, fa[1] + along[1] * s + out[1] * d];
  const offFront = (x: number, z: number) => segDist(x, z, fa, fb);
  const onFront = (x: number, z: number, d: number) => {
    const t = (x - fa[0]) * along[0] + (z - fa[1]) * along[1];
    return t > -4 && t < len + 4 && offFront(x, z) < d;
  };
  for (let s = 12; s < len - 6; s += 12) {
    const [x, z] = at(s, 4.6);
    trees.push({ species: 'broadleaf', x, z, scale: 0.72 + 0.12 * hash1(s), bed: 'grate', bedTurn: Math.atan2(-along[1], along[0]) });
    if (Math.round(s / 12) % 2 === 1) {
      const [lx, lz] = at(s + 6, 6.3);
      lamp(lx, lz);
    } else {
      const [bx, bz] = at(s + 6, 4.4);
      bench(bx, bz, Math.atan2(along[1], along[0]));
    }
  }
  clearTrees((x, z) => onFront(x, z, 8.5));
  clearFurniture((x, z) => onFront(x, z, 5.8));

  // --- The park: the pools' ring, the island, the planting ---
  const pools = PARK_POOLS.map(ccw);
  const [cx, cz] = POOL_CENTER;
  const rho = (x: number, z: number) => Math.hypot(x - cx, z - cz);
  const poolsOuter = pools.map((p) => offsetRing(p, POOL_RIM + 1.4));
  const nearPool = (x: number, z: number) => poolsOuter.some((p) => insideRing(x, z, p));
  // The square stays open: only a few trees in its beds.
  const onPlaza = (x: number, z: number) => insideRing(x, z, PARK_PLAZA);
  // The park's trees: none in the water or on the square; the island's go to cypresses and pines (planted below);
  // elsewhere every tree is swapped for a young one of a mixed planting. The clear tests run as the city's trees
  // are made, before the planted spots are taken in, so the swapped ones join them.
  const MIX: [TreeSpecies, number, number][] = [
    ['pine', 0.24, 0.85],
    ['cypress', 0.4, 0.9],
    ['olive', 0.52, 0.8],
    ['acacia', 0.66, 0.75],
    ['broadleaf', 1, 0.7],
  ];
  clearTrees((x, z) => {
    if (!insideRing(x, z, PARK_RING)) return false;
    if (nearPool(x, z) || rho(x, z) < 21.5 || onPlaza(x, z)) return true;
    if (onFront(x, z, 8.5)) return true;
    const h = hash1(Math.round(x * 3.1) * 7.7 + Math.round(z * 2.3));
    // About a third of the old wood is left out: the park is young and open.
    if (h < 0.32) return true;
    const pick = hash1(h * 911.3);
    const [species, , scale] = MIX.find(([, edge]) => pick < edge)!;
    plantTrees([{ species, x, z, scale: scale * (0.85 + 0.3 * hash1(pick * 77.1)) }]);
    return true;
  });
  clearFurniture((x, z) => insideRing(x, z, PARK_RING) && (nearPool(x, z) || rho(x, z) < 21.5));
  // The island: a ring of cypresses with three tall pines in the middle and shrubs round its edge.
  for (let k = 0; k < 9; k++) {
    const t = (k / 9) * Math.PI * 2 + 0.3;
    trees.push({ species: 'cypress', x: cx + Math.cos(t) * 13, z: cz + Math.sin(t) * 13, scale: 1.1 + 0.2 * hash1(k) });
  }
  for (let k = 0; k < 3; k++) {
    const t = (k / 3) * Math.PI * 2 + 1.1;
    trees.push({ species: 'pine', x: cx + Math.cos(t) * 5, z: cz + Math.sin(t) * 5, scale: 1.15 });
  }
  for (let k = 0; k < 28; k++) {
    const t = (k / 28) * Math.PI * 2;
    trees.push({ species: 'shrub', x: cx + Math.cos(t) * 19, z: cz + Math.sin(t) * 19, scale: 0.8 });
  }
  // A few young trees in the square's beds, on its edges.
  for (let i = 0; i < PARK_PLAZA.length; i += 9) {
    const [x, z] = PARK_PLAZA[i];
    trees.push({ species: 'broadleaf', x: x + (cx - x) * 0.06, z: z + (cz - z) * 0.06, scale: 0.65, bed: 'grate' });
  }
  plantTrees(trees);

  // Copings, water and the fountains in the pools.
  const water = new DrapeBuilder(terrain, POOL_WATER, false);
  const jets: { x: number; z: number; y: number; s: number; phase: number }[] = [];
  b.tag = [PB.stone, 1, 0, 0];
  for (const pool of pools) {
    copingAround(b, pool, terrain);
    const contour = pool.map(([x, z]) => new Vector2(x, z));
    for (const [i, j, k] of ShapeUtils.triangulateShape(contour, [])) water.triangle(contour[i].x, contour[i].y, contour[j].x, contour[j].y, contour[k].x, contour[k].y);
    footprints.push(footprintFromRing(offsetRing(pool, POOL_RIM)));
    // Along the pool's middle line (on the ring at its mean radius), umbrella jets every 5 m or so.
    let a0 = Infinity;
    let a1 = -Infinity;
    let rs = 0;
    const base = Math.atan2(pool[0][1] - cz, pool[0][0] - cx);
    for (const [x, z] of pool) {
      let a = Math.atan2(z - cz, x - cx) - base;
      a = Math.atan2(Math.sin(a), Math.cos(a));
      a0 = Math.min(a0, a);
      a1 = Math.max(a1, a);
      rs += rho(x, z);
    }
    const r = rs / pool.length;
    const arc = (a1 - a0) * r;
    const n = Math.max(2, Math.round(arc / 5));
    for (let k = 0; k < n; k++) {
      const a = base + a0 + ((a1 - a0) * (k + 0.5)) / n;
      const x = cx + Math.cos(a) * r;
      const z = cz + Math.sin(a) * r;
      if (!insideRing(x, z, pool)) continue;
      jets.push({ x, z, y: terrain.heightAt(x, z) + POOL_WATER, s: 0.9 + 0.2 * hash1(k + a * 10), phase: k / n });
    }
    // Two benches facing each pool from outside the ring, and a lamp between pools.
    const am = base + (a0 + a1) / 2;
    for (const da of [-0.12, 0.12]) {
      const x = cx + Math.cos(am + da) * (r + 5.2);
      const z = cz + Math.sin(am + da) * (r + 5.2);
      bench(x, z, am + da + Math.PI / 2);
    }
    const al = base + a1 + 0.06;
    lamp(cx + Math.cos(al) * (r + 5.5), cz + Math.sin(al) * (r + 5.5));
  }
  // Lamps along the square's long sides.
  for (let i = 0; i < PARK_PLAZA.length; i += 7) {
    const [x, z] = PARK_PLAZA[i];
    if (rho(x, z) < 32) continue;
    lamp(x, z);
  }
  addLandmarkLamps(lamps);

  const waterGeo = water.build();
  const up = waterGeo.getAttribute('normal');
  for (let i = 0; i < up.count; i++) up.setXYZ(i, 0, 1, 0);
  group.add(surfaceMesh(waterGeo, poolWaterMaterial(), LAYER.roads + 0.6, 'port-baku-pools'));

  const geo = umbrellaGeometry();
  const mesh = new InstancedMesh(geo, umbrellaMaterial(), jets.length);
  const phase = new Float32Array(jets.length);
  const m = new Matrix4();
  jets.forEach((j, k) => {
    mesh.setMatrixAt(k, m.makeScale(j.s, j.s, j.s).setPosition(j.x, j.y, j.z));
    phase[k] = j.phase;
  });
  geo.setAttribute('phase', new InstancedBufferAttribute(phase, 1));
  mesh.name = 'port-baku-fountains';
  mesh.renderOrder = 4;
  group.add(nearOnly(mesh, 700, 250));
  return footprints;
}

/** A lamp of the area's kind: a dark square pole, a flat square head flaring out over a diffuser. */
function lampPost(b: MeshBuilder, x: number, z: number, g: number): void {
  b.tag = [PB.dark, 0, 0, 0];
  b.box(x, z, g, g + 0.5, 0.32, 0.32);
  b.box(x, z, g + 0.5, g + LAMP_H, 0.16, 0.16);
  // The head: a shallow inverted pyramid, its wide top a dark tray.
  const h0 = g + LAMP_H;
  const h1 = h0 + 0.28;
  const lo = 0.22;
  const hi = 0.5;
  const ring = (r: number, y: number): [number, number, number][] => [[x - r, y, z - r], [x + r, y, z - r], [x + r, y, z + r], [x - r, y, z + r]];
  const L = ring(lo, h0);
  const H = ring(hi, h1);
  for (let i = 0; i < 4; i++) {
    const j = (i + 1) % 4;
    const mx = (L[i][0] + L[j][0]) / 2 - x;
    const mz = (L[i][2] + L[j][2]) / 2 - z;
    const l = Math.hypot(mx, mz);
    b.face([L[i], L[j], H[j], H[i]], [mx / l, 0.6, mz / l], [[0, 0], [1, 0], [1, 1], [0, 1]]);
  }
  b.face(H, [0, 1, 0], [[0, 0], [1, 0], [1, 1], [0, 1]]);
  b.tag = [PB.lamp, 0, 0, 0];
  b.face(L, [0, -1, 0], [[0, 0], [1, 0], [1, 1], [0, 1]]);
}

/** Pale travertine coping round a pool (counterclockwise ring): outer face, flat top, inner face down to the water. */
function copingAround(b: MeshBuilder, ring: V2[], terrain: Terrain): void {
  const fine: V2[] = [];
  for (let i = 0; i < ring.length; i++) {
    const [p, q] = [ring[i], ring[(i + 1) % ring.length]];
    const n = Math.max(1, Math.ceil(Math.hypot(q[0] - p[0], q[1] - p[1]) / 2.5));
    for (let k = 0; k < n; k++) fine.push([p[0] + ((q[0] - p[0]) * k) / n, p[1] + ((q[1] - p[1]) * k) / n]);
  }
  const outer = offsetRing(fine, POOL_RIM);
  const h = (p: V2) => terrain.heightAt(p[0], p[1]);
  for (let i = 0; i < fine.length; i++) {
    const j = (i + 1) % fine.length;
    const [a, c, oa, oc] = [fine[i], fine[j], outer[i], outer[j]];
    const [ha, hc, hoa, hoc] = [h(a), h(c), h(oa), h(oc)];
    b.wall(oa[0], oa[1], oc[0], oc[1], hoa - 0.4, hoa + POOL_TOP, hoc - 0.4, hoc + POOL_TOP);
    b.wall(c[0], c[1], a[0], a[1], hc + POOL_WATER - 0.05, hc + POOL_TOP, ha + POOL_WATER - 0.05, ha + POOL_TOP);
    b.face([[oa[0], hoa + POOL_TOP, oa[1]], [oc[0], hoc + POOL_TOP, oc[1]], [c[0], hc + POOL_TOP, c[1]], [a[0], ha + POOL_TOP, a[1]]], [0, 1, 0], [oa, oc, c, a]);
  }
}

/** Dark blue-green water over a pale floor, rippling; after dark lit from the fountains' feet. */
function poolWaterMaterial(): MeshStandardMaterial {
  const material = new MeshStandardMaterial({ color: 0x2c5f66, roughness: 0.05, metalness: 0, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 });
  patchMaterial(material, 'port-baku-pools', (shader) => {
    shader.uniforms.jetTime = jetUniforms.jetTime;
    shader.uniforms.cityLights = cityLightUniforms.cityLights;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vPoolW;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvPoolW = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float jetTime;\nuniform float cityLights;\nvarying vec3 vPoolW;')
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
	{
		vec2 wp = vPoolW.xz;
		float near = 1.0 - smoothstep( 0.3, 2.0, max( fwidth( wp.x ), fwidth( wp.y ) ) );
		vec2 g = vec2( cos( wp.x * 3.1 + wp.y * 1.3 + jetTime * 2.1 ), cos( wp.y * 2.7 - wp.x * 0.9 + jetTime * 1.7 ) ) * 0.05;
		g += vec2( cos( wp.x * 7.3 - wp.y * 4.1 - jetTime * 3.3 ), cos( wp.y * 6.1 + wp.x * 3.7 + jetTime * 2.9 ) ) * 0.03;
		normal = normalize( normal + ( viewMatrix * vec4( g.x, 0.0, g.y, 0.0 ) ).xyz * near );
	}`,
      )
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n\ttotalEmissiveRadiance += vec3( 0.3, 0.62, 0.75 ) * 0.09 * cityLights;')
      .replace(
        '#include <lights_fragment_end>',
        `#if defined( USE_ENVMAP ) && defined( RE_IndirectSpecular )
	radiance *= 1.0 - 0.7 * clamp( cityLights, 0.0, 1.0 );
#endif
#include <lights_fragment_end>`,
      );
  });
  addSkyReflection(material, 0.55);
  return material;
}

/**
 * An umbrella fountain about 2.6 m high and 3.4 m across: thin jets rising
 * from a nozzle and arching out and down into a bell. A lathe of 24 jets
 * (uv.x round it, uv.y along a jet from the nozzle).
 */
function umbrellaGeometry(): BufferGeometry {
  const SEG = 24;
  const STEPS = 10;
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  for (let i = 0; i <= SEG; i++) {
    const a = (i / SEG) * Math.PI * 2;
    for (let k = 0; k <= STEPS; k++) {
      const t = k / STEPS;
      // Up from the nozzle, over and down: the radius grows along the jet, the height rises then falls.
      const r = 1.7 * Math.sin(t * Math.PI * 0.5);
      const y = 2.6 * Math.sin(Math.min(t * 1.25, 1) * Math.PI * 0.62) - 2.6 * Math.max(0, t - 0.55) * 1.7;
      pos.push(Math.cos(a) * r, Math.max(y, 0), Math.sin(a) * r);
      uv.push(i / SEG, t);
    }
  }
  for (let i = 0; i < SEG; i++) {
    for (let k = 0; k < STEPS; k++) {
      const p = i * (STEPS + 1) + k;
      const q = p + STEPS + 1;
      idx.push(p, q, p + 1, p + 1, q, q + 1);
    }
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  return g;
}

/** Thin white streaks of water (24 jets round the bell), shimmering; warm white from the lights below after dark. */
function umbrellaMaterial(): ShaderMaterial {
  return new ShaderMaterial({
    uniforms: { time: jetUniforms.jetTime, cityLights: cityLightUniforms.cityLights },
    vertexShader: /* glsl */ `
attribute float phase;
uniform float time;
varying vec2 vUv;
void main() {
	vUv = uv;
	vec3 p = position;
	float k = 0.92 + 0.08 * sin( time * 1.6 + phase * 6.2832 );
	p.y *= k;
	p.xz *= 0.96 + 0.04 * k;
	gl_Position = projectionMatrix * viewMatrix * modelMatrix * instanceMatrix * vec4( p, 1.0 );
}`,
    fragmentShader: /* glsl */ `
uniform float time;
uniform float cityLights;
varying vec2 vUv;
void main() {
	float jet = abs( fract( vUv.x * 24.0 ) - 0.5 ) * 2.0;
	float fw = fwidth( vUv.x * 24.0 ) * 2.0;
	float line = 1.0 - smoothstep( 0.06, 0.06 + fw, jet );
	float far = smoothstep( 0.4, 1.2, fw );
	line = mix( line, 0.12, far );
	float drops = 0.7 + 0.3 * sin( vUv.y * 40.0 - time * 9.0 + vUv.x * 50.0 );
	float alpha = line * drops * ( 0.12 + 0.22 * vUv.y ) * smoothstep( 1.0, 0.85, vUv.y ) * smoothstep( 0.0, 0.08, vUv.y );
	float night = clamp( cityLights / 0.6, 0.0, 1.0 );
	vec3 color = mix( vec3( 0.88, 0.92, 0.95 ), vec3( 1.0, 0.9, 0.7 ) * ( 0.2 + 0.25 * ( 1.0 - vUv.y ) ), night );
	gl_FragColor = vec4( color * mix( 1.0, alpha * 2.0, night ), mix( alpha, 1.0, night ) );
	#include <tonemapping_fragment>
	#include <colorspace_fragment>
}`,
    transparent: true,
    depthWrite: false,
    side: DoubleSide,
    blending: AdditiveBlending,
  });
}
