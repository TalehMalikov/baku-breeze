import { BufferGeometry, CustomBlending, DoubleSide, Float32BufferAttribute, MeshBasicMaterial, OneFactor, OneMinusSrcAlphaFactor } from 'three';
import { cityLightUniforms, patchMaterial } from '../../render/patches';
import { ledUniforms } from './leds';

/*
 * Drop strings of LEDs hung from the crown of a light-frame tree down to its
 * base ring, side by side all round, as on the tree going up at Azneft in
 * December 2025 (AZERTAC's photos): a few hundred strings, each with a bulb
 * every ten centimeters, crowding together toward the top. Tens of thousands
 * of bulbs would be tens of thousands of sprites; here the strings are one
 * cone round the tree's axis and the shader draws the strings and their bulbs
 * on it. Near, every bulb is a point a centimeter or two across (never under
 * a pixel); far, where they crowd under a pixel, the pattern fades into its
 * average, so the cone keeps the same light from any distance and never
 * shimmers (the brightest bulbs ride on top as sprites, leds.ts kind 8, so it
 * still sparkles far off). Warm white, with one bulb in ten cool white and the
 * odd one flashing. By day the strings' white cables are fine lines over the
 * frame, a faint veil far off.
 *
 * The geometry carries `curtain` = (strings round from a seam, meters down
 * the string) and `gap`, the meters between neighboring strings there.
 */

/** Meters between the bulbs down a string. */
export const BULB_GAP = 0.1;
const BULB = 0.012; // a bulb's glowing radius, meters
const CABLE = 0.005; // a string's half width, meters

/**
 * A cone of `strings` drop strings from a ring of radius r0 at height y0 down to one of radius r1 at
 * y1 (local to the tree's foot), `segments` round.
 */
export function stringCone(r0: number, y0: number, r1: number, y1: number, segments: number, strings: number): BufferGeometry {
  const pos: number[] = [];
  const uv: number[] = [];
  const gap: number[] = [];
  const idx: number[] = [];
  const slant = Math.hypot(r1 - r0, y1 - y0);
  for (let k = 0; k <= segments; k++) {
    const a = (k / segments) * Math.PI * 2;
    const c = Math.cos(a);
    const s = Math.sin(a);
    pos.push(c * r0, y0, s * r0, c * r1, y1, s * r1);
    const u = (k / segments) * strings;
    uv.push(u, 0, u, slant);
    gap.push((2 * Math.PI * r0) / strings, (2 * Math.PI * r1) / strings);
  }
  for (let k = 0; k < segments; k++) {
    const a = k * 2;
    idx.push(a, a + 1, a + 2, a + 2, a + 1, a + 3);
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(pos, 3));
  g.setAttribute('curtain', new Float32BufferAttribute(uv, 2));
  g.setAttribute('gap', new Float32BufferAttribute(gap, 1));
  g.setIndex(idx);
  return g;
}

/** Where a string's bulb hangs: string i's bulb j, in (strings round, meters down) as the shader lays them out. */
export function bulbAt(i: number, j: number): [number, number] {
  return [i + 0.5, (j + 0.5 - 0.5 * (i % 2)) * BULB_GAP];
}

let material: MeshBasicMaterial | null = null;

/**
 * The strings, in one pass with premultiplied alpha: their cables cover a little of what's behind
 * them (fine white lines in the sun, dark after dark), their bulbs add light on top (faint by day,
 * bright after dark).
 */
export function curtainMaterial(): MeshBasicMaterial {
  if (material) return material;
  const m = new MeshBasicMaterial({
    color: 0xffffff,
    transparent: true,
    depthWrite: false,
    blending: CustomBlending,
    blendSrc: OneFactor,
    blendDst: OneMinusSrcAlphaFactor,
    side: DoubleSide,
    fog: false,
    toneMapped: false,
  });
  patchMaterial(m, 'ny-curtain-cone', (shader) => {
    shader.uniforms.cityLights = cityLightUniforms.cityLights;
    shader.uniforms.ledTime = ledUniforms.ledTime;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec2 curtain;\nattribute float gap;\nvarying vec2 vCurtain;\nvarying float vGap;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvCurtain = curtain;\nvGap = gap;');
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        /* glsl */ `#include <common>
uniform float cityLights;
uniform float ledTime;
varying vec2 vCurtain;
varying float vGap;
float curtainHash( vec2 p ) {
	return fract( sin( dot( p, vec2( 127.1, 311.7 ) ) ) * 43758.5453 );
}`,
      )
      .replace(
        '#include <opaque_fragment>',
        /* glsl */ `{
	float night = clamp( cityLights / 0.7, 0.0, 1.0 );
	vec2 m = vCurtain;
	vec2 w = fwidth( m );
	float gap = max( vGap, 1e-3 );
	// Meters a pixel covers across the strings and down them.
	float pu = max( w.x * gap, 1e-4 );
	float pv = max( w.y, 1e-4 );
	// The cables: lines a centimeter wide, averaged out where they crowd under a pixel.
	float cx = ( fract( m.x ) - 0.5 ) * gap;
	float hw = max( ${CABLE.toFixed(3)}, pu * 0.6 );
	float line = ( 1.0 - smoothstep( hw - pu * 0.5, hw + pu * 0.5, abs( cx ) ) ) * ${CABLE.toFixed(3)} / hw;
	float cover = mix( line, min( 2.0 * ${CABLE.toFixed(3)} / gap, 1.0 ), smoothstep( 0.4, 1.0, pu / gap ) );
	float alpha = min( cover * 1.4, 0.45 ) * ( 1.0 - 0.85 * night );
	// The bulbs, every other string's half a step down.
	vec2 q = vec2( m.x, m.y / ${BULB_GAP.toFixed(3)} );
	q.y += 0.5 * mod( floor( q.x ), 2.0 );
	vec2 cell = floor( q );
	vec2 f = ( fract( q ) - 0.5 ) * vec2( gap, ${BULB_GAP.toFixed(3)} );
	float px = max( pu, pv );
	float size = max( ${BULB.toFixed(3)}, px * 0.75 );
	float glow = 1.0 - smoothstep( size * 0.35, size, length( f ) );
	float pattern = glow * ( ${BULB.toFixed(3)} * ${BULB.toFixed(3)} ) / ( size * size );
	float average = min( 0.42 * 3.14159 * ${BULB.toFixed(3)} * ${BULB.toFixed(3)} / ( gap * ${BULB_GAP.toFixed(3)} ), 0.06 );
	float lit = mix( pattern, average, smoothstep( 0.45, 1.0, px / min( gap, ${BULB_GAP.toFixed(3)} ) ) );
	float h = curtainHash( cell );
	// Mostly steady, shimmering a little; one in sixteen a flash now and then.
	float k = 0.8 + 0.2 * sin( ledTime * ( 0.9 + 1.7 * h ) + h * 40.0 );
	if ( h > 0.94 ) k = 0.45 + 3.0 * exp( - fract( ledTime / ( 1.4 + 1.6 * fract( h * 7.1 ) ) + h * 13.0 ) * 24.0 );
	vec3 c = mix( vec3( 1.0, 0.6, 0.27 ), vec3( 1.0, 0.72, 0.4 ), fract( h * 3.7 ) );
	if ( fract( h * 5.3 ) > 0.93 ) c = vec3( 0.9, 0.9, 0.95 );
	// White cable: fine lines in the sun, dark against the night sky.
	vec3 cable = mix( vec3( 0.7, 0.71, 0.72 ), vec3( 0.011, 0.012, 0.012 ), night );
	gl_FragColor = vec4( cable * alpha + c * lit * k * mix( 0.01, 1.0, night ) * 7.0, alpha );
}`,
      );
  });
  material = m;
  return m;
}
