import { DataTexture, RGFormat, Vector3, Vector4, type Material, type Texture } from 'three';
import { LANE_WIDTH } from '../data/cityData';
import { JUNCTION_KIND } from '../world/junctionPaint';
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
  /**
   * Asphalt without road data, kept slushy: told from paving by how dark it is, or all of it; or
   * (the DriveAtBaku district, on desktops) told by the distance from his kerbs (world/snowKerbs.ts),
   * which lays its snow by lanes as on our roads.
   */
  road?: 'albedo' | 'all' | 'field';
}

/** Meters from the kerb the kerb distances span (negative: outside the carriageway). */
export const SNOW_KERB_RANGE = [-3, 29] as const;

/** The DriveAtBaku district's kerb distances (world/snowKerbs.ts fills them in the first time winter shows). */
export const snowKerbUniforms = {
  snowKerb: { value: new DataTexture(new Uint8Array([0, 0]), 1, 1, RGFormat) as Texture },
  /** x0, z0 and 1 / the size, in meters. */
  snowKerbRect: { value: new Vector4(0, 0, 1, 1) },
};
snowKerbUniforms.snowKerb.value.needsUpdate = true;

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
 * Snow on a carriageway, after photos of Baku's roads in snow: two dark, wet wheel tracks a lane
 * where the tyres run (about 1.56 m apart, each worn some 25 cm wide, wider where traffic is heavy),
 * wandering a little and merging where cars change lanes; gray-white slush ridges between and beside
 * them, along the lane lines, and white heaps at the kerbs. Quiet streets stay mostly white with a
 * set or two of tracks (where nothing comes the other way, cars keep to the middle); busy avenues are
 * mostly wet asphalt with slush along the lane lines and kerbs. Each returns cover, slush and how
 * brown the slush is.
 */
const ROAD = /* glsl */ `
// One lane. u: meters across it from its middle; ridge: 0..1 near a lane line; kerb: meters to the kerb;
// along: meters along (tread streaks); p: world x/z (the tracks wander with it, so a lane arrow's patch
// agrees with the road under it); busy: 0 a side street .. 1 an avenue; pw: meters per pixel across.
vec3 snowLane( float u, float ridge, float kerb, float along, vec2 p, float busy, float pw, float fine, float broad ) {
	float uw = u + ( snowNoise( p * 0.016 ) - 0.5 ) * 0.42 + ( snowNoise( p * 0.061 + 7.0 ) - 0.5 ) * 0.1;
	float tw = mix( 0.15, 0.34, busy ); // a worn track's half width (on the avenues, the lanes' wheels run wide)
	float d1 = abs( abs( uw ) - 0.78 );
	// Another car's tracks, a little to one side.
	float d2 = abs( abs( uw + ( snowNoise( p * 0.047 + 3.0 ) - 0.5 ) * 0.7 ) - 0.78 );
	float t = max( 1.0 - smoothstep( tw * 0.35 - pw, tw + pw, d1 ), 0.6 * ( 1.0 - smoothstep( tw * 0.2 - pw, tw * 0.8 + pw, d2 ) ) );
	// Tread lines down the tracks (and the slush), fading out where finer than a pixel.
	float tread = snowNoiseAA( vec2( along * 0.04, uw * 6.5 ), pw * 6.5 );
	t = clamp( t * ( 0.7 + 0.5 * tread ), 0.0, 1.0 );
	// Far off, the share of the lane the tracks take.
	float fade = clamp( pw / tw - 0.5, 0.0, 1.0 );
	t = mix( t, tw * 1.3, fade );
	// Between a lane's tracks a low hump of slush; along the lane lines a higher ridge.
	float hump = 1.0 - smoothstep( 0.15, 0.55, abs( uw ) );
	float cover = mix( mix( 0.72, 0.32, busy ), mix( 0.95, 0.56, busy ), max( ridge, hump * 0.35 ) );
	cover *= 0.8 + 0.4 * broad;
	cover = mix( cover, mix( 0.36, 0.02, busy ), t );
	float slush = mix( mix( 0.4, 0.8, busy ), mix( 0.25, 0.6, busy ), ridge );
	slush = mix( slush, mix( 0.75, 0.95, busy ), t ) * ( 0.85 + 0.3 * tread );
	// Heaped white against the kerb, grayer on the road side where the spray hits it.
	float heap = 1.0 - smoothstep( 0.35 + 0.45 * broad, 1.05 + 0.5 * broad, kerb + ( fine - 0.5 ) * 0.4 );
	cover = max( cover, heap );
	slush = mix( slush, 0.25 * ( 1.0 - heap ), heap );
	return vec3( cover, clamp( slush, 0.0, 1.0 ), mix( 0.45, 0.25, ridge ) * ( 0.6 + 0.6 * busy ) * ( 1.0 - heap ) );
}
// A road. e: meters from its kerb; laneW and lanes from there to the middle (two-way, either kerb) or
// the far kerb (one-way); kerb: meters to the nearer kerb; twoWay 1 or 0.
vec3 snowRoad( float e, float laneW, float lanes, float kerb, float twoWay, float along, vec2 p, float busy, float pw, float fine, float broad ) {
	float k = clamp( floor( e / laneW ), 0.0, lanes - 1.0 );
	float c = ( k + 0.5 ) * laneW;
	// A quiet street with a lane each way: where nothing comes the other way the cars keep to the
	// middle, so it has one set of tracks down it in places, two in others, merging between.
	float mid = twoWay * ( 1.0 - busy ) * step( lanes, 1.5 ) * smoothstep( 0.3, 0.7, snowNoise( p * 0.012 + 5.0 ) );
	c = mix( c, laneW, mid );
	// To the nearest lane line (or the middle, or the kerb).
	float line = min( e - k * laneW, ( k + 1.0 ) * laneW - e );
	float ridge = ( 1.0 - smoothstep( 0.15, 0.75, line + ( fine - 0.5 ) * 0.35 ) ) * ( 1.0 - mid );
	ridge = mix( ridge, 0.3, clamp( pw * 2.0 - 0.5, 0.0, 1.0 ) );
	return snowLane( e - c, ridge, kerb, along, p, busy, pw, fine, broad );
}
// Where wheels turn every way (the junction boxes, the stop lines): churned gray-brown slush, in arcs.
vec3 snowChurn( vec2 p, float busy, float fine, float broad ) {
	float a = snowNoise( vec2( p.x * 0.9 + p.y * 0.35, p.y * 0.12 - p.x * 0.05 ) );
	float b = snowNoise( vec2( p.y * 0.9 - p.x * 0.35, p.x * 0.12 + 4.0 ) );
	float churn = smoothstep( 0.35, 0.75, max( a, b ) * 0.7 + fine * 0.3 );
	float cover = mix( mix( 0.55, 0.3, busy ), mix( 0.85, 0.6, busy ), churn ) * ( 0.75 + 0.5 * broad );
	return vec3( cover, mix( 0.9, 0.6, churn ), 0.7 );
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
		// Asphalt (snowRoad below): the roads by their lanes, from the kerb; the zebras across their road;
		// the lane arrows down their lane's middle; the junction boxes and stop lines churned.
		float half_ = max( vSurface.w, 1.0 );
		float busy = smoothstep( 3.4, 6.2, half_ * ( gOneway ? 1.2 : 1.0 ) );
		vec3 road;
		if ( gKind < 8.5 ) {
			// Two-way: lanes from either kerb to the middle. One-way: from the left kerb across.
			float lanes = max( 1.0, floor( ( gOneway ? 2.0 : 1.0 ) * half_ / ${LANE_WIDTH.toFixed(2)} + 0.25 ) );
			float w = gOneway ? 2.0 * half_ : half_;
			float e = gOneway ? gRoad.y + half_ : half_ - abs( gRoad.y );
			road = snowRoad( e, w / lanes, lanes, gOneway ? min( e, w - e ) : e, gOneway ? 0.0 : 1.0, gRoad.x, snowP.xz, busy, max( grw.y, 1e-4 ), snowFine, snowBroad );
		} else if ( gKind > ${(JUNCTION_KIND.box + 1.5).toFixed(1)} && gKind < ${(JUNCTION_KIND.zebraNarrow + 0.5).toFixed(1)} ) {
			// A zebra: across its road (u from the middle, w its half width), the tracks running on over it, churned.
			float hw = max( vSurface.w, 1.0 );
			float lanes = max( 1.0, floor( hw / ${LANE_WIDTH.toFixed(2)} + 0.25 ) );
			float e = hw - abs( vSurface.y );
			road = snowRoad( e, hw / lanes, lanes, e, 1.0, vSurface.z, snowP.xz, smoothstep( 3.4, 6.2, hw ), snowPx * 0.6, snowFine, snowBroad );
			road = mix( road, snowChurn( snowP.xz, 0.5, snowFine, snowBroad ), 0.45 );
		} else if ( gKind > ${(JUNCTION_KIND.arrow - 0.5).toFixed(1)} && gKind < ${(JUNCTION_KIND.tactile - 0.5).toFixed(1)} ) {
			// A lane arrow: 2 m wide round its lane's middle (u), so the lane's tracks run on through it.
			road = snowLane( vSurface.y, 0.0, 9.0, 0.0, snowP.xz, 0.6, snowPx * 0.6, snowFine, snowBroad );
		} else {
			// The junction boxes and stop lines: churned to gray-brown slush by wheels turning every way.
			road = snowChurn( snowP.xz, 0.5, snowFine, snowBroad );
		}
		cover = road.x;
		slush = road.y;
		brown = road.z;
		soft = 1.0;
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
		// It lies on what faces up, thins on slopes, and slides off steep ones and walls; rough stone
		// holds it on steeper slopes than smooth metal, glaze or paint (the Old City's domes stay white
		// most of the way down, as in photos of the Shirvanshahs' Palace in snow).
		float cling = smoothstep( 0.62, 0.9, roughnessFactor ) * 0.18;
		float cover = smoothstep( 0.45 - cling, 0.8 - cling * 1.5, snowN.y + ( snowBroad - 0.5 ) * 0.3 );
		// Water and polished glass (the smoothest surfaces) stay clear.
		float clear = smoothstep( 0.07, 0.13, roughnessFactor );
		#ifdef SNOW_VEHICLE
		{
			// The traffic (world/trafficMaterial.ts), after photos of Baku's streets in a snowfall: a car
			// being driven keeps the snow on its roof and boot lid but has its windscreen wiped clear, the
			// rear window half cleared by its heater, and a bonnet melted bare in patches by the engine;
			// one that has stood a long while is snowed over, glass and all. The drifts follow the car,
			// not the street it drives through.
			float state = floor( vVmSnow.x * 31.0 + 0.5 );
			float driven = floor( state / 4.0 ) / 7.0;
			float keep = 0.55 + 0.15 * mod( state, 4.0 );
			vec3 local = vVmSnow.yzw; // meters across, up and along (nose toward -z)
			snowBroad = snowNoise( local.xz * 1.3 + state * 1.7 );
			drift = snowBroad * 0.6 + snowNoise( local.xz * 4.1 + 3.0 ) * 0.4;
			snowGrain = 0.5;
			bool glass = vVmSurf.x < 0.08 && vVmSurf.y < 0.5;
			if ( glass ) {
				keep *= 1.0 - driven * ( local.z < 0.0 ? 1.0 : 0.6 );
				clear = 1.0;
			} else if ( local.z < -0.45 && local.y < 1.25 ) {
				keep *= 1.0 - driven * smoothstep( 0.25, 0.6, snowBroad + 0.25 - abs( local.x ) * 0.35 );
			}
			cover *= keep;
		}
		#endif
		#ifdef SNOW_BARE
		// A bare tree's twigs (world/treeMaterials.ts) hold little of it; its boughs do.
		cover *= 1.0 - 0.75 * SNOW_BARE;
		#endif
		#ifdef SNOW_SHELTER
		// Under a roof or underground, as the material's own patch says (the Azneft pavilion's floor under its dome).
		cover *= 1.0 - SNOW_SHELTER;
		#endif
		cover *= clear;
		float wet = 0.0;
		float slush = 0.0; // how much of the snow is trodden or driven into gray slush
		float brown = 0.0; // how much that slush is browned by the road's grime
		float soft = 0.0; // 1: the cover is laid as it is (the roads' tracks), 0: as a threshold on the drifts
		if ( snowSurface.y > 0.0 ) {
			float trod = snowTrod( snowP, snowFine ) * snowSurface.y;
			cover *= 1.0 - 0.45 * smoothstep( 0.6, 1.0, trod );
			slush = trod;
			wet = trod;
		}
		if ( ( snowSurface.z > 1.5 && snowSurface.z < 2.5 ) || ( snowSurface.z > 0.5 && snowSurface.z < 1.5 && dot( diffuseColor.rgb, vec3( 0.333 ) ) < 0.11 ) ) {
			// Ground without road data (the avenues): dark is asphalt, wet, with gray slush lying in
			// smears and a little whiter snow in the quiet spots.
			float smear = snowNoise( snowP.xz * vec2( 0.9, 0.45 ) + 11.0 ) * 0.55 + snowFine * 0.45;
			cover *= mix( 0.05, 0.62, smoothstep( 0.3, 0.85, smear * 0.7 + snowBroad * 0.3 ) );
			slush = mix( 0.95, 0.6, snowBroad );
			wet = 1.0;
		}
		#ifdef SNOW_FIELD
		{
			// The DriveAtBaku district's ground (world/snowKerbs.ts): his carriageway by the meters from
			// his kerbs, laid by lanes as on our roads (main avenues all); his pavements trodden as above.
			vec2 kerb = textureLod( snowKerb, ( snowP.xz - snowKerbRect.xy ) * snowKerbRect.zw, 0.0 ).rg;
			float e = kerb.r * ${(SNOW_KERB_RANGE[1] - SNOW_KERB_RANGE[0]).toFixed(1)} + ${SNOW_KERB_RANGE[0].toFixed(1)};
			if ( e > 0.0 ) {
				vec3 road = snowRoad( e, 3.4, 8.0, e, 1.0, ( snowP.x + snowP.z ) * 0.7, snowP.xz, 0.9, snowPx * 0.6, snowFine, snowBroad );
				// The junctions (round a sharp corner of the kerb) and far out in the widest, churned.
				float churned = max( smoothstep( 0.3, 0.7, kerb.g ) * smoothstep( 0.6, 2.0, e ), smoothstep( 13.0, 18.0, e ) );
				if ( churned > 0.0 ) road = mix( road, snowChurn( snowP.xz, 0.7, snowFine, snowBroad ), churned );
				cover = road.x;
				slush = road.y;
				brown = road.z;
				soft = 1.0;
				wet = 1.0;
			}
		}
		#endif
		${GROUND}
		cover *= snowSurface.x;
		// Patchy edges: the cover is a threshold on the drift noise, so thin snow lies in patches
		// (slush with softer edges, as it's spread).
		float edge = mix( 0.12, 0.3, slush );
		snowMask = clamp( ( drift + cover * ( 1.12 + edge ) - 1.12 ) / edge, 0.0, 1.0 );
		if ( soft > 0.0 ) snowMask = mix( snowMask, clamp( ( cover - 0.5 ) * 1.25 + 0.5 + ( drift - 0.5 ) * 0.6, 0.0, 1.0 ), soft );
		snowMask *= snowWinter;
		// Bare ground and stone under thawing snow are wet: darker and glossier.
		float soak = wet * snowWinter * ( 1.0 - snowMask );
		diffuseColor.rgb *= 1.0 - 0.5 * soak;
		roughnessFactor = mix( roughnessFactor, 0.3, soak );
		snowAlbedo *= 0.94 + 0.1 * snowGrain;
		// Slush: gray, wet snow with the ground's color through it, mottled by footprints and tyres.
		slush = clamp( slush * ( 0.8 + 0.4 * snowGrain ), 0.0, 1.0 );
		snowAlbedo = mix( snowAlbedo, mix( snowAlbedo * 0.36, diffuseColor.rgb * 0.55, 0.3 ) * mix( vec3( 1.0 ), vec3( 1.08, 0.97, 0.84 ), brown ), slush * 0.9 );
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
  const field = o.road === 'field' && !QUALITY.low;
  const surface = { value: new Vector3(o.amount, o.trodden, field ? 3 : o.road === 'all' || o.road === 'field' ? 2 : o.road === 'albedo' ? 1 : 0) };
  patchMaterial(material, QUALITY.low ? 'snow-lean' : field ? 'snow-field' : 'snow', (shader) => {
    shader.uniforms.snowWinter = seasonUniforms.winter;
    shader.uniforms.snowSurface = surface;
    if (field) Object.assign(shader.uniforms, snowKerbUniforms);
    let fs = shader.fragmentShader;
    const emissive = '#include <emissivemap_fragment>';
    if (!fs.includes(emissive)) throw new Error(`Shader chunk ${emissive} not found`);
    // The roads' snow only where there are roads (the ground's shader defines SNOW_GROUND).
    const defines = (QUALITY.low ? '#define SNOW_LEAN\n' : '') + (field ? '#define SNOW_FIELD\nuniform sampler2D snowKerb;\nuniform vec4 snowKerbRect;\n' : '');
    const roads = field || fs.includes('#define SNOW_GROUND') ? ROAD : '';
    fs = fs.replace('#include <common>', `#include <common>\n${defines}${HEADER}${roads}`).replace(emissive, `${LAY}\n${emissive}`);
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
