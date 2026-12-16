import { Float32BufferAttribute, Group, Mesh, MeshStandardMaterial } from 'three';
import type { LandmarkData } from '../../data/landmarkData';
import { cityLightUniforms, patchMaterial } from '../../render/patches';
import type { Footprint } from '../buildings';
import { footprintFromRing } from '../collision';
import type { Terrain } from '../terrain';
import { MeshBuilder, toV2, type V2, type V3 } from './meshBuilder';
import { orientedBox } from './towerKit';

/** Animation time for the facade's light show, seconds. */
export const crystalUniforms = { crystalTime: { value: 0 } };

/** Facet rows: inset from the footprint's edge and height, meters. */
const LAYERS: [number, number][] = [
  [0, 0],
  [1.6, 8],
  [4.2, 15],
  [8.5, 20.5],
  [20, 23.2],
];
const COLUMNS = 44;

/**
 * Baku Crystal Hall: a low arena wrapped in a faceted membrane, 24 m high in
 * the middle. By day the facets read as cut crystal; at night the membrane's
 * LED points play slow scenes of color across it.
 */
export function createCrystalHall(hall: LandmarkData['crystalHall'], terrain: Terrain): { group: Group; footprints: Footprint[] } {
  const group = new Group();
  group.name = 'crystal-hall';
  const ring = toV2(hall.ring);
  const box = orientedBox(ring);
  const [cx, cz] = box.center;
  const [ax, az] = box.axis;
  const y0 = terrain.minHeightUnder(hall.ring) - 0.3;
  const scale = hall.height / 24;

  // A rounded rectangle (superellipse) fitted to the footprint, inset per row;
  // alternate rows are turned half a column so the facets come out triangular.
  const layer = (k: number): V3[] => {
    const [inset0, h0] = LAYERS[k];
    const out: V3[] = [];
    for (let i = 0; i < COLUMNS; i++) {
      // Middle rows are nudged in and out, up and down, so neighboring facets catch the light differently.
      const inner = k > 0 && k < LAYERS.length - 1;
      const inset = inset0 + (inner ? (jitter(k * 97 + i) - 0.5) * 2.6 : 0);
      const h = h0 + (inner ? (jitter(k * 131 + i * 7) - 0.5) * 2.2 : 0);
      const a = box.half[0] - inset;
      const b = box.half[1] - inset;
      const t = ((i + (k % 2) * 0.5) / COLUMNS) * Math.PI * 2;
      const c = Math.cos(t);
      const s = Math.sin(t);
      const u = a * Math.sign(c) * Math.abs(c) ** 0.5;
      const v = b * Math.sign(s) * Math.abs(s) ** 0.5;
      out.push([cx + u * ax - v * az, y0 + h * scale, cz + u * az + v * ax]);
    }
    return out;
  };
  const rows = LAYERS.map((_, k) => layer(k));
  const mb = new MeshBuilder();
  mb.floodlit = false;
  const center: V3 = [cx, y0 + 10, cz];
  const facet = (p: V3, q: V3, r: V3) => {
    const m: V3 = [(p[0] + q[0] + r[0]) / 3, (p[1] + q[1] + r[1]) / 3, (p[2] + q[2] + r[2]) / 3];
    const e1: V3 = [q[0] - p[0], q[1] - p[1], q[2] - p[2]];
    const e2: V3 = [r[0] - p[0], r[1] - p[1], r[2] - p[2]];
    let n: V3 = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
    if (n[0] * (m[0] - center[0]) + n[1] * (m[1] - center[1]) + n[2] * (m[2] - center[2]) < 0) n = [-n[0], -n[1], -n[2]];
    const l = Math.hypot(...n) || 1;
    n = [n[0] / l, n[1] / l, n[2] / l];
    mb.triangle(p, q, r, n, n, n, [p[0], p[2]], [q[0], q[2]], [r[0], r[2]], n);
  };
  for (let k = 0; k + 1 < rows.length; k++) {
    const lo = rows[k];
    const hi = rows[k + 1];
    for (let i = 0; i < COLUMNS; i++) {
      const j = (i + 1) % COLUMNS;
      if (k % 2 === 0) {
        // hi[i] sits between lo[i] and lo[j].
        facet(lo[i], lo[j], hi[i]);
        facet(hi[i], lo[j], hi[j]);
      } else {
        // lo[i] sits between hi[i] and hi[j].
        facet(hi[i], hi[j], lo[i]);
        facet(lo[i], hi[j], lo[j]);
      }
    }
  }
  // The roof: a shallow dome of facets rising to the middle.
  const top = rows[rows.length - 1];
  const apex: V3 = [cx, y0 + 24.6 * scale, cz];
  for (let i = 0; i < COLUMNS; i++) facet(top[i], top[(i + 1) % COLUMNS], apex);

  const geometry = mb.build();
  // Barycentric corners, for the frame lines along every facet's edges.
  const n = geometry.getAttribute('position').count;
  const bary = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) bary[i * 3 + (i % 3)] = 1;
  geometry.setAttribute('bary', new Float32BufferAttribute(bary, 3));
  const mesh = new Mesh(geometry, crystalMaterial([cx, cz]));
  mesh.name = 'Baku Crystal Hall';
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  group.add(mesh);

  const outline: V2[] = rows[0].map((p) => [p[0], p[2]]);
  return { group, footprints: [footprintFromRing(outline)] };
}

function jitter(seed: number): number {
  const x = Math.sin(seed * 12.9898) * 43758.5453;
  return x - Math.floor(x);
}

/**
 * Silvery membrane with a fine grid of LED points. After dark the points play
 * three scenes in turn: the flag's colors circling the hall, a rainbow wave,
 * and white sparkles.
 */
function crystalMaterial(center: V2): MeshStandardMaterial {
  const material = new MeshStandardMaterial({ color: 0xbfc8d0, metalness: 0.35, roughness: 0.36 });
  patchMaterial(material, 'crystal-hall', (shader) => {
    shader.uniforms.cityLights = cityLightUniforms.cityLights;
    shader.uniforms.crystalTime = crystalUniforms.crystalTime;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec3 bary;\nvarying vec3 vBary;\nvarying vec3 vCrystalPos;\nvarying vec3 vCrystalNormal;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvBary = bary;\nvCrystalPos = position;\nvCrystalNormal = normal;');
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        /* glsl */ `#include <common>
uniform float cityLights;
uniform float crystalTime;
varying vec3 vCrystalPos;
varying vec3 vCrystalNormal;
varying vec3 vBary;
float crystalHash( vec2 p ) {
	vec3 q = fract( vec3( p.xyx ) * vec3( 0.1031, 0.1030, 0.0973 ) );
	q += dot( q, q.yzx + 33.33 );
	return fract( ( q.x + q.y ) * q.z );
}
vec3 crystalHue( float h ) {
	return clamp( abs( mod( h * 6.0 + vec3( 0.0, 4.0, 2.0 ), 6.0 ) - 3.0 ) - 1.0, 0.0, 1.0 );
}
// The facade's coordinates: across the facet and up, meters.
vec2 crystalPlane() {
	vec3 n = abs( vCrystalNormal );
	if ( n.y > 0.8 ) return vCrystalPos.xz;
	return vec2( n.x > n.z ? vCrystalPos.z : vCrystalPos.x, vCrystalPos.y );
}`,
      )
      .replace(
        '#include <color_fragment>',
        /* glsl */ `#include <color_fragment>
	vec2 cp = crystalPlane();
	vec2 cw = max( fwidth( cp / 1.6 ), vec2( 1e-4 ) );
	vec2 cf = abs( fract( cp / 1.6 ) - 0.5 );
	float seam = 1.0 - smoothstep( 0.03, 0.03 + cw.y * 1.5, 0.5 - cf.y );
	float cFar = smoothstep( 0.3, 0.8, max( cw.x, cw.y ) );
	diffuseColor.rgb *= 1.0 - 0.12 * seam * ( 1.0 - cFar );
	// The steel frame along the facets' edges.
	vec3 bw = fwidth( vBary );
	vec3 be = smoothstep( bw * 0.6, bw * 1.8, vBary );
	float edge = 1.0 - min( min( be.x, be.y ), be.z );
	diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.36, 0.38, 0.4 ), edge * 0.85 );`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        /* glsl */ `#include <emissivemap_fragment>
	if ( cityLights > 0.0 ) {
		vec2 d = abs( fract( cp / 0.8 ) - 0.5 );
		vec2 dw = max( fwidth( cp / 0.8 ), vec2( 1e-4 ) );
		float led = smoothstep( 0.26 + dw.x, 0.26 - dw.x, d.x ) * smoothstep( 0.26 + dw.y, 0.26 - dw.y, d.y );
		led = mix( led, 0.22, smoothstep( 0.3, 0.8, max( dw.x, dw.y ) ) );
		float around = atan( vCrystalPos.z - ${center[1].toFixed(1)}, vCrystalPos.x - ${center[0].toFixed(1)} ) / 6.2832 + 0.5;
		float t = crystalTime;
		float cycle = mod( t, 75.0 );
		float h = vCrystalPos.y;
		// The flag: blue, red and green bands sweeping around the hall.
		float band = fract( around * 4.0 - t * 0.03 );
		vec3 flag = band < 0.333 ? vec3( 0.0, 0.45, 0.85 ) : band < 0.667 ? vec3( 0.95, 0.12, 0.15 ) : vec3( 0.15, 0.7, 0.2 );
		// A rainbow climbing the facets.
		vec3 rainbow = crystalHue( fract( around * 2.0 + h * 0.025 - t * 0.06 ) );
		// White sparkles over a dim violet.
		vec2 cell = floor( cp / 0.8 );
		float spark = step( 0.93, crystalHash( cell + floor( t * 4.0 ) * 17.0 ) );
		vec3 sparkle = vec3( 0.25, 0.12, 0.45 ) + spark * vec3( 1.4 );
		float wf = 1.0 - smoothstep( 22.0, 27.0, cycle );
		float wr = smoothstep( 22.0, 27.0, cycle ) * ( 1.0 - smoothstep( 47.0, 52.0, cycle ) );
		float ws = smoothstep( 47.0, 52.0, cycle ) * ( 1.0 - smoothstep( 70.0, 75.0, cycle ) );
		vec3 show = flag * wf + rainbow * wr + sparkle * ws + flag * smoothstep( 70.0, 75.0, cycle );
		totalEmissiveRadiance += show * led * 1.1 * cityLights;
	}`,
      );
  });
  return material;
}
