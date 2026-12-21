import { MeshDepthMaterial, MeshStandardMaterial, Vector2 } from 'three';
import { addSkyReflection, cityLightUniforms, patchMaterial } from '../../render/patches';

/**
 * One material for the whole Baku Eye: what a surface is comes from the `tag`
 * attribute [kind, a, b, radius], how it moves from `spin` [mode, pivot x,
 * pivot y]. The wheel turns in the vertex shader, so nothing is updated on the
 * CPU but two numbers a frame: mode 1 turns about the axle, mode 2 (the
 * cabins) only moves with its pivot on the rim, so the cabins stay level.
 *
 * After dark LED strips light the spokes, the rim and the hub's discs, as in
 * night photos on Wikimedia Commons: a show that cycles through magenta and
 * white, teal, a pink chase with a lit arc running round the rim, and
 * lavender. Thin members widen with distance to stay about a pixel across, so
 * the wheel reads from across the bay instead of breaking up into dots.
 */
export const EK = {
  /** White painted steel (a: 0 turning, 1 standing, 2 the canopy's edges with their warm LED lines). */
  paint: 0,
  /** A spoke's LED strip (a: meters from the axle; b: spoke number, +30 for the short ones, +60 on the back). */
  ledSpoke: 1,
  /** The rim's LED strip (a: 0..1 round the rim; b: 0 front, 1 back). */
  ledRim: 2,
  /** A hub disc's face: a perforated white panel by day, rings of LEDs after dark. */
  disc: 3,
  /** A cabin's glossy white shell. */
  cabin: 4,
  /** A cabin's tinted windows (a: meters round the cabin; b: 0..1 up the window band). */
  window: 5,
  /** Dark gray: rubber, seals, machinery. */
  dark: 6,
  /** The canopy's white membrane (a: 1 on its underside). */
  membrane: 7,
  /** Pale granite paving (object x/z in meters). */
  paving: 8,
  /** The ticket office's and booth's glass, lit warm inside after dark. */
  shopGlass: 9,
  /** Galvanized gray steel. */
  steel: 10,
  /** Concrete. */
  concrete: 11,
  /** The station's stair treads and deck: gray anti-slip plates (a: 1 on a step's riser). */
  deck: 12,
  /** A tulip lamp's shade (a: 0 red, 1 yellow, 2 green; b: 1 on its lens), lit after dark. */
  tulip: 13,
} as const;

/** Spin modes. */
export const SPIN = { still: 0, wheel: 1, cabin: 2 } as const;

/** Set every frame: the wheel's turn (cos, sin), the LED show's clock, meters per pixel per meter away. */
export const eyeUniforms = {
  eyeRot: { value: new Vector2(1, 0) },
  /** The axle's height above the mesh's origin (the ground at the wheel's foot). */
  eyeHub: { value: 32 },
  eyeTime: { value: 0 },
  eyePx: { value: 0.0013 },
};

const TURN = /* glsl */ `
attribute vec4 tag;
attribute vec3 spin;
uniform vec2 eyeRot;
uniform float eyeHub;
vec2 eyeSpin2( vec2 v ) {
	return vec2( v.x * eyeRot.x - v.y * eyeRot.y, v.x * eyeRot.y + v.y * eyeRot.x );
}
// Turns a point with the wheel (mode 1) or moves a cabin with its pivot (mode 2).
vec3 eyeMove( vec3 p ) {
	if ( spin.x > 1.5 ) {
		p.xy += eyeSpin2( spin.yz ) - spin.yz;
	} else if ( spin.x > 0.5 ) {
		p.xy = vec2( 0.0, eyeHub ) + eyeSpin2( p.xy - vec2( 0.0, eyeHub ) );
	}
	return p;
}`;

let shared: MeshStandardMaterial | null = null;

export function bakuEyeMaterial(): MeshStandardMaterial {
  if (shared) return shared;
  const material = new MeshStandardMaterial({ color: 0xffffff, roughness: 0.5, metalness: 0 });
  patchMaterial(material, 'baku-eye', (shader) => {
    Object.assign(shader.uniforms, eyeUniforms);
    shader.uniforms.cityLights = cityLightUniforms.cityLights;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${TURN}\nuniform float eyePx;\nvarying vec4 vEyeTag;\nvarying vec3 vEyeRest;\nvarying float vEyeWide;`)
      .replace('#include <beginnormal_vertex>', '#include <beginnormal_vertex>\nif ( spin.x > 0.5 && spin.x < 1.5 ) objectNormal.xy = eyeSpin2( objectNormal.xy );')
      .replace('#include <begin_vertex>', `#include <begin_vertex>\n${WIDEN}`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${GLSL}`)
      .replace('#include <color_fragment>', `#include <color_fragment>\n${COLOR}`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n\troughnessFactor = eyeRough;')
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\n\tmetalnessFactor = eyeMetal;')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n\ttotalEmissiveRadiance += eyeEmit * cityLights;');
  });
  addSkyReflection(material, 0.75);
  material.userData.eyeUniforms = eyeUniforms;
  shared = material;
  return material;
}

/** Its shadow turns with it. */
export function bakuEyeDepthMaterial(): MeshDepthMaterial {
  const m = new MeshDepthMaterial();
  patchMaterial(m, 'baku-eye-depth', (shader) => {
    Object.assign(shader.uniforms, eyeUniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${TURN}`)
      .replace('#include <begin_vertex>', '#include <begin_vertex>\ntransformed = eyeMove( transformed );');
  });
  return m;
}

/**
 * Moves the vertex, then widens thin members (tag.w: their radius) so they stay
 * about a pixel across however far away: the LED strips a little more, the
 * rim's chords and the spokes a little less (on paint, tag.z is the least
 * radius in pixels).
 */
const WIDEN = /* glsl */ `
vEyeTag = tag;
vEyeRest = transformed;
transformed = eyeMove( transformed );
vEyeWide = 1.0;
if ( tag.w > 0.0 ) {
	float eyeD = distance( ( modelMatrix * vec4( transformed, 1.0 ) ).xyz, cameraPosition );
	float eyeMin = ( tag.x > 0.5 && tag.x < 2.5 ) ? 0.75 : ( tag.z > 0.0 ? tag.z : 0.32 );
	float eyeR = max( tag.w, eyeD * eyePx * eyeMin );
	transformed += objectNormal * ( eyeR - tag.w );
	vEyeWide = eyeR / tag.w;
}`;

const GLSL = /* glsl */ `
uniform float eyeTime;
uniform float eyeHub;
uniform float cityLights;
varying vec4 vEyeTag;
varying vec3 vEyeRest;
varying float vEyeWide;
float eyeHash( vec2 p ) {
	vec3 q = fract( vec3( p.xyx ) * vec3( 0.1031, 0.1030, 0.0973 ) );
	q += dot( q, q.yzx + 33.33 );
	return fract( ( q.x + q.y ) * q.z );
}
// 1 on lines of half-width w at every whole x, antialiased over fw.
float eyeLine( float x, float w, float fw ) {
	return 1.0 - smoothstep( w, w + fw, abs( fract( x + 0.5 ) - 0.5 ) );
}
// The LED dots along a strip: x counts LEDs, fw how many to a pixel; fades to their average when they get smaller than a pixel.
float eyeDots( float x, float fw ) {
	float d = 1.0 - smoothstep( 0.18, 0.42, abs( fract( x ) - 0.5 ) );
	return mix( 0.25 + 0.75 * d, 0.62, smoothstep( 0.35, 0.9, fw ) );
}
const vec3 EYE_MAGENTA = vec3( 1.0, 0.06, 0.62 );
const vec3 EYE_WHITE = vec3( 1.0, 0.93, 0.96 );
const vec3 EYE_TEAL = vec3( 0.05, 0.85, 0.72 );
const vec3 EYE_PINK = vec3( 1.0, 0.42, 0.7 );
const vec3 EYE_VIOLET = vec3( 0.55, 0.16, 1.0 );
const vec3 EYE_LAVENDER = vec3( 0.82, 0.72, 1.0 );
// How much of each of the show's four scenes is on: 24 s each, cross-fading over 3 s.
float eyeScene( float t, float a ) {
	float x = mod( t - a, 96.0 );
	return smoothstep( 0.0, 3.0, x ) * ( 1.0 - smoothstep( 24.0, 27.0, x ) );
}
vec4 eyeScenes() {
	float t = mod( eyeTime, 96.0 );
	return vec4( eyeScene( t, 0.0 ), eyeScene( t, 24.0 ), eyeScene( t, 48.0 ), eyeScene( t, 72.0 ) );
}
// A spoke's light: r meters from the axle, k its number round the wheel, shortSpoke 1 for the short ones.
vec3 eyeSpokeLed( float r, float fr, float k, float shortSpoke, vec4 sc ) {
	float n = r / 0.14;
	float id = floor( n );
	float dots = eyeDots( n, fr / 0.14 );
	float tip = smoothstep( 15.0, 25.0, r );
	// Magenta and white pixels, a slow pulse running out along the spokes.
	vec3 a = mix( EYE_MAGENTA, EYE_WHITE, step( 0.62, eyeHash( vec2( id, k ) ) ) ) * ( 0.7 + 0.3 * sin( r * 0.5 - eyeTime * 2.2 ) );
	// Teal with white toward the tips.
	vec3 b = mix( EYE_TEAL, EYE_WHITE, tip * 0.8 + 0.2 * step( 0.8, eyeHash( vec2( id, k + 7.0 ) ) ) );
	// A chase: pink and white dashes running outward, every other spoke half a dash behind.
	float dash = step( 0.55, fract( r / 3.2 - eyeTime * 0.9 + 0.5 * mod( k, 2.0 ) ) );
	vec3 c = mix( EYE_PINK, EYE_WHITE, 0.45 + 0.55 * tip ) * dash * 1.2;
	// Violet with lavender tips, the short spokes paler.
	vec3 d = mix( EYE_VIOLET, EYE_LAVENDER, tip * 0.7 + shortSpoke * 0.35 );
	return ( a * sc.x + b * sc.y + c * sc.z + d * sc.w ) * dots;
}
// The rim's light at u (0..1 round it).
vec3 eyeRimLed( float u, float fu, vec4 sc ) {
	float n = u * 1225.0;
	float dots = eyeDots( n, fu * 1225.0 );
	// An arc of light running round the rim in the chase scene.
	float arc = fract( u - eyeTime * 0.045 );
	float lit = smoothstep( 0.0, 0.05, arc ) * ( 1.0 - smoothstep( 0.32, 0.4, arc ) );
	vec3 a = EYE_WHITE;
	vec3 b = mix( EYE_WHITE, EYE_TEAL, 0.25 );
	vec3 c = mix( EYE_PINK, EYE_WHITE, 0.5 ) * lit * 1.2;
	vec3 d = EYE_LAVENDER;
	return ( a * sc.x + b * sc.y + c * sc.z + d * sc.w ) * dots;
}
// The scenes' main color, for the light the strips spill onto the steel.
vec3 eyeTint( vec4 sc ) {
	return EYE_MAGENTA * sc.x + EYE_TEAL * sc.y + EYE_PINK * sc.z * 0.6 + EYE_VIOLET * sc.w;
}`;

const COLOR = /* glsl */ `
	float eyeKind = floor( vEyeTag.x + 0.5 );
	vec3 eyeC = vec3( 0.86, 0.86, 0.85 );
	float eyeRough = 0.42;
	float eyeMetal = 0.12;
	vec3 eyeEmit = vec3( 0.0 );
	vec4 eyeSc = cityLights > 0.0 ? eyeScenes() : vec4( 0.0 );
	// The LEDs are narrow next to the bar that carries them: dimmer as it widens with distance.
	float eyeThin = inversesqrt( max( vEyeWide, 1.0 ) );
	// Derivatives taken here, outside any branch: how fast tag.y and the surface change across a pixel.
	float eyeFwY = fwidth( vEyeTag.y ) + 1e-5;
	float eyeFwP = length( fwidth( vEyeRest ) ) + 1e-5;
	if ( eyeKind == 0.0 ) {
		// White paint, a touch dirtier low down; uplit after dark, the turning steel tinted by its LEDs.
		eyeC *= 0.94 + 0.06 * smoothstep( 0.0, 3.0, vEyeRest.y );
		if ( vEyeTag.y > 1.5 ) eyeEmit = vec3( 1.0, 0.84, 0.6 ) * 1.3 * eyeThin;
		else if ( vEyeTag.y > 0.5 ) eyeEmit = eyeC * vec3( 1.0, 0.86, 0.7 ) * ( 0.03 + 0.11 * exp( - vEyeRest.y / 14.0 ) );
		else eyeEmit = eyeC * ( eyeTint( eyeSc ) * 0.05 + 0.012 );
	} else if ( eyeKind == 1.0 ) {
		eyeC = vec3( 0.62, 0.63, 0.64 );
		eyeRough = 0.35;
		eyeMetal = 0.5;
		float k = mod( vEyeTag.z, 30.0 );
		float shortSpoke = step( 29.5, mod( vEyeTag.z, 60.0 ) );
		eyeEmit = eyeSpokeLed( vEyeTag.y, eyeFwY, k, shortSpoke, eyeSc ) * 2.4 * eyeThin;
	} else if ( eyeKind == 2.0 ) {
		// The rim's strip is a dark band round the outside by day.
		eyeC = vec3( 0.2, 0.21, 0.22 );
		eyeRough = 0.4;
		eyeMetal = 0.3;
		eyeEmit = eyeRimLed( vEyeTag.y, eyeFwY, eyeSc ) * 2.6 * eyeThin;
	} else if ( eyeKind == 3.0 ) {
		// The disc's face in the wheel's own frame: a grid of perforated panels; LED rings round the axle after dark.
		vec2 p = vec2( vEyeRest.x, vEyeRest.y - eyeHub );
		float r = length( p );
		float g = max( eyeLine( p.x / 0.5, 0.06, 0.04 ), eyeLine( p.y / 0.5, 0.06, 0.04 ) );
		eyeC = vec3( 0.88, 0.88, 0.87 ) * ( 1.0 - 0.12 * g );
		eyeRough = 0.5;
		float ang = atan( p.y, p.x ) / 6.2831853;
		float rings = eyeLine( r / 0.42, 0.13, 0.06 ) * step( 0.5, r );
		float edge = 1.0 - smoothstep( 0.1, 0.2, abs( r - 2.7 ) );
		float spiral = eyeLine( r / 0.6 - ang - eyeTime * 0.25, 0.12, 0.05 ) * step( 0.4, r ) * step( r, 2.5 );
		vec3 ringCol = EYE_WHITE * eyeSc.x + mix( EYE_WHITE, EYE_TEAL, 0.5 ) * eyeSc.y + EYE_LAVENDER * eyeSc.w;
		eyeEmit = ( ringCol * rings * ( eyeSc.x + eyeSc.y + eyeSc.w ) + EYE_PINK * spiral * eyeSc.z + EYE_WHITE * edge ) * eyeDots( ( ang + 0.5 ) * r * 40.0, eyeFwP * 6.4 ) * 1.8;
	} else if ( eyeKind == 4.0 ) {
		eyeC = vec3( 0.9, 0.9, 0.89 );
		eyeRough = 0.26;
		eyeMetal = 0.0;
	} else if ( eyeKind == 5.0 ) {
		// Tinted glass between white corner posts (a: even round the corners), a dark mullion in the
		// middle of each side (odd) and dark frames top and bottom (b: 0..1 up the band).
		float fw = eyeFwY;
		float post = eyeLine( vEyeTag.y * 0.5, 0.03, fw );
		float mull = eyeLine( vEyeTag.y * 0.5 + 0.5, 0.03, fw );
		float frame = 1.0 - smoothstep( 0.05, 0.09, min( vEyeTag.z, 1.0 - vEyeTag.z ) );
		float dark = max( mull, frame ) * ( 1.0 - post );
		eyeC = mix( mix( vec3( 0.025, 0.03, 0.035 ), vec3( 0.06, 0.065, 0.07 ), dark ), vec3( 0.9, 0.9, 0.89 ), post );
		eyeRough = mix( mix( 0.05, 0.45, dark ), 0.26, post );
		eyeMetal = 0.0;
		eyeEmit = vec3( 1.0, 0.92, 0.82 ) * 0.012 * ( 1.0 - max( post, dark ) );
	} else if ( eyeKind == 6.0 ) {
		eyeC = vec3( 0.07, 0.075, 0.08 );
		eyeRough = 0.5;
		eyeMetal = 0.2;
	} else if ( eyeKind == 7.0 ) {
		// The membrane: matte white fabric, glowing warm from the uplights after dark.
		eyeC = vec3( 0.9, 0.89, 0.86 );
		eyeRough = 0.75;
		eyeMetal = 0.0;
		eyeEmit = eyeC * vec3( 1.0, 0.9, 0.74 ) * ( vEyeTag.y > 0.5 ? 0.5 : 0.1 );
	} else if ( eyeKind == 8.0 ) {
		vec2 q = vEyeRest.xz;
		float j = max( eyeLine( q.x / 0.6, 0.012, 0.01 ), eyeLine( q.y / 0.6, 0.012, 0.01 ) );
		float band = eyeLine( q.x / 6.0, 0.05, 0.01 ) + eyeLine( q.y / 6.0, 0.05, 0.01 );
		eyeC = vec3( 0.72, 0.71, 0.69 ) * ( 0.93 + 0.1 * eyeHash( floor( q / 0.6 ) ) ) * ( 1.0 - 0.18 * j ) * ( 1.0 - 0.25 * min( band, 1.0 ) );
		eyeRough = 0.85;
		eyeMetal = 0.0;
	} else if ( eyeKind == 9.0 ) {
		eyeC = vec3( 0.05, 0.055, 0.06 );
		eyeRough = 0.08;
		eyeMetal = 0.0;
		eyeEmit = vec3( 1.0, 0.85, 0.65 ) * 0.25;
	} else if ( eyeKind == 10.0 ) {
		eyeC = vec3( 0.55, 0.56, 0.57 );
		eyeRough = 0.4;
		eyeMetal = 0.6;
	} else if ( eyeKind == 11.0 ) {
		eyeC = vec3( 0.6, 0.59, 0.56 );
		eyeRough = 0.9;
		eyeMetal = 0.0;
	} else if ( eyeKind == 13.0 ) {
		// Glossy enamel shades, glowing their own color after dark round a bright lens.
		vec3 eyeTulip = vEyeTag.y < 0.5 ? vec3( 0.75, 0.05, 0.04 ) : vEyeTag.y < 1.5 ? vec3( 0.92, 0.62, 0.04 ) : vec3( 0.06, 0.52, 0.12 );
		eyeC = mix( eyeTulip, vec3( 0.9, 0.85, 0.7 ), vEyeTag.z );
		eyeRough = 0.3;
		eyeMetal = 0.0;
		eyeEmit = mix( eyeTulip * 0.55, vec3( 1.0, 0.88, 0.7 ) * 2.2, vEyeTag.z );
	} else {
		eyeC = vec3( 0.42, 0.43, 0.44 );
		eyeRough = 0.7;
		eyeMetal = 0.3;
		if ( vEyeTag.y > 0.5 ) eyeEmit = vec3( 1.0, 0.86, 0.66 ) * 0.25;
	}
	diffuseColor.rgb = eyeC;`;
