import type { MeshStandardMaterial } from 'three';
import { patchMaterial } from '../render/patches';

/** Shared clock for the sea's waves (seconds). */
export const seaUniforms = { seaTime: { value: 0 } };

/**
 * Water for the flat sea. The surface is a sum of directional waves (a long
 * swell from the Khazri's north and shorter chop around it) moving at
 * deep-water speeds; only the normal is perturbed. Each wave fades out by its
 * own on-screen size measured along its direction, so nothing smears into
 * streaks at grazing angles, and the waves too small to see turn into extra
 * roughness instead, which spreads the sun into a soft glitter path far away.
 *
 * The water itself is dark: its color comes mostly from reflecting the sky
 * (strong at grazing angles, by Fresnel), with a deep blue-green body below.
 */
export function addSeaWaves(material: MeshStandardMaterial): void {
  patchMaterial(material, 'sea-waves-2', (shader) => {
    shader.uniforms.seaTime = seaUniforms.seaTime;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vSeaPos;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvSeaPos = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;');
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        /* glsl */ `#include <common>
uniform float seaTime;
varying vec3 vSeaPos;
float seaHeight;
float seaHidden; // how much wave slope was too small to draw, for roughness
// One wave a * sin( k ( d . p ) - w t ); returns its slope. Fades once its
// wavelength covers less than a few pixels along its own direction.
vec2 seaWave( vec2 p, vec2 dx, vec2 dy, float angle, float wavelength, float steep ) {
	vec2 d = vec2( cos( angle ), sin( angle ) );
	float k = 6.2831853 / wavelength;
	float px = max( abs( dot( dx, d ) ), abs( dot( dy, d ) ) ) / wavelength;
	float fade = 1.0 - smoothstep( 0.08, 0.3, px );
	float amp = steep / k;
	float ph = k * dot( d, p ) - sqrt( 9.81 * k ) * seaTime;
	seaHeight += amp * fade * sin( ph );
	seaHidden += steep * ( 1.0 - fade );
	return d * ( steep * fade * cos( ph ) );
}
float seaNoise( vec2 x ) {
	vec2 i = floor( x );
	vec2 f = fract( x );
	f = f * f * ( 3.0 - 2.0 * f );
	vec2 h = vec2( 127.1, 311.7 );
	float a = fract( sin( dot( i, h ) ) * 43758.5453 );
	float b = fract( sin( dot( i + vec2( 1.0, 0.0 ), h ) ) * 43758.5453 );
	float c = fract( sin( dot( i + vec2( 0.0, 1.0 ), h ) ) * 43758.5453 );
	float d = fract( sin( dot( i + vec2( 1.0, 1.0 ), h ) ) * 43758.5453 );
	return mix( mix( a, b, f.x ), mix( c, d, f.x ), f.y );
}
vec2 seaGradient( vec2 p ) {
	vec2 dx = dFdx( p );
	vec2 dy = dFdy( p );
	seaHeight = 0.0;
	seaHidden = 0.0;
	// A gentle warp bends the crests so they never line up into stripes.
	p += 2.5 * vec2( sin( p.y * 0.031 + p.x * 0.012 ), sin( p.x * 0.027 - p.y * 0.017 ) );
	// Gusts: two slowly drifting fields scale alternate waves, so the chop
	// comes in patches instead of one even pattern from above. The long waves
	// stay low: the bay is sheltered, and steep long waves bend the sky's
	// reflection into big blotches close up.
	vec2 q = p * 0.012 + vec2( seaTime * 0.01, seaTime * 0.006 );
	float ga = 0.5 + 0.9 * seaNoise( q );
	float gb = 0.5 + 0.9 * seaNoise( q * 1.7 + 13.1 );
	vec2 g = vec2( 0.0 );
	// Angles in x/z (z is south): the swell travels south-southeast.
	g += seaWave( p, dx, dy, 1.45, 31.0, 0.022 );
	g += seaWave( p, dx, dy, 1.12, 19.3, 0.026 ) * ga;
	g += seaWave( p, dx, dy, 1.9, 13.1, 0.032 ) * gb;
	g += seaWave( p, dx, dy, 0.7, 8.7, 0.04 ) * ga;
	g += seaWave( p, dx, dy, 2.35, 6.1, 0.06 ) * gb;
	g += seaWave( p, dx, dy, 1.3, 4.3, 0.06 ) * ga;
	g += seaWave( p, dx, dy, 0.25, 3.1, 0.055 ) * gb;
	g += seaWave( p, dx, dy, 2.8, 2.2, 0.05 ) * ga;
	g += seaWave( p, dx, dy, 1.65, 1.55, 0.045 ) * gb;
	g += seaWave( p, dx, dy, -0.3, 1.1, 0.04 ) * ga;
	g += seaWave( p, dx, dy, 3.3, 0.78, 0.035 ) * gb;
	g += seaWave( p, dx, dy, 0.95, 0.55, 0.03 );
	return g;
}`,
      )
      .replace(
        '#include <color_fragment>',
        /* glsl */ `#include <color_fragment>
vec2 seaGrad = seaGradient( vSeaPos.xz );
// Crests a little lighter and greener (light through thin water), troughs deeper.
diffuseColor.rgb *= mix( vec3( 0.85, 0.92, 0.95 ), vec3( 1.12, 1.18, 1.1 ), smoothstep( -0.3, 0.3, seaHeight ) );`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        /* glsl */ `#include <roughnessmap_fragment>
roughnessFactor = clamp( roughnessFactor + seaHidden * 0.55, 0.0, 0.32 );`,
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
