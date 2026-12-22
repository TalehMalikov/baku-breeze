import type { MeshStandardMaterial } from 'three';
import { cityLightUniforms, patchMaterial } from '../render/patches';
import { QUALITY } from '../render/quality';
import { seasonUniforms } from '../render/season';

/** Noise octaves in the chop: the light quality setting drops the two finest ripples. */
const OCTAVES = QUALITY.low ? 6 : 8;

/** Shared clock for the sea's waves (seconds). */
export const seaUniforms = { seaTime: { value: 0 } };

/**
 * Water for the flat sea. Only the normal is perturbed. The chop is noise
 * rather than a sum of sine waves (sines interfere into a regular, too-perfect
 * pattern): several octaves of smooth noise, stretched along the wind so the
 * ripples run across it, each octave rotated and drifting with the wind at its
 * own speed and angle (crossing seas), with a second copy drifting another way
 * so the surface keeps changing instead of sliding. The sampling point is
 * warped at two scales so nothing lines up. Slow wind patches make some areas
 * rougher and some glassy, which is what keeps real water from looking uniform
 * from afar, and the highest crests in strong wind break into whitecaps.
 * Octaves too small to see on screen turn into roughness instead, which
 * spreads the sun into a soft glitter path far away.
 *
 * The water itself is dark: its color comes mostly from reflecting the sky
 * (strong at grazing angles, by Fresnel), with a deep blue-green body below.
 */
export function addSeaWaves(material: MeshStandardMaterial): void {
  patchMaterial(material, `sea-waves-5-${OCTAVES}`, (shader) => {
    shader.uniforms.seaTime = seaUniforms.seaTime;
    shader.uniforms.seaNight = cityLightUniforms.cityLights;
    shader.uniforms.seaWinter = seasonUniforms.winter;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vSeaPos;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvSeaPos = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;');
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        /* glsl */ `#include <common>
#define SEA_OCTAVES ${OCTAVES}
uniform float seaTime;
uniform float seaNight; // the city lights' level: 0 by day, 0.7 at night
uniform float seaWinter; // winter's blend (render/season.ts)
varying vec3 vSeaPos;
float seaHeight;
float seaHidden; // how much wave slope was too small to draw, for roughness
float seaCalm; // 0 in rough patches, 1 in glassy ones
float seaFoam; // whitecaps
float seaHash( vec2 p ) {
	vec3 p3 = fract( vec3( p.xyx ) * 0.1031 );
	p3 += dot( p3, p3.yzx + 33.33 );
	return fract( ( p3.x + p3.y ) * p3.z );
}
// Smooth value noise and its gradient (quintic fade, so slopes are continuous).
vec3 seaNoised( vec2 x ) {
	vec2 i = floor( x );
	vec2 f = fract( x );
	vec2 u = f * f * f * ( f * ( f * 6.0 - 15.0 ) + 10.0 );
	vec2 du = 30.0 * f * f * ( f * ( f - 2.0 ) + 1.0 );
	float a = seaHash( i );
	float b = seaHash( i + vec2( 1.0, 0.0 ) );
	float c = seaHash( i + vec2( 0.0, 1.0 ) );
	float d = seaHash( i + vec2( 1.0, 1.0 ) );
	float k1 = b - a;
	float k2 = c - a;
	float k4 = a - b - c + d;
	return vec3( a + k1 * u.x + k2 * u.y + k4 * u.x * u.y - 0.5, du * vec2( k1 + k4 * u.y, k2 + k4 * u.x ) );
}
vec2 seaGradient( vec2 p ) {
	float fw = max( length( dFdx( p ) ), length( dFdy( p ) ) ); // meters per pixel
	seaHeight = 0.0;
	seaHidden = 0.0;
	seaFoam = 0.0;
	// The wind blows from the north-northwest (the Khazri), toward +z.
	vec2 wind = normalize( vec2( 0.3, 1.0 ) );
	// Wind patches: slowly drifting areas of rougher and calmer water.
	vec2 pq = p * 0.0022 + wind * seaTime * 0.004;
	float patchA = seaNoised( pq ).x + 0.5;
	float patchB = seaNoised( pq * 3.1 + 17.3 ).x + 0.5;
	float gust = ( 0.3 + 1.3 * smoothstep( 0.05, 0.95, patchA * 0.65 + patchB * 0.35 ) ) * ( 1.0 + 0.4 * seaWinter );
	seaCalm = 1.0 - smoothstep( 0.35, 1.3, gust );
	// Warp the sampling point at two scales, so no octave keeps a straight grain.
	vec2 w1 = vec2( seaNoised( p / 420.0 + 3.7 ).x, seaNoised( p / 420.0 + 9.1 ).x );
	vec2 w2 = vec2( seaNoised( p / 63.0 + seaTime * 0.015 ).x, seaNoised( p / 63.0 + 5.3 - seaTime * 0.012 ).x );
	vec2 q = p + w1 * 60.0 + w2 * 11.0;
	vec2 g = vec2( 0.0 );
	float wl = 23.0; // wavelength of the first octave, meters
	float steep = 0.1; // slope per unit of noise gradient
	float ang = 0.0;
	float crest = 0.0;
	for ( int o = 0; o < 8; o++ ) {
		float fade = 1.0 - smoothstep( 0.12, 0.45, fw / wl );
		// Ripples smaller than a pixel only roughen the surface: skip their noise. Every
		// finer octave is smaller still. The light quality setting also drops the two finest.
		if ( fade <= 0.0 || o >= SEA_OCTAVES ) {
			seaHidden += steep * ( o < 2 ? 1.0 : gust * 0.75 );
			wl *= 0.58;
			steep *= 0.93;
			continue;
		}
		// Each octave runs off the wind at its own angle (crossing seas), and is
		// stretched across its direction so the ripples have long crests.
		float c = cos( ang );
		float sn = sin( ang );
		vec2 along = vec2( wind.x * c - wind.y * sn, wind.x * sn + wind.y * c );
		vec2 side = vec2( - along.y, along.x );
		float stretch = 1.8 + 0.6 * sin( float( o ) * 2.3 );
		float speed = sqrt( 9.81 * wl / 6.2831853 ); // deep-water phase speed
		vec2 x = vec2( dot( q, along ) / wl - seaTime * speed / wl, dot( q, side ) / ( wl * stretch ) + float( o ) * 7.1 );
		vec2 y = vec2( dot( q, along ) / ( wl * 1.3 ) - seaTime * speed * 0.6 / wl + 31.7, dot( q, side ) / ( wl * 1.6 ) + seaTime * 0.07 + 11.1 );
		vec3 na = seaNoised( x );
		vec3 nb = seaNoised( y );
		// Back to world slopes: d/dp of noise( x(p) ).
		vec2 ga = ( along * na.y + side * ( na.z / stretch ) ) / wl;
		vec2 gb = ( along * ( nb.y / 1.3 ) + side * ( nb.z / 1.6 ) ) / wl;
		// The local gust also varies per octave, so patches differ in texture, not just strength.
		float local = gust * ( 0.75 + 0.5 * seaNoised( p / ( wl * 9.0 ) + float( o ) * 3.3 ).x * 2.0 );
		float amp = steep * wl * ( o < 2 ? 0.55 + 0.45 * local : local );
		g += ( ga + gb ) * 0.65 * amp * fade;
		float h = ( na.x + nb.x ) * 0.65;
		seaHeight += h * amp * fade;
		if ( o >= 1 && o <= 3 ) crest += h;
		seaHidden += steep * ( o < 2 ? 1.0 : local ) * ( 1.0 - fade );
		wl *= 0.58;
		steep *= 0.93;
		ang += 1.7 + 0.9 * float( o );
	}
	// Whitecaps on the highest crests where the wind is strong, broken into
	// streaks along the wind (the sampling grid is turned so no axis shows).
	vec2 side = vec2( - wind.y, wind.x );
	vec2 fp = vec2( dot( q, side ) * 0.83 + dot( q, wind ) * 0.21, dot( q, wind ) * 0.29 - dot( q, side ) * 0.17 );
	float fleck = seaNoised( fp + seaTime * vec2( 0.05, 0.35 ) ).x + 0.5 * seaNoised( fp * 2.7 + 13.1 ).x + 0.5;
	seaFoam = smoothstep( 0.52, 0.72, crest ) * smoothstep( 1.15, 1.55, gust ) * smoothstep( 0.55, 0.95, fleck );
	seaFoam *= 1.0 - smoothstep( 0.4, 1.6, fw ); // too small to resolve far away
	return g;
}`,
      )
      .replace(
        '#include <color_fragment>',
        /* glsl */ `#include <color_fragment>
vec2 seaGrad = seaGradient( vSeaPos.xz );
// Crests a little lighter and greener (light through thin water), troughs deeper.
diffuseColor.rgb *= mix( vec3( 0.85, 0.92, 0.95 ), vec3( 1.12, 1.18, 1.1 ), smoothstep( -0.4, 0.4, seaHeight ) );
// The slate-blue body is daylight scattered back out of the turbid water. After dark the moon and
// the night sky (lifted by the eyes' adaptation, like everything else) would light it to a bright
// blue; night photos of the bay show it near black, a mirror for the lights around it.
diffuseColor.rgb *= 1.0 - 0.8 * seaNight;
// In winter the Caspian is dark and cold, a gray green under the overcast, and rougher on the khazri.
diffuseColor.rgb *= mix( vec3( 1.0 ), vec3( 0.64, 0.41, 0.25 ), seaWinter );
diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.74, 0.79, 0.81 ), seaFoam * 0.6 );`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        /* glsl */ `#include <roughnessmap_fragment>
roughnessFactor = clamp( roughnessFactor + seaHidden * 0.9 * ( 1.0 - 0.4 * seaCalm ), 0.0, 0.34 );
roughnessFactor = mix( roughnessFactor, 0.7, seaFoam );`,
      )
      .replace(
        '#include <normal_fragment_maps>',
        /* glsl */ `#include <normal_fragment_maps>
normal = normalize( ( viewMatrix * vec4( normalize( vec3( - seaGrad.x, 1.0, - seaGrad.y ) ), 0.0 ) ).xyz );`,
      );
  });
}

export function updateSea(seconds: number): void {
  seaUniforms.seaTime.value = seconds;
}
