import {
  BufferGeometry,
  CircleGeometry,
  Color,
  DoubleSide,
  Float32BufferAttribute,
  Group,
  InstancedBufferAttribute,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  NormalBlending,
  PlaneGeometry,
  ShaderMaterial,
} from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { addSkyReflection, cityLightUniforms } from '../../render/patches';
import { QUALITY } from '../../render/quality';
import type { Footprint } from '../buildings';
import { footprintFromRing } from '../collision';
import { DrapeBuilder } from '../drape';
import { landmarkFountains } from '../streetFurniture';
import type { Terrain } from '../terrain';
import { siteUniforms } from './crescentSite';
import { MeshBuilder, normalize, offsetRing, type V2, type V3 } from './meshBuilder';
import { nearOnly } from './nearOnly';
import { ccw, fill, withWorld } from './sahilKit';
import { BASIN_R, C, POOLS, U, world } from './sahilLayout';

/**
 * The garden's fountains, as the 2009 rebuilding made them (Italian work,
 * computer-run): in the middle a wide round basin with a low, rounded coping
 * of white marble, a three-tiered fountain of bronze cups in it (the "big,
 * cup-shaped, three-tiered fountain" of the az Wikipedia article; Commons'
 * "Bakı şəhəri, fantan", 2018), its water spilling from cup to cup, and a
 * ring of arching jets from the rim toward it; and the two long pools on the
 * axis, each with a row of jets. Water lies level in the basin (the plaza is
 * leveled round it) and follows the gentle slope along the pools.
 */

const COPING_W = 0.62;
const COPING_TOP = 0.46;
/** The water's surface below the coping's top. */
const FREEBOARD = 0.1;
const RING_JETS = 56;
const POOL_TOP = 0.36;
const POOL_W = 0.5;
const POOL_WATER = 0.26;

interface Jet {
  x: number;
  y: number;
  z: number;
  /** Horizontal direction it travels (world x/z). */
  dx: number;
  dz: number;
  span: number;
  height: number;
  phase: number;
  width: number;
  kind: number;
}
const JET = { arc: 0, spill: 1, column: 2, bubbler: 3 } as const;

/** Levels the ground under the plaza (the two rows of heightfield points nearest it), returning its height. */
export function levelPlaza(terrain: Terrain): number {
  const t = terrain as unknown as { heights: Float32Array; normals: Float32Array; xs: Float32Array; zs: Float32Array; nx: number; nz: number };
  const j1 = terrain.row(C[1]);
  // The rows either side of the plaza's middle within the plaza, the nearer of the next ones too.
  const rows = [j1, j1 + 1].filter((j) => j >= 0 && j < t.nz && Math.abs(t.zs[j] - C[1]) < 22);
  const cols: number[] = [];
  for (let i = 0; i < t.nx; i++) if (Math.abs(t.xs[i] - C[0]) < 26) cols.push(i);
  if (!rows.length || !cols.length) return terrain.heightAt(C[0], C[1]);
  // Level with the lower (southern) row, so the plaza meets the ground beyond it smoothly.
  const south = rows[rows.length - 1];
  let sum = 0;
  for (const i of cols) sum += t.heights[south * t.nx + i];
  const level = sum / cols.length;
  for (const j of rows) {
    for (const i of cols) {
      const d = Math.abs(t.xs[i] - C[0]);
      const k = d < 20 ? 1 : 1 - (d - 20) / 6;
      t.heights[j * t.nx + i] += (level - t.heights[j * t.nx + i]) * k;
    }
  }
  // Normals of the points moved and their neighbours.
  const { nx, nz, xs, zs, heights: h, normals } = t;
  for (let j = Math.max(rows[0] - 1, 0); j <= Math.min(rows[rows.length - 1] + 1, nz - 1); j++) {
    for (let i = Math.max(cols[0] - 1, 0); i <= Math.min(cols[cols.length - 1] + 1, nx - 1); i++) {
      const i0 = Math.max(i - 1, 0);
      const i1 = Math.min(i + 1, nx - 1);
      const j0 = Math.max(j - 1, 0);
      const jj = Math.min(j + 1, nz - 1);
      const gx = (h[j * nx + i1] - h[j * nx + i0]) / (xs[i1] - xs[i0]);
      const gz = (h[jj * nx + i] - h[j0 * nx + i]) / (zs[jj] - zs[j0]);
      const len = Math.hypot(gx, 1, gz);
      normals.set([-gx / len, 1 / len, -gz / len], (j * nx + i) * 3);
    }
  }
  return level;
}

export function createSahilFountains(terrain: Terrain, level: number): { group: Group; footprints: Footprint[] } {
  const group = new Group();
  group.name = 'sahil-fountains';
  const footprints: Footprint[] = [];

  const basin: V2[] = [];
  for (let k = 0; k < 96; k++) {
    const t = (k / 96) * Math.PI * 2;
    basin.push([C[0] + Math.cos(t) * BASIN_R, C[1] + Math.sin(t) * BASIN_R]);
  }
  const basinRing = ccw(basin);
  landmarkFountains.push(basinRing);
  footprints.push(footprintFromRing(basinRing));
  const pools = POOLS.map((p) => ccw([world(p.a0, -p.half), world(p.a1, -p.half), world(p.a1, p.half), world(p.a0, p.half)]));
  for (const p of pools) footprints.push(footprintFromRing(p));

  const top = level + COPING_TOP;
  const water = top - FREEBOARD;
  const inner = BASIN_R - COPING_W;

  // White marble: the basin's coping (a rounded lip on a plain outer face) and the pools'.
  const marble = new MeshBuilder();
  marble.floodlit = false;
  marble.lathe(C[0], C[1], [
    { r: BASIN_R, y: level - 0.25 },
    { r: BASIN_R, y: top - 0.12 },
    { r: BASIN_R - 0.03, y: top - 0.05 },
    { r: BASIN_R - 0.1, y: top - 0.01 },
    { r: BASIN_R - 0.18, y: top },
    { r: inner + 0.16, y: top },
    { r: inner + 0.06, y: top - 0.02 },
    { r: inner, y: top - 0.08 },
    { r: inner, y: water - 0.3 },
  ], QUALITY.low ? 48 : 96);
  for (const p of pools) poolCoping(marble, p, terrain);
  const marbleMesh = new Mesh(marble.build(), new MeshStandardMaterial({ color: 0xdcd7cc, roughness: 0.45, metalness: 0 }));
  marbleMesh.name = 'sahil-fountain-coping';
  marbleMesh.receiveShadow = true;
  marbleMesh.castShadow = !QUALITY.low;
  group.add(marbleMesh);

  // The tiered fountain.
  const jets: Jet[] = [];
  const bronze = tieredFountain(water, jets);
  const bronzeMaterial = new MeshStandardMaterial({ vertexColors: true, roughness: 0.42, metalness: 0.6 });
  addSkyReflection(bronzeMaterial, 0.35);
  const bronzeMesh = new Mesh(bronze, bronzeMaterial);
  bronzeMesh.name = 'sahil-fountain-bronze';
  bronzeMesh.receiveShadow = true;
  bronzeMesh.castShadow = !QUALITY.low;
  group.add(bronzeMesh);

  // Water: the basin and the cups lie level; the pools follow the slope.
  const level0 = new CircleGeometry(inner + 0.02, QUALITY.low ? 48 : 96);
  level0.rotateX(-Math.PI / 2);
  level0.translate(C[0], water, C[1]);
  const parts: BufferGeometry[] = [level0];
  for (const [r, y] of CUP_WATER) {
    const g = new CircleGeometry(r, 32);
    g.rotateX(-Math.PI / 2);
    g.translate(C[0], water + y, C[1]);
    parts.push(g);
  }
  const poolWater = new DrapeBuilder(terrain, POOL_WATER, false);
  for (const p of pools) fill(poolWater, offsetRing(p, -POOL_W + 0.02));
  const drape = poolWater.build();
  drape.deleteAttribute('surface');
  for (const g of parts) g.deleteAttribute('uv');
  const waterGeo = mergeGeometries([...parts.map((g) => g.toNonIndexed()), drape])!;
  const up = waterGeo.getAttribute('normal');
  for (let i = 0; i < up.count; i++) up.setXYZ(i, 0, 1, 0);
  const waterMesh = new Mesh(waterGeo, waterMaterial(inner));
  waterMesh.name = 'sahil-fountain-water';
  waterMesh.receiveShadow = true;
  group.add(waterMesh);

  // The ring of arching jets, from just inside the coping toward the middle.
  for (let k = 0; k < RING_JETS; k++) {
    const t = (k / RING_JETS) * Math.PI * 2;
    const r0 = inner - 0.25;
    jets.push({ x: C[0] + Math.cos(t) * r0, y: water + 0.02, z: C[1] + Math.sin(t) * r0, dx: -Math.cos(t), dz: -Math.sin(t), span: 3.3, height: 2.7, phase: k / RING_JETS, width: 0.05, kind: JET.arc });
  }
  // The pools: a row of jets down the middle of each.
  for (const p of POOLS) {
    const n = 13;
    for (let k = 0; k < n; k++) {
      const a = p.a0 + 2.2 + ((p.a1 - p.a0 - 4.4) * k) / (n - 1);
      const [x, z] = world(a, 0);
      jets.push({ x, y: terrain.heightAt(x, z) + POOL_WATER, z, dx: U[0], dz: U[1], span: 0, height: 1.9, phase: k / (n - 1), width: 0.07, kind: JET.column });
    }
  }
  group.add(jetMesh(jets));
  return { group, footprints };
}

/** Each cup's water: radius and height above the basin's water. */
const CUP_WATER: [number, number][] = [
  [2.31, 2.97],
  [1.33, 4.47],
  [0.9, 5.67],
];

/**
 * The bronze fountain: a plinth in the water, a pedestal of four great
 * scrolls, then three cups on balusters, each fluted underneath with an egg
 * and dart band round its lip, and a vase on top bubbling over. Water spills
 * from each cup's lip in strands down to the next.
 */
function tieredFountain(w: number, jets: Jet[]): BufferGeometry {
  const seg = QUALITY.low ? 40 : 72;
  const g: BufferGeometry[] = [];
  // Profiles bottom to top: [radius, height above the water, lobes kind].
  type P = [number, number, number];
  const pedestal: P[] = [
    [1.2, -0.4, 0], [1.2, 0.12, 0], [1.12, 0.17, 0], [1.0, 0.22, 1], [1.08, 0.55, 1], [1.02, 0.95, 1], [0.8, 1.3, 1], [0.6, 1.5, 1],
    [0.64, 1.55, 0], [0.66, 1.62, 0], [0.48, 1.68, 0], [0.53, 1.82, 0], [0.44, 1.95, 0],
  ];
  const cup = (r: number, y: number, depth: number): P[] => [
    [0.3 * r, y - depth, 0], [0.45 * r, y - depth * 0.92, 2], [0.75 * r, y - depth * 0.6, 2], [0.95 * r, y - depth * 0.22, 2], [r, y - 0.04, 3], [r + 0.03, y + 0.06, 3],
    [r + 0.02, y + 0.12, 0], [r - 0.06, y + 0.14, 0], [r - 0.1, y + 0.08, 0], [0.001, y + 0.08, 0],
  ];
  const baluster = (r: number, y0: number, y1: number): P[] => [
    [r * 1.1, y0, 0], [r * 0.75, y0 + (y1 - y0) * 0.15, 0], [r * 1.05, y0 + (y1 - y0) * 0.45, 0], [r * 0.7, y0 + (y1 - y0) * 0.8, 0], [r * 0.9, y1, 0],
  ];
  g.push(lathe(pedestal, w, seg));
  g.push(lathe(cup(2.45, 2.9, 0.95), w, seg));
  g.push(lathe(baluster(0.3, 2.98, 3.88), w, seg));
  g.push(lathe(cup(1.45, 4.4, 0.55), w, seg));
  g.push(lathe(baluster(0.21, 4.48, 5.18), w, seg));
  g.push(lathe(cup(1.0, 5.6, 0.4), w, seg));
  g.push(lathe([[0.2, 5.66, 0], [0.25, 5.8, 0], [0.15, 5.92, 0], [0.21, 6.0, 0], [0.12, 6.07, 0], [0.001, 6.09, 0]], w, seg));
  // Strands spilling over each cup's lip, the top vase bubbling over.
  const spill = (r: number, y: number, fall: number, n: number) => {
    for (let k = 0; k < n; k++) {
      const t = ((k + 0.5) / n) * Math.PI * 2;
      jets.push({ x: C[0] + Math.cos(t) * (r + 0.04), y: w + y + 0.11, z: C[1] + Math.sin(t) * (r + 0.04), dx: Math.cos(t), dz: Math.sin(t), span: 0.32 + 0.04 * Math.sin(k * 7.1), height: fall, phase: k / n, width: 0.1, kind: JET.spill });
    }
  };
  spill(2.47, 2.9, 3.0, QUALITY.low ? 52 : 104);
  spill(1.47, 4.4, 1.45, QUALITY.low ? 32 : 64);
  spill(1.02, 5.6, 1.15, QUALITY.low ? 22 : 44);
  jets.push({ x: C[0], y: w + 6.06, z: C[1], dx: 1, dz: 0, span: 0, height: 0.8, phase: 0, width: 0.34, kind: JET.bubbler });
  return mergeGeometries(g)!;
}

/**
 * A lathe of the fountain's profile round its middle, as an indexed grid with
 * smooth normals. Lobe kinds: 1 the pedestal's four scrolls, 2 a cup's flutes,
 * 3 its egg and dart band. Recesses are darker (the bronze's patina).
 */
function lathe(profile: [number, number, number][], w: number, seg: number): BufferGeometry {
  const pos: number[] = [];
  const col: number[] = [];
  const idx: number[] = [];
  // Old bronze, browner than new gold (the 2018 photo, in the shade of the plaza's trees).
  const base = new Color('#8f7038');
  const n = profile.length;
  for (let s = 0; s < seg; s++) {
    const t = (s / seg) * Math.PI * 2;
    for (const [r, y, kind] of profile) {
      let f = 0;
      if (kind === 1) f = Math.pow(Math.max(Math.cos(4 * t), 0), 2) * 0.24 - 0.04;
      else if (kind === 2) f = Math.max(Math.cos(32 * t), 0) * 0.035 - 0.012;
      else if (kind === 3) f = Math.cos(48 * t) * 0.012;
      const rr = r * (1 + f);
      pos.push(C[0] + Math.cos(t) * rr, w + y, C[1] + Math.sin(t) * rr);
      const shade = kind === 1 ? 0.7 + 0.3 * Math.min(Math.max((f + 0.04) / 0.2, 0), 1) : kind ? 0.86 + 0.14 * Math.min(Math.max((f + 0.012) / 0.047, 0), 1) : 0.95;
      col.push(base.r * shade, base.g * shade, base.b * shade);
    }
  }
  for (let s = 0; s < seg; s++) {
    const s1 = (s + 1) % seg;
    for (let k = 0; k + 1 < n; k++) {
      const a = s * n + k;
      const b = s1 * n + k;
      const c = s1 * n + k + 1;
      const d = s * n + k + 1;
      idx.push(a, c, b, a, d, c);
    }
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g.toNonIndexed();
}

/** A pool's coping: the basin's rounded marble lip swept round the rectangle, following the slope. */
function poolCoping(m: MeshBuilder, ring: V2[], terrain: Terrain): void {
  const fine: V2[] = [];
  for (let i = 0; i < ring.length; i++) {
    const [a, b] = [ring[i], ring[(i + 1) % ring.length]];
    const k = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 2));
    for (let j = 0; j < k; j++) fine.push([a[0] + ((b[0] - a[0]) * j) / k, a[1] + ((b[1] - a[1]) * j) / k]);
  }
  // Profile: inward offset and height above the ground at the outer edge.
  const prof: [number, number][] = [
    [0, -0.25], [0, POOL_TOP - 0.1], [0.03, POOL_TOP - 0.04], [0.12, POOL_TOP], [POOL_W - 0.12, POOL_TOP], [POOL_W - 0.04, POOL_TOP - 0.03], [POOL_W, POOL_TOP - 0.08], [POOL_W, POOL_WATER - 0.3],
  ];
  const rings = prof.map(([d]) => offsetRing(fine, -d));
  const g = fine.map(([x, z]) => terrain.heightAt(x, z));
  const last = rings.length - 1;
  for (let k = 0; k + 1 < prof.length; k++) {
    const dd = prof[k + 1][0] - prof[k][0];
    const dh = prof[k + 1][1] - prof[k][1];
    for (let i = 0; i < fine.length; i++) {
      const j = (i + 1) % fine.length;
      const [a0, b0, a1, b1] = [rings[k][i], rings[k][j], rings[k + 1][i], rings[k + 1][j]];
      const ya0 = g[i] + prof[k][1];
      const yb0 = g[j] + prof[k][1];
      const ya1 = g[i] + prof[k + 1][1];
      const yb1 = g[j] + prof[k + 1][1];
      // Facing: out, up or in across the profile (inward x -dh plus up x dd).
      let ix = rings[last][i][0] - rings[0][i][0];
      let iz = rings[last][i][1] - rings[0][i][1];
      const il = Math.hypot(ix, iz) || 1;
      ix /= il;
      iz /= il;
      const f = normalize([ix * -dh, dd, iz * -dh]);
      const A: V3 = [a0[0], ya0, a0[1]];
      const B: V3 = [b0[0], yb0, b0[1]];
      const Cc: V3 = [b1[0], yb1, b1[1]];
      const D: V3 = [a1[0], ya1, a1[1]];
      m.triangle(A, B, Cc, f, f, f, [0, ya0], [1, yb0], [1, yb1], f);
      m.triangle(A, Cc, D, f, f, f, [0, ya0], [1, yb1], [0, ya1], f);
    }
  }
}

/** Water: dark green-gray over the pale marble floor, rippling; foam where the jets fall; lit after dark. */
function waterMaterial(inner: number): MeshStandardMaterial {
  const material = new MeshStandardMaterial({ color: 0x3a685d, roughness: 0.05, metalness: 0, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 });
  const c = `vec2( ${C[0].toFixed(2)}, ${C[1].toFixed(2)} )`;
  const r = (v: number) => v.toFixed(2);
  withWorld(material, 'water', {
    color: /* glsl */ `{
	vec2 wp = vGardenWorld.xz;
	float near = 1.0 - smoothstep( 0.5, 3.0, max( fwidth( wp.x ), fwidth( wp.y ) ) );
	float caustic = sin( wp.x * 2.3 + siteTime * 1.3 + sin( wp.y * 1.7 - siteTime ) ) * sin( wp.y * 2.1 - siteTime * 1.1 + sin( wp.x * 1.3 ) );
	float rho = length( wp - ${c} );
	bool basin = rho < ${r(inner + 0.1)};
	// Paler in the shallows near the coping, where the floor shows; foam where the arcs land and under the cups.
	float floorShow = basin ? smoothstep( ${r(inner - 2.5)}, ${r(inner)}, rho ) * 0.3 : 0.12;
	diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.55, 0.68, 0.64 ), floorShow ) * ( 1.0 + 0.1 * caustic * near );
	float foam = 0.0;
	if ( basin ) {
		foam += exp( - pow( rho - ${r(inner - 3.55)}, 2.0 ) * 5.0 ) * 0.55;
		foam += exp( - pow( rho - 2.75, 2.0 ) * 5.0 ) * 0.7;
		foam *= 0.6 + 0.4 * sin( atan( wp.y - ${C[1].toFixed(2)}, wp.x - ${C[0].toFixed(2)} ) * ${RING_JETS.toFixed(1)} );
	}
	diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.88, 0.92, 0.93 ), clamp( foam, 0.0, 1.0 ) * 0.5 * near );
}`,
    roughness: 'roughnessFactor = 0.04;',
    lights: /* glsl */ `#if defined( USE_ENVMAP ) && defined( RE_IndirectSpecular )
	// After dark the water mirrors the dark trees round it more than the city's glow in the sky.
	radiance *= 1.0 - 0.9 * clamp( cityLights, 0.0, 1.0 );
#endif`,
    normal: /* glsl */ `{
	vec2 wp = vGardenWorld.xz;
	float near = 1.0 - smoothstep( 0.3, 2.0, max( fwidth( wp.x ), fwidth( wp.y ) ) );
	vec2 g = vec2( cos( wp.x * 3.1 + wp.y * 1.3 + siteTime * 2.1 ), cos( wp.y * 2.7 - wp.x * 0.9 + siteTime * 1.7 ) ) * 0.04;
	g += vec2( cos( wp.x * 7.3 - wp.y * 4.1 - siteTime * 3.3 ), cos( wp.y * 6.1 + wp.x * 3.7 + siteTime * 2.9 ) ) * 0.025;
	normal = normalize( normal + ( viewMatrix * vec4( g.x, 0.0, g.y, 0.0 ) ).xyz * near );
}`,
    // After dark: lamps under the water at each arching jet's foot and round the cups' plinth, and at the pools' jets.
    emissive: /* glsl */ `{
	vec2 rel = vGardenWorld.xz - ${c};
	float rho = length( rel );
	float glow = 0.0;
	if ( rho > ${r(inner + 0.1)} ) {
		// In the pools, a lamp at each jet's foot: pools of light down the dark water.
		vec2 q = gardenLocal( vGardenWorld.xz );
		float a0 = q.x < 0.0 ? ${r(POOLS[0].a0 + 2.2)} : ${r(POOLS[1].a0 + 2.2)};
		float st = q.x < 0.0 ? ${((POOLS[0].a1 - POOLS[0].a0 - 4.4) / 12).toFixed(4)} : ${((POOLS[1].a1 - POOLS[1].a0 - 4.4) / 12).toFixed(4)};
		float da = q.x - ( a0 + clamp( floor( ( q.x - a0 ) / st + 0.5 ), 0.0, 12.0 ) * st );
		glow = 1.4 * exp( - ( da * da + q.y * q.y ) * 2.5 ) + 0.03;
	} else {
		float ang = atan( rel.y, rel.x ) * ${(RING_JETS / (2 * Math.PI)).toFixed(4)};
		float spot = exp( - pow( rho - ${r(inner - 0.3)}, 2.0 ) * 6.0 ) * pow( max( cos( fract( ang ) * 6.2832 ), 0.0 ), 12.0 );
		glow = 0.25 + 2.5 * spot + exp( - abs( rho - 1.4 ) * 1.2 ) * 1.2 + exp( - abs( rho - ${r(inner - 3.55)} ) * 1.5 ) * 0.5;
	}
	totalEmissiveRadiance += vec3( 1.0, 0.9, 0.72 ) * glow * 0.06 * cityLights;
}`,
  });
  addSkyReflection(material, 0.4);
  return material;
}

/**
 * The jets as camera-facing ribbons along their paths (at least about a pixel
 * wide, fainter when widened): arcs rising from the rim and falling toward
 * the cups, strands spilling from the cups' lips, the pools' columns, the
 * bubbling top. White water by day; after dark lit warm white from below.
 */
function jetMesh(jets: Jet[]): ReturnType<typeof nearOnly> {
  const steps = QUALITY.low ? 14 : 20;
  const strip = new PlaneGeometry(2, 1, 1, steps);
  strip.translate(0, 0.5, 0);
  const geo = new BufferGeometry();
  geo.setAttribute('position', strip.getAttribute('position'));
  geo.setIndex(strip.getIndex());
  const mesh = new InstancedMesh(geo, jetMaterial(), jets.length);
  const a = new Float32Array(jets.length * 4);
  const b = new Float32Array(jets.length * 4);
  const m = new Matrix4();
  jets.forEach((j, k) => {
    mesh.setMatrixAt(k, m.makeTranslation(j.x, j.y, j.z));
    a.set([j.span, j.height, j.phase, j.width], k * 4);
    b.set([j.dx, j.dz, j.kind, 0], k * 4);
  });
  geo.setAttribute('jetA', new InstancedBufferAttribute(a, 4));
  geo.setAttribute('jetB', new InstancedBufferAttribute(b, 4));
  // The strip's own bounds are a unit square: grow them to the jets' reach.
  geo.computeBoundingSphere();
  geo.boundingSphere!.radius = 4.5;
  mesh.name = 'sahil-fountain-jets';
  mesh.renderOrder = 4;
  return nearOnly(mesh, 650, 260);
}

function jetMaterial(): ShaderMaterial {
  return new ShaderMaterial({
    uniforms: { time: siteUniforms.siteTime, cityLights: cityLightUniforms.cityLights },
    vertexShader: /* glsl */ `
attribute vec4 jetA;
attribute vec4 jetB;
uniform float time;
varying float vT;
varying float vAcross;
varying float vFade;
varying float vKind;
varying float vPhase;
void main() {
	float t = position.y;
	float s = position.x;
	vec3 base = ( modelMatrix * instanceMatrix * vec4( 0.0, 0.0, 0.0, 1.0 ) ).xyz;
	vec3 dir = vec3( jetB.x, 0.0, jetB.y );
	float kind = jetB.z;
	float span = jetA.x;
	float h = jetA.y;
	float ph = jetA.z;
	vec3 p;
	vec3 tng;
	if ( kind < 0.5 ) {
		// Arcs from the rim: breathing together, a wave running round the ring.
		float k = 0.82 + 0.18 * sin( time * 0.9 - ph * 6.2832 * 2.0 );
		float hh = h * k;
		float ss = span * ( 0.75 + 0.25 * k );
		p = base + dir * ( ss * t ) + vec3( 0.0, 4.0 * hh * t * ( 1.0 - t ), 0.0 );
		tng = dir * ss + vec3( 0.0, 4.0 * hh * ( 1.0 - 2.0 * t ), 0.0 );
	} else if ( kind < 1.5 ) {
		// A strand over a lip: out a little, then falling, spreading as it goes.
		p = base + dir * ( span * sqrt( t ) ) - vec3( 0.0, h * t * t, 0.0 );
		tng = dir * ( span * 0.5 / sqrt( max( t, 0.02 ) ) ) - vec3( 0.0, 2.0 * h * t, 0.0 );
	} else {
		// A column straight up (the pools' rows rise and fall in a wave along them); the top bubbles.
		float k = kind < 2.5 ? 0.35 + 0.65 * ( 0.5 + 0.5 * sin( time * 1.6 - ph * 9.0 ) ) : 0.85 + 0.15 * sin( time * 7.0 );
		p = base + vec3( 0.0, h * k * t, 0.0 );
		tng = vec3( 0.0, 1.0, 0.0 );
	}
	vec3 toCam = cameraPosition - p;
	float dist = length( toCam );
	vec3 side = cross( normalize( tng ), toCam / dist );
	side = dot( side, side ) > 1e-6 ? normalize( side ) : vec3( 1.0, 0.0, 0.0 );
	float width = jetA.w * ( kind < 0.5 ? 1.0 + 1.4 * t * t : kind < 1.5 ? 0.6 + 0.8 * t : kind < 2.5 ? 0.7 + 1.6 * t * t : 0.5 + 0.7 * t );
	float wide = max( width, dist * 0.0011 );
	vFade = width / wide;
	p += side * s * wide * 0.5;
	vT = t;
	vAcross = s;
	vKind = kind;
	vPhase = ph;
	gl_Position = projectionMatrix * viewMatrix * vec4( p, 1.0 );
}`,
    fragmentShader: /* glsl */ `
uniform float time;
uniform float cityLights;
varying float vT;
varying float vAcross;
varying float vFade;
varying float vKind;
varying float vPhase;
float jHash( vec2 p ) { return fract( sin( dot( p, vec2( 127.1, 311.7 ) ) ) * 43758.5453 ); }
void main() {
	float core = 1.0 - smoothstep( 0.25, 1.0, abs( vAcross ) );
	// Streaks running along the water, breaking into drops toward its end.
	float run = vT * ( vKind < 0.5 ? 14.0 : 9.0 ) - time * ( vKind < 0.5 ? 5.0 : 3.5 ) + vPhase * 37.0;
	float streak = 0.62 + 0.38 * sin( run * 6.2832 + vAcross * 2.3 );
	float drops = jHash( vec2( floor( run * 3.0 ), floor( vAcross * 2.0 + 2.0 ) + vPhase * 91.0 ) );
	float breakup = vKind < 0.5 ? smoothstep( 0.6, 1.0, vT ) : vKind < 1.5 ? smoothstep( 0.45, 1.0, vT ) : smoothstep( 0.55, 1.0, vT );
	float alpha = core * streak * mix( 1.0, step( 0.45, drops ), breakup * 0.8 );
	alpha *= vKind < 0.5 ? 0.75 : vKind < 1.5 ? 0.42 : vKind < 2.5 ? 0.7 : 0.8;
	alpha *= smoothstep( 0.0, 0.04, vT ) * vFade;
	float night = clamp( cityLights / 0.6, 0.0, 1.0 );
	vec3 day = vec3( 0.9, 0.94, 0.96 );
	vec3 lit = vec3( 1.0, 0.9, 0.74 ) * ( 0.55 + 0.9 * ( 1.0 - vT ) );
	gl_FragColor = vec4( mix( day, lit, night ), alpha );
	#include <tonemapping_fragment>
	#include <colorspace_fragment>
}`,
    transparent: true,
    depthWrite: false,
    side: DoubleSide,
    blending: NormalBlending,
  });
}
