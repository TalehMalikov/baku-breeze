import {
  CanvasTexture,
  Color,
  DoubleSide,
  LinearFilter,
  LinearMipmapLinearFilter,
  MeshStandardMaterial,
  NoColorSpace,
  SRGBColorSpace,
  Vector3,
} from 'three';
import { addLampLight } from '../../render/lampLight';
import { addFloodlight, cityLightUniforms, patchMaterial } from '../../render/patches';

/**
 * The materials of the buildings along Bülbül Avenue (see bulbul/index.ts),
 * drawn in code. One opaque material draws every wall, window, shopfront,
 * sign, roof and stone trim of all of them in one draw call per mesh: what a
 * surface is comes from the vertex `tag` (MeshBuilder.tag), x being the kind:
 *
 *   wall   (palette, course height m or 0 for smooth render, 1 rusticated or
 *          2 an opening's reveal): sawn limestone laid in courses, each block a
 *          little lighter or darker; reveals in the opening's shade
 *   trim   (palette): dressed stone (cornices, surrounds, sills, pilasters)
 *   glass  (4 * id + frame, width, height): a window, uv meters from its bottom
 *          left; frame 0 white, 1 brown, 2 graphite, 3 bronze; casements and a
 *          transom drawn in; about half lit after dark, some behind curtains
 *   shop   (id, width, height): shop glass between thin frames, bright at night
 *   dark   deep shadow (the backs of openings, doorways)
 *   roof   (0 bitumen, 1 zinc standing seam, 2 slate)
 *   sign   (row of the sign atlas): uv 0..1 across the sign, lit at night
 *   metal  (palette): painted steel (canopies, frames)
 *   back   (palette, storey m, bay m): a plain wall with windows painted on, for
 *          courtyard sides; uv meters along it and above its foot
 *   awning (palette): fabric
 *   marble (palette): polished stone accents
 *
 * Colors come from a palette (PAL), measured off the reference photos.
 */

export const BK = { wall: 0, trim: 1, glass: 2, shop: 3, dark: 4, roof: 5, sign: 6, metal: 7, back: 8, awning: 9, marble: 10 } as const;

/** Window frame colors (glass tag y = 4 * id + frame). */
export const FRAME = { white: 0, brown: 1, graphite: 2, bronze: 3 } as const;

/** Palette entries (sRGB hex), indexed by the tags' y. */
export const PAL = {
  sahil: 0, // Sahil İncisi: warm cream limestone, honey in the sun
  white: 1, // the white tower by the garden: white stone panels
  seamen: 2, // the House of Seamen: brown-sand sawn limestone
  sand: 3, // a paler, greyer sand limestone
  brownStone: 4, // weathered brown-grey limestone
  butter: 5, // Bülbül 11: butter-yellow render
  trimWhite: 6, // white trim and ornament
  marbleRed: 7, // the white tower's red-brown marble
  marbleDark: 8, // dark grey marble and granite
  hotel: 9, // the hotel's beige stone
  granite: 10, // dark polished granite
  graphite: 11, // graphite metal
  bronze: 12, // dark bronze shopfront metal
  red: 13, // red awning fabric
  cream: 14, // cream render
  steel: 15, // light grey steel
} as const;

const PALETTE = [
  '#d9c7a0', // sahil
  '#e9e8e3', // white
  '#b39c7f', // seamen
  '#cdbd9c', // sand
  '#a8957d', // brownStone
  '#e2d29d', // butter
  '#ebe6d9', // trimWhite
  '#8e4c3a', // marbleRed
  '#3b3d41', // marbleDark
  '#d3c6ab', // hotel
  '#3a3836', // granite
  '#2d3033', // graphite
  '#3a322c', // bronze
  '#b32a2a', // red
  '#e4dac3', // cream
  '#a9adb0', // steel
];

/** The sign atlas: rows of shop signs, 2 columns by 16 rows of 512 x 64 pixels. */
export const SIGNS = [
  // [text, background, letters]
  ['MARKET', '#1d5c3a', '#ffffff'],
  ['APTEK', '#ffffff', '#1a8a3c'],
  ['OPTİKA', '#18324f', '#f1f1f1'],
  ['BANK', '#5b1d6e', '#ffffff'],
  ['ƏTİR EVİ', '#111111', '#e9d7a0'],
  ['ZƏRGƏR', '#2b2420', '#e2c06a'],
  ['KAFE', '#6b3d22', '#f4e8d0'],
  ['RESTORAN', '#8e1c1c', '#ffffff'],
  ['MOBİL', '#e30613', '#ffffff'],
  ['GEYİM', '#f2f0ea', '#222222'],
  ['AYAQQABI', '#202833', '#f0f0f0'],
  ['KİTAB', '#234a7a', '#ffffff'],
  ['ÇİÇƏK', '#f6f3ee', '#b8325a'],
  ['TELEFON', '#ffd200', '#1a1a1a'],
  ['QƏNNADI', '#7a1f3d', '#ffe9c9'],
  ['SAAT', '#141414', '#d8d8d8'],
  ['BƏZƏK', '#e8e1d2', '#7c5a2c'],
  ['ÇAY EVİ', '#2e4b2a', '#f3e9c8'],
  ['KOSMETİKA', '#f4dfe6', '#7d2a4d'],
  ['TURİZM', '#0b6fa8', '#ffffff'],
  ['HOTEL', '#20262b', '#d9c48a'],
  ['ELEKTRONİKA', '#123b6b', '#ffffff'],
  ['ASSORTİ', '#c3161c', '#ffffff'],
  ['ŞİRNİYYAT', '#4a2c1a', '#f2d9a6'],
  ['BAKI METROPOLİTENİ', '#163a6b', '#ffffff'],
  ['SAHİL', '#163a6b', '#ffffff'],
  ['InterContinental', '#1c1c1c', '#e8dcc0'],
  ['DƏNİZÇİLƏR EVİ', '#2a2622', '#e6d6b0'],
  ['XALÇA', '#7c2420', '#f4e3c3'],
  ['DƏRMAN', '#ffffff', '#c8102e'],
  ['FOTO', '#262626', '#f5c400'],
  ['PARFÜM', '#000000', '#ffffff'],
] as const;
export const SIGN_ROWS = 16;

function signAtlas(): CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 64 * SIGN_ROWS;
  const g = canvas.getContext('2d')!;
  SIGNS.forEach(([text, bg, fg], i) => {
    const x = (i % 2) * 512;
    const y = Math.floor(i / 2) * 64;
    g.fillStyle = bg;
    g.fillRect(x, y, 512, 64);
    // A thin frame round the box.
    g.strokeStyle = 'rgba(0,0,0,0.35)';
    g.lineWidth = 3;
    g.strokeRect(x + 1.5, y + 1.5, 509, 61);
    g.fillStyle = fg;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    const italic = text === 'InterContinental' ? 'italic ' : '';
    let px = 40;
    g.font = `${italic}bold ${px}px Arial, sans-serif`;
    const w = g.measureText(text).width;
    if (w > 470) px = Math.floor((px * 470) / w);
    g.font = `${italic}bold ${px}px Arial, sans-serif`;
    g.fillText(text, x + 256, y + 34, 490);
  });
  const t = new CanvasTexture(canvas);
  t.colorSpace = SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

/** Index of a sign by its text (row-major in the atlas). */
export function signIndex(text: string): number {
  const i = SIGNS.findIndex((s) => s[0] === text);
  return i < 0 ? 0 : i;
}

const GLSL = /* glsl */ `
uniform vec3 bbPal[ 16 ];
uniform sampler2D bbSigns;
uniform float bbCity;
varying vec4 vBbTag;
varying vec2 vBbUv;
varying vec3 vBbW;
float bbHash( vec2 p ) {
	p = fract( p * vec2( 123.34, 456.21 ) );
	p += dot( p, p + 45.32 );
	return fract( p.x * p.y );
}
float bbHash3( vec3 p ) {
	p = fract( p * 0.3183099 + 0.1 );
	p *= 17.0;
	return fract( p.x * p.y * p.z * ( p.x + p.y + p.z ) );
}
float bbNoise( vec3 x ) {
	vec3 i = floor( x );
	vec3 f = fract( x );
	f = f * f * ( 3.0 - 2.0 * f );
	return mix( mix( mix( bbHash3( i ), bbHash3( i + vec3( 1, 0, 0 ) ), f.x ), mix( bbHash3( i + vec3( 0, 1, 0 ) ), bbHash3( i + vec3( 1, 1, 0 ) ), f.x ), f.y ),
	            mix( mix( bbHash3( i + vec3( 0, 0, 1 ) ), bbHash3( i + vec3( 1, 0, 1 ) ), f.x ), mix( bbHash3( i + vec3( 0, 1, 1 ) ), bbHash3( i + vec3( 1, 1, 1 ) ), f.x ), f.y ), f.z );
}
// 1 on a line of half-width w (meters) at distance d, antialiased over the pixel footprint fw.
float bbLine( float d, float w, float fw ) {
	return 1.0 - smoothstep( w - fw, w + fw, abs( d ) );
}
vec3 bbPalette( float i ) {
	int k = int( i + 0.5 );
	vec3 c = bbPal[ 0 ];
	for ( int j = 1; j < 16; j++ ) if ( j == k ) c = bbPal[ j ];
	return c;
}
`;

let shared: { facade: MeshStandardMaterial; iron: MeshStandardMaterial } | null = null;

/** The Bülbül buildings' materials, made once at startup (so the warm-up prepares them). */
export function bulbulMaterials(): { facade: MeshStandardMaterial; iron: MeshStandardMaterial } {
  if (shared) return shared;
  const pal = PALETTE.map((hex) => {
    const c = new Color(hex); // linear
    return new Vector3(c.r, c.g, c.b);
  });
  const signs = signAtlas();
  const facade = new MeshStandardMaterial({ color: 0xffffff, roughness: 0.86, metalness: 0 });
  facade.name = 'bulbul-facade';
  // Floodlit from below at night, as Baku lights its stone fronts.
  addFloodlight(facade, 0.16, 6);
  patchMaterial(facade, 'bulbul-facade', (shader) => {
    shader.uniforms.bbPal = { value: pal };
    shader.uniforms.bbSigns = { value: signs };
    shader.uniforms.bbCity = cityLightUniforms.cityLights;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 tag;\nvarying vec4 vBbTag;\nvarying vec2 vBbUv;\nvarying vec3 vBbW;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvBbTag = tag;\nvBbUv = uv;\nvBbW = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${GLSL}`)
      .replace(
        '#include <map_fragment>',
        /* glsl */ `#include <map_fragment>
	float bbKind = floor( vBbTag.x + 0.5 );
	vec2 bbFw = max( fwidth( vBbUv ), vec2( 1e-4 ) );
	float bbNear = 1.0 - smoothstep( 0.02, 0.08, max( bbFw.x, bbFw.y ) );
	float bbRough = -1.0;
	float bbRefl = 0.0;
	float bbMetal = 0.0;
	vec3 bbGlow = vec3( 0.0 );
	vec3 bbDay = vec3( 0.0 );
	// Slow patches of lighter and darker, warmer and greyer stone, so long walls don't repeat.
	float bbBig = bbNoise( vBbW / 17.0 + 3.1 );
	float bbMid = bbNoise( vBbW / 4.7 + 7.7 );
	float bbWeather = 0.8 + 0.28 * bbBig + 0.12 * bbMid;
	vec3 bbTint = mix( vec3( 1.03, 1.0, 0.95 ), vec3( 0.97, 0.99, 1.03 ), bbBig );
	vec2 uv = vBbUv;
	if ( bbKind == ${BK.wall}.0 || bbKind == ${BK.trim}.0 ) {
		vec3 base = bbPalette( vBbTag.y );
		float k = bbWeather;
		if ( bbKind == ${BK.wall}.0 && vBbTag.z > 0.01 ) {
			// Sawn limestone in courses: thin pale joints, every block its own shade.
			float course = vBbTag.z;
			float row = floor( uv.y / course );
			float bw = course * ( 2.2 + 0.8 * bbHash( vec2( row, 3.7 ) ) );
			float off = bbHash( vec2( row, 1.3 ) ) * bw;
			float col = floor( ( uv.x + off ) / bw );
			float fy = fract( uv.y / course ) * course;
			float fx = fract( ( uv.x + off ) / bw ) * bw;
			float joint = max( bbLine( min( fy, course - fy ), 0.004, bbFw.y ), bbLine( min( fx, bw - fx ), 0.004, bbFw.x ) );
			// Rusticated ground floors: deep V grooves along the courses.
			float groove = vBbTag.w > 0.5 && vBbTag.w < 1.5 ? bbLine( min( fy, course - fy ), 0.018, bbFw.y ) : 0.0;
			// Every block its own shade and a little warmer or greyer than the next.
			float rb = bbHash( vec2( row, col ) );
			k *= 0.87 + 0.2 * rb;
			base *= mix( vec3( 1.03, 1.0, 0.95 ), vec3( 0.96, 0.98, 1.02 ), bbHash( vec2( col, row ) + 5.1 ) );
			k *= 1.0 - ( 0.26 * joint + 0.45 * groove ) * bbNear;
		} else if ( bbKind == ${BK.trim}.0 ) {
			k *= 1.04 + 0.05 * bbNoise( vBbW * 3.3 );
		}
		// Grime down the walls from the sills and cornices: soft streaks running down.
		k *= 0.94 + 0.09 * bbNoise( vec3( vBbW.x * 1.7, vBbW.y * 0.25, vBbW.z * 1.7 ) );
		k *= 1.0 - 0.16 * smoothstep( 0.4, 0.85, bbNoise( vec3( ( vBbW.x + vBbW.z ) * 2.3, vBbW.y * 0.12, 5.0 ) ) );
		// Patches of soot, greyer and darker, and the splash of the street along the foot.
		float soot = smoothstep( 0.52, 0.85, bbNoise( vBbW / 3.1 + 11.0 ) );
		base = mix( base, base * vec3( 0.84, 0.82, 0.8 ), soot * 0.55 );
		if ( vGlow >= 0.0 ) k *= 0.84 + 0.16 * smoothstep( 0.1, 1.6, vGlow );
		// The sides of the openings stand in their own shade (the sun's shadow can't reach that far in).
		if ( bbKind == ${BK.wall}.0 && vBbTag.w > 1.5 ) k *= 0.6;
		diffuseColor.rgb = base * k * bbTint;
	} else if ( bbKind == ${BK.glass}.0 || bbKind == ${BK.shop}.0 ) {
		float w = vBbTag.z;
		float h = vBbTag.w;
		float id = bbKind == ${BK.glass}.0 ? floor( vBbTag.y / 4.0 ) : vBbTag.y;
		float frameKind = bbKind == ${BK.glass}.0 ? mod( vBbTag.y, 4.0 ) : 3.0;
		float r1 = bbHash( vec2( id, 7.1 ) );
		float r2 = bbHash( vec2( id, 2.9 ) );
		vec3 frameCol = frameKind < 0.5 ? vec3( 0.86, 0.86, 0.84 ) : frameKind < 1.5 ? vec3( 0.2, 0.12, 0.07 ) : frameKind < 2.5 ? vec3( 0.07, 0.075, 0.08 ) : vec3( 0.12, 0.1, 0.08 );
		float fr = bbKind == ${BK.glass}.0 ? 0.06 : 0.05;
		float frame = 0.0;
		frame = max( frame, 1.0 - step( fr, min( min( uv.x, w - uv.x ), min( uv.y, h - uv.y ) ) ) );
		if ( bbKind == ${BK.glass}.0 ) {
			// Casements: one, two or three across; a transom over tall windows.
			float n = w > 1.9 ? 3.0 : w > 0.85 ? 2.0 : 1.0;
			float cw = w / n;
			float mx = fract( uv.x / cw ) * cw;
			frame = max( frame, bbLine( min( mx, cw - mx ), 0.03, bbFw.x ) * step( fr, uv.x ) * step( uv.x, w - fr ) );
			if ( h > 1.5 ) frame = max( frame, bbLine( uv.y - h * 0.74, 0.03, bbFw.y ) );
		} else {
			float cw = w / max( 1.0, floor( w / 1.6 + 0.5 ) );
			float mx = fract( uv.x / cw ) * cw;
			frame = max( frame, bbLine( min( mx, cw - mx ), 0.025, bbFw.x ) );
			if ( h > 3.0 ) frame = max( frame, bbLine( uv.y - min( h - 0.8, 2.6 ), 0.03, bbFw.y ) );
		}
		frame *= bbNear * 0.85 + 0.15;
		// Behind the glass: dark rooms, some curtains or blinds; shops show goods under lights.
		vec3 room = vec3( 0.035, 0.04, 0.045 );
		float curtain = 0.0;
		if ( bbKind == ${BK.glass}.0 ) {
			// Net curtains or blinds behind some windows: soft folds, fading out where they would shimmer.
			float folds = mix( 0.85, 0.75 + 0.25 * sin( uv.x * 14.0 + r2 * 6.0 ), bbNear );
			curtain = step( 0.68, r1 ) * folds;
			room = mix( room, vec3( 0.36, 0.35, 0.32 ) * ( 0.7 + 0.5 * r2 ), curtain * 0.5 );
		} else {
			// A shop behind dark glass: a dim warm back wall lit from the ceiling, a few big
			// dark shelf units against it, a counter low down here and there.
			float cell = 2.6;
			float cu = uv.x / cell + r1 * 3.0;
			float ci = floor( cu );
			float cx = fract( cu );
			float shelfTop = min( 2.3, h - 0.55 );
			float unit = step( 0.16, cx ) * step( cx, 0.84 ) * step( uv.y, shelfTop ) * step( 0.3, bbHash( vec2( ci, id ) ) );
			float edge = step( 0.86, fract( uv.y / 0.6 ) ) * unit * bbNear;
			float counter = step( uv.y, 1.0 ) * step( 0.62, bbHash( vec2( ci, id + 3.0 ) ) );
			vec3 back = mix( vec3( 0.3, 0.27, 0.22 ), vec3( 0.27, 0.27, 0.26 ), r2 );
			room = back * ( 0.45 + 0.55 * smoothstep( 0.0, h, uv.y ) );
			room = mix( room, vec3( 0.06, 0.055, 0.05 ), unit );
			room = mix( room, vec3( 0.18, 0.15, 0.11 ), edge * 0.8 );
			room = mix( room, vec3( 0.045, 0.04, 0.035 ), counter );
			// Warm light from the ceiling along the top of the glass.
			room += vec3( 0.3, 0.2, 0.1 ) * smoothstep( h - 1.3, h - 0.2, uv.y ) * 0.5;
			room *= 0.36 + 0.16 * r1;
		}
		diffuseColor.rgb = mix( room, frameCol, frame );
		// Shop glass is darker and more reflective (the sky and the street in it) than the windows above.
		float shopGlass = bbKind == ${BK.shop}.0 ? 1.0 : 0.0;
		bbRough = mix( mix( 0.06, 0.13, shopGlass ), 0.45, frame );
		bbRefl = shopGlass * ( 1.0 - frame );
		bbMetal = mix( mix( 0.25, 0.5, shopGlass ), 0.0, frame );
		// After dark: about half the rooms lit, warm or cool; every shop bright.
		if ( bbKind == ${BK.glass}.0 ) {
			float lit = step( 0.6, r2 ) * ( 0.45 + 0.55 * r1 );
			// About as bright as the city's windows (facades/material.ts), warm lamps, a few cool screens.
			vec3 shade = mix( vec3( 1.0, 0.6, 0.3 ), vec3( 0.7, 0.8, 1.0 ), step( 0.88, r1 ) );
			bbGlow = shade * ( 1.0 - frame ) * ( lit * ( 0.17 + 0.07 * curtain ) + 0.006 );
		} else {
			// A shop's light, its back wall and goods showing through rather than a white panel.
			bbGlow = ( vec3( 1.0, 0.7, 0.42 ) * 0.1 + room * vec3( 1.0, 0.78, 0.55 ) * 1.6 ) * ( 1.0 - frame );
			// Shops keep their lights on by day too: the dim inside shows through the glass.
			bbDay = room * vec3( 1.0, 0.88, 0.72 ) * 0.28 * ( 1.0 - frame );
		}
	} else if ( bbKind == ${BK.dark}.0 ) {
		diffuseColor.rgb = vec3( 0.025, 0.024, 0.023 );
		bbRough = 0.95;
	} else if ( bbKind == ${BK.roof}.0 ) {
		float r = vBbTag.y;
		if ( r < 0.5 ) {
			diffuseColor.rgb = vec3( 0.24, 0.235, 0.225 ) * ( 0.85 + 0.25 * bbNoise( vBbW * 0.6 ) );
			bbRough = 0.92;
		} else if ( r < 1.5 ) {
			float s = fract( uv.x / 0.52 ) * 0.52;
			float seam = bbLine( min( s, 0.52 - s ), 0.012, bbFw.x );
			diffuseColor.rgb = vec3( 0.36, 0.38, 0.4 ) * ( 0.9 + 0.15 * bbNoise( vBbW * 0.4 ) ) * ( 1.0 + 0.35 * seam * bbNear );
			bbRough = 0.42;
			bbMetal = 0.55;
		} else {
			diffuseColor.rgb = vec3( 0.17, 0.18, 0.2 ) * ( 0.9 + 0.2 * bbNoise( vBbW * 0.9 ) );
			bbRough = 0.7;
		}
	} else if ( bbKind == ${BK.sign}.0 ) {
		float row = vBbTag.y;
		vec2 at = vec2( ( mod( row, 2.0 ) + clamp( uv.x, 0.01, 0.99 ) ) * 0.5, 1.0 - ( floor( row / 2.0 ) + 1.0 - clamp( uv.y, 0.02, 0.98 ) ) / ${SIGN_ROWS}.0 );
		diffuseColor.rgb = texture2D( bbSigns, at ).rgb;
		bbRough = 0.4;
		bbGlow = diffuseColor.rgb * 1.3;
	} else if ( bbKind == ${BK.metal}.0 ) {
		diffuseColor.rgb = bbPalette( vBbTag.y );
		bbRough = 0.42;
		bbMetal = 0.5;
	} else if ( bbKind == ${BK.back}.0 ) {
		// A courtyard wall: render with a window in every bay of every storey.
		vec3 base = bbPalette( vBbTag.y ) * 0.93;
		float st = vBbTag.z;
		float bay = vBbTag.w;
		float fl = floor( uv.y / st );
		float cx = floor( uv.x / bay );
		vec2 c = vec2( fract( uv.x / bay ) * bay, fract( uv.y / st ) * st );
		float win = step( bay * 0.3, c.x ) * step( c.x, bay * 0.72 ) * step( st * 0.28, c.y ) * step( c.y, st * 0.8 ) * step( 0.5, fl );
		float r = bbHash( vec2( cx, fl ) + vBbTag.y * 13.0 );
		diffuseColor.rgb = mix( base * bbWeather * bbTint, vec3( 0.05, 0.055, 0.06 ) + vec3( 0.2 ) * step( 0.7, r ), win );
		bbRough = mix( 0.9, 0.2, win );
		bbGlow = vec3( 1.0, 0.68, 0.38 ) * win * step( 0.55, r ) * 0.6;
	} else if ( bbKind == ${BK.awning}.0 ) {
		diffuseColor.rgb = bbPalette( vBbTag.y ) * ( 0.9 + 0.1 * sin( uv.x * 9.0 ) );
		bbRough = 0.8;
		bbGlow = diffuseColor.rgb * 0.15;
	} else if ( bbKind == ${BK.marble}.0 ) {
		vec3 base = bbPalette( vBbTag.y );
		float vein = bbNoise( vBbW * vec3( 2.1, 0.7, 2.1 ) + bbNoise( vBbW * 1.3 ) * 2.0 );
		diffuseColor.rgb = base * ( 0.82 + 0.3 * vein );
		bbRough = 0.22;
	}`,
      )
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n\tif ( bbRough >= 0.0 ) roughnessFactor = bbRough;')
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\n\tmetalnessFactor = bbMetal;')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n\ttotalEmissiveRadiance += bbGlow * bbCity + bbDay;')
      // The scene's sky is dimmed to serve as ambient light: shop glass reflects it at its real brightness (as patches.ts's addSkyReflection).
      .replace(
        '#include <lights_fragment_end>',
        '#if defined( USE_ENVMAP ) && defined( RE_IndirectSpecular )\n\tradiance *= mix( 1.0, clamp( 0.8 / max( envMapIntensity, 1e-3 ), 1.0, 2.5 ), bbRefl );\n#endif\n#include <lights_fragment_end>',
      );
  });
  addLampLight(facade, { height: 'max( vGlow, 0.0 )' });

  const iron = new MeshStandardMaterial({ color: 0x18191b, roughness: 0.5, metalness: 0.55, side: DoubleSide });
  iron.name = 'bulbul-iron';
  const pattern = ironAtlas();
  patchMaterial(iron, 'bulbul-iron', (shader) => {
    shader.uniforms.bbIron = { value: pattern };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 tag;\nvarying vec4 vIrTag;\nvarying vec2 vIrUv;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvIrTag = tag;\nvIrUv = uv;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform sampler2D bbIron;\nvarying vec4 vIrTag;\nvarying vec2 vIrUv;')
      .replace(
        '#include <clipping_planes_fragment>',
        /* glsl */ `#include <clipping_planes_fragment>
	// tag: (pattern, panel width m, height m): the pattern's tile stretched over each panel.
	{
		vec2 t = vec2( vIrUv.x / max( vIrTag.y, 0.05 ), vIrUv.y / max( vIrTag.z, 0.05 ) );
		vec2 dx = dFdx( t ) * vec2( 0.25, 1.0 ) * 0.5;
		vec2 dy = dFdy( t ) * vec2( 0.25, 1.0 ) * 0.5;
		vec2 at = vec2( ( vIrTag.x + fract( t.x ) ) * 0.25, clamp( t.y, 0.004, 0.996 ) );
		float cover = textureGrad( bbIron, at, dx, dy ).r;
		// Far off, where the bars blend into the view behind, a screen-space dither keeps their share.
		float dither = fract( 52.9829189 * fract( dot( gl_FragCoord.xy, vec2( 0.06711056, 0.00583715 ) ) ) );
		if ( cover < 0.03 + 0.94 * dither ) discard;
	}`,
      );
  });
  shared = { facade, iron };
  return shared;
}

/**
 * Wrought-iron patterns, white on black, four tiles of a meter wide and the
 * railing's height: 0 the lattice of Baku's balconies (diamonds with rings),
 * 1 balusters with a band of scrolls, 2 the kerb fence (bars, a band of rings,
 * a post at each end), 3 a plain roof railing.
 */
function ironAtlas(): CanvasTexture {
  const S = 256;
  const canvas = document.createElement('canvas');
  canvas.width = S * 4;
  canvas.height = S;
  const g = canvas.getContext('2d')!;
  g.fillStyle = '#000';
  g.fillRect(0, 0, S * 4, S);
  g.strokeStyle = '#fff';
  g.fillStyle = '#fff';
  const rails = (ox: number, top: number, bottom: number, post = 0) => {
    g.fillRect(ox, 0, S, top);
    g.fillRect(ox, S - bottom, S, bottom);
    if (post) {
      g.fillRect(ox, 0, post, S);
      g.fillRect(ox + S - post, 0, post, S);
    }
  };
  // 0: diamond lattice with a ring in every diamond, between a top and bottom rail.
  {
    const ox = 0;
    g.save();
    g.beginPath();
    g.rect(ox, 0, S, S);
    g.clip();
    g.lineWidth = 7;
    const step = S / 4;
    for (let k = -4; k <= 8; k++) {
      g.beginPath();
      g.moveTo(ox + k * step, 0);
      g.lineTo(ox + k * step + S, S);
      g.moveTo(ox + k * step, S);
      g.lineTo(ox + k * step + S, 0);
      g.stroke();
    }
    g.lineWidth = 5;
    for (let i = 0; i < 4; i++) {
      for (let j = 0; j < 4; j++) {
        g.beginPath();
        g.arc(ox + (i + 0.5) * step, (j + 0.5) * step, step * 0.22, 0, Math.PI * 2);
        g.stroke();
      }
    }
    g.restore();
    rails(ox, 22, 18, 10);
  }
  // 1: balusters, with a band of C-scrolls under the top rail.
  {
    const ox = S;
    g.lineWidth = 8;
    for (let k = 0; k < 8; k++) {
      const x = ox + (k + 0.5) * (S / 8);
      g.beginPath();
      g.moveTo(x, 0);
      g.lineTo(x, S);
      g.stroke();
    }
    g.lineWidth = 5;
    for (let k = 0; k < 8; k++) {
      const x = ox + k * (S / 8) + S / 16;
      g.beginPath();
      g.arc(x + S / 16, 46, S / 16 - 3, Math.PI, 0);
      g.stroke();
    }
    g.fillRect(ox, 70, S, 7);
    rails(ox, 18, 16, 8);
  }
  // 2: the kerb fence: bars, a band of rings, posts at the ends.
  {
    const ox = S * 2;
    g.lineWidth = 7;
    for (let k = 0; k < 12; k++) {
      const x = ox + (k + 0.5) * (S / 12);
      g.beginPath();
      g.moveTo(x, 0);
      g.lineTo(x, S);
      g.stroke();
    }
    g.fillRect(ox, 60, S, 8);
    g.fillRect(ox, 118, S, 8);
    g.lineWidth = 6;
    for (let k = 0; k < 6; k++) {
      g.beginPath();
      g.arc(ox + (k + 0.5) * (S / 6), 93, 18, 0, Math.PI * 2);
      g.stroke();
    }
    rails(ox, 16, 14, 16);
  }
  // 3: a plain railing: thin bars and a top rail.
  {
    const ox = S * 3;
    g.lineWidth = 6;
    for (let k = 0; k < 7; k++) {
      const x = ox + (k + 0.5) * (S / 7);
      g.beginPath();
      g.moveTo(x, 0);
      g.lineTo(x, S);
      g.stroke();
    }
    rails(ox, 16, 10, 8);
  }
  const t = new CanvasTexture(canvas);
  t.colorSpace = NoColorSpace;
  t.minFilter = LinearMipmapLinearFilter;
  t.magFilter = LinearFilter;
  t.anisotropy = 4;
  return t;
}

/** Iron patterns (the iron tag's x). */
export const IRON = { lattice: 0, balusters: 1, fence: 2, plain: 3 } as const;
