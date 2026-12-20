import { DoubleSide, Float32BufferAttribute, Group, Mesh, MeshStandardMaterial, ShapeUtils, Vector2 } from 'three';
import { addLampLight, addLandmarkLamps } from '../../render/lampLight';
import { QUALITY } from '../../render/quality';
import type { Footprint } from '../buildings';
import { footprintFromRing } from '../collision';
import { DrapeBuilder } from '../drape';
import { GROUND_KIND } from '../groundDetail';
import { clearFurniture } from '../streetFurniture';
import { DRAPE_LIFT, LAYER, surfaceMaterial, surfaceMesh } from '../surfaces';
import type { Terrain } from '../terrain';
import { clearTrees, plantTrees, type TreeSpot } from '../trees';
import { patchMaterial } from '../../render/patches';
import { addMesh, mergeColored, nightGlow, siteUniforms, withWorld } from './crescentKit';
import { inside, lineDist, pointAt, ROUND_PLANTER_R, type Bench, type PlazaLayout, type XZ } from './crescentLayout';
import { MeshBuilder, offsetRing, ringArea } from './meshBuilder';
import { nearOnly } from './nearOnly';
import { glassMaterial } from './towerKit';

/**
 * The Crescent plaza's ground and furniture, laid out by crescentLayout.ts:
 * the striped paving (salmon and gray concrete pavers in long diagonal bands
 * with pale dividing strips), the pool's promenade in light granite, the
 * two-way cycleway in asphalt with its bicycle symbols and zebra crossings,
 * raised planters in dark concrete planted with grasses, shrubs and young
 * trees, round tree planters, benches of teak on concrete, bins, bollards,
 * slim lamps, banner poles, the gray stair towers with turfed roofs and the
 * café pavilion. Everything static is merged into one mesh per material.
 */

/** The benches, for the people who sit on them (peoplePlaces.ts). */
const benchList: Bench[] = [];
export function crescentBenches(): readonly Bench[] {
  return benchList;
}

const PLANTER_RISE = 0.55; // the planters' walls above the paving
const PLANTER_RIM = 0.22;
const SOIL = 0.12; // the planting below the rim
const ROUND_RISE = 0.45;
const LAMP_H = 6.4;
const TOWER = { l: 5.4, w: 3.8, h: 7.6 };
const CAFE = { l: 18, w: 10, h: 4.3 };

function triangulate(ring: XZ[], out: (ax: number, az: number, bx: number, bz: number, cx: number, cz: number) => void): void {
  const contour = ring.map(([x, z]) => new Vector2(x, z));
  for (const [a, b, c] of ShapeUtils.triangulateShape(contour, [])) out(contour[a].x, contour[a].y, contour[b].x, contour[b].y, contour[c].x, contour[c].y);
}

const ccw = (ring: XZ[]): XZ[] => (ringArea(ring) < 0 ? ring.slice().reverse() : ring);

/** The paving: stripes in plaza.ts's frame; the promenade's granite; the cycleway with its paint. */
function ground(L: PlazaLayout, pool: XZ[], terrain: Terrain): Group {
  const group = new Group();
  group.name = 'crescent-ground';
  const sd = L.stripe;
  const sn: XZ = [-sd[1], sd[0]];

  // Stripes, 8.8 m to a repeat: salmon, pale divider, dark gray, divider, salmon, divider, mid gray, divider.
  const pave = new DrapeBuilder(terrain, DRAPE_LIFT, false);
  pave.setSurface(GROUND_KIND.plaza);
  triangulate(L.ring, (ax, az, bx, bz, cx, cz) => pave.triangle(ax, az, bx, bz, cx, cz));
  const paveMat = surfaceMaterial({ vertexColors: false, roughness: 0.82 });
  withWorld(
    paveMat,
    'stripes',
    /* glsl */ `{
	vec2 w = vSiteWorld.xz;
	vec2 q = vec2( dot( w, vec2( ${sd[0].toFixed(4)}, ${sd[1].toFixed(4)} ) ), dot( w, vec2( ${sn[0].toFixed(4)}, ${sn[1].toFixed(4)} ) ) );
	vec2 qw = max( fwidth( q ), vec2( 1e-4 ) );
	float y = mod( q.y, 8.8 );
	vec3 salmon = vec3( 0.46, 0.31, 0.27 );
	vec3 dark = vec3( 0.18, 0.172, 0.164 );
	vec3 mid = vec3( 0.29, 0.29, 0.285 );
	vec3 pale = vec3( 0.55, 0.54, 0.51 );
	// Which band, softened across a pixel so distant stripes don't shimmer.
	float e = qw.y * 0.75;
	float b1 = smoothstep( 2.2 - e, 2.2 + e, y ) - smoothstep( 2.5 - e, 2.5 + e, y );
	float b2 = smoothstep( 2.5 - e, 2.5 + e, y ) - smoothstep( 4.1 - e, 4.1 + e, y );
	float b3 = smoothstep( 4.1 - e, 4.1 + e, y ) - smoothstep( 4.4 - e, 4.4 + e, y );
	float b5 = smoothstep( 6.0 - e, 6.0 + e, y ) - smoothstep( 6.3 - e, 6.3 + e, y );
	float b6 = smoothstep( 6.3 - e, 6.3 + e, y ) - smoothstep( 8.5 - e, 8.5 + e, y );
	float b7 = smoothstep( 8.5 - e, 8.5 + e, y );
	float divider = b1 + b3 + b5 + b7;
	vec3 base = salmon * ( 1.0 - divider - b2 - b6 ) + dark * b2 + mid * b6 + pale * divider;
	// Pavers 20 x 10 cm in running bond along the stripe; the dividers in 30 x 60 cm slabs.
	float far = smoothstep( 0.03, 0.12, max( qw.x, qw.y ) );
	vec2 bq = vec2( q.x / 0.2, q.y / 0.1 );
	bq.x += 0.5 * mod( floor( bq.y ), 2.0 );
	vec2 sq = vec2( q.x / 0.6, q.y / 0.3 );
	vec2 cell = mix( bq, sq, step( 0.5, divider ) );
	vec2 cw = max( fwidth( cell ), vec2( 1e-4 ) );
	vec2 f = abs( fract( cell ) - 0.5 );
	float joint = max( 1.0 - smoothstep( 0.5 - cw.x * 1.2, 0.5, f.x ), 1.0 - smoothstep( 0.5 - cw.y * 1.2, 0.5, f.y ) );
	float tone = sHash( floor( cell ) );
	base *= 0.93 + 0.12 * tone * ( 1.0 - far );
	base *= 1.0 - 0.22 * joint * ( 1.0 - far );
	// Wear: a faint darker sheen where people walk, and blotches.
	base *= 0.94 + 0.08 * sNoise( w * 0.35 ) + 0.03 * sNoise( w * 2.1 );
	diffuseColor.rgb = base;
}`,
    { roughness: 'roughnessFactor = 0.78 + 0.1 * sNoise( vSiteWorld.xz * 0.5 );' },
  );
  addLampLight(paveMat);
  group.add(surfaceMesh(pave.build(), paveMat, LAYER.roads + 0.6, 'crescent-plaza'));

  // The pool's promenade: speckled light granite slabs, 60 x 40 cm, square to the mall.
  const prom = new DrapeBuilder(terrain, DRAPE_LIFT, false);
  prom.setSurface(GROUND_KIND.plaza);
  const promRing = offsetRing(ccw(pool), L.promenade);
  triangulate(promRing, (ax, az, bx, bz, cx, cz) => prom.triangle(ax, az, bx, bz, cx, cz));
  const promMat = surfaceMaterial({ vertexColors: false, roughness: 0.7 });
  withWorld(
    promMat,
    'promenade',
    /* glsl */ `{
	vec2 w = vSiteWorld.xz;
	vec2 q = vec2( dot( w, vec2( ${L.along[0].toFixed(4)}, ${L.along[1].toFixed(4)} ) ), dot( w, vec2( ${L.across[0].toFixed(4)}, ${L.across[1].toFixed(4)} ) ) );
	vec2 cell = vec2( q.x / 0.6 + 0.5 * mod( floor( q.y / 0.4 ), 2.0 ), q.y / 0.4 );
	vec2 cw = max( fwidth( cell ), vec2( 1e-4 ) );
	float far = smoothstep( 0.08, 0.35, max( cw.x, cw.y ) );
	vec2 f = abs( fract( cell ) - 0.5 );
	float joint = max( 1.0 - smoothstep( 0.5 - cw.x * 1.2, 0.5, f.x ), 1.0 - smoothstep( 0.5 - cw.y * 1.2, 0.5, f.y ) );
	float speck = sHash( floor( w * 40.0 ) );
	vec3 granite = vec3( 0.42, 0.41, 0.39 ) * ( 0.95 + 0.08 * sHash( floor( cell ) ) );
	granite *= mix( 1.0, 0.8 + 0.4 * speck, ( 1.0 - far ) * 0.6 );
	granite *= 1.0 - 0.2 * joint * ( 1.0 - far );
	diffuseColor.rgb = granite * ( 0.95 + 0.06 * sNoise( w * 0.4 ) );
}`,
  );
  addLampLight(promMat);
  group.add(surfaceMesh(prom.build(), promMat, LAYER.roads + 0.65, 'crescent-promenade'));

  // The cycleway: asphalt with white edge lines, bicycles and arrows both ways, zebra crossings.
  const half = L.cycleWidth / 2;
  const cyc = new DrapeBuilder(terrain, DRAPE_LIFT, false);
  cyc.setSurface(GROUND_KIND.asphalt, half);
  const line = L.cycleway;
  let along = 0;
  const left: XZ[] = [];
  const right: XZ[] = [];
  for (let i = 0; i < line.length; i++) {
    const a = line[Math.max(i - 1, 0)];
    const b = line[Math.min(i + 1, line.length - 1)];
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    const n: XZ = [-(b[1] - a[1]) / l, (b[0] - a[0]) / l];
    left.push([line[i][0] + n[0] * half, line[i][1] + n[1] * half]);
    right.push([line[i][0] - n[0] * half, line[i][1] - n[1] * half]);
  }
  for (let i = 1; i < line.length; i++) {
    const s0 = along;
    along += Math.hypot(line[i][0] - line[i - 1][0], line[i][1] - line[i - 1][1]);
    const [l0, l1, r0, r1] = [left[i - 1], left[i], right[i - 1], right[i]];
    cyc.roadTriangle(l0[0], l0[1], l1[0], l1[1], r0[0], r0[1], [s0, 1, along, 1, s0, -1]);
    cyc.roadTriangle(r0[0], r0[1], l1[0], l1[1], r1[0], r1[1], [s0, -1, along, 1, along, -1]);
  }
  const cycMat = surfaceMaterial({ vertexColors: false, roughness: 0.88 });
  const zebras = L.crossings.map((s) => `abs( u.x - ${s.toFixed(2)} )`).join(', ');
  const nearest = L.crossings.length > 1 ? L.crossings.slice(1).reduce((acc, s) => `min( ${acc}, abs( u.x - ${s.toFixed(2)} ) )`, `abs( u.x - ${L.crossings[0].toFixed(2)} )`) : '1e3';
  void zebras;
  withWorld(
    cycMat,
    'cycleway',
    /* glsl */ `{
	vec2 u = vec2( vCyc.x, vCyc.y * ${half.toFixed(2)} );
	vec2 uw = max( fwidth( u ), vec2( 1e-4 ) );
	float grain = sHash( floor( vSiteWorld.xz * 9.0 ) );
	vec3 col = vec3( 0.085, 0.087, 0.092 ) * ( 0.9 + 0.2 * grain ) * ( 0.92 + 0.12 * sNoise( vSiteWorld.xz * 0.6 ) );
	float paint = 0.0;
	// Edge lines.
	paint = max( paint, 1.0 - smoothstep( 0.06, 0.06 + uw.y, abs( abs( u.y ) - ${(half - 0.22).toFixed(2)} ) ) );
	// A dashed middle line between the two directions.
	paint = max( paint, ( 1.0 - smoothstep( 0.05, 0.05 + uw.y, abs( u.y ) ) ) * step( 0.5, fract( u.x / 4.0 ) ) );
	// Zebra crossings: white bars 0.5 m wide across the lane, 3 m wide crossing.
	float dz = ${nearest};
	float zeb = step( dz, 1.5 ) * step( 0.5, fract( u.y / 1.0 + 0.25 ) );
	paint = max( paint, zeb );
	// A bicycle and an arrow in each lane every 30 m (the far lane's turned round).
	float side = sign( u.y );
	float k = floor( u.x / 30.0 + 0.5 );
	vec2 c = vec2( u.x - k * 30.0 - side * 6.0, u.y - side * ${(half / 2).toFixed(2)} );
	c.x *= side;
	float bike = 0.0;
	{
		vec2 p = vec2( c.y, c.x ) * 1.25; // across, along (the symbol reads along the lane)
		vec2 w1 = vec2( p.x, p.y + 0.45 );
		vec2 w2 = vec2( p.x, p.y - 0.45 );
		bike = max( bike, 1.0 - smoothstep( 0.04, 0.04 + uw.x * 1.5, abs( length( w1 ) - 0.3 ) ) );
		bike = max( bike, 1.0 - smoothstep( 0.04, 0.04 + uw.x * 1.5, abs( length( w2 ) - 0.3 ) ) );
		// The frame: a line from wheel to wheel and a short seat post.
		float fr = abs( p.x - 0.12 * ( p.y + 0.45 ) / 0.9 );
		bike = max( bike, ( 1.0 - smoothstep( 0.035, 0.035 + uw.x * 1.5, fr ) ) * step( abs( p.y ), 0.45 ) );
		bike = max( bike, ( 1.0 - smoothstep( 0.035, 0.035 + uw.x * 1.5, abs( p.y + 0.1 ) ) ) * step( abs( p.x - 0.12 ), 0.12 ) );
	}
	{
		// The arrow, 2.2 m further on: a chevron.
		vec2 a = vec2( c.x - 2.2, abs( c.y ) );
		float chev = abs( a.x + a.y * 0.9 );
		bike = max( bike, ( 1.0 - smoothstep( 0.06, 0.06 + uw.x * 1.5, chev ) ) * step( a.y, 0.45 ) );
	}
	paint = max( paint, bike * step( abs( c.y ), 0.75 ) * step( abs( c.x ), 3.0 ) );
	col = mix( col, vec3( 0.62, 0.62, 0.6 ), paint * 0.9 );
	diffuseColor.rgb = col;
}`,
    {
      vertex: 'attribute vec4 surface;\nvarying vec2 vCyc;',
      uniforms: 'varying vec2 vCyc;',
    },
  );
  // Pass the drape's road coordinates through.
  patchMaterial(cycMat, 'crescent-cycleway-uv', (shader) => {
    shader.vertexShader = shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvCyc = surface.yz;');
  });
  addLampLight(cycMat);
  group.add(surfaceMesh(cyc.build(), cycMat, LAYER.roads + 0.7, 'crescent-cycleway'));
  return group;
}

/** The planting in the raised planters: grasses, low shrubs and mulch, tufted in its normals. */
function plantingMaterial(): MeshStandardMaterial {
  const m = new MeshStandardMaterial({ color: 0xffffff, roughness: 0.95 });
  withWorld(
    m,
    'planting',
    /* glsl */ `{
	vec2 w = vSiteWorld.xz;
	float a = sNoise( w * 0.9 );
	float b = sNoise( w * 3.7 + 7.1 );
	float c = sHash( floor( w * 14.0 ) );
	vec3 green = mix( vec3( 0.035, 0.07, 0.025 ), vec3( 0.09, 0.15, 0.05 ), b );
	vec3 straw = vec3( 0.30, 0.26, 0.15 ) * ( 0.8 + 0.4 * c );
	vec3 mulch = vec3( 0.06, 0.045, 0.035 );
	vec3 col = mix( green, straw, smoothstep( 0.55, 0.8, a ) * 0.8 );
	col = mix( col, mulch, smoothstep( 0.62, 0.9, 1.0 - b ) * 0.6 );
	diffuseColor.rgb = col * ( 0.75 + 0.5 * c );
}`,
    {
      normal: /* glsl */ `{
	vec2 w = vSiteWorld.xz * 6.0;
	vec2 g = vec2( sNoise( w ) - sNoise( w + vec2( 0.31, 0.0 ) ), sNoise( w ) - sNoise( w + vec2( 0.0, 0.31 ) ) ) * 2.5;
	normal = normalize( normal + ( viewMatrix * vec4( g.x, 0.0, g.y, 0.0 ) ).xyz );
}`,
    },
  );
  addLampLight(m);
  return m;
}

/**
 * Builds the plaza on its layout. Returns the group, the walls people and the
 * player bump into (planters, towers, the café), and registers the benches.
 */
export function createCrescentPlaza(L: PlazaLayout, pool: XZ[], terrain: Terrain): { group: Group; footprints: Footprint[] } {
  const group = new Group();
  group.name = 'crescent-plaza';
  const footprints: Footprint[] = [];
  const g = (x: number, z: number) => terrain.heightAt(x, z);
  group.add(ground(L, pool, terrain));
  // The city's own trees and furniture keep off the plaza (it has its own).
  clearTrees((x, z) => inside([x, z], L.ring));
  clearFurniture((x, z) => inside([x, z], L.ring));

  const concrete = new MeshBuilder();
  concrete.floodlit = false;
  const planting = new MeshBuilder();
  planting.floodlit = false;
  const trees: TreeSpot[] = [];
  let seed = 7;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };

  // Raised planters: dark concrete walls with a rim, the planting a little below it, young trees and shrubs.
  for (const q of L.planters) {
    const hs = q.map(([x, z]) => g(x, z));
    const base = Math.min(...hs) - 0.3;
    const top = Math.max(...hs) + PLANTER_RISE;
    const inner = offsetRing(q, -PLANTER_RIM);
    concrete.prism(q, base, top);
    concrete.cap(q, top, true, [inner]);
    concrete.prism(inner.slice().reverse(), top - SOIL - 0.05, top);
    planting.cap(inner, top - SOIL);
    footprints.push(footprintFromRing(q));
    // Young trees: one per ~70 m², at least one; grasses and shrubs scattered between them.
    const area = Math.abs(ringArea(q));
    const xs = q.map((p) => p[0]);
    const zs = q.map((p) => p[1]);
    // (Phones: no trees in the planters, fewer kinds of tree near the camera.)
    const nTrees = QUALITY.low ? 0 : Math.max(1, Math.round(area / 70));
    let placedTrees = 0;
    for (let k = 0; k < 60 && placedTrees < nTrees; k++) {
      const p: XZ = [Math.min(...xs) + rand() * (Math.max(...xs) - Math.min(...xs)), Math.min(...zs) + rand() * (Math.max(...zs) - Math.min(...zs))];
      if (!inside(p, offsetRing(q, -1.4))) continue;
      const roll = rand();
      trees.push({ species: roll < 0.2 ? 'cypress' : roll < 0.6 ? 'acacia' : 'mulberry', x: p[0], z: p[1], y: top - SOIL, scale: roll < 0.2 ? 0.36 + 0.1 * rand() : 0.38 + 0.12 * rand(), bed: 'ground' });
      placedTrees++;
    }
    const nShrubs = Math.round(area / (QUALITY.low ? 32 : 6));
    for (let k = 0, n = 0; k < nShrubs * 4 && n < nShrubs; k++) {
      const p: XZ = [Math.min(...xs) + rand() * (Math.max(...xs) - Math.min(...xs)), Math.min(...zs) + rand() * (Math.max(...zs) - Math.min(...zs))];
      if (!inside(p, offsetRing(q, -0.7))) continue;
      trees.push({ species: 'shrub', x: p[0], z: p[1], y: top - SOIL, scale: 0.4 + 0.3 * rand(), bed: 'ground' });
      n++;
    }
  }

  // Round tree planters along the cycleway, each with a young tree.
  const R = ROUND_PLANTER_R;
  for (const [x, z] of L.rounds) {
    const y0 = g(x, z);
    const base = y0 - 0.3;
    const top = y0 + ROUND_RISE;
    const seg = QUALITY.low ? 10 : 20;
    concrete.lathe(x, z, [{ r: R, y: base }, { r: R, y: top }], seg);
    if (QUALITY.low) {
      // Phones: the rim and the soil as one cap.
      planting.lathe(x, z, [{ r: R, y: top }, { r: 0.001, y: top }], seg);
    } else {
      concrete.lathe(x, z, [{ r: R, y: top }, { r: R - 0.18, y: top }], seg);
      concrete.lathe(x, z, [{ r: R - 0.18, y: top }, { r: R - 0.18, y: top - SOIL }], seg);
      planting.lathe(x, z, [{ r: R - 0.18, y: top - SOIL }, { r: 0.001, y: top - SOIL }], seg);
    }
    const kind = QUALITY.low ? 'mulberry' : rand() < 0.5 ? 'acacia' : 'mulberry';
    const scale = 0.42 + 0.1 * rand();
    // Phones: a tree in every other round planter.
    if (!QUALITY.low || (L.rounds.length && Math.round((x + z) / ROUND_PLANTER_R) % 2 === 0)) trees.push({ species: kind, x, z, y: top - SOIL, scale, bed: 'ground' });
    footprints.push(footprintFromRing(Array.from({ length: 8 }, (_, k) => [x + Math.cos((k / 8) * Math.PI * 2) * R, z + Math.sin((k / 8) * Math.PI * 2) * R] as XZ)));
  }
  // Phones: no young trees or shrubs on the plaza (each kind of tree near the camera costs draw calls).
  if (!QUALITY.low) plantTrees(trees);

  // Benches: teak tops on pale concrete blocks.
  const benchBase = new MeshBuilder();
  benchBase.floodlit = false;
  const wood = new MeshBuilder();
  wood.floodlit = false;
  benchList.length = 0;
  for (const b of L.benches) {
    const y0 = g(b.x, b.z);
    const a = (-b.heading * Math.PI) / 180;
    benchBase.box(b.x, b.z, y0 - 0.2, y0 + 0.36, 1.45, 0.52, a);
    wood.box(b.x, b.z, y0 + 0.36, y0 + 0.44, 1.75, 0.66, a);
    benchList.push(b);
  }

  // Bins: pale gray boxes with a dark red front.
  const binBody = new MeshBuilder();
  binBody.floodlit = false;
  const binFront = new MeshBuilder();
  binFront.floodlit = false;
  for (const [x, z] of L.bins) {
    const y0 = g(x, z);
    binBody.box(x, z, y0, y0 + 0.95, 0.42, 0.42, 0);
    binFront.box(x, z + 0.215, y0 + 0.12, y0 + 0.82, 0.3, 0.02, 0);
  }

  // Steel: bollards, lamp posts, banner poles.
  const steel = new MeshBuilder();
  steel.floodlit = false;
  for (const [x, z] of QUALITY.low ? [] : L.bollards) {
    const y0 = g(x, z);
    steel.lathe(x, z, [{ r: 0.07, y: y0 - 0.1 }, { r: 0.07, y: y0 + 0.82 }, { r: 0.05, y: y0 + 0.86 }, { r: 0.001, y: y0 + 0.87 }], 8);
  }
  const heads = new MeshBuilder();
  heads.floodlit = false;
  const lamps: { x: number; z: number; kind: number; heading: number }[] = [];
  for (const [x, z] of L.lamps) {
    const y0 = g(x, z);
    steel.lathe(x, z, [{ r: 0.11, y: y0 - 0.1 }, { r: 0.09, y: y0 + 0.5 }, { r: 0.065, y: y0 + LAMP_H }, { r: 0.001, y: y0 + LAMP_H + 0.05 }], QUALITY.low ? 5 : 8);
    // The head: a slim box on a short arm, facing along the plaza.
    const a = Math.atan2(L.along[1], L.along[0]);
    steel.box(x + L.along[0] * 0.3, z + L.along[1] * 0.3, y0 + LAMP_H - 0.12, y0 + LAMP_H - 0.04, 0.62, 0.06, a);
    heads.box(x + L.along[0] * 0.55, z + L.along[1] * 0.55, y0 + LAMP_H - 0.2, y0 + LAMP_H - 0.06, 0.5, 0.2, a);
    lamps.push({ x, z, kind: 3, heading: 0 });
  }
  addLandmarkLamps(lamps);
  const banner = new MeshBuilder();
  banner.floodlit = false;
  for (const [x, z] of QUALITY.low ? [] : L.banners) {
    const y0 = g(x, z);
    steel.lathe(x, z, [{ r: 0.075, y: y0 - 0.1 }, { r: 0.065, y: y0 + 6.3 }, { r: 0.001, y: y0 + 6.35 }], QUALITY.low ? 5 : 8);
    // Two banners side by side on arms, across the plaza's grain.
    const n: XZ = [L.across[0], L.across[1]];
    for (const side of [-1, 1]) {
      const cx = x + n[0] * side * 0.5;
      const cz = z + n[1] * side * 0.5;
      steel.box(cx, cz, y0 + 5.88, y0 + 5.92, 0.03, 0.9, Math.atan2(n[1], n[0]) + Math.PI / 2);
      const a0: XZ = [cx - n[0] * 0.4, cz - n[1] * 0.4];
      const a1: XZ = [cx + n[0] * 0.4, cz + n[1] * 0.4];
      banner.tag = [side, 0, 0, 0];
      banner.face([[a0[0], y0 + 3.5, a0[1]], [a1[0], y0 + 3.5, a1[1]], [a1[0], y0 + 5.9, a1[1]], [a0[0], y0 + 5.9, a0[1]]], [L.along[0], 0, L.along[1]], [[0, 0], [1, 0], [1, 1], [0, 1]]);
    }
  }

  // The stair towers: gray ribbed metal, a dark slatted gate on each long side, a turfed roof inside a parapet.
  const siding = new MeshBuilder();
  siding.floodlit = false;
  const grille = new MeshBuilder();
  grille.floodlit = false;
  const turf = new MeshBuilder();
  turf.floodlit = false;
  const trim = new MeshBuilder();
  trim.floodlit = false;
  const solid = (c: XZ, a: XZ, l: number, w: number): XZ[] => {
    const n: XZ = [-a[1], a[0]];
    return ccw([
      [c[0] - a[0] * l / 2 - n[0] * w / 2, c[1] - a[1] * l / 2 - n[1] * w / 2],
      [c[0] + a[0] * l / 2 - n[0] * w / 2, c[1] + a[1] * l / 2 - n[1] * w / 2],
      [c[0] + a[0] * l / 2 + n[0] * w / 2, c[1] + a[1] * l / 2 + n[1] * w / 2],
      [c[0] - a[0] * l / 2 + n[0] * w / 2, c[1] - a[1] * l / 2 + n[1] * w / 2],
    ]);
  };
  for (const t of L.towers) {
    const q = solid(t.c, t.a, TOWER.l, TOWER.w);
    const y0 = Math.min(...q.map(([x, z]) => g(x, z))) - 0.2;
    const top = y0 + 0.2 + TOWER.h;
    siding.prism(q, y0, top - 0.35);
    trim.prism(q, top - 0.35, top);
    const inner = offsetRing(q, -0.25);
    trim.cap(q, top, true, [inner]);
    trim.prism(inner.slice().reverse(), top - 0.3, top);
    turf.cap(inner, top - 0.3);
    // The gates on the long sides (edges 0 and 2 run along `a`).
    for (const e of [0, 2]) {
      const [p0, p1] = [q[e], q[(e + 1) % 4]];
      const len = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]);
      const d: XZ = [(p1[0] - p0[0]) / len, (p1[1] - p0[1]) / len];
      const out: XZ = [d[1], -d[0]];
      const m0: XZ = [p0[0] + d[0] * 0.75 + out[0] * 0.03, p0[1] + d[1] * 0.75 + out[1] * 0.03];
      const m1: XZ = [p1[0] - d[0] * 0.75 + out[0] * 0.03, p1[1] - d[1] * 0.75 + out[1] * 0.03];
      grille.wall(m0[0], m0[1], m1[0], m1[1], y0 + 0.2, y0 + 6.6, y0 + 0.2, y0 + 6.6);
      // Frame round the gate.
      for (const m of [m0, m1]) trim.box(m[0] + out[0] * 0.02, m[1] + out[1] * 0.02, y0 + 0.2, y0 + 6.7, 0.1, 0.1, Math.atan2(d[1], d[0]));
      trim.box((m0[0] + m1[0]) / 2 + out[0] * 0.02, (m0[1] + m1[1]) / 2 + out[1] * 0.02, y0 + 6.6, y0 + 6.72, len - 1.4, 0.1, Math.atan2(d[1], d[0]));
    }
    footprints.push(footprintFromRing(q));
  }

  // The café pavilion: a gray box of glass between slim piers, a turfed roof behind a pale parapet,
  // a terrace of tables under parasols toward the cycleway, a yellow awning over its door.
  const glass = new MeshBuilder();
  glass.floodlit = false;
  const cafeDark = new MeshBuilder();
  cafeDark.floodlit = false;
  const canvas = new MeshBuilder();
  canvas.floodlit = false;
  for (const c of L.cafes) {
    const q = solid(c.c, c.a, CAFE.l, CAFE.w);
    const y0 = Math.min(...q.map(([x, z]) => g(x, z))) - 0.2;
    const top = y0 + 0.2 + CAFE.h;
    glass.prism(offsetRing(q, -0.15), y0, top - 0.7);
    cafeDark.prism(q, top - 0.7, top - 0.5);
    trim.prism(q, top - 0.5, top);
    const inner = offsetRing(q, -0.3);
    trim.cap(q, top, true, [inner]);
    trim.prism(inner.slice().reverse(), top - 0.35, top);
    // Two turf panels with a pale strip between.
    const n: XZ = [-c.a[1], c.a[0]];
    for (const side of [-1, 1]) {
      const pc: XZ = [c.c[0] + c.a[0] * side * CAFE.l * 0.24, c.c[1] + c.a[1] * side * CAFE.l * 0.24];
      turf.cap(solid(pc, c.a, CAFE.l * 0.46, CAFE.w - 0.8), top - 0.35);
    }
    trim.cap(solid(c.c, c.a, 0.5, CAFE.w - 0.6), top - 0.34);
    // Piers every 3 m round the glass.
    for (let i = 0; i < 4; i++) {
      const [p0, p1] = [q[i], q[(i + 1) % 4]];
      const len = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]);
      const k = Math.round(len / 3);
      for (let j = 0; j <= k; j++) {
        const p: XZ = [p0[0] + ((p1[0] - p0[0]) * j) / k, p0[1] + ((p1[1] - p0[1]) * j) / k];
        cafeDark.box(p[0], p[1], y0, top - 0.6, 0.22, 0.22, Math.atan2(p1[1] - p0[1], p1[0] - p0[0]));
      }
    }
    footprints.push(footprintFromRing(q));
    // The terrace on the side toward the cycleway (-n is toward the sea when `a` runs east).
    const side = (n[0] * L.across[0] + n[1] * L.across[1]) > 0 ? 1 : -1;
    const tc: XZ = [c.c[0] + n[0] * side * (CAFE.w / 2 + 3.2), c.c[1] + n[1] * side * (CAFE.w / 2 + 3.2)];
    // A low planter rail along the terrace's outer edge.
    const railC: XZ = [tc[0] + n[0] * side * 2.9, tc[1] + n[1] * side * 2.9];
    const ry = g(railC[0], railC[1]);
    concrete.box(railC[0], railC[1], ry - 0.2, ry + 0.6, CAFE.l - 2, 0.5, Math.atan2(c.a[1], c.a[0]));
    planting.box(railC[0], railC[1], ry + 0.6, ry + 0.85, CAFE.l - 2.2, 0.42, Math.atan2(c.a[1], c.a[0]));
    // (Phones: no tables or parasols.)
    for (let k = 0; k < (QUALITY.low ? 0 : 5); k++) {
      const u = (k - 2) * 3.4;
      const tx = tc[0] + c.a[0] * u;
      const tz = tc[1] + c.a[1] * u;
      const ty = g(tx, tz);
      cafeDark.lathe(tx, tz, [{ r: 0.25, y: ty }, { r: 0.04, y: ty + 0.05 }, { r: 0.04, y: ty + 0.72 }, { r: 0.4, y: ty + 0.73 }, { r: 0.4, y: ty + 0.76 }, { r: 0.001, y: ty + 0.765 }], 12);
      for (const [cu, cv] of [[0.75, 0], [-0.75, 0], [0, 0.75], [0, -0.75]] as const) {
        const cx = tx + c.a[0] * cu + n[0] * cv;
        const cz = tz + c.a[1] * cu + n[1] * cv;
        cafeDark.box(cx, cz, ty + 0.44, ty + 0.48, 0.44, 0.44, 0);
        cafeDark.box(cx, cz, ty, ty + 0.44, 0.05, 0.05, 0);
      }
      if (k % 2 === 0) {
        // A parasol: a pole and a shallow cream cone.
        cafeDark.lathe(tx, tz, [{ r: 0.03, y: ty + 0.76 }, { r: 0.03, y: ty + 2.55 }], 6);
        canvas.lathe(tx, tz, [{ r: 1.45, y: ty + 2.25 }, { r: 0.05, y: ty + 2.62 }], 16);
        canvas.lathe(tx, tz, [{ r: 0.05, y: ty + 2.6 }, { r: 1.45, y: ty + 2.23 }], 16);
      }
    }
    // The awning over the door, on the terrace side.
    const aw: XZ = [c.c[0] + n[0] * side * (CAFE.w / 2 + 0.6) + c.a[0] * CAFE.l * 0.3, c.c[1] + n[1] * side * (CAFE.w / 2 + 0.6) + c.a[1] * CAFE.l * 0.3];
    const ay = y0 + 2.9;
    const p0: XZ = [aw[0] - c.a[0] * 1.6 - n[0] * side * 0.6, aw[1] - c.a[1] * 1.6 - n[1] * side * 0.6];
    const p1: XZ = [aw[0] + c.a[0] * 1.6 - n[0] * side * 0.6, aw[1] + c.a[1] * 1.6 - n[1] * side * 0.6];
    const p2: XZ = [aw[0] + c.a[0] * 1.6 + n[0] * side * 0.8, aw[1] + c.a[1] * 1.6 + n[1] * side * 0.8];
    const p3: XZ = [aw[0] - c.a[0] * 1.6 + n[0] * side * 0.8, aw[1] - c.a[1] * 1.6 + n[1] * side * 0.8];
    canvas.tag = [1, 0, 0, 0];
    canvas.face([[p0[0], ay, p0[1]], [p1[0], ay, p1[1]], [p2[0], ay - 0.5, p2[1]], [p3[0], ay - 0.5, p3[1]]], [n[0] * side, 2, n[1] * side], [[0, 0], [1, 0], [1, 1], [0, 1]]);
    canvas.face([[p3[0], ay - 0.5, p3[1]], [p2[0], ay - 0.5, p2[1]], [p1[0], ay, p1[1]], [p0[0], ay, p0[1]]], [-n[0] * side, -2, -n[1] * side], [[0, 0], [1, 0], [1, 1], [0, 1]]);
    canvas.tag = null;
  }

  // Materials.
  const concreteMat = new MeshStandardMaterial({ color: 0x5d6064, roughness: 0.88 });
  withWorld(concreteMat, 'planter-concrete', 'diffuseColor.rgb *= 0.92 + 0.1 * sNoise( vSiteWorld.xz * 1.7 + vSiteWorld.y * 3.0 );');
  addLampLight(concreteMat);
  const plantMat = plantingMaterial();
  const benchMat = new MeshStandardMaterial({ color: 0xa3a19b, roughness: 0.85 });
  addLampLight(benchMat);
  const woodMat = new MeshStandardMaterial({ color: 0xa98a62, roughness: 0.72 });
  withWorld(woodMat, 'teak', 'diffuseColor.rgb *= 0.85 + 0.25 * sNoise( vec2( dot( vSiteWorld.xz, vec2( 0.7, 0.7 ) ) * 0.6, dot( vSiteWorld.xz, vec2( -0.7, 0.7 ) ) * 30.0 ) );');
  addLampLight(woodMat);
  const binMat = new MeshStandardMaterial({ color: 0xc6c6c1, roughness: 0.5, metalness: 0.2 });
  const binFrontMat = new MeshStandardMaterial({ color: 0x5e2620, roughness: 0.5 });
  const steelMat = new MeshStandardMaterial({ color: 0x8c9196, roughness: 0.35, metalness: 0.75 });
  addLampLight(steelMat);
  const headMat = nightGlow(new MeshStandardMaterial({ color: 0xd9d9d4, roughness: 0.3 }), 'plaza-lamp', [1, 0.78, 0.5], 3.2);
  const bannerMat = new MeshStandardMaterial({ color: 0xf2f1ec, roughness: 0.8, side: DoubleSide });
  withWorld(
    bannerMat,
    'banner',
    /* glsl */ `{
	// The Crescent's logo, a gray ring opening at the bottom over an arch, and the name below it.
	vec2 p = vec2( vBan.x - 0.5, vBan.y - 0.72 ) * vec2( 0.8, 2.4 );
	float d = length( p );
	float ring = ( 1.0 - smoothstep( 0.0, 0.02, abs( d - 0.2 ) - 0.035 ) ) * step( -0.12, p.y );
	float arch = ( 1.0 - smoothstep( 0.0, 0.02, abs( length( p + vec2( 0.0, 0.1 ) ) - 0.12 ) - 0.03 ) ) * step( -0.1, p.y );
	float text = step( abs( vBan.y - 0.42 ), 0.035 ) * step( abs( vBan.x - 0.5 ), 0.3 ) * step( 0.35, fract( vBan.x * 14.0 ) );
	text += step( abs( vBan.y - 0.34 ), 0.03 ) * step( abs( vBan.x - 0.5 ), 0.18 ) * step( 0.35, fract( vBan.x * 10.0 ) );
	diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.32, 0.31, 0.3 ), clamp( ring + arch + text * 0.8, 0.0, 1.0 ) );
}`,
    { vertex: 'varying vec2 vBan;', uniforms: 'varying vec2 vBan;' },
  );
  patchMaterial(bannerMat, 'crescent-banner-sway', (shader) => {
    {
      shader.vertexShader = shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvBan = uv;\n// Banners sway a little.\ntransformed.xz += vec2( 0.04 ) * uv.y * sin( siteTime * 1.3 + position.x * 0.3 );');
      shader.uniforms.siteTime = siteUniforms.siteTime;
      shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nuniform float siteTime;');
    }
  });
  const sidingMat = new MeshStandardMaterial({ color: 0x80858a, roughness: 0.55, metalness: 0.35 });
  withWorld(sidingMat, 'siding', `{
	float y = vSiteWorld.y / 0.32;
	float yw = max( fwidth( y ), 1e-4 );
	float rib = 1.0 - smoothstep( 0.06, 0.06 + yw, abs( fract( y ) - 0.5 ) - 0.38 );
	diffuseColor.rgb *= 1.0 - 0.3 * rib * ( 1.0 - smoothstep( 0.3, 0.8, yw ) );
}`);
  addLampLight(sidingMat);
  const grilleMat = new MeshStandardMaterial({ color: 0x1d2022, roughness: 0.6, metalness: 0.4 });
  withWorld(grilleMat, 'grille', `{
	float x = vGrU / 0.11;
	float xw = max( fwidth( x ), 1e-4 );
	float slat = smoothstep( 0.3, 0.3 + xw, abs( fract( x ) - 0.5 ) );
	diffuseColor.rgb *= mix( 1.0, 0.45 + 0.9 * slat, 1.0 - smoothstep( 0.4, 1.0, xw ) );
}`, { vertex: 'varying float vGrU;', uniforms: 'varying float vGrU;' });
  patchMaterial(grilleMat, 'crescent-grille-uv', (shader) => {
    shader.vertexShader = shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvGrU = uv.x;');
  });
  const turfMat = new MeshStandardMaterial({ color: 0x3f7b2c, roughness: 0.95 });
  withWorld(turfMat, 'turf', 'diffuseColor.rgb *= 0.85 + 0.25 * sHash( floor( vSiteWorld.xz * 30.0 ) );');
  const trimMat = new MeshStandardMaterial({ color: 0xb9b8b2, roughness: 0.6 });
  addLampLight(trimMat);
  const cafeDarkMat = new MeshStandardMaterial({ color: 0x3d4145, roughness: 0.5, metalness: 0.3 });
  addLampLight(cafeDarkMat);
  const canvasMat = new MeshStandardMaterial({ color: 0xe8dcc2, roughness: 0.85, side: DoubleSide });
  withWorld(canvasMat, 'canvas', 'if ( vAwn > 0.5 ) diffuseColor.rgb = vec3( 0.78, 0.6, 0.08 );', { vertex: 'attribute vec4 tag;\nvarying float vAwn;', uniforms: 'varying float vAwn;' });
  patchMaterial(canvasMat, 'crescent-canvas-tag', (shader) => {
    shader.vertexShader = shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvAwn = tag.x;');
  });
  const glassMat = glassMaterial({ tint: 0x55666c, floor: 4.3, occupancy: 1, warmth: 0.9, frame: [0.2, 0.21, 0.22], band: 0.04, mullion: 0.015 });

  const plantersMesh = addMesh(group, concrete.build(), concreteMat, 'crescent-planters');
  const plantingMesh = addMesh(group, planting.build(), plantMat, 'crescent-planting', false);
  const benchesMesh = addMesh(group, benchBase.build(), benchMat, 'crescent-benches');
  const woodMesh = addMesh(group, wood.build(), woodMat, 'crescent-bench-tops');
  const binsMesh = addMesh(group, binBody.build(), binMat, 'crescent-bins');
  const binFrontMesh = addMesh(group, binFront.build(), binFrontMat, 'crescent-bin-fronts', false);
  const steelMesh = addMesh(group, steel.build(), steelMat, 'crescent-steel');
  addMesh(group, heads.build(), headMat, 'crescent-lamp-heads', false);
  const bannerMesh = addMesh(group, banner.build(), bannerMat, 'crescent-banners');
  addMesh(group, siding.build(), sidingMat, 'crescent-stair-towers');
  const gatesMesh = addMesh(group, grille.build(), grilleMat, 'crescent-stair-gates');
  const turfMesh = addMesh(group, turf.build(), turfMat, 'crescent-turf', false);
  const trimMesh = addMesh(group, trim.build(), trimMat, 'crescent-trim');
  const darkMesh = addMesh(group, cafeDark.build(), cafeDarkMat, 'crescent-cafe-frame');
  const canvasMesh = addMesh(group, canvas.build(), canvasMat, 'crescent-parasols');
  {
    const gg = glass.build();
    const uv = gg.getAttribute('uv');
    const fac = new Float32Array(uv.count * 4);
    for (let i = 0; i < uv.count; i++) {
      fac[i * 4] = uv.getX(i) / 3;
      fac[i * 4 + 1] = uv.getY(i) - (gg.boundingBox?.min.y ?? 0);
      fac[i * 4 + 3] = 31;
    }
    gg.setAttribute('facade', new Float32BufferAttribute(fac, 4));
    addMesh(group, gg, glassMat, 'crescent-cafe-glass');
  }
  if (QUALITY.low) {
    // Phones: the plain-colored things in one mesh (the planting a plain green), no banners, no shadows.
    const parts = [plantersMesh, benchesMesh, woodMesh, binsMesh, binFrontMesh, steelMesh, trimMesh, darkMesh, gatesMesh, turfMesh, plantingMesh];
    group.remove(...parts, bannerMesh, canvasMesh);
    group.add(mergeColored(parts.map((mesh) => ({ mesh, color: mesh === plantingMesh ? 0x55663a : undefined })), 'crescent-props'), nearOnly(canvasMesh, 420, 90));
    for (const o of group.children) if (o instanceof Mesh) o.castShadow = false;
  } else {
    // Small things only near the camera.
    for (const m of [benchesMesh, woodMesh, binsMesh, binFrontMesh, steelMesh, bannerMesh, darkMesh, canvasMesh]) {
      group.remove(m);
      group.add(nearOnly(m, 420, 180));
    }
  }
  void lineDist;
  void pointAt;
  return { group, footprints };
}
