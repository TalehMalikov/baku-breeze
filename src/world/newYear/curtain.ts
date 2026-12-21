import { BufferGeometry, CustomBlending, DoubleSide, Float32BufferAttribute, MeshBasicMaterial, OneFactor, OneMinusSrcAlphaFactor } from 'three';
import { cityLightUniforms, patchMaterial } from '../../render/patches';
import { ledUniforms } from './leds';

/*
 * Curtain lights: LED drop strings hung side by side from one ring of a frame
 * to the next, as on the light-frame trees Baku has put up at Azneft since
 * 2023. Thousands of bulbs would be thousands of sprites; here each band of
 * strings is one surface (a frustum round the tree's axis) and the shader
 * draws the strings and their bulbs on it. Near, every bulb is a point a
 * couple of centimeters across (never under a pixel); far, where the strings
 * crowd under a pixel, the pattern fades into its average, so the band keeps
 * the same light from any distance and never shimmers. By day the same
 * pass draws the strings' white cables as a pale veil over the frame.
 *
 * The geometry carries `curtain` = (meters along the band's top ring,
 * meters down the string): strings run down lines of constant azimuth.
 */

/** Meters between the strings along a band's top ring, and between the bulbs down a string. */
export const STRING_GAP = 0.12;
export const BULB_GAP = 0.09;
const BULB = 0.014; // a bulb's glowing radius, meters

/** A band of strings from a ring of radius r0 at height y0 down to one of radius r1 at y1 (local to the tree's foot). */
export function curtainBand(r0: number, y0: number, r1: number, y1: number, segments: number): BufferGeometry {
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  const slant = Math.hypot(r1 - r0, y1 - y0);
  for (let k = 0; k <= segments; k++) {
    const a = (k / segments) * Math.PI * 2;
    const c = Math.cos(a);
    const s = Math.sin(a);
    pos.push(c * r0, y0, s * r0, c * r1, y1, s * r1);
    // Strings an even number of gaps apart round the ring, so the seam doesn't show.
    const u = (k / segments) * Math.round((2 * Math.PI * r0) / STRING_GAP) * STRING_GAP;
    uv.push(u, 0, u, slant);
  }
  for (let k = 0; k < segments; k++) {
    const a = k * 2;
    idx.push(a, a + 1, a + 2, a + 2, a + 1, a + 3);
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(pos, 3));
  g.setAttribute('curtain', new Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  return g;
}

const SHARED = /* glsl */ `
uniform float cityLights;
uniform float ledTime;
varying vec2 vCurtain;
float curtainHash( vec2 p ) {
	return fract( sin( dot( p, vec2( 127.1, 311.7 ) ) ) * 43758.5453 );
}`;

const VERTEX = (shader: { vertexShader: string }) => {
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', '#include <common>\nattribute vec2 curtain;\nvarying vec2 vCurtain;')
    .replace('#include <begin_vertex>', '#include <begin_vertex>\nvCurtain = curtain;');
};

let material: MeshBasicMaterial | null = null;

/**
 * The strings, in one pass with premultiplied alpha: their cables cover what's
 * behind them (a pale veil in the sun, dark after dark), their bulbs add light on top (cool
 * white with the odd flashing one, faint by day, bright after dark).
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
  patchMaterial(m, 'ny-curtain', (shader) => {
    shader.uniforms.cityLights = cityLightUniforms.cityLights;
    shader.uniforms.ledTime = ledUniforms.ledTime;
    VERTEX(shader);
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', `#include <common>\n${SHARED}`).replace(
      '#include <opaque_fragment>',
      /* glsl */ `{
	float night = clamp( cityLights / 0.7, 0.0, 1.0 );
	vec2 m = vCurtain;
	vec2 w = fwidth( m );
	// The cables: lines a couple of centimeters wide (bulbs and twisted wire), averaged out far away.
	float cx = ( fract( m.x / ${STRING_GAP.toFixed(3)} ) - 0.5 ) * ${STRING_GAP.toFixed(3)};
	float pu = max( w.x, 1e-4 );
	float hw = max( 0.009, pu * 0.6 );
	float line = ( 1.0 - smoothstep( hw - pu * 0.5, hw + pu * 0.5, abs( cx ) ) ) * 0.009 / hw;
	float cover = mix( line, 2.0 * 0.009 / ${STRING_GAP.toFixed(3)}, smoothstep( 0.4, 1.0, pu / ${STRING_GAP.toFixed(3)} ) );
	float alpha = min( cover * 3.0, 0.9 ) * ( 1.0 - 0.7 * night );
	// The bulbs, every other string's half a step down, as the strings hang.
	vec2 q = vec2( m.x / ${STRING_GAP.toFixed(3)}, m.y / ${BULB_GAP.toFixed(3)} );
	q.y += 0.5 * mod( floor( q.x ), 2.0 );
	vec2 cell = floor( q );
	vec2 f = ( fract( q ) - 0.5 ) * vec2( ${STRING_GAP.toFixed(3)}, ${BULB_GAP.toFixed(3)} );
	// Meters a pixel covers here; a bulb draws at least about a pixel across, dimmed as it grows.
	float px = max( max( w.x, w.y ), 1e-4 );
	float size = max( ${BULB.toFixed(3)}, px * 0.75 );
	float glow = 1.0 - smoothstep( size * 0.35, size, length( f ) );
	float pattern = glow * ( ${BULB.toFixed(3)} * ${BULB.toFixed(3)} ) / ( size * size );
	float average = 0.42 * 3.14159 * ${BULB.toFixed(3)} * ${BULB.toFixed(3)} / ( ${STRING_GAP.toFixed(3)} * ${BULB_GAP.toFixed(3)} );
	float lit = mix( pattern, average, smoothstep( 0.45, 1.0, px / ${BULB_GAP.toFixed(3)} ) );
	float h = curtainHash( cell );
	// Mostly steady, shimmering a little; one in fourteen a cool flash now and then.
	float k = 0.85 + 0.15 * sin( ledTime * ( 0.9 + 1.7 * h ) + h * 40.0 );
	if ( h > 0.93 ) k = 0.45 + 3.0 * exp( - fract( ledTime / ( 1.4 + 1.6 * fract( h * 7.1 ) ) + h * 13.0 ) * 24.0 );
	vec3 c = mix( vec3( 0.8, 0.9, 1.0 ), vec3( 1.0, 0.95, 0.86 ), step( 0.6, fract( h * 3.7 ) ) );
	// White cable: a pale veil in the sun, dark against the night sky.
	vec3 cable = mix( vec3( 0.62, 0.64, 0.66 ), vec3( 0.011, 0.013, 0.012 ), night );
	gl_FragColor = vec4( cable * alpha + c * lit * k * mix( 0.012, 1.0, night ) * 10.0, alpha );
}`,
    );
  });
  material = m;
  return m;
}
