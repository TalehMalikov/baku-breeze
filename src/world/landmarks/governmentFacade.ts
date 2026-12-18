import type { MeshStandardMaterial } from 'three';
import { cityLightUniforms, patchMaterial } from '../../render/patches';
import { stoneMaterial } from './stone';

/**
 * The facade drawing of Government House, read by the shader from the `tag`
 * attribute: x is the kind of surface below, y, z and w its parameters (face
 * length, grid start and pitch, a base height or a variant). Heights are
 * meters above the square in front of the building.
 */
export const KIND = {
  trim: 0, // plain dressed stone: cornices, bands, pilasters, parapets
  block: 1, // (s0, pitch, bays): the office floors, windows and hexagonal attic windows
  podium: 2, // (length, variant): the stone base with pairs of pointed windows
  tier: 3, // (length, base, type): a tower tier's wall, with hexagonal windows and the arch over its middle bay
  loggia: 4, // (width, base, type): the back wall of an opening, in shade
  reveal: 5, // the jambs, soffits and floors of openings
  roof: 6,
  court: 7, // (s0, pitch, bays): the courtyard front's lower floors, with tall round-headed windows
  attic: 8, // (length, base): the towers' attic, a frieze of pointed blind arches
  column: 9, // (-, base): columns, lit from their feet at night
  crown: 10, // merlons, finials and pinnacles, which catch the light along the top at night
  balustrade: 11, // (length, base)
  terrace: 12, // (length): the terrace wall facing the square, with roundels and two gates
  green: 13, // the green glass pyramids on the towers
  paving: 14,
  lawn: 15,
  pylon: 16, // (length, base): the flag pylon's front, with the state emblem
  pavilion: 17, // (length, variant): the low wings and the tribune's walls
  cornice: 18, // (-, bottom, top): a cornice band with dentils under it
} as const;

/** Loggia back-wall types. */
export const LOGGIA = { arcade: 0, gallery: 1, narrow: 2, middle: 3 } as const;

export const LEVEL = {
  podium: 10.8, // the arcade floor, on top of the stone base
  arcadeTop: 22.0,
  cornice: 23.2, // top of the arcade's cornice: the upper floors and the towers' tiers start here
  tier1Top: 34.6,
  tier2: 35.2,
  tier2Top: 46.4,
  attic: 47.4,
  atticTop: 50.4,
  blockCornice: 41.5,
  blockTop: 42.6,
  parapet: 43.0,
  terrace: 8.0,
  lowPodium: 5.9,
  steps: 2.6,
  platform: 4.2,
} as const;

const f = (v: number) => v.toFixed(2);
const K = Object.fromEntries(Object.entries(KIND).map(([k, v]) => [k, `${v}.0`])) as Record<keyof typeof KIND, string>;
const L = LEVEL;

/** The limestone material with the facade drawn on it (y0: the square's height, so heights are measured from it). */
export function governmentMaterial(y0: number): MeshStandardMaterial {
  // Bigger ashlar than the Old City's: courses of about 0.6 m.
  const material = stoneMaterial('limestone', { tint: 0xffffff, scale: 1.5, roughness: 0.82 });
  patchMaterial(material, `government-house-${f(y0)}`, (shader) => {
    shader.uniforms.cityLights = cityLightUniforms.cityLights;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 tag;\nvarying vec4 vTag;\nvarying vec2 vGovUv;\nvarying vec3 vGovW;')
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>\nvTag = tag;\nvGovUv = uv;\nvGovW = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;\nvGovW.y -= ${f(y0)};`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${GLSL}`)
      .replace(
        '#include <map_fragment>',
        /* glsl */ `#include <map_fragment>
	GovSurface gov = govFacade( diffuseColor.rgb, vGovUv, vGovW, vTag );
	diffuseColor.rgb = gov.albedo;`,
      )
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n\troughnessFactor = mix( roughnessFactor, gov.rough, gov.roughMix );')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n\ttotalEmissiveRadiance += gov.emissive * cityLights;');
  });
  return material;
}

const GLSL = /* glsl */ `
varying vec4 vTag;
varying vec2 vGovUv;
varying vec3 vGovW;

struct GovSurface {
	vec3 albedo;
	float rough;
	float roughMix;
	vec3 emissive;
};

float govHash( vec2 p ) {
	vec3 p3 = fract( vec3( p.xyx ) * 0.1031 );
	p3 += dot( p3, p3.yzx + 33.33 );
	return fract( ( p3.x + p3.y ) * p3.z );
}
// Coverage of a box (half sizes hs around c), antialiased over the pixel size fw.
float govBox( vec2 p, vec2 c, vec2 hs, vec2 fw ) {
	vec2 d = abs( p - c ) - hs;
	vec2 m = 1.0 - smoothstep( -fw, fw, d );
	return m.x * m.y;
}
float govLine( float y, float at, float w, float fw ) {
	return 1.0 - smoothstep( w - fw, w + fw, abs( y - at ) );
}
// A round (rise = hw) or pointed (rise > hw) arch: jambs at cx +- hw from y0 up to the springing ys.
float govArch( vec2 p, float cx, float y0, float ys, float hw, float rise, vec2 fw ) {
	float body = govBox( p, vec2( cx, ( y0 + ys ) * 0.5 ), vec2( hw, ( ys - y0 ) * 0.5 ), fw );
	float r = ( hw * hw + rise * rise ) / ( 2.0 * hw );
	float dl = r - length( p - vec2( cx - hw + r, ys ) );
	float dr = r - length( p - vec2( cx + hw - r, ys ) );
	float head = smoothstep( -fw.x, fw.x, min( dl, dr ) ) * step( ys, p.y );
	return max( body, head );
}
// A hexagon with corners left and right: negative inside.
float govHex( vec2 p, float R ) {
	p = abs( p );
	return max( p.y - R * 0.866, p.x * 0.866 + p.y * 0.5 - R * 0.866 );
}
// Wall-washers at the foot of a wall, every pitch meters from off: bright pools spreading upward.
float govWash( float s, float h, float base, float pitch, float off, float reach ) {
	float d = h - base;
	if ( d < 0.0 ) return 0.0;
	float ds = ( fract( ( s - off ) / pitch + 0.5 ) - 0.5 ) * pitch;
	float w = 0.3 + 0.38 * d;
	return exp( - ds * ds / ( w * w ) ) * exp( - d / reach ) * ( 1.6 / ( 1.0 + 0.25 * d ) );
}

// Glass and frame cover of one wooden window (bottom middle at the origin); returns the stone's shading around it.
float govWindow( vec2 p, float hw, float ht, vec2 fw, float near, inout float glass, inout float frame, inout float dim ) {
	float outer = govBox( p, vec2( 0.0, ht * 0.5 ), vec2( hw, ht * 0.5 ), fw );
	float fr = 0.075;
	float inner = govBox( p, vec2( 0.0, ht * 0.5 ), vec2( hw - fr, ht * 0.5 - fr ), fw );
	float bars = max( govLine( p.x, 0.0, 0.03, fw.x ), govLine( p.y, ht * 0.7, 0.03, fw.y ) ) * near;
	float g = inner * ( 1.0 - bars );
	glass = max( glass, g );
	frame = max( frame, outer - g );
	dim *= 1.0 - 0.4 * outer * smoothstep( ht - 0.4, ht, p.y ) * near; // the lintel's shadow on the glass
	float surround = govBox( p, vec2( 0.0, ht * 0.5 ), vec2( hw + 0.15, ht * 0.5 + 0.1 ), fw ) - outer;
	float sill = govBox( p, vec2( 0.0, -0.08 ), vec2( hw + 0.2, 0.07 ), fw );
	float under = govBox( p, vec2( 0.0, -0.19 ), vec2( hw + 0.18, 0.05 ), fw );
	return 1.0 + ( 0.06 * surround + 0.1 * sill - 0.3 * under ) * near;
}
// A round-headed or pointed window with a frame, glazing bars every bar meters (bottom middle at the origin).
float govArchWindow( vec2 p, float hw, float ys, float rise, vec2 fw, float near, float bar, inout float glass, inout float frame ) {
	float outer = govArch( p, 0.0, 0.0, ys, hw, rise, fw );
	float inner = govArch( p, 0.0, 0.07, ys, hw - 0.07, rise - 0.03, fw );
	float bars = max( govLine( fract( p.x / bar + 0.5 ) * bar, bar * 0.5, 0.025, fw.x ), govLine( fract( p.y / ( bar * 1.25 ) ) * bar * 1.25, 0.0, 0.025, fw.y ) ) * near;
	float g = inner * ( 1.0 - bars );
	glass = max( glass, g );
	frame = max( frame, outer - g );
	float surround = govArch( p, 0.0, -0.1, ys, hw + 0.16, rise + 0.16, fw ) - outer;
	return 1.0 + 0.07 * surround * near;
}

GovSurface govFacade( vec3 stone, vec2 uv, vec3 world, vec4 tag ) {
	float kind = floor( tag.x + 0.5 );
	float h = world.y;
	float s = uv.x;
	vec2 fw = max( fwidth( uv ), vec2( 1e-4 ) );
	if ( kind == ${K.roof} || kind == ${K.paving} || kind == ${K.lawn} ) fw = max( fwidth( world.xz ), vec2( 1e-4 ) );
	float far = smoothstep( 0.16, 0.42, max( fw.x, fw.y ) );
	float near = 1.0 - far;
	float shade = 1.0; // multiplies the stone
	float dim = 1.0; // multiplies everything
	float glass = 0.0;
	float frame = 0.0;
	float avgGlass = 0.0;
	float avgFrame = 0.0;
	vec2 cell = vec2( -1.0 );
	float flood = 0.0; // floodlight on the stone at night
	float glow = 0.0; // light from inside the loggias
	vec3 tint = vec3( -1.0 );
	float tintRough = 0.9;

	if ( kind == ${K.block} ) {
		float x0 = s - tag.y;
		float pitch = tag.z;
		float bays = tag.w;
		float bi = floor( x0 / pitch );
		float x = x0 - ( bi + 0.5 ) * pitch;
		float inGrid = step( 0.0, bi ) * step( bi, bays - 1.0 );
		if ( h > 23.5 && h < 37.3 ) {
			float row = clamp( floor( ( h - 23.8 + 0.8 ) / 3.7 ), 0.0, 3.0 );
			float y = h - 23.8 - row * 3.7;
			float g = 0.0, fr = 0.0;
			float sh = govWindow( vec2( x, y ), 0.69, 2.1, fw, near, g, fr, dim );
			glass = g * inGrid;
			frame = fr * inGrid;
			shade *= mix( 1.0, sh, inGrid );
			cell = vec2( bi, row );
			avgGlass = 0.22 * inGrid;
			avgFrame = 0.09 * inGrid;
		}
		// Hexagonal windows on every other pier line, under the cornice.
		float m = floor( x0 / pitch + 0.5 );
		float hexOn = step( 0.5, mod( m, 2.0 ) ) * step( 1.0, m ) * step( m, bays - 1.0 );
		vec2 q = vec2( x0 - m * pitch, h - 39.9 );
		float dh = govHex( q, 0.86 );
		float hexOuter = 1.0 - smoothstep( -fw.x, fw.x, dh );
		float hexGlass = 1.0 - smoothstep( -fw.x, fw.x, dh + 0.1 );
		float hexStone = ( 1.0 - smoothstep( -fw.x, fw.x, dh - 0.14 ) ) - hexOuter;
		glass = max( glass, hexGlass * hexOn );
		frame = max( frame, ( hexOuter - hexGlass ) * hexOn );
		shade *= 1.0 + 0.08 * hexStone * hexOn * near;
		if ( h > 38.5 && h < 41.4 ) {
			avgGlass = 0.08;
			avgFrame = 0.04;
			cell = vec2( m, 9.0 );
		}
		// String course under the hexagons, and faint pier lines.
		shade *= 1.0 - 0.18 * govLine( h, 38.15, 0.07, fw.y ) * near;
		shade *= 1.0 + 0.1 * govLine( h, 38.28, 0.06, fw.y ) * near;
		shade *= 1.0 - 0.05 * govLine( abs( x ), pitch * 0.5, 0.04, fw.x ) * near * inGrid * step( h, 37.6 );
		flood = 0.05 + 0.55 * govWash( x0, h, ${f(L.cornice)}, pitch, 0.0, 5.0 ) + 0.5 * govWash( x0, h, 38.3, pitch * 2.0, pitch, 2.2 );
	} else if ( kind == ${K.court} ) {
		float x0 = s - tag.y;
		float pitch = tag.z;
		float bays = tag.w;
		float bi = floor( x0 / pitch );
		float x = x0 - ( bi + 0.5 ) * pitch;
		float inGrid = step( 0.0, bi ) * step( bi, bays - 1.0 );
		float g = 0.0, fr = 0.0;
		float sh = 1.0;
		if ( h < 14.6 ) sh = govWindow( vec2( x, h - 11.5 ), 0.62, 2.6, fw, near, g, fr, dim );
		else sh = govArchWindow( vec2( x, h - 15.4 ), 0.72, 4.1, 0.72, fw, near, 0.48, g, fr );
		glass = g * inGrid;
		frame = fr * inGrid;
		shade *= mix( 1.0, sh, inGrid );
		cell = vec2( bi, h < 14.6 ? 20.0 : 21.0 );
		avgGlass = 0.24 * inGrid;
		avgFrame = 0.09 * inGrid;
		shade *= 1.0 - 0.2 * govLine( h, 15.05, 0.06, fw.y ) * near;
		flood = 0.05 + 0.6 * govWash( x0, h, ${f(L.podium)}, pitch, 0.0, 5.0 );
	} else if ( kind == ${K.podium} ) {
		float len = tag.y;
		// Bigger, rougher blocks: deeper horizontal joints every 0.75 m.
		shade *= 1.0 - 0.22 * govLine( fract( h / 0.75 ) * 0.75, 0.0, 0.025, fw.y ) * near;
		float g = 0.0, fr = 0.0;
		if ( tag.z < 0.5 ) {
			// Three pairs of pointed windows high up the base of a tower.
			float k = clamp( floor( ( s - len * 0.5 ) / 5.35 + 0.5 ), -1.0, 1.0 );
			float x = s - len * 0.5 - k * 5.35;
			float xp = abs( x ) - 0.6;
			shade *= govArchWindow( vec2( xp, h - 6.8 ), 0.4, 1.45, 0.55, fw, near, 0.4, g, fr );
			cell = vec2( k, 30.0 + sign( x ) );
			avgGlass = 0.03;
		} else {
			// Pairs of windows on two floors under the arcade, one pair to each arch.
			float pitch = tag.w;
			float k = floor( s / pitch );
			float x = s - ( k + 0.5 ) * pitch;
			float xp = abs( x ) - 0.62;
			float row = h < 5.6 ? 0.0 : 1.0;
			shade *= govWindow( vec2( xp, h - ( row < 0.5 ? 2.6 : 6.3 ) ), 0.42, 1.6, fw, near, g, fr, dim );
			cell = vec2( k * 2.0 + sign( x ), 32.0 + row );
			avgGlass = 0.06;
		}
		glass = g;
		frame = fr;
		avgFrame = avgGlass * 0.4;
		flood = 0.06 + 0.7 * govWash( s, h, 0.0, 4.0, 2.0, 4.0 ) + 0.5 * govWash( s, h, ${f(L.lowPodium)}, 2.7, 1.35, 3.0 );
	} else if ( kind == ${K.tier} ) {
		float len = tag.y;
		float hb = tag.z;
		float type = tag.w;
		vec2 p = vec2( s - len * 0.5, h - hb );
		if ( type > 0.5 ) {
			// The round arch over the middle bay, above the entablature, with a fanlight in it.
			float ys = 7.7;
			float hood = govArch( p, 0.0, ys, ys, 2.55, 2.55, fw );
			float ring = govArch( p, 0.0, ys, ys, 2.85, 2.85, fw ) - hood;
			shade *= 1.0 - 0.18 * hood + 0.06 * ring * near;
			float g = 0.0, fr = 0.0;
			govArchWindow( vec2( p.x, p.y - ys - 0.12 ), 1.45, 0.0, 1.45, fw, near, 0.72, g, fr );
			// Two hexagonal windows high on the corners of the face.
			float hx = len * 0.5 - ( type < 1.5 ? 3.1 : 3.4 );
			vec2 q = vec2( abs( p.x ) - hx, p.y - 9.35 );
			float dh = govHex( q, 0.72 );
			float hexOuter = 1.0 - smoothstep( -fw.x, fw.x, dh );
			float hexGlass = 1.0 - smoothstep( -fw.x, fw.x, dh + 0.09 );
			float hexStone = ( 1.0 - smoothstep( -fw.x, fw.x, dh - 0.13 ) ) - hexOuter;
			shade *= 1.0 + 0.08 * hexStone * near;
			glass = max( g, hexGlass );
			frame = max( fr, hexOuter - hexGlass );
			cell = vec2( sign( p.x ) + 3.0 * step( 8.5, p.y ), 40.0 + hb );
			avgGlass = p.y > 7.6 ? 0.1 : 0.0;
			avgFrame = avgGlass * 0.4;
		}
		flood = 0.05 + 0.6 * govWash( p.x, p.y, 0.0, len / 6.0, 0.0, 4.5 ) + 0.45 * govWash( p.x, p.y, 7.6, len / 4.0, len / 8.0, 2.4 );
	} else if ( kind == ${K.loggia} ) {
		// Back walls of openings, in shade (no light reaches them but from outside).
		float hb = tag.z;
		float type = tag.w;
		vec2 p = vec2( s, h - hb );
		float g = 0.0, fr = 0.0;
		shade *= 0.74;
		if ( type < 0.5 ) {
			// The towers' arcade: a tall window, and a fanlight under the arch.
			shade *= govWindow( p - vec2( 0.0, 0.25 ), 0.95, 3.8, fw, near, g, fr, dim );
			govArchWindow( p - vec2( 0.0, 6.45 ), 1.3, 0.0, 1.3, fw, near, 0.65, g, fr );
			shade *= 1.0 - 0.2 * govLine( p.y, 5.3, 0.08, fw.y ) * near;
		} else if ( type < 1.5 ) {
			// The galleries: a fanlight, a balcony and two windows below it.
			govArchWindow( p - vec2( 0.0, 6.0 ), 1.0, 0.0, 1.0, fw, near, 0.5, g, fr );
			shade *= govWindow( p - vec2( 0.0, 3.0 ), 0.72, 2.4, fw, near, g, fr, dim );
			shade *= govWindow( p - vec2( 0.0, 0.2 ), 0.72, 2.1, fw, near, g, fr, dim );
			shade *= 1.0 - 0.25 * govBox( p, vec2( 0.0, 5.55 ), vec2( 1.3, 0.07 ), fw ) * near;
		} else if ( type < 2.5 ) {
			// The towers' open loggias: a narrow door at the back.
			govArchWindow( p - vec2( 0.0, 0.0 ), 0.48, 2.8, 0.55, fw, near, 0.48, g, fr );
			shade *= 0.85;
		} else {
			// The middle bay: a tall pointed window with glazing bars, under a band of little arches.
			shade = 0.9;
			govArchWindow( p - vec2( 0.0, 0.35 ), 1.2, 4.3, 1.35, fw, near, 0.6, g, fr );
			float teeth = govLine( fract( p.x / 0.42 ) * 0.42, 0.21, 0.08, fw.x ) * govBox( p, vec2( 0.0, 6.15 ), vec2( 1.4, 0.18 ), fw );
			shade *= 1.0 - 0.3 * teeth * near;
		}
		glass = g;
		frame = fr;
		cell = vec2( floor( world.x * 0.5 ) + floor( world.z * 0.5 ) * 7.0, 50.0 + hb );
		avgGlass = 0.22;
		avgFrame = 0.1;
		glow = type > 2.5 ? 0.35 : 0.5;
	} else if ( kind == ${K.reveal} ) {
		shade *= 0.84;
		glow = 0.45;
	} else if ( kind == ${K.roof} ) {
		shade *= 0.66;
		tint = vec3( 0.42, 0.4, 0.37 );
		tintRough = 0.95;
	} else if ( kind == ${K.attic} ) {
		float len = tag.y;
		float hb = tag.z;
		vec2 p = vec2( s - len * 0.5, h - hb );
		float n = max( floor( len / 1.3 ), 3.0 );
		float pitch = len / n;
		float k = floor( ( s - 0.0 ) / pitch );
		float x = s - ( k + 0.5 ) * pitch;
		float blind = govArch( vec2( x, p.y ), 0.0, 0.45, 1.95, 0.4, 0.62, fw );
		float edge = govArch( vec2( x, p.y ), 0.0, 0.35, 1.95, 0.5, 0.75, fw ) - blind;
		float open = step( abs( k - ( n - 1.0 ) * 0.5 ), 1.01 );
		shade *= 1.0 - mix( 0.2, 0.75, open ) * blind;
		shade *= 1.0 + 0.06 * edge * near;
		flood = 0.12 + 0.6 * govWash( s, p.y, 0.0, pitch * 2.0, pitch, 2.2 );
	} else if ( kind == ${K.column} ) {
		flood = 0.15 + 0.9 * exp( - max( h - tag.z, 0.0 ) / 4.5 );
	} else if ( kind == ${K.crown} ) {
		flood = 0.6;
	} else if ( kind == ${K.balustrade} ) {
		// Vase-shaped balusters 0.3 m apart between a plinth and a handrail.
		float y = h - tag.z;
		float x = ( fract( s / 0.3 ) - 0.5 ) * 0.3;
		float r = 0.055 + 0.05 * sin( clamp( ( y - 0.12 ) / 0.68, 0.0, 1.0 ) * 3.1416 * 1.15 );
		float post = 1.0 - smoothstep( r - fw.x, r + fw.x, abs( x ) );
		float rails = 1.0 - step( 0.12, y ) * step( y, 0.82 );
		float solid = max( post, rails );
		shade *= mix( 0.3, 1.0, mix( solid, 0.65, far ) );
		flood = 0.35;
	} else if ( kind == ${K.terrace} ) {
		float len = tag.y;
		// Roundels in a row under a zigzag frieze, and the cornice.
		float pitch = len / 8.0;
		float k = floor( s / pitch );
		vec2 q = vec2( s - ( k + 0.5 ) * pitch, h - 7.05 );
		float rr = length( q );
		shade *= 1.0 - 0.3 * ( 1.0 - smoothstep( 0.48 - fw.x, 0.48 + fw.x, rr ) ) * ( 0.55 + 0.45 * sin( rr * 38.0 ) ) * near;
		shade *= 1.0 + 0.16 * govLine( rr, 0.53, 0.05, fw.x ) * near;
		shade *= 1.0 - 0.25 * govLine( rr, 0.6, 0.025, fw.x ) * near;
		float zig = abs( fract( s / 0.5 ) - 0.5 ) * 0.36;
		shade *= 1.0 - 0.25 * govLine( h, 7.72 + zig, 0.03, fw.y ) * step( 7.6, h ) * step( h, 8.05 ) * near;
		shade *= 1.0 - 0.3 * govLine( h, 8.08, 0.05, fw.y );
		// The two gates: pointed arches closed by iron grilles, with a hood over each.
		float gx = s < len * 0.5 ? 4.7 : len - 4.7;
		vec2 gp = vec2( s - gx, h );
		float gate = govArch( gp, 0.0, 0.0, 3.2, 1.9, 1.45, fw );
		vec2 lat = abs( fract( vec2( gp.x + gp.y, gp.x - gp.y ) / 0.42 ) - 0.5 );
		float bars = 1.0 - smoothstep( 0.06, 0.1, min( lat.x, lat.y ) );
		shade *= mix( 1.0, mix( 0.1, 0.32, bars * near ), gate );
		shade *= 1.0 + 0.1 * ( govArch( gp, 0.0, -0.2, 3.2, 2.15, 1.7, fw ) - gate ) * near;
		shade *= 1.0 - 0.3 * govBox( gp, vec2( 0.0, 5.45 ), vec2( 2.6, 0.08 ), fw ) * near;
		shade *= 1.0 + 0.12 * govBox( gp, vec2( 0.0, 5.6 ), vec2( 2.6, 0.08 ), fw ) * near;
		// Two little pointed windows either side of the pylon.
		float wx = abs( s - len * 0.5 ) - 7.9;
		float g = 0.0, fr = 0.0;
		shade *= govArchWindow( vec2( wx, h - 4.25 ), 0.32, 0.6, 0.42, fw, near, 0.32, g, fr );
		glass = g;
		frame = fr;
		flood = 0.06 + 0.7 * govWash( s, h, ${f(L.steps)}, 3.85, 1.9, 3.5 );
	} else if ( kind == ${K.green} ) {
		tint = vec3( 0.05, 0.23, 0.17 );
		tintRough = 0.25;
		flood = 0.0;
	} else if ( kind == ${K.paving} ) {
		vec2 q = world.xz / 1.2;
		vec2 j = abs( fract( q ) - 0.5 );
		float joint = 1.0 - smoothstep( 0.47, 0.49, max( j.x, j.y ) );
		shade *= mix( 0.86, 1.0, mix( joint, 0.95, far ) ) * ( 0.94 + 0.08 * govHash( floor( q ) ) );
		flood = 0.08;
	} else if ( kind == ${K.lawn} ) {
		float n = govHash( floor( world.xz * 3.0 ) ) * 0.15 + govHash( floor( world.xz * 0.7 ) ) * 0.12;
		tint = vec3( 0.075, 0.16, 0.04 ) * ( 0.88 + n );
		tintRough = 0.95;
	} else if ( kind == ${K.pylon} ) {
		float len = tag.y;
		float hb = tag.z;
		vec2 p = vec2( s - len * 0.5, h - hb );
		float ax = abs( p.x );
		// Pilasters at the edges, louvred panels, a band of little brackets and the emblem.
		shade *= 1.0 + 0.08 * step( len * 0.5 - 0.65, ax ) * near;
		shade *= 1.0 - 0.1 * govLine( ax, len * 0.5 - 0.65, 0.03, fw.x ) * near;
		float panel = govBox( vec2( ax, p.y ), vec2( len * 0.5 - 1.35, 3.9 ), vec2( 0.42, 3.0 ), fw );
		shade *= 1.0 - 0.45 * panel * govLine( fract( p.y / 0.26 ) * 0.26, 0.05, 0.04, fw.y ) * near;
		float bracket = govBox( p, vec2( 0.0, 6.6 ), vec2( len * 0.5 - 2.3, 0.35 ), fw );
		shade *= 1.0 - 0.45 * bracket * step( 0.5, fract( p.x / 0.62 ) ) * near;
		float rr = length( p - vec2( 0.0, 4.6 ) );
		float ang = rr > 1e-3 ? atan( p.y - 4.6, p.x ) : 0.0;
		float star = mix( 0.72, 0.42, abs( fract( ang * 8.0 / 6.2832 ) - 0.5 ) * 2.0 );
		shade *= 1.0 - 0.3 * ( 1.0 - smoothstep( 0.9 - fw.x, 0.9 + fw.x, rr ) ) * near;
		shade *= 1.0 + 0.25 * ( 1.0 - smoothstep( star - fw.x, star + fw.x, rr ) ) * near;
		flood = 0.08 + 0.8 * govWash( p.x, p.y, 0.0, len / 3.0, len / 6.0, 5.0 );
	} else if ( kind == ${K.pavilion} ) {
		float len = tag.y;
		shade *= 1.0 - 0.18 * govLine( fract( h / 0.62 ) * 0.62, 0.0, 0.02, fw.y ) * near;
		if ( tag.z > 0.5 && tag.z < 1.5 ) {
			// Arched openings in the low wings, in deep shade.
			float a1 = govArch( vec2( s - ( len - 1.6 ), h ), 0.0, 0.0, 2.3, 0.55, 0.75, fw );
			float a2 = govArch( vec2( s - ( len - 3.6 ), h ), 0.0, 0.0, 2.3, 0.55, 0.75, fw );
			float a3 = govArch( vec2( s - len * 0.42, h ), 0.0, 0.0, 2.5, 0.95, 1.05, fw );
			shade *= 1.0 - 0.8 * max( max( a1, a2 ), a3 );
		} else if ( tag.z > 1.5 ) {
			// The platform under the pylon: three blind arches.
			float k = clamp( floor( ( s - len * 0.5 ) / 2.6 + 0.5 ), -1.0, 1.0 );
			float a = govArch( vec2( s - len * 0.5 - k * 2.6, h ), 0.0, 0.2, 1.9, 0.62, 0.62, fw );
			shade *= 1.0 - 0.25 * a * near;
		}
		shade *= 1.0 - 0.25 * govLine( h, ${f(L.lowPodium - 0.2)}, 0.05, fw.y ) * near;
		flood = 0.06 + 0.7 * govWash( s, h, 0.0, 3.2, 1.6, 3.2 );
	} else if ( kind == ${K.cornice} ) {
		// Dentils under the cornice's crown moulding.
		float y = ( h - tag.z ) / max( tag.w - tag.z, 0.1 );
		float teeth = step( y, 0.42 ) * step( 0.08, y ) * step( 0.5, fract( s / 0.32 ) );
		shade *= 1.0 - 0.32 * teeth * near;
		shade *= 1.0 + 0.08 * step( 0.72, y );
		flood = 0.35;
	} else {
		flood = 0.25;
	}

	glass = mix( glass, avgGlass, far );
	frame = mix( frame, avgFrame, far );

	// Honey-coloured Absheron limestone, block by block a little lighter or darker than its neighbours.
	// (Near by, a little more contrast than the texture's own; far off, less, so its courses don't band.)
	float tl = dot( stone, vec3( 0.3, 0.5, 0.2 ) );
	float k = 1.0 + ( tl / 0.46 - 1.0 ) * mix( 1.15, 0.55, far );
	vec3 base = vec3( 0.6, 0.43, 0.24 ) * clamp( k, 0.7, 1.3 ) * shade;
	vec3 albedo = base;
	albedo = mix( albedo, vec3( 0.19, 0.11, 0.055 ), frame );
	albedo = mix( albedo, vec3( 0.03, 0.035, 0.04 ) * ( 1.0 + far ), glass );
	albedo *= dim;
	float rough = 0.82;
	float roughMix = 0.0;
	if ( tint.x >= 0.0 ) {
		albedo = tint * shade;
		rough = tintRough;
		roughMix = 1.0;
	}
	roughMix = max( roughMix, max( glass, frame ) );
	rough = mix( rough, mix( 0.55, 0.1, glass / max( glass + frame, 1e-3 ) ), max( glass, frame ) );

	// At night: warm floodlights on the stone, the loggias glowing, a few windows lit.
	vec3 warm = vec3( 1.0, 0.68, 0.38 );
	vec3 em = base * warm * ( flood * 0.42 + glow * 0.5 ) * ( 1.0 - glass ) * ( 1.0 - frame );
	float lit = step( govHash( cell + floor( world.xz * 0.03 ) ), 0.16 ) * step( 0.0, cell.y );
	vec3 room = mix( vec3( 1.0, 0.78, 0.5 ), vec3( 0.85, 0.92, 1.0 ), step( 0.7, govHash( cell.yx + 3.1 ) ) );
	em += room * glass * mix( lit, 0.16, far ) * 0.28;
	GovSurface o;
	o.albedo = albedo;
	o.rough = rough;
	o.roughMix = roughMix;
	o.emissive = em;
	return o;
}
`;
