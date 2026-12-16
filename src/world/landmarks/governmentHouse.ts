import { Group, Mesh, MeshStandardMaterial } from 'three';
import { cityLightUniforms, patchMaterial } from '../../render/patches';
import type { Footprint } from '../buildings';
import { footprintFromRing } from '../collision';
import type { Terrain } from '../terrain';
import { MeshBuilder, offsetRing, ringArea, toV2, type Arch, type V2 } from './meshBuilder';
import { stoneMaterial } from './stone';

/**
 * Government House (Hokumet Evi, 1936-1952, Lev Rudnev and V. Munts): a
 * U-shaped limestone block whose wings reach toward Azadliq Square and the
 * Boulevard, with a square tower at each corner. The towers carry stacked
 * arched loggias (an arcade with paired columns, then two tiers of one big arch
 * between narrow ones), an attic of small arched windows and a serrated
 * parapet with spires; the blocks between them have a regular grid of windows,
 * a floor of arched windows at the bottom and round windows under the roof.
 * The building stands on a raised terrace with a flight of steps and a flag.
 *
 * The OSM footprint gives the overall shape; the parts are laid out in the
 * footprint's own frame (a along the long side, b from the back toward the
 * square), in meters measured from the footprint (about 104 x 68 m).
 */
const PODIUM = 7; // the terrace and the rusticated base, above the square
const BODY = 40; // roof of the blocks between the towers
const TOWER = 47; // top of the towers' solid parapet
const STEP_RISE = 0.35;
const STEP_RUN = 0.45;

type Rect = [number, number, number, number]; // a0, b0, a1, b1

// Parts in the footprint's frame (meters), from the OSM outline.
const SIZE = { a: 104.2, b: 67.8 };
const BACK_TOWERS: Rect[] = [
  [0, 0, 19.5, 19.5],
  [84.7, 0, 104.2, 19.5],
];
const FRONT_TOWERS: Rect[] = [
  [0, 47.5, 21.5, 67.8],
  [82.7, 47.5, 104.2, 67.8],
];
const BLOCKS: Rect[] = [
  [19.5, 4, 84.7, 19.5], // the back of the courtyard
  [3.5, 19.5, 18.5, 47.5], // the wings
  [85.7, 19.5, 100.7, 47.5],
];
const TERRACE: Rect = [18.5, 19.5, 85.7, 67.8];

/** Facade kinds, read by the shader from the `tag` attribute (x). */
const KIND = { plain: 0, block: 1, tower: 2, loggia: 3, reveal: 4, roof: 5, base: 6 };

interface Frame {
  at: (a: number, b: number) => V2;
  angle: number;
}

/** The footprint's frame: a along its longest edge, b toward the open side of the U. */
function frameOf(ring: V2[]): Frame {
  let best = 0;
  let A: V2 = [1, 0];
  for (let i = 0; i < ring.length; i++) {
    const p = ring[i];
    const q = ring[(i + 1) % ring.length];
    const len = Math.hypot(q[0] - p[0], q[1] - p[1]);
    if (len > best) {
      best = len;
      A = [(q[0] - p[0]) / len, (q[1] - p[1]) / len];
    }
  }
  let B: V2 = [-A[1], A[0]];
  const project = (dir: V2) => ring.map((p) => p[0] * dir[0] + p[1] * dir[1]);
  // The solid back block pulls the area's centroid behind the middle of the box.
  const centroidB = () => {
    let area = 0;
    let cb = 0;
    const bs = project(B);
    const as = project(A);
    for (let i = 0; i < ring.length; i++) {
      const j = (i + 1) % ring.length;
      const cross = as[i] * bs[j] - as[j] * bs[i];
      area += cross;
      cb += (bs[i] + bs[j]) * cross;
    }
    return cb / (3 * area);
  };
  let bs = project(B);
  if (centroidB() > (Math.min(...bs) + Math.max(...bs)) / 2) B = [-B[0], -B[1]];
  bs = project(B);
  const as = project(A);
  const minA = Math.min(...as);
  const minB = Math.min(...bs);
  const sa = (Math.max(...as) - minA) / SIZE.a;
  const sb = (Math.max(...bs) - minB) / SIZE.b;
  const ox = A[0] * minA + B[0] * minB;
  const oz = A[1] * minA + B[1] * minB;
  return {
    at: (a, b) => [ox + A[0] * a * sa + B[0] * b * sb, oz + A[1] * a * sa + B[1] * b * sb],
    angle: Math.atan2(A[1], A[0]),
  };
}

/** A rectangle's corners in world space, counterclockwise in x/z (so its walls face out). */
function corners(f: Frame, r: Rect): V2[] {
  const ring = [f.at(r[0], r[1]), f.at(r[2], r[1]), f.at(r[2], r[3]), f.at(r[0], r[3])];
  if (ringArea(ring) < 0) ring.reverse();
  return ring;
}

function insideRect(f: Frame, r: Rect, p: V2): boolean {
  const c = corners(f, r);
  let inside = false;
  for (let i = 0, j = c.length - 1; i < c.length; j = i++) {
    const [xi, zi] = c[i];
    const [xj, zj] = c[j];
    if (zi > p[1] !== zj > p[1] && p[0] < ((xj - xi) * (p[1] - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

/** A band around a ring: walls on its outer edge and caps above and below (a cornice or a balcony). */
function band(b: MeshBuilder, ring: V2[], out: number, y0: number, y1: number): void {
  const outer = offsetRing(ring, out);
  b.prism(outer, y0, y1);
  b.cap(outer, y1, true, [ring]);
  b.cap(outer, y0, false, [ring]);
}

function outward(p: V2, q: V2): V2 {
  const len = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1;
  return [(q[1] - p[1]) / len, -(q[0] - p[0]) / len];
}

/** A small spire or finial revolved around (x, z), standing on y. */
function spire(b: MeshBuilder, x: number, z: number, y: number, scale: number): void {
  const s = scale;
  b.lathe(
    x,
    z,
    [
      { r: 0.55 * s, y },
      { r: 0.55 * s, y: y + 2.4 * s },
      { r: 0.72 * s, y: y + 2.6 * s },
      { r: 0.42 * s, y: y + 2.9 * s },
      { r: 0.28 * s, y: y + 5.2 * s },
      { r: 0.1 * s, y: y + 6.4 * s },
      { r: 0, y: y + 6.9 * s },
    ],
    8,
    { faceted: true },
  );
}

/** One face of a tower: rusticated base, three tiers of arched loggias, attic and parapet. */
function towerFace(b: MeshBuilder, from: V2, to: V2, y0: number, yb: number, columns: [number, number][]): void {
  const L = Math.hypot(to[0] - from[0], to[1] - from[1]);
  const n = outward(from, to);
  const dir: V2 = [(to[0] - from[0]) / L, (to[1] - from[1]) / L];
  const wall = (h0: number, h1: number, kind: number) => {
    b.tag = [kind, L, h0, 0];
    b.wall(from[0], from[1], to[0], to[1], y0 + h0, y0 + h1, y0 + h0, y0 + h1);
  };
  b.tag = [KIND.tower, L, 0, 0];
  b.wall(from[0], from[1], to[0], to[1], yb, y0 + PODIUM, yb, y0 + PODIUM);

  const tier = (h0: number, h1: number, arches: Arch[], depth: number, type: number) => {
    b.tag = [KIND.tower, L, h0, type];
    b.archedWall(from, to, y0 + h0, y0 + h1, y0 + h1, arches, [n[0], 0, n[1]]);
    const inFrom: V2 = [from[0] - n[0] * depth, from[1] - n[1] * depth];
    const inTo: V2 = [to[0] - n[0] * depth, to[1] - n[1] * depth];
    // The back wall of the loggia, only behind the openings.
    const u0 = arches[0].u0 - 0.3;
    const u1 = arches[arches.length - 1].u1 + 0.3;
    const p = (u: number): V2 => [inFrom[0] + dir[0] * u, inFrom[1] + dir[1] * u];
    b.tag = [KIND.loggia, L, h0, type];
    b.wall(p(u0)[0], p(u0)[1], p(u1)[0], p(u1)[1], y0 + h0, y0 + h1, y0 + h0, y0 + h1, u0);
    b.tag = [KIND.reveal, L, h0, type];
    for (const a of arches) {
      b.archPassage(from, to, inFrom, inTo, y0 + h0, a);
      const f0: V2 = [from[0] + dir[0] * a.u0, from[1] + dir[1] * a.u0];
      const f1: V2 = [from[0] + dir[0] * a.u1, from[1] + dir[1] * a.u1];
      b.face(
        [
          [f0[0], y0 + h0, f0[1]],
          [f1[0], y0 + h0, f1[1]],
          [f1[0] - n[0] * depth, y0 + h0, f1[1] - n[1] * depth],
          [f0[0] - n[0] * depth, y0 + h0, f0[1] - n[1] * depth],
        ],
        [0, 1, 0],
        [[a.u0, 0], [a.u1, 0], [a.u1, depth], [a.u0, depth]],
      );
    }
  };

  // The arcade: three round arches on piers fronted by paired columns.
  const w = Math.min(4.6, (L - 4 * 1.7) / 3);
  const pier = (L - 3 * w) / 4;
  const arcade: Arch[] = [0, 1, 2].map((k) => ({ u0: pier + k * (w + pier), u1: pier + k * (w + pier) + w, spring: 7, rise: w / 2 }));
  tier(PODIUM, 18, arcade, 1.8, 1);
  for (let k = 0; k <= 3; k++) {
    const c = pier / 2 + k * (w + pier);
    for (const s of [-0.42, 0.42]) {
      const u = Math.min(Math.max(c + s, 0.4), L - 0.4);
      columns.push([from[0] + dir[0] * u + n[0] * 0.38, from[1] + dir[1] * u + n[1] * 0.38]);
    }
  }
  wall(18, 19, KIND.tower);

  // Two tiers of one big arch between pairs of narrow ones.
  const upper = (h0: number, h1: number) => {
    const mid = L / 2;
    const arches: Arch[] = [];
    for (const c of [-7.2, -4.6]) arches.push({ u0: mid + c - 0.85, u1: mid + c + 0.85, spring: 5.6, rise: 0.85 });
    arches.push({ u0: mid - 2.5, u1: mid + 2.5, spring: 6.2, rise: 2.5 });
    for (const c of [4.6, 7.2]) arches.push({ u0: mid + c - 0.85, u1: mid + c + 0.85, spring: 5.6, rise: 0.85 });
    tier(h0, h1, arches, 1.5, 2);
  };
  upper(19, 29.6);
  wall(29.6, 30, KIND.tower);
  upper(30, 40.6);
  wall(40.6, 46, KIND.tower);
  wall(46, TOWER, KIND.plain);
}

/** A plain face (where another part covers most of it), with the attic and parapet above the blocks. */
function coveredFace(b: MeshBuilder, from: V2, to: V2, y0: number, yb: number, top: number): void {
  const L = Math.hypot(to[0] - from[0], to[1] - from[1]);
  b.tag = [KIND.tower, L, 0, 0];
  b.wall(from[0], from[1], to[0], to[1], yb, y0 + top, yb, y0 + top);
}

function govMaterial(y0: number): MeshStandardMaterial {
  const material = stoneMaterial('limestone', { tint: 0xfff4e6 });
  patchMaterial(material, `government-house-${y0.toFixed(2)}`, (shader) => {
    // cityLights is declared by the stone's floodlight patch.
    shader.uniforms.cityLights = cityLightUniforms.cityLights;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 tag;\nvarying vec4 vTag;\nvarying vec2 vGov;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>\nvTag = tag;\nvGov = vec2( uv.x, uv.y - ${y0.toFixed(2)} );`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${GOV_GLSL}`)
      .replace(
        '#include <map_fragment>',
        /* glsl */ `#include <map_fragment>
	vec4 gov = govFacade( vGov, vTag );
	// Pale, evenly dressed cream stone: pull the masonry texture toward one tone.
	diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.78, 0.68, 0.52 ), 0.5 );
	diffuseColor.rgb *= gov.r;
	diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.045, 0.05, 0.055 ), gov.g );`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        '#include <roughnessmap_fragment>\n\troughnessFactor = mix( roughnessFactor, 0.25, gov.g );',
      )
      .replace(
        '#include <emissivemap_fragment>',
        /* glsl */ `#include <emissivemap_fragment>
	totalEmissiveRadiance += vec3( 1.0, 0.74, 0.45 ) * gov.b * clamp( cityLights / 0.5, 0.0, 1.0 ) * 0.3;`,
      );
  });
  return material;
}

/**
 * The facade drawing. Returns (shade, glass, lit, -): shade multiplies the
 * stone (grooves, reveals, shadowed loggias), glass is the window cover and
 * lit the share of it lit after dark. Windows blend into their average far off.
 */
const GOV_GLSL = /* glsl */ `
varying vec4 vTag;
varying vec2 vGov;
float govHash( vec2 p ) {
	return fract( sin( dot( p, vec2( 127.1, 311.7 ) ) ) * 43758.5453 );
}
// Coverage of a box (half sizes hw, hh around c), antialiased by the pixel size fw.
float govBox( vec2 p, vec2 c, vec2 hs, vec2 fw ) {
	vec2 d = abs( p - c ) - hs;
	vec2 m = 1.0 - smoothstep( -fw, fw, d );
	return m.x * m.y;
}
// A round-headed window: box from y0 to the springing ys, half width hw, semicircle above.
float govArched( vec2 p, float cx, float y0, float ys, float hw, vec2 fw ) {
	float body = govBox( p, vec2( cx, ( y0 + ys ) * 0.5 ), vec2( hw, ( ys - y0 ) * 0.5 ), fw );
	float r = length( ( p - vec2( cx, ys ) ) / vec2( 1.0, 1.0 ) );
	float head = ( 1.0 - smoothstep( hw - fw.x, hw + fw.x, r ) ) * step( ys, p.y );
	return max( body, head );
}
float govLine( float y, float at, float w, float fw ) {
	return 1.0 - smoothstep( w, w + fw, abs( y - at ) );
}
vec4 govFacade( vec2 uv, vec4 tag ) {
	float kind = floor( tag.x + 0.5 );
	float L = tag.y;
	vec2 fw = max( fwidth( uv ), vec2( 1e-4 ) );
	float far = smoothstep( 0.18, 0.45, max( fw.x, fw.y ) );
	float s = uv.x;
	float h = uv.y;
	float shade = 1.0;
	float glass = 0.0;
	float avg = 0.0;
	vec2 cell = vec2( 0.0 );
	// Rusticated base: deep horizontal grooves.
	if ( h < ${PODIUM.toFixed(1)} && kind != ${KIND.roof.toFixed(1)} ) {
		shade *= 1.0 - 0.35 * govLine( fract( h / 0.75 ) * 0.75, 0.0, 0.03, fw.y ) * ( 1.0 - far );
		shade *= 1.0 - 0.25 * govLine( h, ${(PODIUM - 0.15).toFixed(2)}, 0.12, fw.y );
	}
	if ( kind == ${KIND.block.toFixed(1)} ) {
		// Bays 3.4 m wide, centred on the face.
		float pitch = 3.4;
		float n = floor( ( L - 1.6 ) / pitch );
		float off = ( L - n * pitch ) * 0.5;
		float bi = floor( ( s - off ) / pitch );
		float x = ( s - off ) - ( bi + 0.5 ) * pitch;
		float inBay = step( 0.0, bi ) * step( bi, n - 1.0 );
		vec2 p = vec2( x, h );
		if ( h < ${PODIUM.toFixed(1)} ) {
			glass = govBox( p, vec2( 0.0, 3.8 ), vec2( 0.5, 0.75 ), fw );
			avg = 0.13;
			cell = vec2( bi, -1.0 );
		} else if ( h < 12.6 ) {
			glass = govArched( p, 0.0, 7.9, 11.0, 0.85, fw );
			avg = 0.26;
			cell = vec2( bi, 0.0 );
		} else if ( h < 37.0 ) {
			float row = floor( ( h - 13.2 ) / 3.05 );
			float y = h - 13.2 - row * 3.05;
			glass = govBox( vec2( x, y ), vec2( 0.0, 0.95 ), vec2( 0.68, 0.95 ), fw ) * step( 0.0, row ) * step( row, 7.0 );
			// Sills and lintels.
			shade *= 1.0 - 0.3 * govBox( vec2( x, y ), vec2( 0.0, 2.0 ), vec2( 0.8, 0.06 ), fw ) * ( 1.0 - far );
			avg = 0.25;
			cell = vec2( bi, row + 1.0 );
		} else {
			glass = 1.0 - smoothstep( 0.5 - fw.x, 0.5 + fw.x, length( p - vec2( 0.0, 38.6 ) ) );
			avg = 0.07;
			cell = vec2( bi, 20.0 );
		}
		glass *= inBay;
		avg *= step( 1.0, n );
		// String courses.
		shade *= 1.0 - 0.3 * max( govLine( h, 12.75, 0.1, fw.y ), govLine( h, 37.3, 0.12, fw.y ) );
	} else if ( kind == ${KIND.tower.toFixed(1)} ) {
		vec2 p = vec2( s - L * 0.5, h );
		if ( h < ${PODIUM.toFixed(1)} ) {
			glass = max( govBox( p, vec2( -3.0, 3.9 ), vec2( 0.55, 0.8 ), fw ), govBox( p, vec2( 3.0, 3.9 ), vec2( 0.55, 0.8 ), fw ) );
			avg = 0.04;
		} else if ( h > 41.4 && h < 46.0 ) {
			// The attic: a row of small arched windows.
			float k = floor( p.x / 1.6 + 0.5 );
			float x = p.x - k * 1.6;
			glass = govArched( vec2( x, h ), 0.0, 42.5, 44.2, 0.38, fw ) * step( abs( k ), 2.0 );
			avg = 0.08;
			cell = vec2( k, 30.0 );
		} else if ( h > 19.0 && h < 40.6 ) {
			// Round windows above the narrow arches of the upper tiers.
			float base = h < 29.8 ? 19.0 : 30.0;
			float ax = abs( p.x );
			float cx = ax < 5.9 ? 4.6 : 7.2;
			glass = 1.0 - smoothstep( 0.42 - fw.x, 0.42 + fw.x, length( vec2( ax - cx, h - base - 8.1 ) ) );
			avg = 0.02;
		}
		shade *= 1.0 - 0.3 * max( govLine( h, 18.95, 0.12, fw.y ), govLine( h, 40.55, 0.12, fw.y ) );
	} else if ( kind == ${KIND.loggia.toFixed(1)} ) {
		// The back of a loggia: in shadow, with glazed doors and windows.
		shade = 0.5;
		float hh = h - tag.z;
		vec2 p = vec2( s - L * 0.5, hh );
		if ( tag.w < 1.5 ) {
			float w = min( 4.6, ( L - 4.0 * 1.7 ) / 3.0 );
			float pier = ( L - 3.0 * w ) / 4.0;
			float k = floor( ( s - pier * 0.5 ) / ( w + pier ) );
			float cx = pier + k * ( w + pier ) + w * 0.5;
			glass = govBox( vec2( s, hh ), vec2( cx, 3.4 ), vec2( 1.5, 2.9 ), fw );
			cell = vec2( k, 40.0 + tag.z );
		} else {
			float ax = abs( p.x );
			glass = ax < 3.0 ? govArched( vec2( ax, hh ), 0.0, 0.9, 6.0, 1.7, fw ) : govBox( vec2( ax, hh ), vec2( ax < 5.9 ? 4.6 : 7.2, 1.6 ), vec2( 0.55, 1.6 ), fw );
			cell = vec2( floor( p.x ), 50.0 + tag.z );
		}
		avg = 0.4;
		// Mullions.
		glass *= 1.0 - 0.6 * govLine( fract( s / 0.9 ) * 0.9, 0.45, 0.04, fw.x ) * ( 1.0 - far );
	} else if ( kind == ${KIND.reveal.toFixed(1)} ) {
		shade = 0.72;
	} else if ( kind == ${KIND.roof.toFixed(1)} ) {
		shade = 0.62;
	}
	glass = mix( glass, avg, far );
	float lit = step( govHash( cell + floor( L ) ), 0.22 ) * glass;
	return vec4( shade, glass * 0.9, lit, 0.0 );
}
`;

export function createGovernmentHouse(data: { ring: number[] }, terrain: Terrain): { group: Group; footprints: Footprint[] } {
  const ring = toV2(data.ring);
  const f = frameOf(ring);
  const ground = terrain.minHeightUnder(data.ring);
  // The square in front sets the level of the terrace and the steps.
  const front = f.at(52.1, SIZE.b + 12);
  const y0 = Math.min(terrain.heightAt(front[0], front[1]), ground + 2);
  const yb = Math.min(ground, y0) - 1.5;
  const b = new MeshBuilder();
  b.ground = y0;

  const towers = [...BACK_TOWERS, ...FRONT_TOWERS];
  const parts = [...towers, ...BLOCKS];
  const covered = (self: Rect, p: V2) => parts.some((r) => r !== self && insideRect(f, r, p));
  const columns: [number, number][] = [];

  // Blocks between the towers.
  for (const r of BLOCKS) {
    const c = corners(f, r);
    for (let i = 0; i < 4; i++) {
      const p = c[i];
      const q = c[(i + 1) % 4];
      const n = outward(p, q);
      const mid: V2 = [(p[0] + q[0]) / 2 + n[0] * 1.5, (p[1] + q[1]) / 2 + n[1] * 1.5];
      if (covered(r, mid)) continue;
      const L = Math.hypot(q[0] - p[0], q[1] - p[1]);
      b.tag = [KIND.block, L, 0, 0];
      b.wall(p[0], p[1], q[0], q[1], yb, y0 + BODY, yb, y0 + BODY);
      b.tag = [KIND.plain, L, 0, 0];
      b.wall(p[0], p[1], q[0], q[1], y0 + BODY, y0 + BODY + 0.8, y0 + BODY, y0 + BODY + 0.8);
      // A row of small pinnacles along the roof edge.
      const count = Math.floor(L / 1.3);
      for (let k = 0; k < count; k++) {
        const u = (k + 0.5) * (L / count);
        const x = p[0] + ((q[0] - p[0]) * u) / L - n[0] * 0.2;
        const z = p[1] + ((q[1] - p[1]) * u) / L - n[1] * 0.2;
        b.lathe(x, z, [{ r: 0.2, y: y0 + BODY + 0.8 }, { r: 0.2, y: y0 + BODY + 1.3 }, { r: 0, y: y0 + BODY + 2.5 }], 4, { faceted: true });
      }
    }
    b.tag = [KIND.plain, 0, 0, 0];
    band(b, c, 0.35, y0 + PODIUM - 0.4, y0 + PODIUM);
    band(b, c, 0.5, y0 + BODY - 0.9, y0 + BODY);
    b.tag = [KIND.roof, 0, 0, 0];
    b.cap(c, y0 + BODY + 0.05, true);
  }

  // The four towers.
  for (const r of towers) {
    const c = corners(f, r);
    for (let i = 0; i < 4; i++) {
      const p = c[i];
      const q = c[(i + 1) % 4];
      const n = outward(p, q);
      const mid: V2 = [(p[0] + q[0]) / 2 + n[0] * 1.5, (p[1] + q[1]) / 2 + n[1] * 1.5];
      if (covered(r, mid)) {
        coveredFace(b, p, q, y0, yb, BODY);
        b.tag = [KIND.tower, Math.hypot(q[0] - p[0], q[1] - p[1]), 0, 0];
        b.wall(p[0], p[1], q[0], q[1], y0 + BODY, y0 + 46, y0 + BODY, y0 + 46);
        b.tag = [KIND.plain, 0, 0, 0];
        b.wall(p[0], p[1], q[0], q[1], y0 + 46, y0 + TOWER, y0 + 46, y0 + TOWER);
      } else {
        towerFace(b, p, q, y0, yb, columns);
      }
      // The serrated parapet.
      const L = Math.hypot(q[0] - p[0], q[1] - p[1]);
      const count = Math.floor(L / 0.9);
      b.tag = [KIND.plain, 0, 0, 0];
      for (let k = 1; k < count; k++) {
        const u = k * (L / count);
        const x = p[0] + ((q[0] - p[0]) * u) / L - n[0] * 0.25;
        const z = p[1] + ((q[1] - p[1]) * u) / L - n[1] * 0.25;
        b.lathe(x, z, [{ r: 0.32, y: y0 + TOWER }, { r: 0.32, y: y0 + TOWER + 0.35 }, { r: 0, y: y0 + TOWER + 1.15 }], 4, { faceted: true, phase: Math.PI / 4 + f.angle });
      }
      // Spires on the corners and smaller ones mid-face.
      const inX = (p[0] + q[0]) / 2 - n[0] * 0.5;
      const inZ = (p[1] + q[1]) / 2 - n[1] * 0.5;
      spire(b, inX, inZ, y0 + TOWER, 0.55);
    }
    for (const p of c) {
      const cx = c.reduce((s, q) => s + q[0], 0) / 4;
      const cz = c.reduce((s, q) => s + q[1], 0) / 4;
      const d = Math.hypot(cx - p[0], cz - p[1]);
      spire(b, p[0] + ((cx - p[0]) / d) * 0.7, p[1] + ((cz - p[1]) / d) * 0.7, y0 + TOWER, 1);
    }
    b.tag = [KIND.plain, 0, 0, 0];
    band(b, c, 0.3, y0 + PODIUM - 0.35, y0 + PODIUM);
    band(b, c, 0.55, y0 + 18, y0 + 19);
    band(b, c, 0.7, y0 + 29.6, y0 + 30);
    band(b, c, 0.55, y0 + 40.6, y0 + 41.4);
    band(b, c, 0.2, y0 + 45.8, y0 + 46);
    b.tag = [KIND.roof, 0, 0, 0];
    b.cap(c, y0 + TOWER, true);
  }

  // Paired columns in front of the arcade piers, with capitals and bases.
  b.tag = [KIND.plain, 0, 0, 0];
  for (const [x, z] of columns) {
    b.lathe(
      x,
      z,
      [
        { r: 0.42, y: y0 + PODIUM },
        { r: 0.42, y: y0 + PODIUM + 0.4 },
        { r: 0.3, y: y0 + PODIUM + 0.55 },
        { r: 0.27, y: y0 + PODIUM + 6.3 },
        { r: 0.4, y: y0 + PODIUM + 6.6 },
        { r: 0.46, y: y0 + PODIUM + 7.0 },
        { r: 0, y: y0 + PODIUM + 7.0 },
      ],
      10,
    );
  }

  // The terrace in front, its steps down to the square and the flag's pedestal.
  const t = corners(f, TERRACE);
  b.tag = [KIND.base, 0, 0, 0];
  b.cap(t, y0 + PODIUM, true);
  const tf0 = f.at(FRONT_TOWERS[0][2], SIZE.b);
  const tf1 = f.at(FRONT_TOWERS[1][0], SIZE.b);
  const frontWall = Math.hypot(tf1[0] - tf0[0], tf1[1] - tf0[1]);
  // Face the square (outward from the building).
  const towardSquare = f.at(52.1, SIZE.b + 1);
  const mid: V2 = [(tf0[0] + tf1[0]) / 2, (tf0[1] + tf1[1]) / 2];
  const flip = outward(tf0, tf1)[0] * (towardSquare[0] - mid[0]) + outward(tf0, tf1)[1] * (towardSquare[1] - mid[1]) < 0;
  const [w0, w1] = flip ? [tf1, tf0] : [tf0, tf1];
  b.tag = [KIND.tower, frontWall, 0, 0];
  b.wall(w0[0], w0[1], w1[0], w1[1], yb, y0 + PODIUM, yb, y0 + PODIUM);
  b.tag = [KIND.plain, 0, 0, 0];
  band(b, t, 0.3, y0 + PODIUM - 0.35, y0 + PODIUM);
  const steps = Math.round(PODIUM / STEP_RISE);
  for (let k = 0; k < steps; k++) {
    const bb = SIZE.b + (k + 0.5) * STEP_RUN;
    const [x, z] = f.at(52.1, bb);
    b.box(x, z, yb, y0 + PODIUM - (k + 1) * STEP_RISE + 0.001, 26, STEP_RUN + 0.02, f.angle);
  }
  const [px, pz] = f.at(52.1, SIZE.b + 3.5);
  b.box(px, pz, yb, y0 + PODIUM + 2.6, 6.5, 7, f.angle);
  band(b, corners(f, [48.85, SIZE.b, 55.35, SIZE.b + 7]), 0.25, y0 + PODIUM + 2.2, y0 + PODIUM + 2.6);
  b.lathe(px, pz, [{ r: 0.5, y: y0 + PODIUM + 2.6 }, { r: 0.22, y: y0 + PODIUM + 3.2 }, { r: 0.16, y: y0 + PODIUM + 26 }, { r: 0.3, y: y0 + PODIUM + 26.3 }, { r: 0, y: y0 + PODIUM + 26.7 }], 10);

  const group = new Group();
  group.name = 'government-house';
  const mesh = new Mesh(b.build(), govMaterial(y0));
  mesh.name = 'government-house';
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  group.add(mesh);
  return { group, footprints: [footprintFromRing(ring)] };
}
