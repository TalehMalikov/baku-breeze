import type { MeshStandardMaterial } from 'three';
import { patchMaterial } from '../render/patches';

/** Shared clock for the sea's waves (seconds). */
export const seaUniforms = { seaTime: { value: 0 } };

/**
 * Animated waves for the flat sea: a sum of directional swells and chop,
 * moving at deep-water speeds, perturbs the normal so the sky and sun
 * reflections break up. Each wave fades out once it is smaller than a pixel,
 * so the far sea stays calm instead of shimmering. Troughs are a touch
 * darker and greener than crests.
 */
export function addSeaWaves(material: MeshStandardMaterial): void {
  patchMaterial(material, 'sea-waves', (shader) => {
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
// Gradient of one wave a * sin(k (d . p) - w t), w from the deep-water dispersion relation.
vec2 seaWave( vec2 p, float angle, float wavelength, float amp, float fw ) {
	vec2 d = vec2( cos( angle ), sin( angle ) );
	float k = 6.2831853 / wavelength;
	float fade = 1.0 - smoothstep( 0.15, 0.5, fw / wavelength );
	float ph = k * dot( d, p ) - sqrt( 9.81 * k ) * seaTime;
	seaHeight += amp * fade * sin( ph );
	return d * ( k * amp * fade * cos( ph ) );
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
vec2 seaGradient( vec2 p, float fw ) {
	seaHeight = 0.0;
	vec2 g = vec2( 0.0 );
	// A slow warp of the sample point breaks the waves' crests up into
	// irregular patches instead of endless parallel stripes.
	vec2 q = p * 0.013;
	p += 26.0 * vec2( seaNoise( q ), seaNoise( q + 17.3 ) ) + 9.0 * vec2( seaNoise( q * 3.1 + 5.1 ), seaNoise( q * 3.1 + 41.7 ) );
	// Swell from the north-northwest (the Khazri), then shorter chop from around it.
	g += seaWave( p, 1.35, 23.0, 0.16, fw );
	g += seaWave( p, 0.85, 15.0, 0.1, fw );
	g += seaWave( p, 2.05, 10.5, 0.075, fw );
	g += seaWave( p, 0.4, 7.3, 0.055, fw );
	g += seaWave( p, 2.6, 5.1, 0.04, fw );
	g += seaWave( p, 1.55, 3.7, 0.03, fw );
	g += seaWave( p, -0.2, 2.6, 0.02, fw );
	g += seaWave( p, 3.1, 1.8, 0.014, fw );
	g += seaWave( p, 1.15, 1.2, 0.009, fw );
	g += seaWave( p, 2.3, 0.8, 0.006, fw );
	return g;
}`,
      )
      .replace(
        '#include <color_fragment>',
        /* glsl */ `#include <color_fragment>
float seaFw = length( fwidth( vSeaPos.xz ) );
vec2 seaGrad = seaGradient( vSeaPos.xz, seaFw );
diffuseColor.rgb *= mix( vec3( 0.82, 0.92, 0.9 ), vec3( 1.08, 1.04, 1.0 ), smoothstep( -0.22, 0.22, seaHeight ) );`,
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
