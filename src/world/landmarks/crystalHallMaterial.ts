import { BackSide, DoubleSide, MeshStandardMaterial } from 'three';
import { cityLightUniforms, patchMaterial } from '../../render/patches';
import type { V2 } from './meshBuilder';

/** Animation time for the facade's light show, seconds. */
export const crystalUniforms = { crystalTime: { value: 0 } };

/** Meters between the membrane's battens; between the LED strings' rows, and the LEDs along them. */
const STRIPE = 1.5;
const ROW = 1.5;
const LED_STEP = 1.6;

/**
 * The hall's one material. Each triangle says what it is (crystalHallKit's
 * KIND): plain painted or clad surfaces in their vertex color; the membrane,
 * a taupe translucent fabric on white aluminum battens, framed at every
 * facet's sides by white steel; glass; and the lamps' glowing heads.
 *
 * The battens fall away from each diamond's middle in chevrons, about 30
 * degrees, as on the real hall by day (Commons "Baku - Baku8423.jpg"). After
 * dark the facade is as in Commons "Crystal Hall.jpg": dark panels crossed by
 * level strings of LED points, one every 1.6 m, rows 1.5 m apart, each a
 * bright core in a soft halo; the undersides of the diamonds, over the
 * entrances, washed pale lavender by uplights. The LEDs play the facade show:
 * a loop of four scenes, each fading into the next. Ice blue, the hall's
 * usual color in night photos, with light running around it and facets
 * glinting; the flag of Azerbaijan in three bands, waving around the hall;
 * every diamond its own color, the colors turning around the hall like light
 * through a prism; and rings of violet light rising up the facets with white
 * sparkles. The doors' glass glows warm and the red cladding in the arches is
 * washed with light.
 *
 * Far off, where the points would shimmer, each fades into the even glow it
 * averages to. `low` (phones) has only that glow and no battens.
 */
export function crystalHallMaterial(center: V2, groundY: number, height: number, modules: number, low: boolean): MeshStandardMaterial {
  const material = new MeshStandardMaterial({ vertexColors: true, roughness: 0.8, metalness: 0, side: DoubleSide });
  // Into the sun's shadow map like every one-sided building (its faces turned from the sun), so it shares
  // their depth shader rather than compiling a two-sided one when it first comes near.
  material.shadowSide = BackSide;
  material.name = 'crystal-hall';
  patchMaterial(material, `crystal-hall${low ? '-low' : ''}`, (shader) => {
    shader.uniforms.cityLights = cityLightUniforms.cityLights;
    shader.uniforms.crystalTime = crystalUniforms.crystalTime;
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        '#include <common>\nattribute vec3 edge;\nattribute vec4 info;\nvarying vec3 vEdge;\nvarying vec4 vInfo;\nvarying vec3 vCrystalWorld;\nvarying vec3 vCrystalN;',
      )
      .replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\nvEdge = edge;\nvInfo = info;\nvCrystalWorld = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;\nvCrystalN = ( modelMatrix * vec4( objectNormal, 0.0 ) ).xyz;',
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
varying vec3 vCrystalN;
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
	vec3 ice = mix( vec3( 0.03, 0.16, 1.0 ), vec3( 0.4, 0.7, 1.0 ), run * 0.7 ) * glint;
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
	// The facet's own frame: its normal, a level line across it (to the viewer's right, seen from
	// the side it faces) and the line straight up it; and the point, from the hall's middle at plaza level.
	vec3 cN = normalize( vCrystalN );
	vec3 cH = vec3( cN.z, 0.0, - cN.x );
	cH /= max( length( cH ), 1e-3 );
	vec3 cV = cross( cN, cH );
	vec3 cP = vCrystalWorld - vec3( ${f(center[0])}, ${f(groundY)}, ${f(center[1])} );
	float cSteel = 0.0;
	float cBatten = 0.0;
	if ( cMembrane > 0.5 ) {
		// The white steel at the facet's sides, 0.25 m wide.
		float de = min( min( vEdge.x, vEdge.y ), vEdge.z );
		float dw = max( fwidth( de ), 1e-4 );
		cSteel = 1.0 - smoothstep( 0.25 - dw, 0.25 + dw, de );
		// Thinning to nothing rather than to a pixel-wide bright line far away.
		cSteel *= 1.0 - smoothstep( 0.12, 0.5, dw );
		${low ? '' : /* glsl */ `// The battens, 9 cm wide, every ${STRIPE} m, falling 30 degrees to the side info.y says.
		float u = dot( cP, normalize( cV + vInfo.y * 0.577 * cH ) ) / ${f(STRIPE)};
		float uw = max( fwidth( u ), 1e-4 );
		float bu = abs( fract( u + 0.5 ) - 0.5 );
		cBatten = ( 1.0 - smoothstep( 0.03 - uw, 0.03 + uw, bu ) ) * ( 1.0 - smoothstep( 0.25, 0.6, uw ) );`}
		vec3 fabric = diffuseColor.rgb * ( 0.92 + 0.16 * vInfo.z );
		diffuseColor.rgb = mix( fabric, vec3( 0.74, 0.73, 0.7 ), max( cSteel, cBatten * 0.65 ) );
	}`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        /* glsl */ `#include <roughnessmap_fragment>
	roughnessFactor = mix( roughnessFactor, mix( mix( 0.55, 0.9, min( cityLights * 1.5, 1.0 ) ), 0.32, max( cSteel, cBatten ) ), cMembrane );
	roughnessFactor = mix( roughnessFactor, 0.08, cGlass );`,
      )
      .replace(
        '#include <metalnessmap_fragment>',
        /* glsl */ `#include <metalnessmap_fragment>
	// (No sheen on the fabric after dark: it would mirror the lit clouds in pale patches.)
	metalnessFactor = mix( metalnessFactor, mix( 0.18 * ( 1.0 - min( cityLights * 1.5, 1.0 ) ), 0.55, max( cSteel, cBatten ) ), cMembrane );
	metalnessFactor = mix( metalnessFactor, 0.7, cGlass );`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        /* glsl */ `#include <emissivemap_fragment>
	totalEmissiveRadiance += vec3( 1.0, 0.86, 0.62 ) * 2.2 * cLamp * step( 0.001, cityLights );
	if ( cityLights > 0.0 ) {
		float hUp = cP.y;
		if ( cMembrane > 0.5 ) {
			float around = atan( cP.z, cP.x ) / 6.28318 + 0.5;
			float up = clamp( hUp / ${f(height)}, 0.0, 1.0 );
			// The LED strings: level rows, a point every ${LED_STEP} m along each, every other row offset by half.
			float rowC = hUp / ${f(ROW)};
			float rowI = floor( rowC + 0.5 );
			float alongM = dot( cP, cH );
			float alC = alongM / ${f(LED_STEP)} + 0.5 * mod( rowI, 2.0 );
			vec2 cell = vec2( rowI, floor( alC + 0.5 ) ) + vInfo.z * 131.0;
			vec3 show = crystalShow( around, up, vInfo.w, vInfo.z, cell, crystalTime );
			// Each facet a little brighter or dimmer than its neighbors, so the crown reads as cut crystal.
			float facetGain = 0.75 + 0.25 * fract( vInfo.z * 7.31 );
			// What a cell of the grid averages to (see the points below), a little lifted so the crown
			// still glows from across the bay.
			float avg = 0.15;
			${low
              ? /* glsl */ `vec3 led = show * avg;`
              : /* glsl */ `// Meters from the cell's point, and meters per pixel.
			vec2 q = vec2( ( fract( alC + 0.5 ) - 0.5 ) * ${f(LED_STEP)}, ( fract( rowC + 0.5 ) - 0.5 ) * ${f(ROW)} );
			float px = max( max( fwidth( alongM ), fwidth( hUp ) ), 1e-4 );
			// A 7 cm core, never under a pixel across (dimmer as it grows, so it doesn't swell far off), whiter
			// than its color, in a halo of about 25 cm; the panels between stay dark.
			float r = max( 0.07, px * 0.8 );
			float d2 = dot( q, q );
			float core = exp( - d2 / ( r * r ) ) * 7.0 * pow( 0.07 / r, 1.6 );
			float halo = exp( - d2 / 0.06 ) * 0.2;
			vec3 led = mix( show, vec3( 1.0 ), 0.45 ) * core + show * ( halo + 0.01 );
			led = mix( led, show * avg, smoothstep( 0.18, 0.5, px ) );`}
			// The steel frame stays dark: the LEDs are on the strings between.
			totalEmissiveRadiance += led * facetGain * ( 1.0 - 0.8 * cSteel ) * cityLights * 1.7;
			// The diamonds' undersides, over the entrances, washed pale lavender by uplights on the plaza,
			// tinged by the show.
			float under = smoothstep( -0.05, -0.3, cN.y );
			vec3 tint = show / max( max( show.r, max( show.g, show.b ) ), 0.05 );
			totalEmissiveRadiance += mix( vec3( 0.7, 0.62, 1.0 ), tint, 0.3 ) * under * 0.3 * exp( - hUp / 14.0 ) * ( 1.0 - 0.6 * cSteel ) * cityLights;
		}
		// The doors and the annex's windows: lit rooms behind glass, brightest at each floor's ceiling.
		float ceiling = 0.1 + 0.35 * smoothstep( 0.55, 0.95, fract( hUp / 3.6 ) );
		totalEmissiveRadiance += vec3( 1.0, 0.78, 0.5 ) * ceiling * ( 1.0 - 0.5 * cLouvre ) * cGlass * cityLights;
		// The red cladding in the arches, washed with warm light from the arches' downlights (other
		// solid surfaces, such as the footings, only a little).
		float solid = 1.0 - step( 0.5, cKind );
		float redness = smoothstep( 0.02, 0.06, diffuseColor.r - diffuseColor.g );
		totalEmissiveRadiance += diffuseColor.rgb * vec3( 1.0, 0.8, 0.6 ) * mix( 0.15, 1.2, redness ) * solid * exp( - max( hUp, 0.0 ) / 5.0 ) * cityLights;
	}`,
      );
  });
  return material;
}
