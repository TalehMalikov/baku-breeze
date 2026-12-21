import { DoubleSide, MeshStandardMaterial } from 'three';
import { cityLightUniforms, patchMaterial } from '../../render/patches';
import type { V2 } from './meshBuilder';

/** Animation time for the facade's light show, seconds. */
export const crystalUniforms = { crystalTime: { value: 0 } };

/** Meters between the membrane's battens, and between the LED points along them. */
const STRIPE = 1.35;
const LED_STEP = 0.8;

/**
 * The hall's one material. Each triangle says what it is (crystalHallKit's
 * KIND): plain painted or clad surfaces in their vertex color; the membrane,
 * a silvery-gray translucent fabric on white aluminum battens, framed at every
 * facet's sides by white steel; glass; and the lamps' glowing heads.
 *
 * After dark the membrane's LED points (one every 0.8 m along each batten)
 * play the facade show, as on the real hall: a loop of four scenes, each
 * fading into the next. Ice blue, the hall's usual color in night photos, with
 * light running around it and facets glinting; the flag of Azerbaijan in three
 * bands, waving around the hall; every diamond its own color, the colors
 * turning around the hall like light through a prism; and rings of violet
 * light rising up the facets with white sparkles. The doors' glass glows warm
 * and the red cladding in the arches is washed with light.
 *
 * `low` (phones) leaves out the LED points and the battens' detail; the facade
 * glows evenly with the same show.
 */
export function crystalHallMaterial(center: V2, groundY: number, height: number, modules: number, low: boolean): MeshStandardMaterial {
  const material = new MeshStandardMaterial({ vertexColors: true, roughness: 0.8, metalness: 0, side: DoubleSide });
  material.name = 'crystal-hall';
  patchMaterial(material, `crystal-hall${low ? '-low' : ''}`, (shader) => {
    shader.uniforms.cityLights = cityLightUniforms.cityLights;
    shader.uniforms.crystalTime = crystalUniforms.crystalTime;
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        '#include <common>\nattribute vec3 edge;\nattribute vec4 info;\nvarying vec3 vEdge;\nvarying vec4 vInfo;\nvarying vec3 vCrystalWorld;',
      )
      .replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\nvEdge = edge;\nvInfo = info;\nvCrystalWorld = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;',
      );
    const f = (v: number) => v.toFixed(3);
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        /* glsl */ `#include <common>
uniform float cityLights;
uniform float crystalTime;
varying vec3 vEdge;
varying vec4 vInfo;
varying vec3 vCrystalWorld;
float crystalHash( vec2 p ) {
	vec3 q = fract( vec3( p.xyx ) * vec3( 0.1031, 0.1030, 0.0973 ) );
	q += dot( q, q.yzx + 33.33 );
	return fract( ( q.x + q.y ) * q.z );
}
vec3 crystalHue( float h ) {
	return clamp( abs( mod( h * 6.0 + vec3( 0.0, 4.0, 2.0 ), 6.0 ) - 3.0 ) - 1.0, 0.0, 1.0 );
}
// The show's color at a point: around (0..1 round the hall), up (0..1 of the peaks' height),
// module (diamond index; the V between two is half-way), facet (a random number per facet), t.
vec3 crystalShow( float around, float up, float module, float facet, vec2 cell, float t ) {
	float cyc = mod( t, 120.0 );
	float tau = 6.28318;
	// 1. Ice blue: a deep blue with brighter light running around the hall and facets glinting.
	float run = pow( 0.5 + 0.5 * sin( around * tau * 5.0 - t * 0.7 + up * 1.6 ), 3.0 );
	float glint = 0.75 + 0.25 * sin( t * 1.1 + facet * 37.0 );
	vec3 ice = mix( vec3( 0.03, 0.16, 1.0 ), vec3( 0.5, 0.8, 1.0 ), run ) * glint;
	// 2. The flag: blue over red over green, the bands waving around the hall.
	float w = up + 0.045 * sin( around * tau * 4.0 - t * 1.2 ) + 0.02 * sin( around * tau * 9.0 + t * 0.8 );
	vec3 flag = w < 0.36 ? vec3( 0.06, 0.55, 0.06 ) : w < 0.68 ? vec3( 1.0, 0.05, 0.07 ) : vec3( 0.0, 0.5, 1.0 );
	// 3. Prism: every diamond its own color, turning around the hall; its facets a shade apart.
	vec3 prism = crystalHue( fract( module / ${f(modules)} - t * 0.035 + ( facet - 0.5 ) * 0.06 ) );
	prism = mix( vec3( dot( prism, vec3( 0.33 ) ) ), prism, 0.9 ) * ( 0.8 + 0.2 * sin( t * 0.9 + facet * 20.0 ) );
	// 4. Rings of violet rising up the facets, with white sparkles.
	float ring = fract( up * 1.4 - t * 0.28 );
	vec3 rise = mix( vec3( 0.22, 0.04, 0.75 ), vec3( 1.0, 0.35, 0.95 ), smoothstep( 0.78, 1.0, ring ) );
	rise += vec3( 1.2 ) * step( 0.965, crystalHash( cell + floor( t * 5.0 ) * 7.31 ) );
	// Fade each scene into the next over 4 s.
	float a = smoothstep( 0.0, 4.0, cyc ) * ( 1.0 - smoothstep( 30.0, 34.0, cyc ) ) + smoothstep( 116.0, 120.0, cyc );
	float b = smoothstep( 30.0, 34.0, cyc ) * ( 1.0 - smoothstep( 60.0, 64.0, cyc ) );
	float c = smoothstep( 60.0, 64.0, cyc ) * ( 1.0 - smoothstep( 88.0, 92.0, cyc ) );
	float d = smoothstep( 88.0, 92.0, cyc ) * ( 1.0 - smoothstep( 116.0, 120.0, cyc ) );
	return ice * a + flag * b + prism * c + rise * d + ice * ( 1.0 - smoothstep( 0.0, 4.0, cyc ) );
}`,
      )
      .replace(
        '#include <color_fragment>',
        /* glsl */ `#include <color_fragment>
	float cKind = vInfo.x;
	float cMembrane = 1.0 - step( 0.5, abs( cKind - 1.0 ) );
	float cGlass = 1.0 - step( 0.5, abs( cKind - 2.0 ) );
	float cLamp = 1.0 - step( 0.5, abs( cKind - 3.0 ) );
	// Glass behind horizontal white louvres, 22 cm in every 75 (the annex).
	float cLouvre = 1.0 - step( 0.5, abs( cKind - 4.0 ) );
	if ( cLouvre > 0.5 ) {
		float ly = vCrystalWorld.y / 0.75;
		float lw = max( fwidth( ly ), 1e-4 );
		float slat = smoothstep( 0.71 - lw * 2.0, 0.71 + lw * 2.0, abs( fract( ly ) - 0.5 ) * 2.0 );
		slat = mix( slat, 0.3, smoothstep( 0.3, 0.7, lw ) );
		diffuseColor.rgb = mix( vec3( 0.06, 0.075, 0.085 ), vec3( 0.72, 0.72, 0.7 ), slat );
		cGlass = 1.0 - slat;
	}
	float cSteel = 0.0;
	float cBatten = 0.0;
	float cFar = 1.0;
	if ( cMembrane > 0.5 ) {
		// The white steel at the facet's sides, 0.25 m wide.
		float de = min( min( vEdge.x, vEdge.y ), vEdge.z );
		float dw = max( fwidth( de ), 1e-4 );
		cSteel = 1.0 - smoothstep( 0.25 - dw, 0.25 + dw, de );
		// Thinning to nothing rather than to a pixel-wide bright line far away.
		cSteel *= 1.0 - smoothstep( 0.12, 0.5, dw );
		${low ? '' : /* glsl */ `// The battens, 9 cm wide, every ${STRIPE} m, parallel to one side.
		float u = vEdge.x / ${f(STRIPE)};
		float uw = max( fwidth( u ), 1e-4 );
		cFar = smoothstep( 0.25, 0.6, uw );
		float bu = abs( fract( u + 0.5 ) - 0.5 );
		cBatten = ( 1.0 - smoothstep( 0.033 - uw, 0.033 + uw, bu ) ) * ( 1.0 - cFar );`}
		vec3 fabric = diffuseColor.rgb * ( 0.92 + 0.16 * vInfo.z );
		diffuseColor.rgb = mix( fabric, vec3( 0.74, 0.73, 0.7 ), max( cSteel, cBatten * 0.65 ) );
	}`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        /* glsl */ `#include <roughnessmap_fragment>
	roughnessFactor = mix( roughnessFactor, mix( 0.55, 0.32, max( cSteel, cBatten ) ), cMembrane );
	roughnessFactor = mix( roughnessFactor, 0.08, cGlass );`,
      )
      .replace(
        '#include <metalnessmap_fragment>',
        /* glsl */ `#include <metalnessmap_fragment>
	metalnessFactor = mix( metalnessFactor, mix( 0.18, 0.55, max( cSteel, cBatten ) ), cMembrane );
	metalnessFactor = mix( metalnessFactor, 0.7, cGlass );`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        /* glsl */ `#include <emissivemap_fragment>
	totalEmissiveRadiance += vec3( 1.0, 0.86, 0.62 ) * 2.2 * cLamp * step( 0.001, cityLights );
	if ( cityLights > 0.0 ) {
		float hUp = vCrystalWorld.y - ${f(groundY)};
		if ( cMembrane > 0.5 ) {
			float around = atan( vCrystalWorld.z - ${f(center[1])}, vCrystalWorld.x - ${f(center[0])} ) / 6.28318 + 0.5;
			float up = clamp( hUp / ${f(height)}, 0.0, 1.0 );
			${low
              ? /* glsl */ `vec2 cell = floor( vCrystalWorld.xz * 0.8 );
			float led = 0.17;`
              : /* glsl */ `float u = vEdge.x / ${f(STRIPE)};
			float row = floor( u + 0.5 );
			float al = vInfo.y / ${f(LED_STEP)} + 0.5 * mod( row, 2.0 );
			vec2 cell = vec2( row, floor( al + 0.5 ) ) + vInfo.z * 131.0;
			vec2 q = vec2( ( fract( u + 0.5 ) - 0.5 ) * ${f(STRIPE)}, ( fract( al + 0.5 ) - 0.5 ) * ${f(LED_STEP)} );
			vec2 qw = max( vec2( fwidth( u ) * ${f(STRIPE)}, fwidth( al ) * ${f(LED_STEP)} ), vec2( 1e-4 ) );
			float px = max( qw.x, qw.y );
			// Points of light along the battens on a faint glow through the fabric. Farther off, where the
			// points along a batten blur together, each batten is a line of light; farther still, where the
			// battens do, an even glow: each stage averages to what the nearer one does.
			float pt = 1.0 - smoothstep( 0.07, 0.07 + px * 1.5, length( q ) );
			float line = ( 1.0 - smoothstep( 0.07, 0.07 + qw.x * 1.5, abs( q.x ) ) ) * 0.65;
			float led = mix( pt * 4.5, line, smoothstep( 0.04, 0.16, qw.y ) );
			led = mix( led, 0.1, smoothstep( 0.2, 0.6, qw.x ) ) + 0.07;`}
			vec3 show = crystalShow( around, up, vInfo.w, vInfo.z, cell, crystalTime );
			// Each facet a little brighter or dimmer than its neighbors, so the crown reads as cut crystal;
			// the steel frame stays dark: the LEDs are on the battens.
			float facetGain = 0.68 + 0.32 * fract( vInfo.z * 7.31 );
			totalEmissiveRadiance += show * led * facetGain * ( 1.0 - 0.8 * cSteel ) * cityLights * 1.7;
		}
		totalEmissiveRadiance += vec3( 1.0, 0.78, 0.5 ) * ( 0.9 - 0.5 * cLouvre ) * cGlass * cityLights;
		// The red cladding and the footings, washed with warm light from the arches' downlights.
		float solid = 1.0 - step( 0.5, cKind );
		totalEmissiveRadiance += diffuseColor.rgb * vec3( 1.0, 0.8, 0.6 ) * 0.7 * solid * exp( - max( hUp, 0.0 ) / 5.0 ) * cityLights;
	}`,
      );
  });
  return material;
}
