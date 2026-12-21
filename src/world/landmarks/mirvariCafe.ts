import { Group, Mesh, MeshStandardMaterial, type BufferGeometry, type Material } from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { cityLightUniforms, patchMaterial } from '../../render/patches';
import { QUALITY } from '../../render/quality';
import type { Footprint } from '../buildings';
import { footprintFromRing } from '../collision';
import { clearProps } from '../propClearings';
import type { Terrain } from '../terrain';
import { chair, table } from './denizCafe';
import { normalize, SurfaceBuilder } from './denizKit';
import { MeshBuilder, type V2, type V3 } from './meshBuilder';

/**
 * The Mirvari ("Pearl") café on the Boulevard, a 1960s thin-shell crown in
 * the spirit of Candela's Los Manantiales: eight concrete lobes, each a
 * ruled shell fanning out from the middle to a free edge that arches up to a
 * point at the star's tips and sweeps down to touch the terrace between
 * them, so the roof stands on eight cusps and is open all round. Built
 * after photos: the shell is clad in small cream mosaic tiles, its edge is a
 * thick rim of brown pebble aggregate, and it shelters an open café of black
 * chairs on a polished white floor, raised on a stone-clad terrace with
 * granite steps, beside a pebble-faced block bearing its name. After dark
 * the shell is lit from below and glows softly. Fitted to its OpenStreetMap
 * outline (way 318180621, the star the shell draws from above: tips 11.5 m
 * out, cusps 8.2 m).
 */

export const MIRVARI_REPLACED = [318180621];

/** OSM's outline of the shell (world meters, x east, z south): cusp, tip, cusp, ... */
const RING: V2[] = [
  [425.1, -167.8], [426.6, -172.8], [423.2, -176.5], [427.6, -178.7], [428.0, -183.6], [432.6, -182.6], [436.4, -186.0], [438.7, -181.7],
  [443.9, -181.3], [442.6, -176.3], [445.7, -172.4], [441.2, -170.0], [440.9, -165.3], [436.4, -166.6], [432.7, -163.1], [430.3, -167.5],
];
const LOBES = 8;
const HALF = Math.PI / LOBES;
/** Heights above the terrace: the tips, the middle where the lobes meet. */
const H_TIP = 6.6;
const H_MID = 4.4;
/** Shell thickness, and the rim's thickness at the free edge. */
const SHELL = 0.14;
const RIM = 0.34;
/** The raised terrace: radius and height; the steps' width. */
const TERRACE_R = 13.4;
const TERRACE_H = 0.9;
const STAIR_W = 6;
const STEP = 0.18;
const TREAD = 0.36;

interface Layout {
  cx: number;
  cz: number;
  y0: number;
  /** Angle (x/z) of the first tip. */
  tip0: number;
  rOut: number;
  rIn: number;
}

function layout(terrain: Terrain): Layout {
  let cx = 0;
  let cz = 0;
  for (const [x, z] of RING) {
    cx += x / RING.length;
    cz += z / RING.length;
  }
  let rOut = 0;
  let rIn = 0;
  let sc = 0;
  let ss = 0;
  RING.forEach(([x, z], i) => {
    const r = Math.hypot(x - cx, z - cz);
    if (i % 2) rOut += r / LOBES;
    else rIn += r / LOBES;
    const a = Math.atan2(z - cz, x - cx);
    // The tips' eightfold phase.
    if (i % 2) {
      sc += Math.cos(LOBES * a);
      ss += Math.sin(LOBES * a);
    }
  });
  const tip0 = Math.atan2(ss, sc) / LOBES;
  const circle: number[] = [];
  for (let i = 0; i < 16; i++) circle.push(cx + Math.cos((i / 16) * Math.PI * 2) * TERRACE_R, cz + Math.sin((i / 16) * Math.PI * 2) * TERRACE_R);
  return { cx, cz, y0: terrain.minHeightUnder(circle), tip0, rOut, rIn };
}

/** The shell's top surface at s (0 in the middle, 1 at the edge) and t (-1 at one cusp, 0 at the tip, 1 at the next), on lobe k. */
function shellPoint(L: Layout, k: number, s: number, t: number): V3 {
  const at = Math.abs(t);
  const a = L.tip0 + k * 2 * HALF + t * HALF;
  const rEdge = L.rIn + (L.rOut - L.rIn) * (1 - at ** 1.25);
  const yEdge = H_TIP * Math.max(1 - at ** 1.8, 0) ** 0.72;
  const r = s * rEdge;
  // Straight lines from the middle to the edge: a ruled shell, like the hypars it imitates.
  const y = H_MID + (yEdge - H_MID) * s;
  return [L.cx + r * Math.cos(a), L.y0 + TERRACE_H + y, L.cz + r * Math.sin(a)];
}

function sub(a: V3, b: V3): V3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}
function cross(a: V3, b: V3): V3 {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

/** The eight lobes with their thickness; the rim (thickening to RIM at the edge, rounded over) goes in `rim`. */
function shellGeometry(L: Layout, low: boolean): { shell: BufferGeometry; rim: BufferGeometry | null } {
  const shell = new SurfaceBuilder();
  const rim = low ? shell : new SurfaceBuilder();
  const NS = low ? 8 : 18;
  const NT = low ? 14 : 30;
  const NR = low ? 3 : 6;
  const e = 1e-3;
  for (let k = 0; k < LOBES; k++) {
    const P = (s: number, t: number) => shellPoint(L, k, s, t);
    const top: V3[][] = [];
    const nrm: V3[][] = [];
    const out: V3[][] = [];
    for (let i = 0; i <= NS; i++) {
      const s = Math.max(i / NS, 0.002);
      const tr: V3[] = [];
      const nr: V3[] = [];
      const orow: V3[] = [];
      for (let j = 0; j <= NT; j++) {
        const t = -1 + (2 * j) / NT;
        const ds = sub(P(Math.min(s + e, 1), t), P(Math.max(s - e, 0), t));
        const dt = sub(P(s, Math.min(t + e, 1)), P(s, Math.max(t - e, -1)));
        let n = normalize(cross(dt, ds));
        if (n[1] < 0) n = [-n[0], -n[1], -n[2]];
        if (i === 0) n = [0, 1, 0];
        tr.push(P(s, t));
        nr.push(n);
        let o = normalize(cross(dt, n));
        if (o[0] * ds[0] + o[1] * ds[1] + o[2] * ds[2] < 0) o = [-o[0], -o[1], -o[2]];
        orow.push(o);
      }
      top.push(tr);
      nrm.push(nr);
      out.push(orow);
    }
    const uv = (i: number, j: number): V2 => {
      const q = top[i][j];
      const dx = q[0] - L.cx;
      const dz = q[2] - L.cz;
      const r = Math.hypot(dx, dz);
      return [r * (k * 2 * HALF + (-1 + (2 * j) / NT) * HALF), r];
    };
    // Thicker toward the edge, where the rim takes over.
    const thick = (i: number) => SHELL + (RIM - SHELL) * Math.max(0, (i / NS - 0.86) / 0.14) ** 2;
    const under = (i: number, j: number): V3 => {
      const q = top[i][j];
      const n = nrm[i][j];
      const h = thick(i);
      return [q[0] - n[0] * h, q[1] - n[1] * h, q[2] - n[2] * h];
    };
    shell.grid(NS, NT, (i, j) => shell.vertex(top[i][j], nrm[i][j], ...uv(i, j)));
    shell.grid(NS, NT, (i, j) => {
      const n = nrm[i][j];
      return shell.vertex(under(i, j), [-n[0], -n[1], -n[2]], ...uv(i, j));
    });
    // The rim: a half round from the top over to the underside along the free edge.
    const rows: number[][] = [];
    for (let m = 0; m <= NR; m++) {
      const phi = (Math.PI * m) / NR;
      const c = Math.cos(phi);
      const sn = Math.sin(phi);
      const row: number[] = [];
      for (let j = 0; j <= NT; j++) {
        const q = top[NS][j];
        const n = nrm[NS][j];
        const o = out[NS][j];
        const h = RIM / 2;
        const p: V3 = [
          q[0] - n[0] * h + n[0] * h * c + o[0] * h * 0.8 * sn,
          q[1] - n[1] * h + n[1] * h * c + o[1] * h * 0.8 * sn,
          q[2] - n[2] * h + n[2] * h * c + o[2] * h * 0.8 * sn,
        ];
        const [u, v] = uv(NS, j);
        row.push(rim.vertex(p, normalize([n[0] * c + o[0] * sn, n[1] * c + o[1] * sn, n[2] * c + o[2] * sn]), u, v + (RIM * m) / NR));
      }
      rows.push(row);
    }
    for (let m = 0; m < NR; m++) rim.strip(rows[m], rows[m + 1]);
  }
  return { shell: shell.build(), rim: rim === shell ? null : rim.build() };
}

/** The terrace: a stone-clad drum with a polished floor, granite steps up on the land and sea sides. */
function terraceGeometry(L: Layout): { sides: BufferGeometry; floor: BufferGeometry; steps: BufferGeometry; ring: V2[]; stairs: V2[][] } {
  const SEG = 32;
  const sides = new MeshBuilder();
  const floor = new MeshBuilder();
  const steps = new MeshBuilder();
  for (const b of [sides, floor, steps]) b.floodlit = false;
  const y0 = L.y0 - 0.4;
  const y1 = L.y0 + TERRACE_H;
  const ring: V2[] = Array.from({ length: SEG }, (_, i) => {
    const a = L.tip0 + (i / SEG) * Math.PI * 2;
    return [L.cx + Math.cos(a) * TERRACE_R, L.cz + Math.sin(a) * TERRACE_R];
  });
  sides.prism(ring, y0, y1);
  // A pale coping round the top edge.
  const coping: V2[] = ring.map(([x, z]) => [L.cx + (x - L.cx) * 1.012, L.cz + (z - L.cz) * 1.012]);
  sides.prism(coping, y1 - 0.12, y1 + 0.03);
  floor.cap(ring, y1 + 0.02, true);
  // Steps up under two of the arches: toward the promenade (south-east) and the park (north-west).
  const stairs: V2[][] = [];
  for (const k of [1, 5]) {
    const a = L.tip0 + k * 2 * HALF;
    const d: V2 = [Math.cos(a), Math.sin(a)];
    const n: V2 = [-d[1], d[0]];
    const count = Math.ceil(TERRACE_H / STEP);
    const rise = TERRACE_H / count;
    for (let s = 0; s < count; s++) {
      const r0 = TERRACE_R - 0.3 + s * TREAD;
      const r1 = r0 + TREAD;
      const yTop = y1 - s * rise;
      const P = (r: number, w: number): V2 => [L.cx + d[0] * r + n[0] * w, L.cz + d[1] * r + n[1] * w];
      const cx = (P(r0, 0)[0] + P(r1, 0)[0]) / 2;
      const cz = (P(r0, 0)[1] + P(r1, 0)[1]) / 2;
      steps.box(cx, cz, y0, yTop, TREAD, STAIR_W, a, false);
    }
    const out = TERRACE_R - 0.3 + count * TREAD;
    const hw = STAIR_W / 2;
    stairs.push([
      [L.cx + d[0] * (TERRACE_R - 1) - n[0] * hw, L.cz + d[1] * (TERRACE_R - 1) - n[1] * hw],
      [L.cx + d[0] * out - n[0] * hw, L.cz + d[1] * out - n[1] * hw],
      [L.cx + d[0] * out + n[0] * hw, L.cz + d[1] * out + n[1] * hw],
      [L.cx + d[0] * (TERRACE_R - 1) + n[0] * hw, L.cz + d[1] * (TERRACE_R - 1) + n[1] * hw],
    ]);
  }
  return { sides: sides.build(), floor: floor.build(), steps: steps.build(), ring, stairs };
}

/** Cream mosaic shell: tiny tiles near the camera, each a little different; lit from below after dark. */
function mosaicMaterial(): MeshStandardMaterial {
  const material = new MeshStandardMaterial({ color: 0xece5d8, roughness: 0.42, metalness: 0 });
  patchMaterial(material, 'mirvari-mosaic', (shader) => {
    shader.uniforms.cityLights = cityLightUniforms.cityLights;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vMosUv;\nvarying float vMosUp;\nvarying float vMosY;')
      .replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\nvMosUv = uv;\nvMosUp = normalize( mat3( modelMatrix ) * objectNormal ).y;\nvMosY = ( modelMatrix * vec4( transformed, 1.0 ) ).y;',
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        /* glsl */ `#include <common>
uniform float cityLights;
uniform float mirvariFloor;
varying vec2 vMosUv;
varying float vMosUp;
varying float vMosY;
float mosHash( vec2 p ) {
	vec3 q = fract( vec3( p.xyx ) * vec3( 0.1031, 0.1030, 0.0973 ) );
	q += dot( q, q.yzx + 33.33 );
	return fract( ( q.x + q.y ) * q.z );
}`,
      )
      .replace(
        '#include <color_fragment>',
        /* glsl */ `#include <color_fragment>
	{
		// Tiles 2.5 cm across with grout between; patches of slightly different whites.
		vec2 mG = vMosUv / 0.025;
		vec2 mW = max( fwidth( mG ), vec2( 1e-4 ) );
		float mFar = smoothstep( 0.3, 0.9, max( mW.x, mW.y ) );
		vec2 mF = abs( fract( mG ) - 0.5 );
		float mGrout = max( 1.0 - smoothstep( 0.42, 0.42 + mW.x, 0.5 - mF.x ), 1.0 - smoothstep( 0.42, 0.42 + mW.y, 0.5 - mF.y ) );
		float mTile = mosHash( floor( mG ) );
		float mPatch = mosHash( floor( vMosUv / 0.6 ) + 7.0 );
		diffuseColor.rgb *= mix( ( 0.93 + 0.1 * mTile ) * ( 1.0 - 0.12 * mGrout ), 0.97, mFar ) * ( 0.96 + 0.06 * mPatch );
	}`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        /* glsl */ `#include <emissivemap_fragment>
	if ( cityLights > 0.0 ) {
		// Uplights round the terrace wash the shell's underside, brightest low on the cusps and toward the middle.
		float mUnder = smoothstep( 0.1, -0.5, vMosUp );
		float mH = clamp( ( vMosY - mirvariFloor ) / 6.6, 0.0, 1.0 );
		totalEmissiveRadiance += vec3( 1.0, 0.88, 0.72 ) * ( mUnder * ( 0.42 - 0.18 * mH ) + 0.03 ) * cityLights;
	}`,
      );
    shader.uniforms.mirvariFloor = mirvariFloorUniform;
  });
  return material;
}
const mirvariFloorUniform = { value: 0 };

/** The rim's exposed pebble aggregate: brown-grey stones packed in cement. */
function pebbleMaterial(): MeshStandardMaterial {
  const material = new MeshStandardMaterial({ color: 0x8c8172, roughness: 0.9, metalness: 0 });
  patchMaterial(material, 'mirvari-pebble', (shader) => {
    shader.uniforms.cityLights = cityLightUniforms.cityLights;
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float cityLights;')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n\ttotalEmissiveRadiance += diffuseColor.rgb * vec3( 1.0, 0.86, 0.7 ) * 0.16 * cityLights;');
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vPebUv;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvPebUv = uv;');
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        /* glsl */ `#include <common>
varying vec2 vPebUv;
float pebHash( vec2 p ) {
	vec3 q = fract( vec3( p.xyx ) * vec3( 0.1031, 0.1030, 0.0973 ) );
	q += dot( q, q.yzx + 33.33 );
	return fract( ( q.x + q.y ) * q.z );
}`,
      )
      .replace(
        '#include <color_fragment>',
        /* glsl */ `#include <color_fragment>
	{
		vec2 pG = vPebUv / 0.035;
		vec2 pC = floor( pG );
		vec2 pF = fract( pG ) - 0.5;
		vec2 pO = vec2( pebHash( pC ), pebHash( pC + 3.1 ) ) - 0.5;
		float pStone = 1.0 - smoothstep( 0.28, 0.42, length( pF - pO * 0.25 ) );
		float pFar = smoothstep( 0.4, 1.0, max( fwidth( pG.x ), fwidth( pG.y ) ) );
		vec3 pCol = mix( vec3( 0.72, 0.66, 0.58 ), vec3( 0.48, 0.43, 0.38 ), pebHash( pC + 9.7 ) );
		diffuseColor.rgb *= mix( mix( vec3( 0.82 ), pCol * 1.25, pStone ), vec3( 0.95 ), pFar );
	}`,
      );
  });
  return material;
}

/** The terrace's polished white floor, lit warm under the shell after dark. */
function floorMaterial(L: Layout): MeshStandardMaterial {
  const material = new MeshStandardMaterial({ color: 0xe9e6df, roughness: 0.16, metalness: 0 });
  patchMaterial(material, 'mirvari-floor', (shader) => {
    shader.uniforms.cityLights = cityLightUniforms.cityLights;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vFloorXZ;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvFloorXZ = ( modelMatrix * vec4( transformed, 1.0 ) ).xz;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float cityLights;\nvarying vec2 vFloorXZ;')
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>\n\ttotalEmissiveRadiance += vec3( 1.0, 0.84, 0.64 ) * 0.1 * ( 1.0 - smoothstep( 5.0, ${(TERRACE_R - 0.5).toFixed(1)}, distance( vFloorXZ, vec2( ${L.cx.toFixed(2)}, ${L.cz.toFixed(2)} ) ) ) ) * cityLights;`,
      );
  });
  return material;
}

export function createMirvariCafe(terrain: Terrain): { group: Group; footprints: Footprint[] } {
  const L = layout(terrain);
  mirvariFloorUniform.value = L.y0 + TERRACE_H;
  const low = QUALITY.low;
  const group = new Group();
  group.name = 'mirvari-cafe';
  const add = (name: string, geometry: BufferGeometry, material: Material, shadow = true) => {
    const mesh = new Mesh(geometry, material);
    mesh.name = name;
    mesh.castShadow = shadow;
    mesh.receiveShadow = true;
    group.add(mesh);
  };
  const { shell, rim } = shellGeometry(L, low);
  add('mirvari-shell', shell, mosaicMaterial());
  if (rim) add('mirvari-rim', rim, pebbleMaterial());
  const t = terraceGeometry(L);
  if (low) {
    // Phones: the terrace in one mesh of pale stone.
    const parts = [t.sides, t.floor, t.steps];
    add('mirvari-terrace', mergeGeometries(parts) ?? t.sides, new MeshStandardMaterial({ color: 0xd8d4cc, roughness: 0.6, metalness: 0 }), false);
  } else {
    add('mirvari-terrace', t.sides, new MeshStandardMaterial({ color: 0xd6d2ca, roughness: 0.7, metalness: 0 }), false);
    add('mirvari-floor', t.floor, floorMaterial(L), false);
    add('mirvari-steps', t.steps, new MeshStandardMaterial({ color: 0x6a6462, roughness: 0.35, metalness: 0 }), false);
    add('mirvari-furniture', furnitureGeometry(L), new MeshStandardMaterial({ color: 0x1c1c1e, roughness: 0.45, metalness: 0.3 }), false);
  }
  // The park's own trees and lamps give way to the terrace.
  const clear: number[] = [];
  for (let i = 0; i < 24; i++) clear.push(L.cx + Math.cos((i / 24) * Math.PI * 2) * (TERRACE_R + 1.5), L.cz + Math.sin((i / 24) * Math.PI * 2) * (TERRACE_R + 1.5));
  clearProps(clear, { trees: true, lamps: true });
  return { group, footprints: [footprintFromRing(t.ring)] };
}

/** Black café chairs round small tables under the shell, and the pebble-faced service block. */
function furnitureGeometry(L: Layout): BufferGeometry {
  const metal = new MeshBuilder();
  metal.floodlit = false;
  const y = L.y0 + TERRACE_H + 0.02;
  let n = 0;
  for (const r of [4.6, 7.4]) {
    const count = r < 5 ? 6 : 11;
    for (let k = 0; k < count; k++) {
      const a = L.tip0 + ((k + 0.5) / count) * Math.PI * 2 + (r < 5 ? 0.3 : 0);
      const x = L.cx + Math.cos(a) * r;
      const z = L.cz + Math.sin(a) * r;
      table(metal, metal, x, z, y);
      for (let c = 0; c < 4; c++) {
        const ca = a + (c * Math.PI) / 2 + 0.4 + ((++n * 0.37) % 0.3);
        chair(metal, metal, x + Math.cos(ca) * 0.7, z + Math.sin(ca) * 0.7, y, ca + Math.PI);
      }
    }
  }
  return metal.build();
}
