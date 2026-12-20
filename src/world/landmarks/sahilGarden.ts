import {
  AdditiveBlending,
  type BufferGeometry,
  CylinderGeometry,
  DoubleSide,
  Group,
  InstancedBufferAttribute,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  ShaderMaterial,
  ShapeUtils,
  Vector2,
} from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { addLampLight } from '../../render/lampLight';
import { addSkyReflection, cityLightUniforms, patchMaterial } from '../../render/patches';
import { QUALITY } from '../../render/quality';
import type { Footprint } from '../buildings';
import { footprintFromRing } from '../collision';
import { DrapeBuilder } from '../drape';
import { GROUND_KIND } from '../groundDetail';
import { clearFurniture, landmarkFountains } from '../streetFurniture';
import { DRAPE_LIFT, LAYER, surfaceMaterial, surfaceMesh } from '../surfaces';
import type { Terrain } from '../terrain';
import { clearTrees, plantTrees, type TreeSpot } from '../trees';
import { siteUniforms } from './crescentSite';
import { MeshBuilder, offsetRing, ringArea, type V2 } from './meshBuilder';
import { nearOnly } from './nearOnly';

/**
 * Sahil garden (Sahil bağı, the old 26 Commissars garden) between Bülbül
 * Avenue, Üzeyir Hacıbəyli, Rəşid Behbudov and Xaqani streets. Its paths,
 * lawns, trees, lamps and benches come from OSM like the rest of the city;
 * this draws what OSM only outlines, as the 2018 and 2023 photos on Commons
 * show it: the round fountain in the middle of the garden, a wide basin with a
 * low pale granite coping and jets round a tall one in the middle, on a round
 * plaza of light granite slabs laid in rings with darker bands; the two long
 * pools east and west of it along the garden's axis, each with a row of small
 * jets; and the clipped round bushes ringing the plaza between the paths.
 * The trees OSM's props put on the plaza or in the water are left out.
 */

/** The plaza's middle (between OSM's fountain and the ring path round it) and its and the basin's radii. */
const C: V2 = [725.6, -781.4];
const PLAZA_R = 19.7;
const BASIN_R = 11.3;
/** The basin's coping: width, height of its top and of the water above the paving. */
const RIM = 0.8;
const RIM_TOP = 0.45;
const WATER = 0.3;
/** The long pools (OSM's natural=water outlines) and their coping. */
const POOLS: V2[][] = [
  [[668.5, -759.6], [699.8, -774.1], [703.4, -766.3], [672.1, -751.8]],
  [[749.3, -797.6], [753.0, -789.3], [785.2, -803.4], [781.5, -811.7]],
];
const POOL_RIM = 0.5;
const POOL_TOP = 0.35;
const POOL_WATER = 0.22;
/** Where the paths come onto the plaza (degrees, atan2 of z and x from its middle): the bushes leave room for them. */
const PATHS = [140.8, -168.2, 62.7, -9.5, -70.5, -118.3];

function inside(x: number, z: number, ring: V2[]): boolean {
  let r = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, zi] = ring[i];
    const [xj, zj] = ring[j];
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) r = !r;
  }
  return r;
}

/** Turns a 4-point pool outline counterclockwise in x/z (the outward-facing order). */
const ccw = (ring: V2[]): V2[] => (ringArea(ring) < 0 ? ring.slice().reverse() : ring);

/** World position of each fragment for the garden's patched materials. */
function withWorld(material: MeshStandardMaterial, key: string, parts: { common?: string; color?: string; roughness?: string; normal?: string; emissive?: string; lights?: string }): void {
  patchMaterial(material, `sahil-garden-${key}`, (shader) => {
    shader.uniforms.cityLights = cityLightUniforms.cityLights;
    shader.uniforms.siteTime = siteUniforms.siteTime;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vGardenWorld;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvGardenWorld = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;');
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        /* glsl */ `#include <common>
uniform float cityLights;
uniform float siteTime;
varying vec3 vGardenWorld;
float gHash( vec2 p ) {
	vec3 q = fract( vec3( p.xyx ) * vec3( 0.1031, 0.1030, 0.0973 ) );
	q += dot( q, q.yzx + 33.33 );
	return fract( ( q.x + q.y ) * q.z );
}
${parts.common ?? ''}`,
      )
      .replace('#include <color_fragment>', `#include <color_fragment>\n${parts.color ?? ''}`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>\n${parts.roughness ?? ''}`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>\n${parts.normal ?? ''}`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>\nif ( cityLights > 0.0 ) {\n${parts.emissive ?? ''}\n}`)
      .replace('#include <lights_fragment_end>', `${parts.lights ?? ''}\n#include <lights_fragment_end>`);
  });
}

export function createSahilGarden(terrain: Terrain): { group: Group; footprints: Footprint[] } {
  const group = new Group();
  group.name = 'sahil-garden';
  const footprints: Footprint[] = [];
  // Phones keep OSM's plain fountain and pools: nothing more to draw there.
  if (QUALITY.low) return { group, footprints };

  const pools = POOLS.map(ccw);
  const basin: V2[] = [];
  for (let k = 0; k < 72; k++) {
    const t = (k / 72) * Math.PI * 2;
    basin.push([C[0] + Math.cos(t) * BASIN_R, C[1] + Math.sin(t) * BASIN_R]);
  }
  const basinRing = ccw(basin);
  landmarkFountains.push(basinRing);
  const near = (x: number, z: number, r: number) => Math.hypot(x - C[0], z - C[1]) < r;
  const poolsOuter = pools.map((p) => offsetRing(p, POOL_RIM + 1.2));
  clearTrees((x, z) => near(x, z, PLAZA_R + 1.6) || poolsOuter.some((p) => inside(x, z, p)));
  const poolsRim = pools.map((p) => offsetRing(p, POOL_RIM + 0.4));
  // Nobody walks through the water: the copings block walking (and the paths OSM draws across it).
  footprints.push(footprintFromRing(offsetRing(basinRing, RIM)), ...pools.map((p) => footprintFromRing(offsetRing(p, POOL_RIM))));
  clearFurniture((x, z) => near(x, z, BASIN_R + RIM + 0.6) || poolsRim.some((p) => inside(x, z, p)));

  group.add(plazaMesh(terrain));

  const stone = new MeshBuilder();
  stone.floodlit = false;
  const water = new DrapeBuilder(terrain, WATER, false);
  const poolWater = new DrapeBuilder(terrain, POOL_WATER, false);
  const jets: { x: number; z: number; y: number; h: number; phase: number; group: number }[] = [];

  copingAround(stone, basinRing, RIM, RIM_TOP, WATER, terrain);
  fill(water, basinRing);
  // The drum in the middle the tall jet rises from.
  const g0 = terrain.heightAt(C[0], C[1]);
  stone.lathe(C[0], C[1], [
    { r: 2.0, y: g0 + WATER - 0.1 },
    { r: 2.0, y: g0 + 0.55 },
    { r: 2.15, y: g0 + 0.62 },
    { r: 2.15, y: g0 + 0.7 },
    { r: 1.2, y: g0 + 0.82 },
    { r: 0.35, y: g0 + 0.9 },
    { r: 0.001, y: g0 + 0.92 },
  ], 24);
  jets.push({ x: C[0], z: C[1], y: g0 + 0.9, h: 7.5, phase: 0, group: 2 });
  for (let k = 0; k < 8; k++) {
    const t = (k / 8) * Math.PI * 2 + 0.2;
    const x = C[0] + Math.cos(t) * 3.4;
    const z = C[1] + Math.sin(t) * 3.4;
    jets.push({ x, z, y: terrain.heightAt(x, z) + WATER, h: 3.6, phase: k / 8, group: 1 });
  }
  for (let k = 0; k < 24; k++) {
    const t = (k / 24) * Math.PI * 2;
    const x = C[0] + Math.cos(t) * 8.6;
    const z = C[1] + Math.sin(t) * 8.6;
    jets.push({ x, z, y: terrain.heightAt(x, z) + WATER, h: 2.2, phase: k / 24, group: 0 });
  }

  // The long pools, a row of jets down each.
  for (const pool of pools) {
    copingAround(stone, pool, POOL_RIM, POOL_TOP, POOL_WATER, terrain);
    fill(poolWater, pool);
    // Down the middle of the long sides.
    let [a, b, c, d] = pool;
    if (Math.hypot(b[0] - a[0], b[1] - a[1]) < Math.hypot(c[0] - b[0], c[1] - b[1])) [a, b, c, d] = [b, c, d, a];
    const s: V2 = [(a[0] + d[0]) / 2, (a[1] + d[1]) / 2];
    const e: V2 = [(b[0] + c[0]) / 2, (b[1] + c[1]) / 2];
    const len = Math.hypot(e[0] - s[0], e[1] - s[1]);
    const n = Math.floor((len - 3) / 2.6);
    for (let k = 0; k <= n; k++) {
      const t = (1.5 + ((len - 3) * k) / Math.max(n, 1)) / len;
      const x = s[0] + (e[0] - s[0]) * t;
      const z = s[1] + (e[1] - s[1]) * t;
      jets.push({ x, z, y: terrain.heightAt(x, z) + POOL_WATER, h: 1.5, phase: t, group: 3 });
    }
  }

  const rimMesh = new Mesh(stone.build(), new MeshStandardMaterial({ color: 0xc8c5be, roughness: 0.55 }));
  rimMesh.name = 'sahil-fountain-coping';
  rimMesh.castShadow = rimMesh.receiveShadow = true;
  group.add(rimMesh);

  // One water mesh for the basin and the pools.
  const waterGeo = mergeDrapes(water, poolWater);
  const waterMesh = new Mesh(waterGeo, waterMaterial());
  waterMesh.name = 'sahil-fountain-water';
  waterMesh.receiveShadow = true;
  group.add(waterMesh);

  // Jets: tapered translucent columns, their heights set in the vertex shader through the show.
  const jetGeo = new CylinderGeometry(0.04, 0.13, 1, 8, 6, true);
  jetGeo.translate(0, 0.5, 0);
  const jetMesh = new InstancedMesh(jetGeo, jetMaterial(), jets.length);
  const attr = new Float32Array(jets.length * 2);
  const m = new Matrix4();
  jets.forEach((j, k) => {
    const w = j.group === 2 ? 2.2 : j.group === 1 ? 1.2 : 1;
    jetMesh.setMatrixAt(k, m.makeScale(w, j.h, w).setPosition(j.x, j.y, j.z));
    attr[k * 2] = j.phase;
    attr[k * 2 + 1] = j.group;
  });
  jetGeo.setAttribute('jet', new InstancedBufferAttribute(attr, 2));
  jetMesh.name = 'sahil-fountain-jets';
  jetMesh.renderOrder = 4;
  group.add(nearOnly(jetMesh, 600, 250));

  // Clipped round bushes ringing the plaza, leaving the paths free.
  const bushes: TreeSpot[] = [];
  const R = PLAZA_R + 1.3;
  for (let deg = -180; deg < 180; deg += 6.5) {
    const gap = PATHS.some((p) => Math.abs(((deg - p + 540) % 360) - 180) < 11);
    if (gap) continue;
    const t = (deg * Math.PI) / 180;
    bushes.push({ species: 'shrub', x: C[0] + Math.cos(t) * R, z: C[1] + Math.sin(t) * R, scale: 0.85 });
  }
  plantTrees(bushes);
  return { group, footprints };
}

/** Triangles filling a ring (counterclockwise) into a drape. */
function fill(builder: DrapeBuilder, ring: V2[]): void {
  const contour = ring.map(([x, z]) => new Vector2(x, z));
  for (const [a, b, c] of ShapeUtils.triangulateShape(contour, [])) builder.triangle(contour[a].x, contour[a].y, contour[b].x, contour[b].y, contour[c].x, contour[c].y);
}

/** The drapes as one geometry, its normals straight up (water lies flat on the slope). */
function mergeDrapes(a: DrapeBuilder, b: DrapeBuilder): BufferGeometry {
  const parts = [a.build(), b.build()];
  const geometry = mergeGeometries(parts)!;
  for (const p of parts) p.dispose();
  const up = geometry.getAttribute('normal');
  for (let i = 0; i < up.count; i++) up.setXYZ(i, 0, 1, 0);
  return geometry;
}

/**
 * Granite coping round a ring (counterclockwise): an outer face from below the
 * paving, the flat top `top` over the ground, an inner face down to the water.
 */
function copingAround(stone: MeshBuilder, ring: V2[], width: number, top: number, water: number, terrain: Terrain): void {
  const fine: V2[] = [];
  for (let i = 0; i < ring.length; i++) {
    const [a, b] = [ring[i], ring[(i + 1) % ring.length]];
    const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 2.5));
    for (let k = 0; k < n; k++) fine.push([a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n]);
  }
  const outer = offsetRing(fine, width);
  const h = (p: V2) => terrain.heightAt(p[0], p[1]);
  for (let i = 0; i < fine.length; i++) {
    const j = (i + 1) % fine.length;
    const [a, b, oa, ob] = [fine[i], fine[j], outer[i], outer[j]];
    const [ha, hb, hoa, hob] = [h(a), h(b), h(oa), h(ob)];
    stone.wall(oa[0], oa[1], ob[0], ob[1], hoa - 0.4, hoa + top, hob - 0.4, hob + top);
    stone.wall(b[0], b[1], a[0], a[1], hb + water - 0.05, hb + top, ha + water - 0.05, ha + top);
    stone.face(
      [[oa[0], hoa + top, oa[1]], [ob[0], hob + top, ob[1]], [b[0], hb + top, b[1]], [a[0], ha + top, a[1]]],
      [0, 1, 0],
      [[oa[0], oa[1]], [ob[0], ob[1]], [b[0], b[1]], [a[0], a[1]]],
    );
  }
}

/**
 * The plaza: light granite slabs laid in rings round the basin (each ring cut
 * into slabs about 1.2 m long), with darker bands at the coping, halfway out
 * and at the edge, and dark and light slabs alternating in the outer rings.
 */
function plazaMesh(terrain: Terrain): Mesh {
  const builder = new DrapeBuilder(terrain, DRAPE_LIFT, false);
  builder.setSurface(GROUND_KIND.plaza);
  const disc: V2[] = [];
  for (let k = 0; k < 72; k++) {
    const t = (k / 72) * Math.PI * 2;
    disc.push([C[0] + Math.cos(t) * PLAZA_R, C[1] + Math.sin(t) * PLAZA_R]);
  }
  fill(builder, ccw(disc));
  const material = surfaceMaterial({ vertexColors: false, roughness: 0.72 });
  withWorld(material, 'plaza', {
    color: /* glsl */ `{
	vec2 rel = vGardenWorld.xz - vec2( ${C[0].toFixed(2)}, ${C[1].toFixed(2)} );
	float rho = length( rel );
	float ang = atan( rel.y, rel.x );
	float fw = max( fwidth( rho ), 1e-4 );
	float far = smoothstep( 0.08, 0.5, fw );
	// Rings 0.9 m wide; each cut into slabs ~1.2 m long (a whole number of them round the ring).
	float ringId = floor( rho / 0.9 );
	float count = max( floor( 6.2832 * ( ringId + 0.5 ) * 0.9 / 1.2 ), 6.0 );
	float sa = ( ang / 6.2832 + 0.5 ) * count + gHash( vec2( ringId, 1.3 ) ) * 3.0;
	float slab = floor( sa );
	float h = gHash( vec2( slab, ringId ) );
	float tone = 0.64 + 0.05 * ( h - 0.5 );
	// Dark bands: round the coping, halfway out and along the edge; a checker of grey in between.
	float band = step( abs( rho - 13.0 ), 0.45 ) + step( abs( rho - 16.2 ), 0.45 ) + step( ${(PLAZA_R - 0.45).toFixed(2)}, rho );
	float sector = floor( ( ang / 6.2832 + 0.5 ) * 24.0 );
	float checker = step( 13.45, rho ) * step( rho, 15.75 ) * mod( sector, 2.0 );
	tone = mix( tone, 0.36, min( band, 1.0 ) );
	tone = mix( tone, 0.5, checker );
	tone = mix( tone, 0.57, far );
	float jr = abs( fract( rho / 0.9 + 0.5 ) - 0.5 ) * 0.9;
	float ja = abs( fract( sa + 0.5 ) - 0.5 ) * 6.2832 * rho / count;
	float joint = max( 1.0 - smoothstep( 0.006, 0.006 + fw, jr ), 1.0 - smoothstep( 0.006, 0.006 + fw, ja ) ) * ( 1.0 - far );
	diffuseColor.rgb = vec3( tone ) * vec3( 1.0, 0.99, 0.965 ) * ( 1.0 - 0.3 * joint );
}`,
    // The basin's lights spill a little onto the paving round it after dark.
    emissive: /* glsl */ `{
	float rho = length( vGardenWorld.xz - vec2( ${C[0].toFixed(2)}, ${C[1].toFixed(2)} ) );
	totalEmissiveRadiance += diffuseColor.rgb * vec3( 1.0, 0.86, 0.66 ) * exp( - max( rho - ${(BASIN_R + RIM).toFixed(2)}, 0.0 ) * 0.7 ) * 0.25 * cityLights;
}`,
  });
  addLampLight(material);
  return surfaceMesh(builder.build(), material, LAYER.roads + 0.5, 'sahil-fountain-plaza');
}

/** Dark green-grey water over a pale floor, with ripples; lit warm round the jets after dark. */
function waterMaterial(): MeshStandardMaterial {
  const material = new MeshStandardMaterial({ color: 0x2f6164, roughness: 0.05, metalness: 0, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 });
  withWorld(material, 'water', {
    color: /* glsl */ `{
	vec2 wp = vGardenWorld.xz;
	float near = 1.0 - smoothstep( 0.5, 3.0, max( fwidth( wp.x ), fwidth( wp.y ) ) );
	float caustic = sin( wp.x * 2.3 + siteTime * 1.3 + sin( wp.y * 1.7 - siteTime ) ) * sin( wp.y * 2.1 - siteTime * 1.1 + sin( wp.x * 1.3 ) );
	float rho = length( wp - vec2( ${C[0].toFixed(2)}, ${C[1].toFixed(2)} ) );
	// The basin's floor darkens toward its deeper middle; foam round the jets' feet.
	float deep = rho < ${BASIN_R.toFixed(2)} ? smoothstep( ${BASIN_R.toFixed(2)}, 2.0, rho ) : 0.0;
	diffuseColor.rgb *= ( 1.0 - 0.3 * deep ) * ( 1.0 + 0.1 * caustic * near );
	float foam = rho < ${BASIN_R.toFixed(2)} ? ( exp( - pow( rho - 8.6, 2.0 ) * 6.0 ) * 0.5 + exp( - rho * rho * 0.5 ) ) : 0.0;
	foam += rho < ${BASIN_R.toFixed(2)} ? exp( - pow( rho - 3.4, 2.0 ) * 8.0 ) * 0.4 : 0.0;
	diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.85, 0.9, 0.92 ), clamp( foam, 0.0, 1.0 ) * 0.45 * near );
}`,
    roughness: 'roughnessFactor = 0.04;',
    // After dark the mirrored sky is mostly the town's glow on the horizon: too bright for water under trees.
    lights: /* glsl */ `#if defined( USE_ENVMAP ) && defined( RE_IndirectSpecular )
	radiance *= 1.0 - 0.75 * clamp( cityLights, 0.0, 1.0 );
#endif`,
    normal: /* glsl */ `{
	vec2 wp = vGardenWorld.xz;
	float near = 1.0 - smoothstep( 0.3, 2.0, max( fwidth( wp.x ), fwidth( wp.y ) ) );
	vec2 g = vec2( cos( wp.x * 3.1 + wp.y * 1.3 + siteTime * 2.1 ), cos( wp.y * 2.7 - wp.x * 0.9 + siteTime * 1.7 ) ) * 0.04;
	g += vec2( cos( wp.x * 7.3 - wp.y * 4.1 - siteTime * 3.3 ), cos( wp.y * 6.1 + wp.x * 3.7 + siteTime * 2.9 ) ) * 0.025;
	normal = normalize( normal + ( viewMatrix * vec4( g.x, 0.0, g.y, 0.0 ) ).xyz * near );
}`,
    emissive: /* glsl */ `{
	float rho = length( vGardenWorld.xz - vec2( ${C[0].toFixed(2)}, ${C[1].toFixed(2)} ) );
	float glow = rho < ${BASIN_R.toFixed(2)} ? exp( - abs( rho - 8.6 ) * 0.9 ) + exp( - rho * 0.5 ) * 0.9 + 0.15 : 0.35;
	totalEmissiveRadiance += vec3( 0.95, 0.85, 0.65 ) * glow * 0.05 * cityLights;
}`,
  });
  addSkyReflection(material, 0.55);
  return material;
}

/**
 * The jets' show: the outer ring pulses in a wave running round it, the inner
 * ring and the tall jet breathe slowly, the pools' rows ripple along. White
 * water by day; after dark lit warm white from below.
 */
function jetMaterial(): ShaderMaterial {
  return new ShaderMaterial({
    uniforms: { time: siteUniforms.siteTime, cityLights: cityLightUniforms.cityLights },
    vertexShader: /* glsl */ `
attribute vec2 jet;
uniform float time;
varying vec2 vUv;
void main() {
	vUv = uv;
	float k;
	if ( jet.y < 0.5 ) k = 0.5 + 0.5 * sin( time * 1.3 - jet.x * 6.2832 * 2.0 );
	else if ( jet.y < 1.5 ) k = 0.6 + 0.4 * sin( time * 0.7 + jet.x * 6.2832 );
	else if ( jet.y < 2.5 ) k = 0.75 + 0.25 * sin( time * 0.35 );
	else k = 0.5 + 0.5 * sin( time * 1.8 - jet.x * 12.0 );
	k = 0.3 + 0.7 * k;
	vec3 p = position;
	p.xz *= 1.0 + 1.8 * uv.y * uv.y;
	p.y *= k;
	gl_Position = projectionMatrix * viewMatrix * modelMatrix * instanceMatrix * vec4( p, 1.0 );
}`,
    fragmentShader: /* glsl */ `
uniform float time;
uniform float cityLights;
varying vec2 vUv;
void main() {
	float streak = 0.55 + 0.45 * sin( vUv.x * 40.0 + sin( vUv.x * 11.0 ) * 3.0 ) * sin( vUv.y * 10.0 - time * 8.0 + vUv.x * 17.0 );
	float alpha = streak * ( 0.32 + 0.45 * vUv.y ) * smoothstep( 1.0, 0.8, vUv.y );
	float night = clamp( cityLights / 0.6, 0.0, 1.0 );
	vec3 color = mix( vec3( 0.86, 0.91, 0.95 ), vec3( 1.0, 0.86, 0.62 ) * ( 0.16 + 0.22 * ( 1.0 - vUv.y ) ), night );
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
