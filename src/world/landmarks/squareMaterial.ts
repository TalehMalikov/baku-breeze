import { BufferAttribute, Color, MeshStandardMaterial, type BufferGeometry } from 'three';
import { addFloodlight, addSkyReflection, cityLightUniforms, patchMaterial } from '../../render/patches';
import type { MeshBuilder } from './meshBuilder';
import { waterUniforms } from './waterFx';

/**
 * One material for everything solid on Fountain Square (the fountains, the
 * colonnade, the Nizami Museum, the lamps and planters), so all of it draws in
 * one call. Each vertex carries what it is made of in the MeshBuilder's `tag`:
 * its color (linear rgb) and a surface kind, from which the shader picks the
 * roughness, the metal, a pattern (glass mosaic, glazed tile, flower beds),
 * ripples on still water and a glow after dark (lamp glass, lit pools and
 * windows). Stone is floodlit warm at night through the `glow` attribute.
 */
export const SURF = {
  /** Matte stone and render. */
  stone: 0,
  /** Polished granite. */
  polished: 1,
  /** Bronze and painted iron. */
  bronze: 2,
  chrome: 3,
  /** Still water in a basin, lit from under the surface at night. */
  water: 4,
  /** Glass mosaic in fish scales (the planters, the round pools). */
  mosaic: 5,
  /** Lamp glass: glows warm after dark. */
  lamp: 6,
  /** Glazed blue tile with a star pattern (the museum's friezes). */
  tile: 7,
  /** Dark window glass. */
  glass: 8,
  /** Flowers in a bed. */
  flowers: 9,
  /** A shop window lit after dark. */
  litGlass: 10,
  /** Lawn in a raised bed. */
  lawn: 11,
} as const;
export type SurfKind = (typeof SURF)[keyof typeof SURF];

/**
 * Packs a built geometry's attributes for the GPU: the tag in bytes (color, and
 * the kind times 16) and normals in signed bytes, which takes a vertex from 52
 * bytes to 31.
 */
export function compact(g: BufferGeometry): BufferGeometry {
  const tag = g.getAttribute('tag');
  if (tag) {
    const t = new Uint8Array(tag.count * 4);
    for (let i = 0; i < tag.count; i++) {
      t[i * 4] = Math.round(Math.min(Math.max(tag.getX(i), 0), 1) * 255);
      t[i * 4 + 1] = Math.round(Math.min(Math.max(tag.getY(i), 0), 1) * 255);
      t[i * 4 + 2] = Math.round(Math.min(Math.max(tag.getZ(i), 0), 1) * 255);
      t[i * 4 + 3] = tag.getW(i) * 16;
    }
    g.setAttribute('tag', new BufferAttribute(t, 4, true));
  }
  const n = g.getAttribute('normal');
  if (n) {
    const a = new Int8Array(n.count * 3);
    for (let i = 0; i < n.count * 3; i++) a[i] = Math.round(Math.min(Math.max((n.array as Float32Array)[i], -1), 1) * 127);
    g.setAttribute('normal', new BufferAttribute(a, 3, true));
  }
  return g;
}

const tmp = new Color();
/** Sets what the vertices that follow are made of (color as sRGB hex). */
export function paint(mb: MeshBuilder, hex: number | string, kind: SurfKind, floodlit = kind <= SURF.chrome || kind === SURF.tile || kind === SURF.mosaic): void {
  tmp.set(hex);
  mb.tag = [tmp.r, tmp.g, tmp.b, kind];
  mb.floodlit = floodlit;
}

const GLSL = /* glsl */ `
// cityLights is declared by the floodlight patch.
uniform float time;
varying vec4 vTag;
varying vec3 vSqW;
varying vec2 vSqUv;
float sqHash( vec2 p ) {
	vec3 p3 = fract( vec3( p.xyx ) * 0.1031 );
	p3 += dot( p3, p3.yzx + 33.33 );
	return fract( ( p3.x + p3.y ) * p3.z );
}
float sqNoise( vec2 p ) {
	vec2 i = floor( p );
	vec2 f = fract( p );
	f = f * f * ( 3.0 - 2.0 * f );
	return mix( mix( sqHash( i ), sqHash( i + vec2( 1.0, 0.0 ) ), f.x ), mix( sqHash( i + vec2( 0.0, 1.0 ) ), sqHash( i + vec2( 1.0, 1.0 ) ), f.x ), f.y );
}
`;

const COLOR = /* glsl */ `
float sqK = floor( vTag.w * 255.0 / 16.0 + 0.5 );
vec3 sqC = vTag.rgb;
float sqRough = 0.8;
float sqMetal = 0.0;
vec3 sqEmit = vec3( 0.0 );
vec2 sqFw = fwidth( vSqUv );
float sqPx = max( sqFw.x, sqFw.y );
float sqBlot = sqNoise( vSqW.xz * 0.9 + vSqW.y * 0.7 );
float sqSpeck = sqHash( floor( vSqUv * 28.0 ) + floor( vSqW.y * 28.0 ) );
if ( sqK < 0.5 ) {
	sqC *= 0.9 + 0.16 * sqBlot + 0.05 * ( sqSpeck - 0.5 );
	sqRough = 0.82;
} else if ( sqK < 1.5 ) {
	sqC *= 0.84 + 0.2 * sqBlot + mix( 0.3, 0.06, clamp( sqPx * 20.0, 0.0, 1.0 ) ) * ( sqSpeck - 0.5 );
	sqRough = 0.34;
} else if ( sqK < 2.5 ) {
	sqC *= 0.8 + 0.35 * sqBlot;
	sqRough = 0.42;
	sqMetal = 0.85;
} else if ( sqK < 3.5 ) {
	sqRough = 0.05;
	sqMetal = 1.0;
} else if ( sqK < 4.5 ) {
	sqRough = 0.04;
	sqMetal = 0.25;
	// Lights under the water: a soft glow, brightest toward the jets.
	sqEmit = vec3( 0.32, 0.62, 0.85 ) * ( 0.28 + 0.1 * sqBlot ) * cityLights;
} else if ( sqK < 5.5 ) {
	// Fish scales of glass tesserae (2.5 cm) in greens, gold and brown.
	vec2 q = vSqUv / 0.15;
	float row = floor( q.y );
	float off = mod( row, 2.0 ) * 0.5;
	vec2 cell = vec2( floor( q.x + off ), row );
	vec2 f = vec2( fract( q.x + off ), fract( q.y ) );
	float d = length( vec2( f.x - 0.5, f.y ) );
	if ( d > 0.62 ) { cell += vec2( step( 0.5, f.x ) * 2.0 - 1.0, -1.0 ); }
	float h = sqHash( cell * 1.7 );
	vec3 green = vec3( 0.02, 0.16, 0.06 );
	vec3 gold = vec3( 0.45, 0.3, 0.04 );
	vec3 brown = vec3( 0.13, 0.05, 0.015 );
	vec3 c = h < 0.45 ? green : ( h < 0.75 ? gold : brown );
	vec2 t = fract( vSqUv / 0.026 );
	float grout = 1.0 - smoothstep( 0.0, 0.12 + sqPx / 0.026, min( min( t.x, 1.0 - t.x ), min( t.y, 1.0 - t.y ) ) );
	grout = mix( grout, 0.3, clamp( sqPx / 0.02 - 0.5, 0.0, 1.0 ) );
	// Each tessera its own shade, some of the neighboring color mixed in.
	float sparkle = sqHash( floor( vSqUv / 0.026 ) );
	float other = sqHash( floor( vSqUv / 0.026 ) + 7.3 );
	c = mix( c, other < 0.5 ? gold : green, step( 0.72, sparkle ) );
	c *= 0.7 + 0.6 * other;
	sqC = mix( c, vec3( 0.3, 0.28, 0.24 ), grout * 0.6 );
	sqRough = 0.18;
	sqMetal = 0.2;
} else if ( sqK < 6.5 ) {
	sqRough = 0.3;
	sqEmit = vec3( 1.0, 0.8, 0.52 ) * 2.4 * cityLights;
} else if ( sqK < 7.5 ) {
	// Glazed tile: an eight-pointed star in cobalt on white, turquoise between.
	vec2 t = fract( vSqUv / 0.3 ) - 0.5;
	vec2 a = abs( t );
	float star = min( max( a.x, a.y ), ( a.x + a.y ) * 0.7071 );
	float inStar = 1.0 - smoothstep( 0.2 - sqPx * 2.0, 0.2 + sqPx * 2.0, star );
	float rim = 1.0 - smoothstep( 0.0, 0.03 + sqPx * 2.0, abs( star - 0.24 ) );
	vec3 c = mix( vec3( 0.02, 0.2, 0.32 ), vec3( 0.01, 0.04, 0.3 ), inStar );
	c = mix( c, vec3( 0.75, 0.75, 0.7 ), rim );
	float far = clamp( sqPx / 0.05 - 0.4, 0.0, 1.0 );
	sqC = mix( c, vec3( 0.06, 0.12, 0.3 ), far );
	sqRough = 0.25;
} else if ( sqK < 8.5 ) {
	sqRough = 0.12;
	sqMetal = 0.4;
} else if ( sqK < 9.5 ) {
	// Flowers: a speckle of reds, pinks and whites over leaves, 8 cm across.
	vec2 cell = floor( vSqW.xz / 0.08 );
	float h = sqHash( cell );
	float h2 = sqHash( cell + 17.0 );
	vec3 leaf = vec3( 0.03, 0.12, 0.02 ) * ( 0.7 + 0.6 * h2 );
	vec3 bloom = h2 < 0.4 ? vec3( 0.55, 0.03, 0.05 ) : ( h2 < 0.7 ? vec3( 0.6, 0.15, 0.3 ) : vec3( 0.7, 0.68, 0.6 ) );
	float far = clamp( sqPx / 0.06 - 0.5, 0.0, 1.0 );
	sqC = mix( mix( leaf, bloom, step( 0.55, h ) ), vec3( 0.2, 0.09, 0.06 ), far );
	sqRough = 0.9;
} else if ( sqK < 10.5 ) {
	sqRough = 0.15;
	sqMetal = 0.3;
	sqEmit = vec3( 1.0, 0.78, 0.5 ) * 0.9 * cityLights;
} else {
	// Lawn: clumps and blades.
	float blades = sqHash( floor( vSqW.xz / 0.05 ) );
	float clump = sqNoise( vSqW.xz * 1.3 );
	sqC = mix( vec3( 0.05, 0.11, 0.03 ), vec3( 0.11, 0.2, 0.05 ), clump ) * mix( 0.8 + 0.4 * blades, 1.0, clamp( sqPx / 0.04 - 0.5, 0.0, 1.0 ) );
	sqRough = 0.95;
}
diffuseColor.rgb = sqC;
`;

const WATER_NORMAL = /* glsl */ `
if ( sqK > 3.5 && sqK < 4.5 ) {
	vec2 pw = vSqW.xz;
	vec2 g = vec2( 0.0 );
	g += vec2( 0.8, 0.6 ) * cos( dot( pw, vec2( 0.8, 0.6 ) ) * 6.0 - time * 3.1 );
	g += vec2( -0.5, 0.86 ) * cos( dot( pw, vec2( -0.5, 0.86 ) ) * 8.5 - time * 3.7 );
	g += vec2( 0.95, -0.3 ) * cos( dot( pw, vec2( 0.95, -0.3 ) ) * 11.0 - time * 4.3 );
	vec3 wn = normalize( vec3( - g.x * 0.06, 1.0, - g.y * 0.06 ) );
	normal = normalize( ( viewMatrix * vec4( wn, 0.0 ) ).xyz );
}
`;

let shared: MeshStandardMaterial | null = null;

/** The shared material (made once). */
export function squareMaterial(): MeshStandardMaterial {
  if (shared) return shared;
  const material = new MeshStandardMaterial({ color: 0xffffff, roughness: 0.8, metalness: 0 });
  patchMaterial(material, 'fountain-square-solid', (shader) => {
    shader.uniforms.cityLights = cityLightUniforms.cityLights;
    shader.uniforms.time = waterUniforms.waterTime;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 tag;\nvarying vec4 vTag;\nvarying vec3 vSqW;\nvarying vec2 vSqUv;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvTag = tag;\nvSqUv = uv;\nvSqW = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${GLSL}`)
      .replace('#include <color_fragment>', `#include <color_fragment>\n${COLOR}`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = sqRough;')
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nmetalnessFactor = sqMetal;')
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>\n${WATER_NORMAL}`)
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += sqEmit;');
  });
  // After ours: the floodlight reads the color we set.
  addFloodlight(material, 0.5, 7);
  addSkyReflection(material, 1.6);
  shared = material;
  return material;
}
