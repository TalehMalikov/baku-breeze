import { BufferGeometry, Float32BufferAttribute, Group, Mesh, MeshStandardMaterial } from 'three';
import type { LandmarkData } from '../../data/landmarkData';
import { cityLightUniforms, patchMaterial } from '../../render/patches';
import type { Footprint } from '../buildings';
import { footprintFromRing } from '../collision';
import type { Terrain } from '../terrain';
import { toV2, type V2 } from './meshBuilder';

/**
 * The Flame Towers: three glass towers shaped like flames (182, 165 and 161 m)
 * whose facades become one LED screen after dark, showing flames, the flag of
 * Azerbaijan and water filling the towers.
 *
 * Each tower rises from its OSM footprint. The footprints are flame-shaped in
 * plan with a flat side facing the other two; going up, the section shrinks
 * toward a point on that flat side, so the inner face stays nearly upright and
 * the outer face curves in to a tip.
 */
const COLUMN = 1.5; // meters between mullions at the base
const FLOOR = 4.2; // meters per floor
const RING_SAMPLES = 160;
const ROWS = 56;
const BAY_BEARING = 135; // the facade facing the bay (south-east) starts each ring

/** Shared by the LED shader; advanced every frame. */
export const ledUniforms = {
  ledTime: { value: 0 },
};

/** How much of the footprint's size is left at height fraction t (1 at the base, 0 at the tip). */
function shape(t: number): number {
  return Math.pow(Math.max(1 - Math.pow(t, 2.2), 0), 0.75);
}

function shapeSlope(t: number): number {
  const tt = Math.min(t, 0.995);
  const inner = 1 - Math.pow(tt, 2.2);
  return 0.75 * Math.pow(inner, -0.25) * -2.2 * Math.pow(tt, 1.2);
}

/** Resamples a closed ring to n points evenly spaced along it, starting nearest `start`. */
function resample(ring: V2[], n: number, startDir: V2, center: V2): { pts: V2[]; perimeter: number } {
  // Start at the vertex reaching farthest toward startDir, so u = 0 faces the bay.
  let best = 0;
  let bestDot = -Infinity;
  ring.forEach(([x, z], i) => {
    const d = (x - center[0]) * startDir[0] + (z - center[1]) * startDir[1];
    if (d > bestDot) {
      bestDot = d;
      best = i;
    }
  });
  const r = ring.slice(best).concat(ring.slice(0, best));
  const lens: number[] = [];
  let perimeter = 0;
  for (let i = 0; i < r.length; i++) {
    const [ax, az] = r[i];
    const [bx, bz] = r[(i + 1) % r.length];
    const l = Math.hypot(bx - ax, bz - az);
    lens.push(l);
    perimeter += l;
  }
  const pts: V2[] = [];
  let seg = 0;
  let acc = 0;
  for (let k = 0; k < n; k++) {
    const target = (k / n) * perimeter;
    while (acc + lens[seg] < target && seg < r.length - 1) acc += lens[seg++];
    const t = lens[seg] > 0 ? (target - acc) / lens[seg] : 0;
    const [ax, az] = r[seg];
    const [bx, bz] = r[(seg + 1) % r.length];
    pts.push([ax + (bx - ax) * t, az + (bz - az) * t]);
  }
  return { pts, perimeter };
}

function buildTower(ring: V2[], height: number, base: number, groupCenter: V2): BufferGeometry {
  const cx = ring.reduce((s, p) => s + p[0], 0) / ring.length;
  const cz = ring.reduce((s, p) => s + p[1], 0) / ring.length;
  // Anchor: the footprint's edge point nearest the group's middle, nudged inside.
  let ax = cx;
  let az = cz;
  let bestD = Infinity;
  for (let i = 0; i < ring.length; i++) {
    const [px, pz] = ring[i];
    const [qx, qz] = ring[(i + 1) % ring.length];
    for (let s = 0; s <= 20; s++) {
      const x = px + ((qx - px) * s) / 20;
      const z = pz + ((qz - pz) * s) / 20;
      const d = Math.hypot(x - groupCenter[0], z - groupCenter[1]);
      if (d < bestD) {
        bestD = d;
        ax = x;
        az = z;
      }
    }
  }
  ax += (cx - ax) * 0.12;
  az += (cz - az) * 0.12;

  const bay: V2 = [Math.sin((BAY_BEARING * Math.PI) / 180), -Math.cos((BAY_BEARING * Math.PI) / 180)];
  const { pts, perimeter } = resample(ring, RING_SAMPLES, bay, [cx, cz]);
  const cols = Math.max(Math.round(perimeter / COLUMN), 8);
  const n = pts.length;

  // Columns: one per sample, plus a duplicate of the first to close the seam (u = 1).
  // Sharp corners get a second vertex column so the faces either side stay crisp.
  type Column = { p: V2; col: number; tangent: V2 };
  const columns: Column[] = [];
  for (let j = 0; j <= n; j++) {
    const p = pts[j % n];
    const prev = pts[(j - 1 + n) % n];
    const next = pts[(j + 1) % n];
    const tin = norm2([p[0] - prev[0], p[1] - prev[1]]);
    const tout = norm2([next[0] - p[0], next[1] - p[1]]);
    const col = (j / n) * cols;
    const turn = Math.acos(Math.max(-1, Math.min(1, tin[0] * tout[0] + tin[1] * tout[1])));
    if (turn > 0.6 && j > 0 && j < n) {
      columns.push({ p, col, tangent: tin }, { p, col, tangent: tout });
    } else {
      columns.push({ p, col, tangent: norm2([tin[0] + tout[0], tin[1] + tout[1]]) });
    }
  }

  const positions: number[] = [];
  const normals: number[] = [];
  const facade: number[] = [];
  const index: number[] = [];
  const rowT: number[] = [];
  for (let k = 0; k <= ROWS; k++) rowT.push(1 - Math.pow(1 - k / ROWS, 1.6));
  const nc = columns.length;
  for (const t of rowT) {
    const s = shape(t);
    const ds = shapeSlope(t);
    const y = base + t * height;
    for (const c of columns) {
      const dx = c.p[0] - ax;
      const dz = c.p[1] - az;
      positions.push(ax + dx * s, y, az + dz * s);
      // Outward normal: across the ring tangent and up the surface.
      const tx = c.tangent[0];
      const tz = c.tangent[1];
      const vx = dx * ds;
      const vy = height;
      const vz = dz * ds;
      // n = v x t, flipped to point outward (right of the tangent for a counterclockwise ring).
      let nx = vy * tz;
      let ny = vz * tx - vx * tz;
      let nz = -vy * tx;
      if (nx * tz - nz * tx < 0) {
        nx = -nx;
        ny = -ny;
        nz = -nz;
      }
      const l = Math.hypot(nx, ny, nz) || 1;
      normals.push(nx / l, ny / l, nz / l);
      facade.push(c.col, y - base, cols, height);
    }
  }
  for (let k = 0; k < ROWS; k++) {
    for (let j = 0; j + 1 < nc; j++) {
      // Skip the zero-width quad between the two vertex columns at a corner.
      if (columns[j].p === columns[j + 1].p) continue;
      const a = k * nc + j;
      const b = a + 1;
      const c = a + nc + 1;
      const d = a + nc;
      index.push(a, b, c, a, c, d);
    }
  }
  // Make the triangles face outward (counterclockwise seen from outside).
  fixWinding(index, positions, normals);

  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(positions, 3));
  g.setAttribute('normal', new Float32BufferAttribute(normals, 3));
  g.setAttribute('facade', new Float32BufferAttribute(facade, 4));
  g.setIndex(index);
  g.computeBoundingSphere();
  return g;
}

function norm2(v: V2): V2 {
  const l = Math.hypot(v[0], v[1]) || 1;
  return [v[0] / l, v[1] / l];
}

function fixWinding(index: number[], p: number[], n: number[]): void {
  for (let i = 0; i < index.length; i += 3) {
    const [a, b, c] = [index[i], index[i + 1], index[i + 2]];
    const e1 = [p[b * 3] - p[a * 3], p[b * 3 + 1] - p[a * 3 + 1], p[b * 3 + 2] - p[a * 3 + 2]];
    const e2 = [p[c * 3] - p[a * 3], p[c * 3 + 1] - p[a * 3 + 1], p[c * 3 + 2] - p[a * 3 + 2]];
    const cx = e1[1] * e2[2] - e1[2] * e2[1];
    const cy = e1[2] * e2[0] - e1[0] * e2[2];
    const cz = e1[0] * e2[1] - e1[1] * e2[0];
    const nx = n[a * 3] + n[b * 3] + n[c * 3];
    const ny = n[a * 3 + 1] + n[b * 3 + 1] + n[c * 3 + 1];
    const nz = n[a * 3 + 2] + n[b * 3 + 2] + n[c * 3 + 2];
    if (cx * nx + cy * ny + cz * nz < 0) {
      index[i + 1] = c;
      index[i + 2] = b;
    }
  }
}

/** Glass by day (mullions, floor bands, reflections); an LED screen after dark. */
function towerMaterial(): MeshStandardMaterial {
  const material = new MeshStandardMaterial({ color: 0x5a7d9c, metalness: 0.8, roughness: 0.16 });
  patchMaterial(material, 'flame-towers', (shader) => {
    shader.uniforms.ledTime = ledUniforms.ledTime;
    shader.uniforms.cityLights = cityLightUniforms.cityLights;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 facade;\nvarying vec4 vFacade;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvFacade = facade;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${LED_GLSL}`)
      .replace(
        '#include <color_fragment>',
        /* glsl */ `#include <color_fragment>
	// Facade grid: mullions every column, a spandrel band at every floor.
	vec2 cell = vec2( vFacade.x, vFacade.y / ${FLOOR.toFixed(1)} );
	vec2 cw = max( fwidth( cell ), vec2( 1e-4 ) );
	float gridFar = smoothstep( 0.2, 0.6, max( cw.x, cw.y ) );
	float mullion = 1.0 - smoothstep( 0.04, 0.04 + cw.x * 1.5, abs( fract( cell.x ) - 0.5 ) * -1.0 + 0.5 );
	float spandrel = 1.0 - smoothstep( 0.16, 0.16 + cw.y * 1.5, fract( cell.y ) );
	float frame = mix( max( mullion * 0.8, spandrel ), 0.3, gridFar );
	diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.36, 0.4, 0.45 ), frame );`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        '#include <roughnessmap_fragment>\n\troughnessFactor = mix( roughnessFactor, 0.45, frame );',
      )
      .replace(
        '#include <emissivemap_fragment>',
        /* glsl */ `#include <emissivemap_fragment>
	float ledOn = clamp( cityLights / 0.45, 0.0, 1.0 );
	if ( ledOn > 0.0 ) totalEmissiveRadiance += ledScreen( vFacade, ledTime ) * ledOn;`,
      );
  });
  return material;
}

/**
 * The LED show. The facade is a coarse screen: one pixel per mullion column
 * and half floor. Each pixel shows the image at its center; far away the
 * pixels blend into their average so the screen doesn't shimmer.
 */
const LED_GLSL = /* glsl */ `
uniform float ledTime;
uniform float cityLights;
varying vec4 vFacade;

float ledHash( vec3 p ) {
	p = fract( p * vec3( 0.1031, 0.1030, 0.0973 ) );
	p += dot( p, p.yzx + 33.33 );
	return fract( ( p.x + p.y ) * p.z );
}
float ledNoise( vec3 p ) {
	vec3 i = floor( p );
	vec3 f = fract( p );
	f = f * f * ( 3.0 - 2.0 * f );
	return mix(
		mix( mix( ledHash( i ), ledHash( i + vec3( 1, 0, 0 ) ), f.x ), mix( ledHash( i + vec3( 0, 1, 0 ) ), ledHash( i + vec3( 1, 1, 0 ) ), f.x ), f.y ),
		mix( mix( ledHash( i + vec3( 0, 0, 1 ) ), ledHash( i + vec3( 1, 0, 1 ) ), f.x ), mix( ledHash( i + vec3( 0, 1, 1 ) ), ledHash( i + vec3( 1, 1, 1 ) ), f.x ), f.y ),
		f.z );
}
float ledFbm( vec3 p ) {
	float v = 0.0;
	float a = 0.5;
	for ( int i = 0; i < 4; i++ ) {
		v += a * ledNoise( p );
		p = p * 2.03 + vec3( 1.7, 9.2, 3.1 );
		a *= 0.5;
	}
	return v;
}

// Flames licking up the tower. u: 0..1 around, h: 0..1 up.
vec3 ledFire( float u, float h, float cols, float seed, float t ) {
	float ang = u * 6.2831853;
	float r = cols / 6.2831853 / 7.0;
	vec3 p = vec3( cos( ang ) * r, sin( ang ) * r, h * 5.0 - t * 1.1 ) + seed;
	float warp = ledFbm( p * 0.7 + vec3( 0.0, 0.0, -t * 0.4 ) );
	float f = ledFbm( vec3( p.xy * 1.3, p.z * 0.75 ) + warp * 1.6 );
	float heat = ( f - 0.5 ) * 2.4 + 0.56 - h * 0.28;
	heat = clamp( heat, 0.0, 1.0 );
	vec3 c = mix( vec3( 0.0 ), vec3( 0.55, 0.02, 0.0 ), smoothstep( 0.18, 0.36, heat ) );
	c = mix( c, vec3( 1.0, 0.2, 0.0 ), smoothstep( 0.36, 0.55, heat ) );
	c = mix( c, vec3( 1.0, 0.55, 0.06 ), smoothstep( 0.55, 0.72, heat ) );
	c = mix( c, vec3( 1.0, 0.86, 0.45 ), smoothstep( 0.72, 0.92, heat ) );
	return c;
}

// The flag of Azerbaijan waving across the towers: blue, red and green bands
// with the white crescent and eight-pointed star on the side facing the bay.
vec3 ledFlag( float u, float h, float cols, float height, float t ) {
	float du = u > 0.5 ? u - 1.0 : u;
	float wave = 0.035 * sin( u * 12.566 + t * 2.2 + h * 4.0 ) + 0.015 * sin( u * 31.4 - t * 3.1 );
	float hw = h + wave;
	// The flag's official colors (#00B5E2, #EF3340, #509E2F) in linear light.
	vec3 blue = vec3( 0.0, 0.46, 0.76 );
	vec3 red = vec3( 0.86, 0.034, 0.05 );
	vec3 green = vec3( 0.08, 0.34, 0.028 );
	vec3 c = hw > 0.62 ? blue : hw > 0.34 ? red : green;
	// Crescent and star in meters on the facade, centered in the red band.
	float s = pow( max( 1.0 - pow( h, 2.2 ), 0.0 ), 0.75 );
	vec2 m = vec2( du * cols * ${COLUMN.toFixed(1)} * s, ( hw - 0.48 ) * height );
	float band = 0.28 * height;
	float outer = length( m - vec2( -0.02 * band, 0.0 ) ) - 0.3 * band;
	float inner = length( m - vec2( 0.05 * band, 0.0 ) ) - 0.25 * band;
	float crescent = step( outer, 0.0 ) * step( 0.0, inner );
	vec2 q = m - vec2( 0.3 * band, 0.0 );
	float a = atan( q.y, q.x );
	float starR = 0.13 * band * ( 0.55 + 0.45 * pow( abs( cos( a * 4.0 ) ), 4.0 ) );
	float star = step( length( q ), starR );
	return mix( c, vec3( 1.0 ), max( crescent, star ) * step( 0.34, hw ) * step( hw, 0.62 ) );
}

// The towers filling with water like huge tanks.
vec3 ledWater( float u, float h, float level, float t ) {
	float surface = level + 0.012 * sin( u * 37.7 + t * 3.0 ) + 0.008 * sin( u * 88.0 - t * 4.3 );
	float below = step( h, surface );
	float crest = exp( -abs( h - surface ) * 90.0 );
	float bubbles = step( 0.985, ledHash( vec3( floor( u * 300.0 ), floor( ( h - t * 0.05 ) * 120.0 ), 7.0 ) ) );
	vec3 water = mix( vec3( 0.0, 0.18, 0.75 ), vec3( 0.1, 0.55, 1.0 ), h / max( surface, 0.05 ) );
	return below * ( water + bubbles * 0.6 ) + crest * vec3( 0.6, 0.85, 1.0 ) + ( 1.0 - below ) * vec3( 0.0, 0.01, 0.05 );
}

vec3 ledScreen( vec4 f, float time ) {
	float cols = f.z;
	float height = f.w;
	// Pixel grid.
	vec2 cell = vec2( f.x, f.y / ${(FLOOR / 2).toFixed(2)} );
	vec2 id = floor( cell );
	vec2 fr = fract( cell );
	vec2 w = max( fwidth( cell ), vec2( 1e-4 ) );
	float u = ( id.x + 0.5 ) / cols;
	float h = ( id.y + 0.5 ) * ${(FLOOR / 2).toFixed(2)} / height;
	float seed = height * 0.37;
	// The show: flames, then the flag, then water, then flames again.
	float cycle = mod( time, 140.0 );
	float flagW = smoothstep( 68.0, 71.0, cycle ) * ( 1.0 - smoothstep( 98.0, 101.0, cycle ) );
	float waterW = smoothstep( 98.0, 101.0, cycle ) * ( 1.0 - smoothstep( 125.0, 128.0, cycle ) );
	float fireW = 1.0 - flagW - waterW;
	vec3 c = vec3( 0.0 );
	if ( fireW > 0.0 ) c += ledFire( u, h, cols, seed, time ) * fireW;
	if ( flagW > 0.0 ) c += ledFlag( u, h, cols, height, time ) * flagW;
	if ( waterW > 0.0 ) c += ledWater( u, h, clamp( ( cycle - 100.0 ) / 22.0, 0.0, 1.0 ) * 1.05, time ) * waterW;
	// Each LED is a soft square in its cell.
	vec2 d = smoothstep( vec2( 0.42 ) + w, vec2( 0.42 ) - w, abs( fr - 0.5 ) );
	float lamp = d.x * d.y;
	float far = smoothstep( 0.3, 0.8, max( w.x, w.y ) );
	return c * mix( lamp, 0.62, far ) * 0.46;
}
`;

export function createFlameTowers(
  towers: LandmarkData['flameTowers'],
  terrain: Terrain,
): { group: Group; footprints: Footprint[] } {
  const group = new Group();
  group.name = 'flame-towers';
  const rings = towers.map((t) => toV2(t.ring));
  const centers = rings.map((r) => [r.reduce((s, p) => s + p[0], 0) / r.length, r.reduce((s, p) => s + p[1], 0) / r.length]);
  const middle: V2 = [centers.reduce((s, c) => s + c[0], 0) / centers.length, centers.reduce((s, c) => s + c[1], 0) / centers.length];
  const material = towerMaterial();
  const footprints: Footprint[] = [];
  towers.forEach((t, i) => {
    const base = terrain.minHeightUnder(t.ring) - 0.2;
    const mesh = new Mesh(buildTower(rings[i], t.height + 0.2, base, middle), material);
    mesh.name = `flame-tower-${t.name}`;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
    footprints.push(footprintFromRing(rings[i]));
  });
  return { group, footprints };
}
