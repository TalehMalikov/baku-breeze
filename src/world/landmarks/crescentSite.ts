import {
  AdditiveBlending,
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
  Vector3,
} from 'three';
import type { CrescentData } from '../../data/crescentData';
import { addLampLight } from '../../render/lampLight';
import { addSkyReflection, cityLightUniforms, patchMaterial } from '../../render/patches';
import { DrapeBuilder } from '../drape';
import { addGroundDetail, GROUND_KIND } from '../groundDetail';
import { landmarkFountains } from '../streetFurniture';
import { DRAPE_LIFT, LAYER, surfaceMaterial, surfaceMesh } from '../surfaces';
import type { Terrain } from '../terrain';
import { MeshBuilder, normalize, offsetRing, ringArea, toV2, type V2, type V3 } from './meshBuilder';

/**
 * The plaza of the Crescent Development, between the Crescent Mall and the
 * Crescent Hotel: granite paving laid in long diagonal stripes, planted beds
 * between the zigzag paths, the turquoise fountain pool with its ring and row
 * of jets (they dance, and glow violet and blue after dark), and the bridge
 * that carries the hotel's drive from the street up to its podium on round
 * piers, with glass balustrades and a row of lamps along its outer edge.
 * Shapes follow the OSM outlines in crescent.json.
 */

/** Seconds since the page loaded, for the fountains and the pool's ripples. */
export const siteUniforms = { siteTime: { value: 0 } };

const RAMP = 110; // meters over which the bridge climbs from the street to the podium's terrace
const DECK_DEPTH = 1.5; // the deck's edge beams, top of the parapet curb to the soffit
const WALK = 1.8; // the walkways either side of the roadway
const PIER_SPACING = 27;
const LAMP_SPACING = 22;
const LAMP_GRID = 16; // meters between the plaza's garden lamps
const GARDEN_LAMP = 4.2; // their height
const POOL_RIM = 0.55; // the pool's coping: width...
const POOL_TOP = 0.32; // ...and height above the paving
const POOL_WATER = 0.14; // the water's surface above the paving

type XZ = V2;

function smoothstep(e0: number, e1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
}

/** Andrew's monotone chain: the convex hull, counterclockwise in x/z (positive {@link ringArea}). */
function hull(points: XZ[]): XZ[] {
  const p = points.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (o: XZ, a: XZ, b: XZ) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower: XZ[] = [];
  for (const q of p) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], q) <= 0) lower.pop();
    lower.push(q);
  }
  const upper: XZ[] = [];
  for (const q of p.reverse()) {
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], q) <= 0) upper.pop();
    upper.push(q);
  }
  const h = lower.slice(0, -1).concat(upper.slice(0, -1));
  return ringArea(h) < 0 ? h.reverse() : h;
}

/** Chaikin corner cutting on an open polyline (ends kept). */
function smoothLine(line: XZ[], iterations: number): XZ[] {
  let pts = line;
  for (let k = 0; k < iterations; k++) {
    const out: XZ[] = [pts[0]];
    for (let i = 0; i + 1 < pts.length; i++) {
      const [a, b] = [pts[i], pts[i + 1]];
      out.push([a[0] * 0.75 + b[0] * 0.25, a[1] * 0.75 + b[1] * 0.25], [a[0] * 0.25 + b[0] * 0.75, a[1] * 0.25 + b[1] * 0.75]);
    }
    out.push(pts[pts.length - 1]);
    pts = out;
  }
  return pts;
}

/** Evenly spaced samples along an open polyline: point, unit tangent, distance along. */
function resampleLine(line: XZ[], step: number): { p: XZ; t: XZ; s: number }[] {
  const seg: number[] = [0];
  for (let i = 1; i < line.length; i++) seg.push(seg[i - 1] + Math.hypot(line[i][0] - line[i - 1][0], line[i][1] - line[i - 1][1]));
  const total = seg[seg.length - 1];
  const n = Math.max(2, Math.ceil(total / step));
  const out: { p: XZ; t: XZ; s: number }[] = [];
  let k = 0;
  for (let i = 0; i <= n; i++) {
    const s = (total * i) / n;
    while (k < line.length - 2 && seg[k + 1] < s) k++;
    const f = (s - seg[k]) / Math.max(seg[k + 1] - seg[k], 1e-9);
    const [a, b] = [line[k], line[k + 1]];
    const l = Math.max(seg[k + 1] - seg[k], 1e-9);
    out.push({ p: [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f], t: [(b[0] - a[0]) / l, (b[1] - a[1]) / l], s });
  }
  // Smooth the tangents so the deck's cross-sections turn gradually.
  return out.map((o, i) => {
    const a = out[Math.max(i - 1, 0)].p;
    const b = out[Math.min(i + 1, out.length - 1)].p;
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    return { ...o, t: [(b[0] - a[0]) / l, (b[1] - a[1]) / l] as XZ };
  });
}

/** Where a vertical line x = const crosses a ring: the smallest and largest z (or null). */
function spanAt(ring: XZ[], x: number): [number, number] | null {
  let lo = Infinity;
  let hi = -Infinity;
  for (let i = 0; i < ring.length; i++) {
    const [a, b] = [ring[i], ring[(i + 1) % ring.length]];
    if ((a[0] - x) * (b[0] - x) > 0 || a[0] === b[0]) continue;
    const z = a[1] + ((b[1] - a[1]) * (x - a[0])) / (b[0] - a[0]);
    lo = Math.min(lo, z);
    hi = Math.max(hi, z);
  }
  return lo < hi ? [lo, hi] : null;
}

const PHASH = /* glsl */ `
float sHash( vec2 p ) {
	vec3 q = fract( vec3( p.xyx ) * vec3( 0.1031, 0.1030, 0.0973 ) );
	q += dot( q, q.yzx + 33.33 );
	return fract( ( q.x + q.y ) * q.z );
}`;

/** World x/z (and height) of each fragment, for materials that draw in world space. */
function withWorld(material: MeshStandardMaterial, key: string, color: string, extra: { emissive?: string; roughness?: string; normal?: string; uniforms?: string } = {}): void {
  patchMaterial(material, `crescent-site-${key}`, (shader) => {
    shader.uniforms.cityLights = cityLightUniforms.cityLights;
    shader.uniforms.siteTime = siteUniforms.siteTime;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vSiteWorld;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvSiteWorld = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\nuniform float cityLights;\nuniform float siteTime;\nvarying vec3 vSiteWorld;\n${extra.uniforms ?? ''}\n${PHASH}`)
      .replace('#include <color_fragment>', `#include <color_fragment>\n${color}`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>\n${extra.roughness ?? ''}`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>\n${extra.normal ?? ''}`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>\nif ( cityLights > 0.0 ) {\n${extra.emissive ?? ''}\n}`);
  });
}

/**
 * `podium` is the hotel podium's outline and `deckY` the height of its first
 * terrace, where the bridge arrives.
 */
export function createCrescentSite(site: CrescentData, podium: V2[], deckY: number, terrain: Terrain): { group: Group } {
  const group = new Group();
  group.name = 'crescent-site';

  const mall = toV2(site.mall.ring);
  const pool = toV2(site.pool);
  const bridgeLine = smoothLine(toV2(site.bridge.line), 3);
  const half = site.bridge.width / 2;
  const samples = resampleLine(bridgeLine, 2);

  // The paved plaza: everything between the mall, the bridge and the hotel's podium.
  // (The podium and the mall stand on it; the paths, beds and cycleway draw over it.)
  const plazaPts: XZ[] = [...mall, ...offsetRing(podium, 3)];
  for (const o of samples) plazaPts.push([o.p[0] - o.t[1] * (half + 1), o.p[1] + o.t[0] * (half + 1)], [o.p[0] + o.t[1] * (half + 1), o.p[1] - o.t[0] * (half + 1)]);
  const plaza = hull(plazaPts);
  const edges = site.bedEdges.map(toV2);
  const beds = [...edges[0], ...edges[1].slice().reverse()];

  // The mall's long south front sets the plaza's grid: the stripes run at an angle to it,
  // and the garden lamps stand in rows along it.
  let ax = 0;
  let az = 0;
  for (let i = 0; i < mall.length; i++) {
    const [a, b] = [mall[i], mall[(i + 1) % mall.length]];
    if (Math.hypot(b[0] - a[0], b[1] - a[1]) > Math.hypot(ax, az)) [ax, az] = [b[0] - a[0], b[1] - a[1]];
  }
  const al = Math.hypot(ax, az);
  const grid: Grid = { o: mall[0], a: [ax / al, az / al] };
  const lamps: XZ[] = [];
  const poolOut = offsetRing(ringArea(pool) < 0 ? pool.slice().reverse() : pool, 3);
  const mallOut = offsetRing(ringArea(mall) < 0 ? mall.slice().reverse() : mall, 3);
  const podiumOut = offsetRing(podium, 2);
  const nearBridge = (p: XZ) => samples.some((o) => Math.hypot(p[0] - o.p[0], p[1] - o.p[1]) < half + 2);
  for (let i = -40; i <= 40; i++) {
    for (let j = -40; j <= 40; j++) {
      const p: XZ = [grid.o[0] + (grid.a[0] * i - grid.a[1] * j) * LAMP_GRID, grid.o[1] + (grid.a[1] * i + grid.a[0] * j) * LAMP_GRID];
      if (!inside(p, plaza) || inside(p, poolOut) || inside(p, beds) || inside(p, mallOut) || inside(p, podiumOut) || nearBridge(p)) continue;
      lamps.push(p);
    }
  }
  group.add(plazaMesh(plaza, grid, terrain));
  group.add(bedsMesh(beds, terrain));
  group.add(gardenLamps(lamps, terrain));

  group.add(createPool(pool, terrain));
  landmarkFountains.push(pool);
  group.add(createBridge(samples, half, deckY, terrain));
  return { group };
}

interface Grid {
  o: XZ;
  a: XZ;
}

function inside(p: XZ, ring: XZ[]): boolean {
  let r = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, zi] = ring[i];
    const [xj, zj] = ring[j];
    if (zi > p[1] !== zj > p[1] && p[0] < ((xj - xi) * (p[1] - zi)) / (zj - zi) + xi) r = !r;
  }
  return r;
}

/** Slim garden lamps on the plaza's grid, each with a lantern that glows after dark. */
function gardenLamps(lamps: XZ[], terrain: Terrain): Group {
  const group = new Group();
  const posts = new MeshBuilder();
  posts.floodlit = false;
  const heads = new MeshBuilder();
  heads.floodlit = false;
  for (const [x, z] of lamps) {
    const g = terrain.heightAt(x, z);
    posts.box(x, z, g - 0.2, g + GARDEN_LAMP - 0.5, 0.11, 0.11, 0.6);
    posts.box(x, z, g - 0.2, g + 0.5, 0.3, 0.3, 0.6);
    heads.lathe(x, z, [
      { r: 0.001, y: g + GARDEN_LAMP - 0.5 },
      { r: 0.2, y: g + GARDEN_LAMP - 0.45 },
      { r: 0.2, y: g + GARDEN_LAMP - 0.05 },
      { r: 0.001, y: g + GARDEN_LAMP },
    ], 8);
  }
  const postMesh = new Mesh(posts.build(), new MeshStandardMaterial({ color: 0x3d4143, metalness: 0.6, roughness: 0.45 }));
  postMesh.castShadow = true;
  const headMat = new MeshStandardMaterial({ color: 0xf2efe8, roughness: 0.35 });
  patchMaterial(headMat, 'crescent-garden-lamp', (shader) => {
    shader.uniforms.cityLights = cityLightUniforms.cityLights;
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float cityLights;')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += vec3( 1.0, 0.8, 0.58 ) * 1.4 * cityLights;');
  });
  const headMesh = new Mesh(heads.build(), headMat);
  postMesh.name = 'crescent-garden-lamps';
  headMesh.name = 'crescent-garden-lanterns';
  group.add(postMesh, headMesh);
  return group;
}

/** The plaza's granite: long diagonal stripes in three grays, cut into slabs; pools of light round the garden lamps. */
function plazaMesh(ring: XZ[], grid: Grid, terrain: Terrain): Mesh {
  const ang = Math.atan2(grid.a[1], grid.a[0]) + 0.55;
  const builder = new DrapeBuilder(terrain, DRAPE_LIFT, false);
  builder.setSurface(GROUND_KIND.plaza);
  const contour = ring.map(([x, z]) => new Vector2(x, z));
  for (const [a, b, c] of ShapeUtils.triangulateShape(contour, [])) builder.triangle(contour[a].x, contour[a].y, contour[b].x, contour[b].y, contour[c].x, contour[c].y);
  const material = surfaceMaterial({ vertexColors: false, roughness: 0.7 });
  withWorld(
    material,
    'plaza',
    /* glsl */ `{
	vec2 sd = vec2( ${Math.cos(ang).toFixed(4)}, ${Math.sin(ang).toFixed(4)} );
	vec2 q = vec2( dot( vSiteWorld.xz, sd ), dot( vSiteWorld.xz, vec2( -sd.y, sd.x ) ) );
	vec2 qw = max( fwidth( q ), vec2( 1e-4 ) );
	// Stripes 1.6 m wide, each one of three granites; slabs 1.2 m long, staggered stripe by stripe.
	float sid = floor( q.y / 1.6 );
	float h = sHash( vec2( sid, 3.7 ) );
	float tone = h < 0.42 ? 0.6 : ( h < 0.78 ? 0.47 : 0.33 );
	float far = smoothstep( 0.25, 0.9, qw.y / 1.6 );
	tone = mix( tone, 0.49, far );
	float slab = sHash( vec2( floor( q.x / 1.2 + h * 7.0 ), sid ) );
	vec3 stone = vec3( tone ) * vec3( 1.0, 0.985, 0.95 ) * ( 0.94 + 0.1 * slab * ( 1.0 - far ) );
	float jx = abs( fract( q.x / 1.2 + h * 7.0 + 0.5 ) - 0.5 ) * 1.2;
	float jy = abs( fract( q.y / 1.6 + 0.5 ) - 0.5 ) * 1.6;
	float joint = max( 1.0 - smoothstep( 0.006, 0.006 + qw.x, jx ), 1.0 - smoothstep( 0.006, 0.006 + qw.y, jy ) ) * ( 1.0 - far );
	diffuseColor.rgb = stone * ( 1.0 - 0.35 * joint );
}`,
    {
      emissive: /* glsl */ `{
	vec2 rel = vSiteWorld.xz - vec2( ${grid.o[0].toFixed(2)}, ${grid.o[1].toFixed(2)} );
	vec2 g = vec2( dot( rel, vec2( ${grid.a[0].toFixed(4)}, ${grid.a[1].toFixed(4)} ) ), dot( rel, vec2( ${(-grid.a[1]).toFixed(4)}, ${grid.a[0].toFixed(4)} ) ) ) / ${LAMP_GRID.toFixed(1)};
	vec2 d = ( g - floor( g + 0.5 ) ) * ${LAMP_GRID.toFixed(1)};
	float pool = exp( - dot( d, d ) / 8.0 );
	totalEmissiveRadiance += diffuseColor.rgb * vec3( 1.0, 0.78, 0.55 ) * pool * 0.22 * cityLights;
}`,
    },
  );
  addLampLight(material);
  const mesh = surfaceMesh(builder.build(), material, LAYER.areas + 0.5, 'crescent-plaza');
  return mesh;
}

/** The planted beds between the zigzag paths (the paths and the cycleway draw over them). */
function bedsMesh(beds: XZ[], terrain: Terrain): Mesh {
  const ring = ringArea(beds) < 0 ? beds.slice().reverse() : beds;
  const builder = new DrapeBuilder(terrain, DRAPE_LIFT, false);
  builder.setSurface(GROUND_KIND.grass);
  const contour = ring.map(([x, z]) => new Vector2(x, z));
  for (const [a, b, c] of ShapeUtils.triangulateShape(contour, [])) builder.triangle(contour[a].x, contour[a].y, contour[b].x, contour[b].y, contour[c].x, contour[c].y);
  const material = surfaceMaterial({ vertexColors: false });
  addGroundDetail(material);
  addLampLight(material);
  return surfaceMesh(builder.build(), material, LAYER.areas + 0.6, 'crescent-beds');
}

/**
 * The fountain pool: a pale granite coping around turquoise water over a tiled
 * floor, a ring of jets around a tall one in its west half and a row of jets
 * down its east half. The jets rise and fall in waves; after dark they and the
 * water around them glow violet, blue and magenta.
 */
function createPool(outline: XZ[], terrain: Terrain): Group {
  const group = new Group();
  group.name = 'crescent-pool';
  const ring = ringArea(outline) < 0 ? outline.slice().reverse() : outline;
  // The plaza isn't level (it falls a meter across the pool), so the coping and the water follow it.
  const hAt = (p: XZ) => terrain.heightAt(p[0], p[1]);
  const fine: XZ[] = [];
  for (let i = 0; i < ring.length; i++) {
    const [a, b] = [ring[i], ring[(i + 1) % ring.length]];
    const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 2.5));
    for (let k = 0; k < n; k++) fine.push([a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n]);
  }
  const outer = offsetRing(fine, POOL_RIM);

  // Coping: an outer face from below the paving, the flat top, an inner face down to the water.
  const stone = new MeshBuilder();
  stone.floodlit = false;
  for (let i = 0; i < fine.length; i++) {
    const j = (i + 1) % fine.length;
    const [a, b, oa, ob] = [fine[i], fine[j], outer[i], outer[j]];
    const [ha, hb, hoa, hob] = [hAt(a), hAt(b), hAt(oa), hAt(ob)];
    stone.wall(oa[0], oa[1], ob[0], ob[1], hoa - 0.4, hoa + POOL_TOP, hob - 0.4, hob + POOL_TOP);
    stone.wall(b[0], b[1], a[0], a[1], hb + POOL_WATER - 0.05, hb + POOL_TOP, ha + POOL_WATER - 0.05, ha + POOL_TOP);
    stone.face([[oa[0], hoa + POOL_TOP, oa[1]], [ob[0], hob + POOL_TOP, ob[1]], [b[0], hb + POOL_TOP, b[1]], [a[0], ha + POOL_TOP, a[1]]], [0, 1, 0], [[oa[0], oa[1]], [ob[0], ob[1]], [b[0], b[1]], [a[0], a[1]]]);
  }
  const stoneMat = new MeshStandardMaterial({ color: 0xc9c4ba, roughness: 0.6 });
  const rim = new Mesh(stone.build(), stoneMat);
  rim.name = 'crescent-pool-rim';
  rim.receiveShadow = true;
  rim.castShadow = true;
  group.add(rim);

  // The jets' layout: a ring with a tall jet in the middle where the pool is widest in its west
  // half, then a row down the middle of the east half.
  const xs = ring.map((p) => p[0]);
  const x0 = Math.min(...xs);
  const x1 = Math.max(...xs);
  let ringC: XZ = [x0 + (x1 - x0) * 0.3, 0];
  let ringR = 0;
  for (let x = x0 + (x1 - x0) * 0.15; x < x0 + (x1 - x0) * 0.5; x += 1) {
    const sp = spanAt(ring, x);
    if (sp && sp[1] - sp[0] > ringR * 2 + 0.01) {
      ringR = (sp[1] - sp[0]) / 2;
      ringC = [x, (sp[0] + sp[1]) / 2];
    }
  }
  ringR = Math.max(ringR - 4.5, 3);
  const jets: { x: number; z: number; h: number; phase: number; group: number }[] = [];
  const nRing = 28;
  for (let k = 0; k < nRing; k++) {
    const a = (k / nRing) * Math.PI * 2;
    jets.push({ x: ringC[0] + Math.cos(a) * ringR, z: ringC[1] + Math.sin(a) * ringR, h: 4.5, phase: k / nRing, group: 0 });
  }
  for (let k = 0; k < 10; k++) {
    const a = (k / 10) * Math.PI * 2;
    jets.push({ x: ringC[0] + Math.cos(a) * ringR * 0.45, z: ringC[1] + Math.sin(a) * ringR * 0.45, h: 7, phase: k / 10, group: 1 });
  }
  jets.push({ x: ringC[0], z: ringC[1], h: 14, phase: 0, group: 2 });
  const rowStart = ringC[0] + ringR + 7;
  const rowEnd = x1 - 9;
  const row: XZ[] = [];
  for (let x = rowStart, k = 0; x <= rowEnd; x += 4, k++) {
    const sp = spanAt(ring, x);
    if (!sp || sp[1] - sp[0] < 6) continue;
    const z = (sp[0] + sp[1]) / 2;
    row.push([x, z]);
    jets.push({ x, z, h: 6, phase: (x - rowStart) / Math.max(rowEnd - rowStart, 1), group: 3 });
  }
  const rowA = row[0] ?? ringC;
  const rowB = row[row.length - 1] ?? ringC;

  // Water: turquoise over a pale tiled floor, with ripples; colored light from the jets at night.
  const surface = new DrapeBuilder(terrain, POOL_WATER, false);
  const contour = fine.map(([x, z]) => new Vector2(x, z));
  for (const [a, b, c] of ShapeUtils.triangulateShape(contour, [])) surface.triangle(contour[a].x, contour[a].y, contour[b].x, contour[b].y, contour[c].x, contour[c].y);
  const waterGeo = surface.build();
  const up = waterGeo.getAttribute('normal');
  for (let i = 0; i < up.count; i++) up.setXYZ(i, 0, 1, 0);
  const waterMat = new MeshStandardMaterial({ color: 0x2aa9ab, roughness: 0.06, metalness: 0, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 });
  withWorld(
    waterMat,
    'pool-water',
    /* glsl */ `{
	vec2 wp = vSiteWorld.xz;
	// Floor tiles and the nozzles' dark rings, seen through clear shallow water.
	vec2 tile = abs( fract( wp / 0.6 ) - 0.5 );
	float grout = 1.0 - smoothstep( 0.45, 0.48, max( tile.x, tile.y ) );
	float caustic = sin( wp.x * 2.3 + siteTime * 1.3 + sin( wp.y * 1.7 - siteTime ) ) * sin( wp.y * 2.1 - siteTime * 1.1 + sin( wp.x * 1.3 ) );
	float near = 1.0 - smoothstep( 0.5, 3.0, max( fwidth( wp.x ), fwidth( wp.y ) ) );
	diffuseColor.rgb *= ( 0.92 + 0.08 * grout ) * ( 1.0 + 0.12 * caustic * near );
	float dRing = abs( length( wp - poolRing.xy ) - poolRing.z );
	diffuseColor.rgb *= 1.0 - 0.35 * ( 1.0 - smoothstep( 0.15, 0.45, dRing ) ) * near;
}`,
    {
      uniforms: 'uniform vec3 poolRing;\nuniform vec4 poolRow;',
      roughness: 'roughnessFactor = 0.04;',
      // Wind ripples and the rings spreading from the jets.
      normal: /* glsl */ `{
	vec2 wp = vSiteWorld.xz;
	float near = 1.0 - smoothstep( 0.3, 2.0, max( fwidth( wp.x ), fwidth( wp.y ) ) );
	vec2 g = vec2( cos( wp.x * 3.1 + wp.y * 1.3 + siteTime * 2.1 ), cos( wp.y * 2.7 - wp.x * 0.9 + siteTime * 1.7 ) ) * 0.035;
	g += vec2( cos( wp.x * 7.3 - wp.y * 4.1 - siteTime * 3.3 ), cos( wp.y * 6.1 + wp.x * 3.7 + siteTime * 2.9 ) ) * 0.02;
	normal = normalize( normal + ( viewMatrix * vec4( g.x, 0.0, g.y, 0.0 ) ).xyz * near );
}`,
      emissive: /* glsl */ `{
	vec2 wp = vSiteWorld.xz;
	float dRing = abs( length( wp - poolRing.xy ) - poolRing.z );
	float dMid = length( wp - poolRing.xy );
	vec2 ab = poolRow.zw - poolRow.xy;
	float t = clamp( dot( wp - poolRow.xy, ab ) / max( dot( ab, ab ), 1e-4 ), 0.0, 1.0 );
	float dRow = length( wp - poolRow.xy - ab * t );
	float glow = exp( - dRing * 0.8 ) + exp( - dMid * 0.6 ) * 0.8 + exp( - dRow * 0.7 );
	float cyc = siteTime * 0.11;
	vec3 tint = mix( vec3( 0.45, 0.12, 1.0 ), vec3( 0.1, 0.35, 1.0 ), 0.5 + 0.5 * sin( cyc * 6.2832 + wp.x * 0.05 ) );
	tint = mix( tint, vec3( 0.9, 0.15, 0.75 ), smoothstep( 0.6, 1.0, sin( cyc * 3.1 - wp.x * 0.03 ) ) * 0.7 );
	totalEmissiveRadiance += tint * ( 0.035 * glow + 0.006 ) * cityLights;
}`,
    },
  );
  patchMaterial(waterMat, 'crescent-pool-uniforms', (shader) => {
    shader.uniforms.poolRing = { value: new Vector3(ringC[0], ringC[1], ringR) };
    shader.uniforms.poolRow = { value: [rowA[0], rowA[1], rowB[0], rowB[1]] };
  });
  addSkyReflection(waterMat, 0.7);
  const waterMesh = new Mesh(waterGeo, waterMat);
  waterMesh.name = 'crescent-pool-water';
  waterMesh.receiveShadow = true;
  group.add(waterMesh);

  // Jets: tapered translucent columns; the vertex shader sets each one's height through the show.
  const jetGeo = new CylinderGeometry(0.05, 0.16, 1, 8, 6, true);
  jetGeo.translate(0, 0.5, 0);
  const jetMesh = new InstancedMesh(jetGeo, jetMaterial(), jets.length);
  const phase = new Float32Array(jets.length * 2);
  const m = new Matrix4();
  jets.forEach((j, k) => {
    jetMesh.setMatrixAt(k, m.makeScale(1, j.h, 1).setPosition(j.x, terrain.heightAt(j.x, j.z) + POOL_WATER, j.z));
    phase[k * 2] = j.phase;
    phase[k * 2 + 1] = j.group;
  });
  jetGeo.setAttribute('jet', new InstancedBufferAttribute(phase, 2));
  jetMesh.computeBoundingSphere();
  jetMesh.name = 'crescent-pool-jets';
  jetMesh.renderOrder = 4;
  group.add(jetMesh);
  return group;
}

function jetMaterial(): ShaderMaterial {
  return new ShaderMaterial({
    uniforms: { time: siteUniforms.siteTime, cityLights: cityLightUniforms.cityLights },
    vertexShader: /* glsl */ `
attribute vec2 jet;
uniform float time;
varying vec2 vUv;
varying float vGroup;
varying float vX;
void main() {
	vUv = uv;
	vGroup = jet.y;
	// The show: the ring pulses in a wave running round it, the inner ring and the tall jet breathe,
	// the row ripples along the pool; every 40 seconds the patterns trade speed.
	float slow = 0.5 + 0.5 * sin( time * 0.157 );
	float k;
	if ( jet.y < 0.5 ) k = 0.5 + 0.5 * sin( time * ( 1.1 + slow ) - jet.x * 6.2832 * 2.0 );
	else if ( jet.y < 1.5 ) k = 0.5 + 0.5 * sin( time * 0.9 + jet.x * 6.2832 );
	else if ( jet.y < 2.5 ) k = 0.55 + 0.45 * sin( time * 0.45 );
	else k = 0.5 + 0.5 * sin( time * ( 2.0 - slow ) - jet.x * 9.0 );
	k = 0.18 + 0.82 * k * k;
	vec3 p = position;
	// Thicker as they climb and fall back, spreading a little at the top.
	p.xz *= 1.0 + 1.6 * uv.y * uv.y;
	p.y *= k;
	vec4 w = modelMatrix * instanceMatrix * vec4( p, 1.0 );
	vX = w.x;
	gl_Position = projectionMatrix * viewMatrix * w;
}`,
    fragmentShader: /* glsl */ `
uniform float time;
uniform float cityLights;
varying vec2 vUv;
varying float vGroup;
varying float vX;
void main() {
	float streak = 0.55 + 0.45 * sin( vUv.x * 40.0 + sin( vUv.x * 11.0 ) * 3.0 ) * sin( vUv.y * 10.0 - time * 8.0 + vUv.x * 17.0 );
	float alpha = streak * ( 0.3 + 0.45 * vUv.y ) * smoothstep( 1.0, 0.8, vUv.y );
	float night = clamp( cityLights / 0.6, 0.0, 1.0 );
	// After dark the jets are lit from below: violet, blue and magenta, drifting through the show.
	float cyc = time * 0.11;
	vec3 lit = mix( vec3( 0.55, 0.2, 1.0 ), vec3( 0.15, 0.45, 1.0 ), 0.5 + 0.5 * sin( cyc * 6.2832 + vX * 0.05 + vGroup ) );
	lit = mix( lit, vec3( 1.0, 0.25, 0.85 ), smoothstep( 0.6, 1.0, sin( cyc * 3.1 - vX * 0.03 ) ) * 0.7 );
	vec3 color = mix( vec3( 0.86, 0.91, 0.95 ), lit * ( 0.12 + 0.2 * ( 1.0 - vUv.y ) ), night );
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

/**
 * The hotel's drive on its bridge: an asphalt deck with walkways and glass
 * balustrades on white edge beams, climbing from the street to the podium's
 * first terrace on round piers with flared heads, lamps along its outer edge.
 */
function createBridge(samples: { p: XZ; t: XZ; s: number }[], half: number, deckY: number, terrain: Terrain): Group {
  const group = new Group();
  group.name = 'crescent-bridge';
  const total = samples[samples.length - 1].s;
  const start = terrain.heightAt(samples[0].p[0], samples[0].p[1]) + 0.05;
  const yAt = (s: number) => start + (deckY - start) * smoothstep(0, RAMP, s);
  // Which side is outside the curve: the lamps stand there.
  let turn = 0;
  for (let i = 1; i < samples.length; i++) turn += samples[i - 1].t[0] * samples[i].t[1] - samples[i - 1].t[1] * samples[i].t[0];
  const outSide = turn > 0 ? -1 : 1; // +1: to the right of the direction of travel (x/z: (-tz, tx))

  const deck = new MeshBuilder();
  deck.floodlit = false;
  const white = new MeshBuilder();
  white.floodlit = false;
  const glass = new MeshBuilder();
  glass.floodlit = false;
  const across = (o: { p: XZ; t: XZ }, d: number, y: number): V3 => [o.p[0] - o.t[1] * d, y, o.p[1] + o.t[0] * d];
  const CURB = 0.18;
  const PARAPET = 0.35;
  for (let i = 0; i + 1 < samples.length; i++) {
    const a = samples[i];
    const b = samples[i + 1];
    const ya = yAt(a.s);
    const yb = yAt(b.s);
    // Roadway and walkways (uv: meters along, meters across from the middle).
    const strips: [number, number, number][] = [
      [-half + 0.4, -half + 0.4 + WALK, CURB],
      [-half + 0.4 + WALK, half - 0.4 - WALK, 0],
      [half - 0.4 - WALK, half - 0.4, CURB],
    ];
    for (const [d0, d1, lift] of strips) {
      deck.tag = [lift > 0 ? 1 : 0, 0, 0, 0];
      deck.face([across(a, d0, ya + lift), across(b, d0, yb + lift), across(b, d1, yb + lift), across(a, d1, ya + lift)], [0, 1, 0], [[a.s, d0], [b.s, d0], [b.s, d1], [a.s, d1]]);
    }
    // Curb faces.
    for (const d of [-half + 0.4 + WALK, half - 0.4 - WALK]) {
      const side = d < 0 ? 1 : -1;
      const n = normalize([-a.t[1] * side, 0, a.t[0] * side]);
      deck.tag = [1, 0, 0, 0];
      deck.face([across(a, d, ya), across(b, d, yb), across(b, d, yb + CURB), across(a, d, ya + CURB)], n, [[a.s, 0], [b.s, 0], [b.s, CURB], [a.s, CURB]]);
    }
    // White edge beams: parapet curb, outer faces, the soffit between them.
    for (const side of [-1, 1]) {
      const dOut = side * half;
      const dIn = side * (half - 0.4);
      const out = normalize([-a.t[1] * side, 0, a.t[0] * side]);
      white.face([across(a, dIn, ya + PARAPET), across(b, dIn, yb + PARAPET), across(b, dOut, yb + PARAPET), across(a, dOut, ya + PARAPET)], [0, 1, 0], [[a.s, 0], [b.s, 0], [b.s, 0.4], [a.s, 0.4]]);
      white.face([across(a, dOut, ya - DECK_DEPTH), across(b, dOut, yb - DECK_DEPTH), across(b, dOut, yb + PARAPET), across(a, dOut, ya + PARAPET)], out, [[a.s, ya - DECK_DEPTH], [b.s, yb - DECK_DEPTH], [b.s, yb + PARAPET], [a.s, ya + PARAPET]]);
      white.face([across(a, dIn, ya + CURB), across(b, dIn, yb + CURB), across(b, dIn, yb + PARAPET), across(a, dIn, ya + PARAPET)], [-out[0], 0, -out[2]], [[a.s, 0], [b.s, 0], [b.s, 0.2], [a.s, 0.2]]);
      // Glass balustrade on the parapet.
      glass.face([across(a, side * (half - 0.2), ya + PARAPET), across(b, side * (half - 0.2), yb + PARAPET), across(b, side * (half - 0.2), yb + PARAPET + 1.1), across(a, side * (half - 0.2), ya + PARAPET + 1.1)], out, [[0, 0], [1, 0], [1, 1], [0, 1]]);
    }
    // Soffit, slightly narrower with chamfered edges.
    white.face([across(a, -half, ya - DECK_DEPTH), across(b, -half, yb - DECK_DEPTH), across(b, half, yb - DECK_DEPTH), across(a, half, ya - DECK_DEPTH)], [0, -1, 0], [[a.s, -half], [b.s, -half], [b.s, half], [a.s, half]]);
  }
  // The end at the street, where the deck meets the ground.
  {
    const a = samples[0];
    const back = normalize([-a.t[0], 0, -a.t[1]]);
    white.face([across(a, -half, start - DECK_DEPTH), across(a, half, start - DECK_DEPTH), across(a, half, start + PARAPET), across(a, -half, start + PARAPET)], back, [[0, 0], [1, 0], [1, 1], [0, 1]]);
  }

  // Piers where the deck is high enough to need them; lamps along the outer edge.
  const piers = new MeshBuilder();
  piers.floodlit = true;
  const poles = new MeshBuilder();
  poles.floodlit = false;
  const heads = new MeshBuilder();
  heads.floodlit = false;
  const lampAt: number[] = [];
  const sampleAt = (s: number) => samples[Math.min(Math.round((s / total) * (samples.length - 1)), samples.length - 1)];
  for (let s = RAMP * 0.55; s < total - 6; s += PIER_SPACING) {
    const o = sampleAt(s);
    const y = yAt(o.s) - DECK_DEPTH;
    const g = terrain.heightAt(o.p[0], o.p[1]) - 0.3;
    if (y - g < 2.2) continue;
    piers.ground = g;
    for (const side of [-1, 1]) {
      const c = across(o, side * (half - 2.4), 0);
      piers.lathe(c[0], c[2], [
        { r: 0.75, y: g },
        { r: 0.75, y: y - 1.4 },
        { r: 1.05, y: y - 0.6 },
        { r: 1.25, y: y - 0.25 },
        { r: 1.25, y },
      ], 16);
    }
    // The crosshead under the deck between the two columns.
    const c = across(o, 0, 0);
    piers.box(c[0], c[2], y - 0.9, y, 1.6, half * 2 - 3.2, Math.atan2(o.t[1], o.t[0]));
  }
  for (let s = 8; s < total - 4; s += LAMP_SPACING) {
    const o = sampleAt(s);
    const y = yAt(o.s) + PARAPET;
    const base = across(o, outSide * (half - 0.25), y);
    const angle = Math.atan2(o.t[1], o.t[0]);
    poles.box(base[0], base[2], y, y + 8, 0.16, 0.16, angle);
    // The head reaches back over the deck.
    const arm = across(o, outSide * (half - 1.3), y);
    poles.box((base[0] + arm[0]) / 2, (base[2] + arm[2]) / 2, y + 7.85, y + 8.0, 0.14, 1.2, angle);
    heads.box(arm[0], arm[2], y + 7.75, y + 7.95, 0.7, 0.28, angle);
    lampAt.push(o.s);
  }

  // Asphalt, walkway slabs and markings; lamp pools on the deck at night.
  const deckMat = new MeshStandardMaterial({ color: 0xffffff, roughness: 0.85 });
  patchMaterial(deckMat, 'crescent-bridge-deck', (shader) => {
    shader.uniforms.cityLights = cityLightUniforms.cityLights;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 tag;\nvarying vec2 vDeckUv;\nvarying float vWalk;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvDeckUv = uv;\nvWalk = tag.x;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\nuniform float cityLights;\nvarying vec2 vDeckUv;\nvarying float vWalk;\n${PHASH}`)
      .replace(
        '#include <color_fragment>',
        /* glsl */ `#include <color_fragment>
	vec2 du = vDeckUv;
	vec2 dw = max( fwidth( du ), vec2( 1e-4 ) );
	if ( vWalk > 0.5 ) {
		vec2 c = abs( fract( du / vec2( 0.8, 0.4 ) ) - 0.5 ) * vec2( 0.8, 0.4 );
		float j = 1.0 - smoothstep( 0.008, 0.008 + max( dw.x, dw.y ), min( 0.4 - c.x * 2.0, 0.2 - c.y * 2.0 ) * 0.5 );
		diffuseColor.rgb = vec3( 0.55, 0.53, 0.5 ) * ( 1.0 - 0.3 * j );
	} else {
		float grain = sHash( floor( du * 6.0 ) );
		vec3 asphalt = vec3( 0.11, 0.11, 0.115 ) * ( 0.9 + 0.2 * grain );
		// A dashed center line and solid edge lines.
		float centre = ( 1.0 - smoothstep( 0.06, 0.06 + dw.y, abs( du.y ) ) ) * step( 0.5, fract( du.x / 8.0 ) );
		float edge = 1.0 - smoothstep( 0.06, 0.06 + dw.y, abs( abs( du.y ) - ${(half - 0.4 - WALK - 0.35).toFixed(2)} ) );
		diffuseColor.rgb = mix( asphalt, vec3( 0.62, 0.62, 0.6 ), max( centre, edge ) * 0.85 );
	}`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        /* glsl */ `#include <emissivemap_fragment>
	if ( cityLights > 0.0 ) {
		// Pools of light under the lamps (every ${LAMP_SPACING} m from 8 m on, over the outer lane).
		float k = floor( ( du.x - 8.0 ) / ${LAMP_SPACING.toFixed(1)} + 0.5 );
		float dl = length( vec2( du.x - 8.0 - k * ${LAMP_SPACING.toFixed(1)}, ( du.y - ${(outSide * (half - 1.3)).toFixed(2)} ) * 0.8 ) );
		float pool = exp( - dl * dl / 60.0 ) * step( 0.0, k ) * step( k, ${(lampAt.length - 1).toFixed(1)} );
		totalEmissiveRadiance += diffuseColor.rgb * vec3( 1.0, 0.82, 0.62 ) * pool * 1.6 * cityLights;
	}`,
      );
  });
  const whiteMat = new MeshStandardMaterial({ color: 0xdedbd4, roughness: 0.55 });
  const glassMat = new MeshStandardMaterial({ color: 0x9fc0bb, metalness: 0.2, roughness: 0.05, transparent: true, opacity: 0.28, depthWrite: false, side: DoubleSide });
  const pierMat = new MeshStandardMaterial({ color: 0xcfcbc2, roughness: 0.7 });
  const poleMat = new MeshStandardMaterial({ color: 0x5d6266, metalness: 0.6, roughness: 0.4 });
  const headMat = new MeshStandardMaterial({ color: 0xe8e8e4, roughness: 0.3 });
  patchMaterial(headMat, 'crescent-lamp-head', (shader) => {
    shader.uniforms.cityLights = cityLightUniforms.cityLights;
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float cityLights;')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += vec3( 1.0, 0.86, 0.68 ) * 2.5 * cityLights;');
  });
  const add = (b: MeshBuilder, mat: MeshStandardMaterial, name: string, cast = true) => {
    const mesh = new Mesh(b.build(), mat);
    mesh.name = name;
    mesh.castShadow = cast;
    mesh.receiveShadow = true;
    group.add(mesh);
  };
  add(deck, deckMat, 'crescent-bridge-deck', false);
  add(white, whiteMat, 'crescent-bridge-beams');
  add(glass, glassMat, 'crescent-bridge-glass', false);
  add(piers, pierMat, 'crescent-bridge-piers');
  add(poles, poleMat, 'crescent-bridge-lamps');
  add(heads, headMat, 'crescent-bridge-lamp-heads', false);

  // The service road under the deck is drawn by the street code; pave over it where the deck flies.
  const cover = new DrapeBuilder(terrain, DRAPE_LIFT, false);
  cover.setSurface(GROUND_KIND.plaza);
  for (let i = 0; i + 1 < samples.length; i++) {
    const a = samples[i];
    const b = samples[i + 1];
    if (yAt(a.s) - terrain.heightAt(a.p[0], a.p[1]) < 3) continue;
    const p = [across(a, -3.2, 0), across(b, -3.2, 0), across(b, 3.2, 0), across(a, 3.2, 0)];
    cover.triangle(p[0][0], p[0][2], p[1][0], p[1][2], p[2][0], p[2][2]);
    cover.triangle(p[0][0], p[0][2], p[2][0], p[2][2], p[3][0], p[3][2]);
  }
  const coverMat = surfaceMaterial({ vertexColors: false, color: '#8f8b84', roughness: 0.8 });
  addLampLight(coverMat);
  group.add(surfaceMesh(cover.build(), coverMat, LAYER.roads + 0.5, 'crescent-bridge-shade'));
  return group;
}

