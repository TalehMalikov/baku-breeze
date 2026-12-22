import { Vector3, type Material } from 'three';
import { LANE_WIDTH } from '../data/cityData';
import { patchMaterial } from './patches';
import { QUALITY } from './quality';
import { seasonUniforms } from './season';

/**
 * Snow lying on the city in winter, as photos of Baku's snowfalls show it: white on everything
 * that faces up (roofs, ledges, balconies, cornices, sills and wall tops, the landmarks, benches,
 * lamps and shelters, cars' roofs and bonnets, branches), thinning in drifts on slopes and gone
 * from steep slopes and walls; lawns and parks fully white; pavements white, trodden into gray
 * slush where people walk; roads heaped white at the kerbs, gray slush between the lanes and dark
 * wet tracks where the wheels run (more cleared on the busy avenues than on side streets).
 *
 * One patch on every lit material, driven by the season's blend (season.ts), so switching
 * compiles nothing. It works from the world-space normal and position worked out in the
 * fragment shader from what three.js already has (no new varyings), with noise for drifts and
 * patchy edges, and changes the surface's color, roughness and normal before the lamps,
 * floodlights and windows add their light, so snow under a sodium lamp glows warm. Surfaces
 * facing sideways skip the work, and phones leave out the finest grain.
 *
 * A material can set `userData.snow` before the patch is added (main.ts adds it to everything):
 * 0 leaves it out (water, people), a number scales the cover, or `{ amount, trodden, road }`
 * for ground drawn without the road data (road: 'albedo' takes its dark parts for asphalt and
 * keeps them slushy, the pale ones for paving; 'all' treats all of it as asphalt).
 */
export interface SnowOptions {
  /** Share of the full cover (1: everything facing up is white). */
  amount?: number;
  /** 0..1: how much of it is trodden or driven into wet slush (paving, squares). */
  trodden?: number;
  /** Asphalt without road data, kept slushy: told from paving by how dark it is, or all of it. */
  road?: 'albedo' | 'all';
}

function options(material: Material): SnowOptions & { amount: number; trodden: number } {
  const o = material.userData.snow as SnowOptions | number | undefined;
  const v: SnowOptions = typeof o === 'number' ? { amount: o } : (o ?? {});
  return { amount: v.amount ?? 1, trodden: v.trodden ?? 0, road: v.road };
}

/** Fresh snow (linear albedo): a hair blue, as it photographs under an overcast sky. */
const SNOW = [0.8, 0.825, 0.86];

const HEADER = /* glsl */ `
uniform float snowWinter;
uniform vec3 snowSurface; // amount, trodden, road (1 by albedo, 2 all)
float snowHash( vec2 p ) {
	vec3 q = fract( vec3( p.xyx ) * vec3( 0.1031, 0.1030, 0.0973 ) );
	q += dot( q, q.yzx + 33.33 );
	return fract( ( q.x + q.y ) * q.z );
}
float snowNoise( vec2 p ) {
	vec2 i = floor( p );
	vec2 f = fract( p );
	f = f * f * ( 3.0 - 2.0 * f );
	return mix( mix( snowHash( i ), snowHash( i + vec2( 1.0, 0.0 ) ), f.x ), mix( snowHash( i + vec2( 0.0, 1.0 ) ), snowHash( i + vec2( 1.0, 1.0 ) ), f.x ), f.y );
}
// Where people have walked the snow into slush: broad smooth patches, 0 to 1.
float snowTrod( vec3 p, float fine ) {
	return smoothstep( 0.42, 0.8, snowNoise( p.xz * 0.16 + 3.0 ) * 0.75 + fine * 0.25 );
}
// Noise that fades to 0.5 where its cells shrink below a pixel (px: meters per pixel / cell size).
float snowNoiseAA( vec2 p, float px ) {
	float k = clamp( px * 1.5 - 0.5, 0.0, 1.0 );
	return k < 1.0 ? mix( snowNoise( p ), 0.5, k ) : 0.5;
}`;

/**
 * The ground drawn by groundDetail.ts tells what it is (gSnowKind: 0 paving and open ground,
 * 1 asphalt, 2 lawn, 3 water, 4 a path along its line) and carries the road's frame.
 */
const GROUND = /* glsl */ `
#ifdef SNOW_GROUND
	if ( gSnowKind > 2.5 && gSnowKind < 3.5 ) {
		cover = 0.0;
	} else if ( gSnowKind > 1.5 && gSnowKind < 2.5 ) {
		// Lawns and parks: a full white blanket.
		cover = 1.0;
	} else if ( gSnowKind > 0.5 && gSnowKind < 1.5 ) {
		// Asphalt: wheels clear two tracks a lane down to the wet road; slush lies between the
		// lanes and heaps at the kerbs. The busy avenues are mostly cleared, side streets mostly white.
		float half_ = max( vSurface.w, 1.0 );
		float across = abs( gRoad.y );
		float busy = smoothstep( 3.5, 8.0, half_ );
		if ( gKind > 8.5 ) {
			// The junctions: churned slush.
			cover = mix( 0.55, 0.3, busy ) * ( 0.4 + 1.2 * snowBroad );
			slush = 0.8;
		} else {
			float lanes = max( 1.0, floor( ( gOneway ? 2.0 : 1.0 ) * half_ / ${LANE_WIDTH.toFixed(2)} + 0.25 ) );
			float laneW = gOneway ? 2.0 * half_ / lanes : half_ / lanes;
			float pos = gOneway ? gRoad.y + half_ : across;
			// The tracks wander, slowly and in small swerves, and widen where cars have changed lanes.
			float wob = ( snowNoise( vec2( gRoad.x * 0.035, pos * 0.5 ) ) - 0.5 ) * 0.7
				+ ( snowNoise( vec2( gRoad.x * 0.31, pos * 0.9 + 4.0 ) ) - 0.5 ) * 0.18;
			float inLane = ( fract( pos / laneW ) - 0.5 ) * laneW + wob;
			float wheel = abs( abs( inLane ) - 0.8 );
			float spread = 0.5 + 0.35 * snowNoise( vec2( gRoad.x * 0.06, pos * 0.3 + 9.0 ) );
			float pw = max( grw.y, 1e-4 ); // derivatives from outside the branches (groundDetail.ts)
			float rut = 1.0 - smoothstep( 0.18 - pw, spread + pw, wheel + ( snowFine - 0.5 ) * 0.25 );
			rut = mix( rut, 0.42, clamp( pw * 2.5 - 0.5, 0.0, 1.0 ) );
			float between = mix( 0.85, 0.42, busy ) * ( 0.55 + 0.9 * snowBroad );
			cover = between * ( 1.0 - rut );
			slush = mix( 0.55, 0.85, busy ) * ( 1.0 - 0.4 * rut );
			// Heaped against the kerb, whiter.
			float heap = smoothstep( half_ - 1.5 - 0.6 * snowBroad, half_ - 0.45, across );
			cover = max( cover, heap );
			slush *= 1.0 - 0.6 * heap;
		}
		wet = 1.0;
	} else {
		// Paving: white, trodden into gray slush where people walk (paths down their middle).
		float trod = snowTrod( snowP, snowFine );
		if ( gSnowKind > 3.5 ) trod = max( trod, 1.0 - smoothstep( 0.25, 0.7, abs( gRoad.y ) / max( vSurface.w, 0.5 ) ) );
		cover = 1.0 - 0.45 * smoothstep( 0.6, 1.0, trod );
		slush = trod;
		wet = trod;
	}
#endif`;

/** GLSL before the emissive part: works out the snow and lays it on. */
const LAY = /* glsl */ `
float snowMask = 0.0;
vec3 snowAlbedo = vec3( ${SNOW.map((v) => v.toFixed(3)).join(', ')} );
if ( snowWinter * snowSurface.x > 0.0 ) {
	vec3 snowN = normalize( ( vec4( nonPerturbedNormal, 0.0 ) * viewMatrix ).xyz );
	vec3 snowP = ( vec4( - vViewPosition, 0.0 ) * viewMatrix ).xyz + cameraPosition;
	float snowPx = max( length( fwidth( snowP ) ), 1e-4 ); // meters per pixel
	// Nothing lies on what faces sideways or down (most of the screen, in the streets): skip the rest.
	if ( snowN.y > 0.28 ) {
		// Drifts at three scales: broad banks, patches, grain (the finer ones fade out far off).
		float snowBroad = snowNoise( snowP.xz * 0.31 + snowP.y * 0.17 );
		float snowFine = snowNoiseAA( snowP.xz * 2.1 + snowP.y * 1.3 + 7.1, snowPx * 2.1 );
		#ifdef SNOW_LEAN
		float snowGrain = 0.5; // phones: no grain (it's mostly too fine for their screens anyway)
		#else
		float snowGrain = snowNoiseAA( snowP.xz * 9.0 + snowP.y * 5.0 + 3.7, snowPx * 9.0 );
		#endif
		float drift = snowBroad * 0.5 + snowFine * 0.33 + snowGrain * 0.17;
		// It lies on what faces up, thins on slopes, and slides off steep ones and walls.
		float cover = smoothstep( 0.45, 0.8, snowN.y + ( snowBroad - 0.5 ) * 0.3 );
		// Water and polished glass (the smoothest surfaces) stay clear.
		cover *= smoothstep( 0.07, 0.13, roughnessFactor );
		float wet = 0.0;
		float slush = 0.0; // how much of the snow is trodden or driven into gray slush
		if ( snowSurface.y > 0.0 ) {
			float trod = snowTrod( snowP, snowFine ) * snowSurface.y;
			cover *= 1.0 - 0.45 * smoothstep( 0.6, 1.0, trod );
			slush = trod;
			wet = trod;
		}
		if ( snowSurface.z > 1.5 || ( snowSurface.z > 0.5 && dot( diffuseColor.rgb, vec3( 0.333 ) ) < 0.11 ) ) {
			// Ground without road data (the avenues): dark is asphalt, wet, with gray slush lying in
			// smears and a little whiter snow in the quiet spots.
			float smear = snowNoise( snowP.xz * vec2( 0.9, 0.45 ) + 11.0 ) * 0.55 + snowFine * 0.45;
			cover *= mix( 0.05, 0.62, smoothstep( 0.3, 0.85, smear * 0.7 + snowBroad * 0.3 ) );
			slush = mix( 0.95, 0.6, snowBroad );
			wet = 1.0;
		}
		${GROUND}
		cover *= snowSurface.x;
		// Patchy edges: the cover is a threshold on the drift noise, so thin snow lies in patches
		// (slush with softer edges, as it's spread).
		float edge = mix( 0.12, 0.3, slush );
		snowMask = clamp( ( drift + cover * ( 1.12 + edge ) - 1.12 ) / edge, 0.0, 1.0 ) * snowWinter;
		// Bare ground and stone under thawing snow are wet: darker and glossier.
		float soak = wet * snowWinter * ( 1.0 - snowMask );
		diffuseColor.rgb *= 1.0 - 0.5 * soak;
		roughnessFactor = mix( roughnessFactor, 0.3, soak );
		snowAlbedo *= 0.94 + 0.1 * snowGrain;
		// Slush: gray, wet snow with the ground's color through it, mottled by footprints and tyres.
		slush = clamp( slush * ( 0.8 + 0.4 * snowGrain ), 0.0, 1.0 );
		snowAlbedo = mix( snowAlbedo, mix( snowAlbedo * 0.36, diffuseColor.rgb * 0.55, 0.3 ), slush * 0.9 );
		diffuseColor.rgb = mix( diffuseColor.rgb, snowAlbedo, snowMask );
		roughnessFactor = mix( roughnessFactor, mix( 0.85, 0.5, slush ), snowMask );
		metalnessFactor = mix( metalnessFactor, 0.0, snowMask );
	}
}
vec3 snowAfter = diffuseColor.rgb;`;

/** GLSL before the material is set up for lighting: lays it again over anything painted since, and smooths the normal. */
const SETTLE = /* glsl */ `
if ( snowMask > 0.0 ) {
	if ( any( notEqual( diffuseColor.rgb, snowAfter ) ) ) diffuseColor.rgb = mix( diffuseColor.rgb, snowAlbedo, snowMask );
	vec3 snowFlat = mix( normal, nonPerturbedNormal, snowMask * 0.85 );
	if ( dot( snowFlat, snowFlat ) > 1e-4 ) normal = normalize( snowFlat );
}`;

/** Snow on a lit material in winter (see above). Call it after the material's other patches. */
export function addSnow(material: Material): void {
  const o = options(material);
  // Nor on water or anything see-through (glass, glows, foam).
  if (o.amount <= 0 || material.transparent) return;
  const surface = { value: new Vector3(o.amount, o.trodden, o.road === 'all' ? 2 : o.road === 'albedo' ? 1 : 0) };
  patchMaterial(material, QUALITY.low ? 'snow-lean' : 'snow', (shader) => {
    shader.uniforms.snowWinter = seasonUniforms.winter;
    shader.uniforms.snowSurface = surface;
    let fs = shader.fragmentShader;
    const emissive = '#include <emissivemap_fragment>';
    if (!fs.includes(emissive)) throw new Error(`Shader chunk ${emissive} not found`);
    fs = fs.replace('#include <common>', `#include <common>\n${QUALITY.low ? '#define SNOW_LEAN\n' : ''}${HEADER}`).replace(emissive, `${LAY}\n${emissive}`);
    // The material is set up for lighting by its chunk, or by a copy of it a patch made (the flags').
    const physical = '#include <lights_physical_fragment>';
    if (fs.includes(physical)) fs = fs.replace(physical, `${SETTLE}\n${physical}`);
    else if (fs.includes('PhysicalMaterial material;')) fs = fs.replace('PhysicalMaterial material;', `${SETTLE}\nPhysicalMaterial material;`);
    else throw new Error(`Shader chunk ${physical} not found`);
    // Snow isn't varnished: no clearcoat over it (once every patch has set the material up).
    const begin = '#include <lights_fragment_begin>';
    if (fs.includes(begin)) fs = fs.replace(begin, `#ifdef USE_CLEARCOAT\nmaterial.clearcoat *= 1.0 - snowMask;\n#endif\n${begin}`);
    shader.fragmentShader = fs;
  });
}
