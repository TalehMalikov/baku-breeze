import {
  BufferGeometry,
  Color,
  DataTexture,
  LinearFilter,
  LinearMipmapLinearFilter,
  RedFormat,
  RepeatWrapping,
  ShapeUtils,
  UnsignedByteType,
  Vector2,
  type Material,
  type Mesh,
  type Object3D,
} from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { BusStopsData } from '../data/busStopsData';
import type { PropsData } from '../data/propsData';
import { addLampLight } from '../render/lampLight';
import { patchMaterial } from '../render/patches';
import { QUALITY } from '../render/quality';
import { AZADLIQ, AZADLIQ_HEADING, AZADLIQ_OUTLINE, azadliqFrame, azadliqWorld, insideAzadliq } from './azadliqLayout';
import { DrapeBuilder } from './drape';
import { DAB_ON } from './driveAtBaku';
import { GROUND_KIND } from './groundDetail';
import { DRAPE_LIFT, LAYER, surfaceMaterial, surfaceMesh } from './surfaces';
import type { Terrain } from './terrain';

/**
 * Azadliq Square and Neftchilar Avenue in front of Government House, drawn by
 * us instead of from DriveAtBaku's map (the district leaves azadliqLayout.ts's
 * outline out). From the photos (see the report in the commit history):
 *
 * - One dark asphalt expanse from the Boulevard's curb to Government House,
 *   laid in strips: the avenue's lanes and the square's paving runs each a
 *   shade of their own, with faint joints between.
 * - The avenue, one way east here: nine lanes with long white dashes, short
 *   dashes beside the curb lane, a yellow line along the Boulevard's curb and
 *   a solid white line where the square begins. Our traffic keeps OSM's four
 *   lanes, which fall in the middle four of the nine (a wider road for it
 *   narrows again past the square, where the cars jam).
 * - Along the forecourt a lane marked off by a solid and a dashed line.
 * - The forecourt: gray granite slabs in courses, a darker curb course, and a
 *   row of long octagonal cartouches inlaid in dark red granite, centered on
 *   the building.
 *
 * On computers it is a mesh of its own, drawn as the roads are (their layer,
 * lighting, shadows and lamp light) but with a lighter shader: the roads'
 * procedural grain is costly over a square that can fill the screen, so its
 * grain comes from a small noise texture instead. On phones it goes into the
 * roads' mesh (a draw call fewer) and takes their shader's grain; the asphalt,
 * the paint and the granite are added to that material for our vertices only,
 * which carry a marker in their color. The asphalt is darker and more even
 * than our streets': fresh and dark in the photos, and the same tone as
 * DriveAtBaku's asphalt where they meet. The paint is the streets' white.
 */

/**
 * Vertex colors of our ground (the ground shader ignores vertex color): red above 1 tells the
 * shader it's ours, green above 1 that it's the forecourt.
 */
const ASPHALT = new Color(2, 1, 1);
const FORECOURT = new Color(2, 2, 1);
/**
 * Across goes into the surface attribute in kilometers: as the roads' asphalt (kind 1, with a
 * "half width" of 1 m, too narrow for lanes) the ground shader then sees every point in the
 * middle of a road, clear of its curbs, and does no more than plain asphalt, which ours replaces.
 */
const ACROSS_SCALE = 1000;

/** Our ground, draped on the terrain. Built before the district's hole is cut (prepareDriveAtBaku), which leaves it out of every other drape. */
export function createAzadliqGround(terrain: Terrain): BufferGeometry | null {
  if (!DAB_ON) return null;
  const builder = new DrapeBuilder(terrain, DRAPE_LIFT, true);
  const ring: Vector2[] = [];
  for (let k = 0; k < AZADLIQ_OUTLINE.length; k += 2) ring.push(new Vector2(AZADLIQ_OUTLINE[k], AZADLIQ_OUTLINE[k + 1]));
  const ac = (p: Vector2) => azadliqFrame(p.x, p.y);
  const uv = (p: Vector2) => {
    const [a, c] = ac(p);
    return [a, c / ACROSS_SCALE];
  };
  const F = AZADLIQ.forecourt;
  // Asphalt everywhere but the forecourt, cut off along the square's edge (the outline's two corners beyond it left out).
  const asphalt = ring.filter((p) => ac(p)[1] < F.c0 + 1);
  const forecourt = ring.filter((p) => {
    const [a, c] = ac(p);
    return c > F.c0 - 0.1 && a > F.a0 - 0.1 && a < F.a1 + 0.1;
  });
  const drape = (contour: Vector2[], color: Color) => {
    builder.setColor(color);
    builder.setSurface(GROUND_KIND.asphalt, 1);
    for (const [i, j, k] of ShapeUtils.triangulateShape(contour, [])) {
      const [p, q, r] = [contour[i], contour[j], contour[k]];
      // (along, across) at the corners, for the paint and the pattern.
      builder.roadTriangle(p.x, p.y, q.x, q.y, r.x, r.y, [...uv(p), ...uv(q), ...uv(r)]);
    }
  };
  drape(asphalt, ASPHALT);
  drape(forecourt, FORECOURT);
  return builder.build();
}

/**
 * Adds our ground to the city: as a mesh of its own on computers, into the roads' mesh (with the
 * paint and the granite added to their material) on phones.
 */
export function joinAzadliqGround(city: Object3D, ground: BufferGeometry | null): void {
  if (!ground) return;
  if (!QUALITY.low) {
    city.add(surfaceMesh(ground, azadliqMaterial(), LAYER.roads, 'azadliq-square'));
    return;
  }
  const roads = city.getObjectByName('roads') as Mesh | undefined;
  if (!roads) return;
  const merged = mergeGeometries([roads.geometry, ground]);
  if (!merged) return;
  roads.geometry.dispose();
  ground.dispose();
  merged.computeBoundingSphere();
  roads.geometry = merged;
  // The roads' ground shader has worked out the grain (gFine, gMid, gBig) for the pixel already.
  addAzadliqPaint(roads.material as Material, '');
}

const NOISE_SIZE = 128;

/** Our own material: the roads' lighting, shadows and lamp light, with the grain from a noise texture. */
function azadliqMaterial(): Material {
  const material = surfaceMaterial({ roughness: 0.88 });
  const data = new Uint8Array(NOISE_SIZE * NOISE_SIZE);
  let seed = 0x2545f491;
  for (let i = 0; i < data.length; i++) {
    // xorshift: the same grain every time.
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    data[i] = (seed >>> 0) & 255;
  }
  const noise = new DataTexture(data, NOISE_SIZE, NOISE_SIZE, RedFormat, UnsignedByteType);
  noise.wrapS = noise.wrapT = RepeatWrapping;
  noise.magFilter = LinearFilter;
  noise.minFilter = LinearMipmapLinearFilter;
  noise.generateMipmaps = true;
  noise.unpackAlignment = 1;
  noise.needsUpdate = true;
  patchMaterial(material, 'azadliq-ground', (shader) => {
    shader.uniforms.azqNoiseMap = { value: noise };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 surface;\nvarying vec4 vSurface;\nvarying vec2 vGroundXZ;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvSurface = surface;\nvGroundXZ = ( modelMatrix * vec4( transformed, 1.0 ) ).xz;');
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <common>',
      '#include <common>\nuniform sampler2D azqNoiseMap;\nvarying vec4 vSurface;\nvarying vec2 vGroundXZ;',
    );
  });
  // The grain at the ground shader's three scales (groundDetail.ts), mipmapped to its average far off.
  const n = (scale: number, offset: number) => `texture( azqNoiseMap, vGroundXZ * ${(scale / NOISE_SIZE).toFixed(6)} + ${offset.toFixed(2)} ).r`;
  addAzadliqPaint(material, `float gFine = ${n(1.9, 0)};\n\tfloat gMid = ${n(0.11, 0.37)};\n\tfloat gBig = ${n(0.013, 0.71)};`);
  addLampLight(material);
  return material;
}

const f = (v: number) => v.toFixed(3);

/** Our asphalt, paint and granite, for our vertices. `grain` declares gFine, gMid and gBig where the shader hasn't. */
function addAzadliqPaint(material: Material, grain: string): void {
  const A = AZADLIQ;
  const lane = (A.avenueEdge - A.curb) / A.lanes;
  patchMaterial(material, 'azadliq-square', (shader) => {
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        /* glsl */ `#include <common>
// A painted line of half-width hw at 0 on x (w = fwidth); far off it fades to its share of the pixel.
float azqLine( float x, float hw, float w ) {
	float e = max( w, 0.004 );
	return ( 1.0 - smoothstep( hw - e, hw + e, abs( x ) ) ) * min( 1.0, hw / e );
}
// Dashes \`on\` meters long every \`period\` meters along s (w = fwidth), fading to their average far off.
float azqDash( float s, float on, float period, float w ) {
	float f = fract( s / period ) * period;
	float d = 1.0 - smoothstep( on * 0.5 - w, on * 0.5 + w, abs( f - on * 0.5 ) );
	return mix( d, on / period, clamp( w / on * 2.0 - 0.5, 0.0, 1.0 ) );
}
float azqHash( vec2 p ) {
	vec3 q = fract( vec3( p.xyx ) * vec3( 0.1031, 0.1030, 0.0973 ) );
	q += dot( q, q.yzx + 33.33 );
	return fract( ( q.x + q.y ) * q.z );
}
`,
      )
      .replace(
        '#include <metalnessmap_fragment>',
        /* glsl */ `#include <metalnessmap_fragment>
#ifdef USE_COLOR
if ( vColor.r > 1.5 ) {
	// Azadliq Square (azadliqSquare.ts): meters along the avenue and across toward Government House.
	${grain}
	vec2 q = vec2( vSurface.y, vSurface.z * ${f(ACROSS_SCALE)} );
	vec2 qw = max( fwidth( q ), vec2( 1e-4 ) );
	if ( vColor.g > 1.5 ) {
		// Granite slabs, 1 m by 0.5 m in courses along the forecourt.
		vec2 sz = vec2( 1.0, 0.5 );
		vec2 g = vec2( q.x, q.y - ${f(A.forecourt.c0)} ) / sz;
		g.x += mod( floor( g.y ), 2.0 ) * 0.5;
		vec2 fr = fract( g );
		vec2 gw = qw / sz;
		vec2 jt = 0.006 / sz;
		vec2 e = smoothstep( jt - gw, jt + gw, fr ) * smoothstep( jt - gw, jt + gw, 1.0 - fr );
		float far = clamp( max( gw.x, gw.y ) * 3.0 - 0.3, 0.0, 1.0 );
		float slab = mix( e.x * e.y, 0.98, far );
		float h = mix( azqHash( floor( g ) + 17.0 ), 0.5, far );
		vec3 granite = mix( vec3( 0.305, 0.3, 0.29 ), vec3( 0.35, 0.343, 0.332 ), h ) * ( 0.95 + 0.1 * gFine );
		vec3 c = mix( granite * 0.72, granite, slab );
		// A darker curb course along the square.
		c = mix( c, vec3( 0.17, 0.168, 0.162 ), 1.0 - smoothstep( 0.6 - qw.y, 0.6 + qw.y, q.y - ${f(A.forecourt.c0)} ) );
		// Long octagonal cartouches in dark red granite, in a row centered on the building.
		float k = clamp( floor( ( q.x - ${f(A.middle)} ) / 13.0 + 0.5 ), -4.0, 4.0 );
		vec2 o = abs( vec2( q.x - ${f(A.middle)} - k * 13.0, q.y - 81.0 ) );
		float d = max( max( o.x - 5.0, o.y - 2.2 ), ( o.x + o.y - 6.0 ) * 0.7071 );
		c = mix( c, vec3( 0.11, 0.05, 0.036 ), azqLine( d, 0.18, max( qw.x, qw.y ) ) );
		diffuseColor.rgb = c;
		roughnessFactor = 0.62;
	} else {
		// Our own asphalt here, dark and even as in the photos (the streets' lighter repair patches
		// read as camouflage over the whole square), laid in strips: each lane of the avenue and
		// each 4.5 m run of the square a shade of its own, with faint joints between the runs.
		bool avenue = q.y < ${f(A.avenueEdge)};
		float run = avenue ? floor( ( q.y - ${f(A.curb)} ) / ${f(lane)} ) : 20.0 + floor( ( q.y - ${f(A.avenueEdge)} ) / 4.5 );
		// The grain at the ground shader's scales (groundDetail.ts).
		float grain = gFine * 0.6 + gMid * 0.4;
		vec3 c = vec3( 0.034, 0.034, 0.0325 ) * ( 0.84 + 0.32 * grain ) * ( 0.93 + 0.14 * azqHash( vec2( run, 3.0 ) ) );
		c *= 0.94 + 0.12 * gBig;
		if ( !avenue ) c *= 1.0 - 0.25 * azqLine( mod( q.y - ${f(A.avenueEdge)} + 2.25, 4.5 ) - 2.25, 0.03, qw.y );
		float white = 0.0;
		float yellow = 0.0;
		if ( q.y < ${f(A.avenueEdge + 0.5)} ) {
			// Nine lanes: long dashes between them, short ones beside the curb lane.
			float n = floor( ( q.y - ${f(A.curb)} ) / ${f(lane)} + 0.5 );
			if ( n > 0.5 && n < ${f(A.lanes - 0.5)} ) {
				float dash = n < 1.5 ? azqDash( q.x, 1.5, 3.0, qw.x ) : azqDash( q.x, 3.0, 9.0, qw.x );
				white = azqLine( q.y - ${f(A.curb)} - n * ${f(lane)}, 0.075, qw.y ) * dash;
			}
			// Yellow along the Boulevard's curb; solid white where the square begins (not across Azadliq Avenue's mouth).
			yellow = azqLine( q.y - ${f(A.curb + 0.4)}, 0.075, qw.y );
			if ( q.x > ${f(A.mouthEnd)} ) white = max( white, azqLine( q.y - ${f(A.avenueEdge - 0.15)}, 0.1, qw.y ) );
		}
		// The lane along the forecourt and the lawns beside it.
		if ( q.x > 95.0 && q.x < 262.0 && q.y > ${f(A.squareEdge - 6)} ) {
			white = max( white, azqLine( q.y - ${f(A.squareEdge - 0.35)}, 0.1, qw.y ) );
			white = max( white, azqLine( q.y - ${f(A.squareEdge - 4.6)}, 0.075, qw.y ) * azqDash( q.x, 3.0, 6.0, qw.x ) );
		}
		c = mix( c, vec3( 0.55, 0.55, 0.52 ), white * 0.85 );
		c = mix( c, vec3( 0.6, 0.44, 0.08 ), yellow * 0.85 );
		diffuseColor.rgb = c;
	}
}
#endif`,
      );
  });
}

// ---------------------------------------------------------------------------
// What else stands on or drives over it

/** Our trees, lamps and benches on the square go: it is open asphalt and granite. */
export function azadliqProps(props: PropsData): PropsData {
  if (!DAB_ON) return props;
  const k = props.precision;
  const sift = (flat: readonly number[], stride: number) => {
    const gone = new Uint8Array(flat.length / stride);
    for (let i = 0; i < flat.length; i += stride) gone[i / stride] = insideAzadliq(flat[i] / k, flat[i + 1] / k) ? 1 : 0;
    return { flat: flat.filter((_, i) => !gone[(i / stride) | 0]), gone };
  };
  const trees = sift(props.trees, 4);
  const beds = props.treeBeds ? [...props.treeBeds].filter((_, n) => !trees.gone[n]).join('') : props.treeBeds;
  return { ...props, trees: trees.flat, treeBeds: beds, lamps: sift(props.lamps, 4).flat, benches: sift(props.benches, 3).flat };
}

/** Along the avenue, the pole of the bus stop on the Boulevard's curb (with a shelter set back this far). */
const BUS_STOP_ALONG = 112;
const BUS_STOP_SETBACK = 1.2;

/**
 * Bus stops on the avenue move to the Boulevard's curb, onto the sidewalk,
 * where our buses pull up in the curb lane; with none mapped there, one stands
 * on the Boulevard's curb before the square's middle (so a bus pulling out has
 * room to move over before the curb lanes end past the square).
 */
export function azadliqBusStops(data: BusStopsData): BusStopsData {
  if (!DAB_ON) return data;
  const k = data.precision;
  const stops = data.stops.slice();
  const heading = (AZADLIQ_HEADING * 180) / Math.PI;
  let onAvenue = false;
  for (let i = 0; i < stops.length; i += 5) {
    const [a, c] = azadliqFrame(stops[i] / k, stops[i + 1] / k);
    const turn = Math.abs((((stops[i + 2] - heading) % 360) + 540) % 360 - 180);
    if (turn > 30 || c < AZADLIQ.curb - 1 || c > AZADLIQ.avenueEdge || a < 0 || a > 334) continue;
    const [x, z] = azadliqWorld(a, AZADLIQ.curb);
    stops[i] = Math.round(x * k);
    stops[i + 1] = Math.round(z * k);
    onAvenue = true;
  }
  if (!onAvenue) {
    const [x, z] = azadliqWorld(BUS_STOP_ALONG, AZADLIQ.curb);
    stops.push(Math.round(x * k), Math.round(z * k), Math.round(heading), 1, Math.round(BUS_STOP_SETBACK * k));
  }
  return { ...data, stops };
}
