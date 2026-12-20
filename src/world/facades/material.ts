import {
  DataArrayTexture,
  LinearFilter,
  LinearMipmapLinearFilter,
  MeshStandardMaterial,
  RepeatWrapping,
  RGBAFormat,
  SRGBColorSpace,
  UnsignedByteType,
} from 'three';
import { FACADE_STYLES } from '../../data/cityData';
import { addLampLight } from '../../render/lampLight';
import { cityLightUniforms, patchMaterial } from '../../render/patches';
import { QUALITY } from '../../render/quality';
import { packLayer, Painter, TILE_SIZE, tileNoise } from './painter';
import { TARQOVU_FRONT_GLSL } from '../tarqovu/night';
import { STYLE_SPECS } from './styles';
import { EXTRA_TILES, LAYERS_PER_STYLE, ROOF_TILE, STYLE_TILES, tileMeters } from './tiles';

/** Computers get the extra tiles (iron balconies, pediments, shopfronts, grilles); phones keep the smaller array. */
export const FACADE_EXTRA = !QUALITY.low;

/** Paints every tile of every style into two texture arrays (albedo + glass; normal, tint mask, roughness). */
function buildAtlas(): { map: DataArrayTexture; detail: DataArrayTexture } {
  const base = FACADE_STYLES.length * LAYERS_PER_STYLE;
  const extra = FACADE_EXTRA ? EXTRA_TILES : [];
  const layers = base + extra.length;
  const bytes = TILE_SIZE * TILE_SIZE * 4 * layers;
  const map = new Uint8Array(bytes);
  const detail = new Uint8Array(bytes);
  const noise = tileNoise(7, 32, 1);
  FACADE_STYLES.forEach((style, s) => {
    STYLE_TILES[style].forEach((draw, k) => {
      const [w, h] = tileMeters(style, k);
      const painter = new Painter(w, h);
      draw(painter);
      packLayer(painter, STYLE_SPECS[style].grain, noise, map, detail, s * LAYERS_PER_STYLE + k);
    });
  });
  extra.forEach(({ style, kind, draw }, k) => {
    const [w, h] = tileMeters(style, kind);
    const painter = new Painter(w, h);
    draw(painter);
    packLayer(painter, STYLE_SPECS[style].grain, noise, map, detail, base + k);
  });
  const texture = (data: Uint8Array, srgb: boolean) => {
    const t = new DataArrayTexture(data, TILE_SIZE, TILE_SIZE, layers);
    t.format = RGBAFormat;
    t.type = UnsignedByteType;
    t.wrapS = t.wrapT = RepeatWrapping;
    t.minFilter = LinearMipmapLinearFilter;
    t.magFilter = LinearFilter;
    t.generateMipmaps = true;
    t.anisotropy = 8;
    if (srgb) t.colorSpace = SRGBColorSpace;
    t.needsUpdate = true;
    return t;
  };
  return { map: texture(map, true), detail: texture(detail, false) };
}

const occupancy = FACADE_STYLES.map((s) => STYLE_SPECS[s].occupancy.toFixed(2)).join(', ');
const bays = FACADE_STYLES.map((s) => STYLE_SPECS[s].bay.toFixed(2)).join(', ');
const recesses = FACADE_STYLES.map((s) => STYLE_SPECS[s].recess.toFixed(2)).join(', ');

/**
 * The facade material. Each wall vertex carries:
 *   facade  = (u in bays from the wall run's right end, meters above the ground
 *              (negative on roofs), seed of the wall run, style + 8 * iron + 16 * bays
 *              (up to 255) + 4096 * scheme, where iron marks limestone buildings with
 *              wrought-iron balconies, style 6 is the iron railing itself, standing out
 *              of the wall, and scheme is a modern or glass building's look, the same on
 *              all its walls: buildings.ts towerScheme)
 *   facade2 = (ground-floor height, storey height, where the top band starts, wall top)
 *   tint    = the building's wall (or roof) color, linear
 * The fragment shader works out which tile (ground floor, storey, top band) and
 * which variant covers each point, samples it from the arrays with explicit
 * gradients (so tile edges don't show mipmap seams), and lights windows at night.
 */
let atlas: ReturnType<typeof buildAtlas> | null = null;

/**
 * The facade material; `rail` makes the iron railings' variant, which cuts the railing out of
 * its tile. Only that one discards, so the walls keep the GPU's early depth test.
 */
export function createFacadeMaterial(rail = false): MeshStandardMaterial {
  const { map, detail } = (atlas ??= buildAtlas());
  const material = new MeshStandardMaterial({ roughness: 0.9, metalness: 0 });
  patchMaterial(material, rail ? 'facades-rail' : 'facades', (shader) => {
    shader.uniforms.facadeMap = { value: map };
    shader.uniforms.facadeDetail = { value: detail };
    shader.uniforms.cityLights = cityLightUniforms.cityLights;
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        /* glsl */ `#include <common>
attribute vec4 facade;
attribute vec4 facade2;
attribute vec3 tint;
varying vec4 vFacade;
varying vec4 vFacade2;
varying vec3 vTint;
varying vec3 vFT;
varying vec3 vFB;
varying vec2 vRoofUV;`,
      )
      .replace(
        '#include <begin_vertex>',
        /* glsl */ `#include <begin_vertex>
vFacade = facade;
vFacade2 = facade2;
vTint = tint;
{
	vec3 n = normalize( objectNormal );
	bool flat_ = abs( n.y ) > 0.5;
	vFT = normalize( normalMatrix * ( flat_ ? vec3( 1.0, 0.0, 0.0 ) : vec3( n.z, 0.0, - n.x ) ) );
	vFB = normalize( normalMatrix * ( flat_ ? vec3( 0.0, 0.0, - 1.0 ) : vec3( 0.0, 1.0, 0.0 ) ) );
	vRoofUV = ( modelMatrix * vec4( transformed, 1.0 ) ).xz;
}`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        /* glsl */ `#include <common>
${FACADE_EXTRA ? '#define FACADE_EXTRA' : ''}
${rail ? '#define FACADE_RAIL' : ''}
uniform highp sampler2DArray facadeMap;
uniform highp sampler2DArray facadeDetail;
uniform float cityLights;
varying vec4 vFacade;
varying vec4 vFacade2;
varying vec3 vTint;
varying vec3 vFT;
varying vec3 vFB;
varying vec2 vRoofUV;
const float FACADE_OCCUPANCY[ ${FACADE_STYLES.length} ] = float[]( ${occupancy} );
const float FACADE_BAY[ ${FACADE_STYLES.length} ] = float[]( ${bays} );
const float FACADE_RECESS[ ${FACADE_STYLES.length} ] = float[]( ${recesses} );
${TARQOVU_FRONT_GLSL}
float fHash( vec3 p ) {
	p = fract( p * vec3( 0.1031, 0.1030, 0.0973 ) );
	p += dot( p, p.yzx + 33.33 );
	return fract( ( p.x + p.y ) * p.z );
}
// An integer hash of the wall run's seed (k / 9973) and two whole numbers: exact, so the
// buildings' 3D balconies and shah-nishins (buildings.ts) land where these tiles paint them.
float iHash( float seed, float a, float b ) {
	uint h = ( uint( seed * 9973.0 + 0.5 ) * 0x9E3779B1u ) ^ ( uint( a ) * 0x85EBCA77u ) ^ ( uint( b ) * 0xC2B2AE3Du );
	h ^= h >> 15u;
	h *= 0x2C1B3C6Du;
	h ^= h >> 12u;
	h *= 0x297A2D39u;
	h ^= h >> 15u;
	return float( h >> 8u ) / 16777216.0;
}
// A modern facade's upper-storey tile, exactly as buildings.ts's modernKind picks it (so the 3D
// glazed balconies and bay windows land on their tiles): stacks of glazed balconies (1), bay
// windows (14) or arched loggias (16) in symmetric columns by the building's pattern, and windows
// alone (0), in pairs (2) or French (15) between them.
float modernUpper( float seed, float fl, float col, float bays, float scheme ) {
	float pattern = mod( scheme, 4.0 );
	float m = min( col, bays - 1.0 - col );
	float pc = iHash( seed, m, 2.0 );
	float pw = iHash( seed, m, 13.0 );
	float k = -1.0;
	if ( bays > 2.5 ) {
		if ( pattern < 0.5 ) {
			if ( pc < 0.42 ) k = 1.0;
		} else if ( pattern < 1.5 ) {
			if ( m > 0.5 && pc < 0.36 ) k = fl > 0.5 ? 14.0 : 0.0;
			else if ( m < 0.5 && pc < 0.55 ) k = 1.0;
		} else if ( pattern < 2.5 ) {
			if ( pc < 0.45 ) k = 16.0;
		}
	}
	if ( k < 0.0 ) k = pattern > 2.5 ? ( pw < 0.6 ? 0.0 : 2.0 ) : pw < 0.4 ? 0.0 : pw < 0.78 ? 2.0 : 15.0;
	#ifndef FACADE_EXTRA
	if ( k > 13.5 ) k = k > 14.5 && k < 15.5 ? 0.0 : 1.0;
	#endif
	return k;
}
// Which upper-storey tile: 0-2 are variants, 6 is a blank wall.
float facadeUpper( float style, float seed, float fl, float col, float bays, float iron, float scheme ) {
	float mirrored = min( col, bays - 1.0 - col ); // facades are symmetric
	float perFloor = fHash( vec3( seed * 91.0, fl, 1.0 ) );
	float perColumn = iHash( seed, mirrored, 2.0 );
	float perWindow = iHash( seed, fl * 256.0 + col, 3.0 );
	if ( style < 0.5 ) { // Old City: sparse windows, an occasional shah-nishin
		if ( perWindow < 0.3 ) return 6.0;
		if ( perColumn < 0.16 && fl < 1.5 ) return 2.0;
		return perFloor < 0.5 ? 0.0 : 1.0;
	}
	if ( style < 1.5 ) { // limestone: one window type per storey, balconies in symmetric columns
		if ( perColumn < 0.3 && fl < 2.5 && bays > 2.0 && col > 0.0 && col < bays - 1.0 ) return iron > 0.5 ? 8.0 : 2.0;
		#ifdef FACADE_EXTRA
		// French windows behind a low iron rail (symmetric too), and whole storeys of pediments.
		if ( iHash( seed, fl * 256.0 + mirrored, 12.0 ) < 0.15 ) return 11.0;
		if ( perFloor > 0.78 ) return 10.0;
		#endif
		return perFloor < 0.55 ? 0.0 : 1.0;
	}
	if ( style < 2.5 ) { // Soviet: window columns and balcony columns, glazed in or not
		if ( perColumn < 0.4 ) return 0.0;
		return perWindow < 0.62 ? 1.0 : 2.0;
	}
	if ( style < 3.5 ) return min( mod( scheme, 4.0 ), 2.0 ); // glass: one curtain wall per tower
	return modernUpper( seed, fl, col, bays, scheme );
}
// Smooth value noise, for stains and streaks.
float fNoise( vec2 p ) {
	vec2 i = floor( p );
	vec2 f = fract( p );
	f = f * f * ( 3.0 - 2.0 * f );
	return mix( mix( fHash( vec3( i, 7.0 ) ), fHash( vec3( i + vec2( 1.0, 0.0 ), 7.0 ) ), f.x ),
		mix( fHash( vec3( i + vec2( 0.0, 1.0 ), 7.0 ) ), fHash( vec3( i + vec2( 1.0, 1.0 ), 7.0 ) ), f.x ), f.y );
}
// Ground-floor variant: 0 or 1 (shopfront or door); on computers also 9 (a limestone
// building's rectangular shopfront) and 10 (a Soviet ground-floor flat behind grilles).
float facadeGround( float style, float seed, float col ) {
	float r = iHash( seed, col, 5.0 ); // exact, so the shop signs (facadeProps.ts) land on the shopfronts
	if ( style < 0.5 ) return r < 0.5 ? 0.0 : 1.0;
	#ifdef FACADE_EXTRA
	if ( style < 1.5 ) return r < 0.45 ? 0.0 : r < 0.78 ? 9.0 : 1.0;
	if ( style < 2.5 ) return r < 0.42 ? 0.0 : r < 0.6 ? 10.0 : 1.0;
	#endif
	if ( style < 1.5 ) return r < 0.78 ? 0.0 : 1.0;
	if ( style < 2.5 ) return r < 0.6 ? 0.0 : 1.0;
	return r < 0.75 ? 0.0 : 1.0;
}`,
      )
      .replace(
        '#include <map_fragment>',
        /* glsl */ `#include <map_fragment>
float fStyleCode = floor( vFacade.w + 0.5 );
float fStyle = mod( fStyleCode, 8.0 );
float fIron = mod( floor( fStyleCode / 8.0 ), 2.0 );
float fBays = mod( floor( fStyleCode / 16.0 ), 256.0 );
float fScheme = floor( fStyleCode / 4096.0 ); // a modern or glass building's look (buildings.ts towerScheme)
float fRail = fStyle > 5.5 ? 1.0 : 0.0; // a limestone balcony's wrought-iron railing
if ( fRail > 0.5 ) fStyle = 1.0;
vec2 fdU = vec2( dFdx( vFacade.x ), dFdy( vFacade.x ) );
vec2 fdV = vec2( dFdx( vFacade.y ), dFdy( vFacade.y ) );
vec2 fdRx = dFdx( vRoofUV ) / ${ROOF_TILE.toFixed(1)};
vec2 fdRy = dFdy( vRoofUV ) / ${ROOF_TILE.toFixed(1)};
float fRoof = vFacade.y < -0.5 ? 1.0 : 0.0;
// Hipped roofs' slopes and tops (v = -2): sheet metal, seamed down the slope (u along the eaves).
float fPitched = vFacade.y < -1.5 ? 1.0 : 0.0;
float fRibTilt = 0.0;
float fMetalRough = 0.55;
float fMetal = 0.0;
// How the view position changes across the screen (derivatives outside any branch): on the
// hipped roofs, this gives which way u runs, and the ribs lean the normal along it.
vec3 fdPx = dFdx( - vViewPosition );
vec3 fdPy = dFdy( - vViewPosition );
float fCol = floor( vFacade.x );
float fFloor = -3.0;
float fZone = 1.0;
float fLayer;
vec2 fUV;
vec2 fGx;
vec2 fGy;
if ( fRoof > 0.5 ) {
	fLayer = 7.0;
	fUV = vRoofUV / ${ROOF_TILE.toFixed(1)};
	fGx = fdRx;
	fGy = fdRy;
} else {
	float v = vFacade.y;
	float lv;
	if ( v >= vFacade2.z ) {
		fZone = max( vFacade2.w - vFacade2.z, 0.01 );
		lv = ( v - vFacade2.z ) / fZone;
		fLayer = 5.0;
		fFloor = -2.0;
	} else if ( v < vFacade2.x ) {
		fZone = max( vFacade2.x, 0.01 );
		lv = v / fZone;
		fLayer = 3.0 + facadeGround( fStyle, vFacade.z, fCol );
		fFloor = -1.0;
	} else {
		fZone = vFacade2.y;
		float f = ( v - vFacade2.x ) / fZone;
		fFloor = floor( f );
		lv = fract( f );
		fLayer = facadeUpper( fStyle, vFacade.z, fFloor, fCol, fBays, fIron, fScheme );
		#ifdef FACADE_EXTRA
		if ( fRail > 0.5 ) fLayer = 9.0;
		#endif
	}
	if ( fBays < 0.5 && fFloor > -2.0 ) fLayer = 6.0;
	fUV = vec2( fract( vFacade.x ), lv );
	fGx = vec2( fdU.x, fdV.x / fZone );
	fGy = vec2( fdU.y, fdV.y / fZone );
}
// The tile within its style: 0-2 upper variants, 3-4 ground, 5 top, 6 blank, 7 roof; 8 and up
// are the extra tiles after all the styles' own (computers only).
float fKind = fLayer;
fLayer = fKind < 7.5 ? fLayer + fStyle * ${LAYERS_PER_STYLE.toFixed(1)} : fLayer + ${(FACADE_STYLES.length * LAYERS_PER_STYLE - 8).toFixed(1)};
vec4 fAlb = textureGrad( facadeMap, vec3( fUV, fLayer ), fGx, fGy );
vec4 fDet = textureGrad( facadeDetail, vec3( fUV, fLayer ), fGx, fGy );
// A modern building's accent: its stacks (glazed balconies, bay windows, arched loggias) clad in
// terracotta, graphite or white, and with graphite its podium too, as Baku's new-builds are.
vec3 fTint = vTint;
float fBld = fHash( vTint * 271.0 + 1.3 ); // one random number per building, the same on all its walls
if ( fStyle > 3.5 && fRoof < 0.5 ) {
	float accent = mod( floor( fScheme / 4.0 ), 4.0 );
	bool stackTile = fFloor >= 0.0 && ( abs( fKind - 1.0 ) < 0.5 || abs( fKind - 14.0 ) < 0.5 || abs( fKind - 16.0 ) < 0.5 );
	if ( accent > 0.5 && accent < 1.5 && stackTile ) fTint = mix( vec3( 0.3, 0.11, 0.07 ), vec3( 0.42, 0.18, 0.12 ), fBld );
	else if ( accent > 1.5 && accent < 2.5 && ( stackTile || fFloor == -1.0 ) ) fTint = vec3( 0.07, 0.075, 0.083 ) * ( 0.85 + 0.35 * fBld );
	else if ( accent > 2.5 && stackTile ) fTint = mix( vTint, vec3( 0.86, 0.85, 0.82 ), 0.7 );
}
// The railing is cut out of its tile where there's no iron (the tile's "empty" takes the wall's
// tint); far off, where bars blend into the background, a screen-space dither keeps its share.
#ifdef FACADE_RAIL
{
	float dither = fract( 52.9829189 * fract( dot( gl_FragCoord.xy, vec2( 0.06711056, 0.00583715 ) ) ) );
	if ( fDet.b > 0.02 + 0.96 * dither ) discard;
}
#endif
// Windows sit back in the wall. Through the opening (the glass at the wall face) the view ray
// carries on to the glass, set back by the style's recess, and meets the reveal where it
// leaves the opening first; the sun, followed back out from there, is blocked by the head
// and jambs, so lintels throw shadows into the windows. Fades out once windows are small.
float fReveal = 0.0;
float fRecessLit = 1.0;
{
	float depth = FACADE_RECESS[ int( fStyle ) ] * ( 1.0 - fRoof );
	float near = 1.0 - smoothstep( 0.04, 0.14, max( abs( fdU.x ), abs( fdU.y ) ) );
	if ( fAlb.a > 0.5 && depth > 0.0 && near > 0.0 ) {
		vec3 Ng = normalize( vNormal );
		vec3 Tu = normalize( vFT ); // u grows along vFT
		vec3 Bv = normalize( vFB );
		vec3 vd = normalize( - vViewPosition );
		vec3 d = vec3( dot( vd, Tu ), dot( vd, Bv ), min( dot( vd, Ng ), -0.2 ) );
		vec2 cell = vec2( FACADE_BAY[ int( fStyle ) ], fZone );
		float D = depth * near;
		vec2 gUV = fUV + d.xy / - d.z * D / cell;
		vec4 back = textureGrad( facadeMap, vec3( gUV, fLayer ), fGx, fGy );
		if ( back.a > 0.5 ) fAlb = back;
		else {
			// The reveal: the wall's own stone, turned away from the sky.
			fReveal = 1.0;
			fAlb = vec4( mix( back.rgb, vec3( 0.85 ), 0.5 ) * fTint * 0.62, 0.0 );
		}
		#if NUM_DIR_LIGHTS > 0
		vec3 L = directionalLights[ 0 ].direction;
		vec3 l = vec3( dot( L, Tu ), dot( L, Bv ), dot( L, Ng ) );
		if ( l.z > 0.0 ) {
			vec2 sUV = gUV + l.xy / max( l.z, 0.12 ) * D * ( fReveal > 0.5 ? 0.5 : 1.0 ) / cell;
			float open = textureGrad( facadeMap, vec3( sUV, fLayer ), fGx, fGy ).a;
			fRecessLit = mix( 1.0, smoothstep( 0.25, 0.75, open ), near );
		}
		#endif
	}
}
float fGlass = fAlb.a * ( 1.0 - fRoof );
float fWin = fHash( vec3( fCol, fFloor, vFacade.z * 97.0 ) );
vec3 fColor = fAlb.rgb * mix( vec3( 1.0 ), fTint, fDet.b );
float fCurtainWall = fStyle > 2.5 && fStyle < 3.5 ? 1.0 : 0.0;
vec3 fGlassTint = vec3( 0.2, 0.24, 0.28 );
// Every flat in Baku has replaced its own windows: on one facade the frames come in white PVC,
// brown and dark-stained wood and silver aluminum, and each glazed-in loggia has its own
// cladding, frames and tinted glass. Picked per window (the 3D loggias show the same).
if ( fRoof < 0.5 && fFloor >= 0.0 && fStyle < 2.5 ) {
	float pick = iHash( vFacade.z, fFloor * 256.0 + fCol, 7.0 );
	float pick2 = fract( pick * 7.31 );
	float bare = step( fDet.b, 0.1 ) * step( fAlb.a, 0.5 ); // painted parts that don't take the wall's color
	vec3 white = vec3( 0.8, 0.79, 0.76 );
	vec3 brown = vec3( 0.13, 0.065, 0.03 );
	vec3 dark = vec3( 0.055, 0.035, 0.022 );
	vec3 silver = vec3( 0.42, 0.44, 0.45 );
	if ( fStyle > 1.5 && fKind > 0.5 && fKind < 1.5 ) {
		// A glazed-in loggia: cladding to 1.05 m, a band of frames and glass to 2.65 m.
		float y = fUV.y * ${STYLE_SPECS.soviet.floor.toFixed(2)};
		float lum = dot( fAlb.rgb, vec3( 0.333 ) );
		if ( bare > 0.5 && y < 1.05 && fDet.a > 0.62 ) {
			vec3 clad = pick < 0.18 ? vec3( 0.69, 0.66, 0.56 ) : pick < 0.36 ? vec3( 0.78, 0.77, 0.74 ) : pick < 0.5 ? vec3( 0.6, 0.53, 0.4 ) : pick < 0.62 ? vec3( 0.38, 0.48, 0.56 ) : pick < 0.72 ? vec3( 0.21, 0.13, 0.08 ) : pick < 0.82 ? vec3( 0.44, 0.5, 0.37 ) : pick < 0.91 ? vec3( 0.34, 0.34, 0.33 ) : vec3( 0.71, 0.64, 0.48 );
			fColor = clad * clamp( lum / 0.66, 0.6, 1.15 );
		} else if ( bare > 0.5 && y > 1.05 && y < 2.65 && fDet.a < 0.47 ) {
			fColor = pick2 < 0.3 ? silver : pick2 < 0.68 ? white : pick2 < 0.86 ? brown : dark;
		}
		fGlassTint = pick2 < 0.5 ? fGlassTint : pick2 < 0.66 ? vec3( 0.3, 0.22, 0.14 ) : pick2 < 0.8 ? vec3( 0.13, 0.21, 0.32 ) : pick2 < 0.9 ? vec3( 0.15, 0.24, 0.2 ) : vec3( 0.32, 0.33, 0.34 );
	} else if ( bare > 0.5 && abs( fDet.a - 0.5 ) < 0.04 && ( fKind < 2.5 || fKind > 7.5 ) && fRail < 0.5 ) {
		// Window frames.
		float keep = fStyle < 0.5 ? 0.55 : 0.3;
		if ( pick >= keep ) {
			float q = ( pick - keep ) / ( 1.0 - keep );
			fColor = fStyle < 0.5 ? ( q < 0.6 ? white : brown ) : q < 0.5 ? white : q < 0.72 ? brown : q < 0.86 ? dark : silver;
		}
	}
}
// A new-build's windows came with it: one frame color on all of them (dark aluminum or white
// PVC) and one tint of glass, picked per building.
if ( fStyle > 3.5 && fRoof < 0.5 ) {
	float bare = step( fDet.b, 0.1 ) * step( fAlb.a, 0.5 );
	if ( fFloor >= 0.0 && bare > 0.5 && abs( fDet.a - 0.5 ) < 0.04 ) fColor = mod( floor( fScheme / 16.0 ), 2.0 ) > 0.5 ? vec3( 0.78, 0.77, 0.74 ) : vec3( 0.05, 0.052, 0.056 );
	fGlassTint = fBld < 0.35 ? vec3( 0.16, 0.18, 0.21 ) : fBld < 0.6 ? vec3( 0.17, 0.175, 0.18 ) : fBld < 0.85 ? vec3( 0.12, 0.125, 0.13 ) : vec3( 0.2, 0.18, 0.16 );
}
// Window glass reflects the sky: a light, partly metallic surface stands in for glass's strong
// reflection at a glance. Each pane is tilted a hair differently, so reflections vary.
if ( fCurtainWall < 0.5 ) fColor = mix( fColor, fGlassTint * ( 0.85 + 0.3 * fract( fWin * 3.7 ) ), fGlass );
// Curtains drawn to the sides (or closed) behind some upper windows, with soft pleats.
float fOpen = fract( fWin * 5.1 ) * 0.22;
float fCurtain = fGlass * ( 1.0 - fCurtainWall ) * step( 0.5, fWin ) * ( fFloor >= 0.0 ? 1.0 : 0.0 ) * step( fOpen, abs( fUV.x - 0.5 ) );
vec3 fCloth = mix( vec3( 0.5, 0.42, 0.32 ), vec3( 0.8, 0.77, 0.7 ), fract( fWin * 7.3 ) ) * ( 0.82 + 0.18 * sin( fUV.x * 90.0 ) );
fColor = mix( fColor, fCloth, fCurtain * 0.75 );
// Belt courses on modern buildings: a pale band at the slab line every few storeys, across the
// whole facade, over a shadow line (filtered, so far off it fades to its average, not shimmering).
if ( fStyle > 3.5 && fFloor >= 0.0 && fRoof < 0.5 ) {
	float belts = mod( floor( fScheme / 64.0 ), 4.0 );
	float every = belts < 0.5 ? 0.0 : belts < 1.5 ? 4.0 : belts < 2.5 ? 5.0 : 7.0;
	if ( every > 0.0 && mod( fFloor + 1.0, every ) < 0.5 && vFacade2.x + ( fFloor + 1.0 ) * vFacade2.y < vFacade2.z - 0.5 * vFacade2.y ) {
		float y = ( 1.0 - fUV.y ) * fZone; // meters below the storey's top
		float w = max( max( abs( fdV.x ), abs( fdV.y ) ), 1e-4 ); // meters per pixel up the wall
		float band = clamp( ( 0.28 - y ) / w + 0.5, 0.0, 1.0 );
		float shadow = clamp( ( 0.36 - y ) / w + 0.5, 0.0, 1.0 ) - band;
		vec3 beltColor = mod( floor( fScheme / 4.0 ), 4.0 ) > 2.5 ? vec3( 0.8, 0.79, 0.76 ) : vTint * 0.98;
		fColor = mix( fColor, beltColor, band );
		fColor *= 1.0 - 0.3 * shadow;
	}
}
// Weathering, so walls aren't one clean flat color: soot and rain streaks run down from the top
// of the wall, the foot of it is splashed darker, stains spread in broad patches, and each
// building (told apart by its color) has aged differently. Glass is wiped clean more often.
float fAge = fHash( vTint * 517.0 + 3.0 );
if ( fRoof < 0.5 ) {
	float wallTop = max( vFacade2.w, 3.0 );
	float xm = vFacade.x * FACADE_BAY[ int( fStyle ) ];
	float y = vFacade.y;
	// Streaks: narrow, long, wavering; they fade to their average once smaller than a pixel.
	vec2 sp = vec2( xm * 2.2 + 0.5 * sin( xm * 1.3 + y * 0.35 ), y * 0.07 + vFacade.z * 13.0 );
	float streakFar = smoothstep( 0.2, 0.7, max( abs( fdU.x ), abs( fdU.y ) ) * FACADE_BAY[ int( fStyle ) ] * 2.2 );
	float streak = mix( smoothstep( 0.45, 0.95, fNoise( sp ) ), 0.25, streakFar );
	streak *= 0.35 + 0.65 * smoothstep( 0.25 * wallTop, wallTop, y ); // heaviest under the top edge
	float patches = fNoise( vec2( xm * 0.09, y * 0.11 ) + vFacade.z * 7.0 );
	float splash = 1.0 - smoothstep( 0.0, 1.6, y );
	float grime = ( 0.15 + 0.85 * fAge ) * ( 0.55 * streak + 0.35 * patches * patches ) + 0.4 * splash;
	fColor *= mix( vec3( 1.0 ), vec3( 0.8, 0.78, 0.76 ), clamp( grime, 0.0, 1.0 ) * ( 1.0 - 0.75 * fGlass ) );
} else if ( fPitched > 0.5 ) {
	// Standing-seam sheet: a rib every half meter down the slope, sheets a couple of meters long
	// lapped across them, each sheet weathered its own way, dust and run-off streaking down the
	// slope, and on bare galvanized sheet the odd rusty patch. Ribs fade to their average far off.
	float su = vFacade.x / 0.5;
	float sw = max( abs( fdU.x ), abs( fdU.y ) ) / 0.5;
	float ribNear = 1.0 - smoothstep( 0.15, 0.45, sw );
	float t = fract( su + 0.5 ) - 0.5;
	float rib = 1.0 - smoothstep( 0.03, 0.09, abs( t ) );
	fRibTilt = clamp( t / 0.06, -1.0, 1.0 ) * rib * ribNear * 0.7;
	float sheet = fHash( vec3( floor( su ), floor( vFacade.z / 2.4 + fHash( vec3( floor( su ), 3.0, fAge ) ) ), fAge * 61.0 ) );
	float streak = fNoise( vec2( vFacade.x * 1.7, vFacade.z * 0.18 ) + fAge * 40.0 );
	float dust = fNoise( vRoofUV * 0.12 + fAge * 50.0 );
	float sat = max( max( vTint.r, vTint.g ), vTint.b ) - min( min( vTint.r, vTint.g ), vTint.b );
	float bare = 1.0 - smoothstep( 0.03, 0.08, sat ); // galvanized rather than painted
	fColor = vTint * ( 0.9 + 0.16 * sheet ) * ( 0.86 + 0.2 * streak ) * ( 0.9 + 0.14 * dust );
	fColor *= 1.0 + 0.06 * rib * ribNear;
	float rust = bare * smoothstep( 0.7, 0.85, fNoise( vRoofUV * 0.21 + fAge * 17.0 ) ) * smoothstep( 0.55, 0.9, sheet );
	fColor = mix( fColor, vec3( 0.42, 0.27, 0.17 ), rust * 0.45 );
	fMetalRough = mix( 0.62, 0.42, bare ) + 0.12 * dust + 0.2 * rust;
	fMetal = mix( 0.08, 0.3, bare ) * ( 1.0 - rust );
} else {
	// Flat roofs: patched bitumen and dust, in broad blotches.
	fColor *= 0.8 + 0.36 * fNoise( vRoofUV * 0.15 + fAge * 50.0 );
}
// Each building's paint has faded a little differently.
fColor *= 0.92 + 0.14 * fAge;
diffuseColor.rgb *= fColor;`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        /* glsl */ `#include <roughnessmap_fragment>
roughnessFactor = fPitched > 0.5 ? fMetalRough : fReveal > 0.5 ? 0.88 : mix( fDet.a, 0.8, fCurtain );`,
      )
      .replace(
        '#include <metalnessmap_fragment>',
        /* glsl */ `#include <metalnessmap_fragment>
metalnessFactor = fPitched > 0.5 ? fMetal : fCurtainWall > 0.5 ? max( fGlass, 1.0 - smoothstep( 0.16, 0.3, fDet.a ) ) * ( 1.0 - fRoof ) * 0.55 : fGlass * ( 1.0 - fCurtain ) * 0.5;`,
      )
      .replace(
        '#include <normal_fragment_maps>',
        /* glsl */ `#include <normal_fragment_maps>
if ( fPitched > 0.5 ) {
	vec3 Ng = normalize( vNormal );
	vec3 c2 = cross( fdPy, Ng );
	vec3 c1 = cross( Ng, fdPx );
	vec3 fTu = normalize( ( c2 * fdU.x + c1 * fdU.y ) * sign( dot( fdPx, c2 ) ) + 1e-9 );
	normal = normalize( normal + fTu * fRibTilt );
} else {
	vec2 nxy = fDet.rg * 2.0 - 1.0;
	// Curtain walls: each pane (vision glass and spandrel apart) is tilted a hair off true, so the
	// sky and the city they mirror break up pane by pane instead of sliding over one flat sheet.
	if ( fCurtainWall > 0.5 && fRoof < 0.5 && fDet.a < 0.2 ) {
		float tilt = fHash( vec3( fCol * 1.31 + fGlass * 0.5, fFloor * 0.71, vFacade.z * 37.0 ) );
		nxy += ( vec2( tilt, fract( tilt * 7.9 ) ) - 0.5 ) * 0.06;
	}
	vec3 tsn = vec3( nxy, sqrt( max( 1.0 - dot( nxy, nxy ), 0.0 ) ) );
	normal = normalize( normalize( vFT ) * tsn.x + normalize( vFB ) * tsn.y + normal * tsn.z );
}`,
      )
      .replace(
        // Sunlight blocked by the window heads and jambs (worked out with the recess, above).
        '#include <lights_fragment_end>',
        /* glsl */ `#include <lights_fragment_end>
reflectedLight.directDiffuse *= fRecessLit;
reflectedLight.directSpecular *= fRecessLit;`,
      )
      .replace(
        // Sky occlusion: low on a wall, the buildings across the street hide much of the sky,
        // so ambient light there is dimmer; that grounds buildings, and streets read deeper.
        '#include <aomap_fragment>',
        /* glsl */ `#include <aomap_fragment>
if ( fRoof < 0.5 ) {
	float fSky = mix( 0.68, 1.0, smoothstep( -1.0, 14.0, vFacade.y ) );
	reflectedLight.indirectDiffuse *= fSky;
	reflectedLight.indirectSpecular *= mix( 1.0, fSky, 0.7 );
}`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        /* glsl */ `#include <emissivemap_fragment>
if ( cityLights > 0.0 && fRoof < 0.5 ) {
	bool shop = fFloor == -1.0;
	float occ = shop ? 0.75 : FACADE_OCCUPANCY[ int( fStyle ) ];
	float r = fHash( vec3( fCol * 1.7, fFloor, vFacade.z * 13.0 ) );
	float lit = step( r, occ );
	// Every home lights its own way: mostly warm bulbs, some cooler LEDs and office tubes, the
	// odd blue of a television, and many only dimly lit from a lamp deeper in the room.
	float kind = fract( r * 13.7 );
	vec3 warm = kind < 0.55 ? vec3( 1.0, 0.56, 0.26 ) : kind < 0.85 ? vec3( 1.0, 0.74, 0.5 ) : kind < 0.97 ? vec3( 0.88, 0.92, 1.0 ) : vec3( 0.45, 0.6, 1.0 );
	float level = kind < 0.97 ? mix( 0.18, 1.0, pow( fract( r * 41.3 ), 1.6 ) ) : 0.3;
	if ( fStyle > 2.5 && fStyle < 3.5 ) { warm = mix( warm, vec3( 0.86, 0.92, 1.0 ), 0.6 ); level = max( level, 0.5 ); }
	if ( shop ) { warm = mix( vec3( 1.0, 0.68, 0.4 ), vec3( 1.0, 0.82, 0.62 ), kind ); level = 0.35 + 0.25 * fract( r * 7.1 ); }
	// Tarqovu (Nizami Street): every shop window open late and lit bright, nearly white, and every old
	// front floodlit (tarqovu/night.ts).
	float tq = tarqovuFront( vRoofUV );
	if ( shop && tq > 0.0 ) { lit = max( lit, tq ); warm = mix( warm, vec3( 1.0, 0.9, 0.78 ), tq ); level = mix( level, 1.5, tq ); }
	// A room behind the glass (interior mapping): follow the view ray into a box the size of the
	// bay and storey and shade what it meets, the ceiling brightest, so a lit window shows depth
	// that shifts as you walk past instead of glowing flat.
	// Derivatives first, outside the branch (they're undefined in divergent control flow).
	vec3 P = - vViewPosition;
	vec3 dPx = dFdx( P );
	vec3 dPy = dFdy( P );
	// Far windows glow with their average (below): only lit glass close enough to see needs the room.
	float cells = max( max( abs( fdU.x ), abs( fdU.y ) ), max( abs( fdV.x ), abs( fdV.y ) ) / fZone );
	float far = smoothstep( 0.3, 0.8, cells );
	if ( lit > 0.5 && fGlass > 0.01 && far < 0.999 ) {
		vec3 Ng = normalize( nonPerturbedNormal );
		vec3 c2 = cross( dPy, Ng );
		vec3 c1 = cross( Ng, dPx );
		float det = dot( dPx, c2 );
		// Which way along the wall u (bays) grows, from how it changes across the screen.
		vec3 Tu = normalize( ( c2 * fdU.x + c1 * fdU.y ) * sign( det ) + 1e-9 );
		vec3 Bv = normalize( vFB );
		float W = FACADE_BAY[ int( fStyle ) ];
		float H = fZone;
		float D = shop ? 7.0 : 4.5;
		vec3 vd = normalize( P );
		vec3 d = vec3( dot( vd, Tu ), dot( vd, Bv ), min( dot( vd, Ng ), -0.05 ) );
		vec3 p = vec3( fract( vFacade.x ) * W, fUV.y * H, 0.0 );
		float sx = d.x >= 0.0 ? 1.0 : -1.0;
		float sy = d.y >= 0.0 ? 1.0 : -1.0;
		float tx = ( ( sx > 0.0 ? W : 0.0 ) - p.x ) / ( sx * max( abs( d.x ), 1e-4 ) );
		float ty = ( ( sy > 0.0 ? H : 0.0 ) - p.y ) / ( sy * max( abs( d.y ), 1e-4 ) );
		float tz = D / - d.z;
		float t = min( min( tx, ty ), tz );
		vec3 h = p + d * t;
		float depth = clamp( - h.z / D, 0.0, 1.0 );
		float room;
		if ( t == ty ) room = sy > 0.0 ? 1.3 - 0.5 * depth : 0.28 + 0.12 * ( 1.0 - depth ); // ceiling, floor
		else if ( t == tx ) room = 0.72 - 0.3 * depth; // side walls
		else {
			room = 0.85;
			// Furniture against the back wall (shelves in shops): dark shapes low down.
			float furn = fHash( vec3( floor( h.x / W * 3.0 ), fFloor, vFacade.z * 31.0 + fCol ) );
			if ( furn > 0.35 && h.y < ( shop ? 1.8 : 0.5 + furn * 1.3 ) ) room = 0.32;
		}
		level *= room;
	}
	warm *= level * ( 1.0 - 0.4 * fCurtain );
	// Far away, where windows shrink below a pixel, glow with their average instead of shimmering.
	vec3 average = vec3( 1.0, 0.74, 0.48 ) * occ * 0.2;
	totalEmissiveRadiance += mix( warm * lit * 0.38, average, far ) * fGlass * cityLights;
	// New-build towers after dark: some have the frieze of their crown floodlit, and some trace
	// their corners and top edge in LED lines (white, cool blue, violet or gold).
	if ( fStyle > 2.5 && fStyle < 4.5 && vFacade2.w > 28.0 ) {
		if ( fStyle > 3.5 && fFloor == -2.0 && fBld > 0.45 ) totalEmissiveRadiance += diffuseColor.rgb * vec3( 1.0, 0.8, 0.58 ) * ( 0.1 + 0.22 * clamp( ( vFacade.y - vFacade2.z ) / fZone, 0.0, 1.0 ) ) * cityLights;
		if ( mod( floor( fScheme / 32.0 ), 2.0 ) > 0.5 ) {
			float bayM = FACADE_BAY[ int( fStyle ) ];
			float wu = max( max( abs( fdU.x ), abs( fdU.y ) ) * bayM, 1e-4 ); // meters per pixel along the wall
			float wv = max( max( abs( fdV.x ), abs( fdV.y ) ), 1e-4 ); // and up it
			float edge = min( vFacade.x, fBays - vFacade.x ) * bayM; // meters from the wall's corner
			// The top line runs under the cornice (or the glass's top edge); lines keep at least
			// about a pixel's width far off, as a bright strip still reads from across the city. Only
			// walls three bays wide or more trace their corners, so curved towers keep to the top line.
			float lineY = fStyle > 3.5 ? vFacade2.z - 0.1 : vFacade2.w - 0.15;
			float hu = clamp( 0.6 * wu, 0.06, 0.25 );
			float hv = clamp( 0.6 * wv, 0.06, 0.25 );
			float led = max( clamp( ( hu - edge ) / wu + 0.5, 0.0, 1.0 ) * step( vFacade2.x, vFacade.y ) * step( 2.5, fBays ), clamp( ( hv - abs( vFacade.y - lineY ) ) / wv + 0.5, 0.0, 1.0 ) );
			float pick = fract( fBld * 13.7 );
			vec3 ledColor = pick < 0.4 ? vec3( 0.85, 0.92, 1.0 ) : pick < 0.65 ? vec3( 0.3, 0.55, 1.0 ) : pick < 0.85 ? vec3( 0.65, 0.35, 1.0 ) : vec3( 1.0, 0.68, 0.3 );
			totalEmissiveRadiance += ledColor * led * 2.0 * cityLights;
		}
	}
	// Baku floodlights its old limestone: in the center most of these buildings glow gold at
	// night, brightest at the foot of the wall where the lights stand.
	if ( fStyle > 0.5 && fStyle < 1.5 ) {
		float center = 1.0 - smoothstep( 2000.0, 3000.0, length( vRoofUV - vec2( 200.0, -200.0 ) ) );
		float floodlit = max( step( fHash( vec3( vFacade.z * 7.0, 3.0, 9.0 ) ), 0.6 ) * center, 1.3 * tq );
		float height = max( vFacade.y, 0.0 );
		// Uplights stand at the piers between the windows: bright fans at the foot that widen and fade.
		float pier = 0.5 + 0.5 * cos( 6.2832 * vFacade.x );
		float fan = mix( pier * pier, 1.0, smoothstep( 0.0, 14.0, height ) );
		float flood = 0.3 + exp( - height / 9.0 ) * ( 0.25 + 0.75 * fan );
		// The cornice under the roof catches a band of light too.
		flood += 0.35 * smoothstep( 1.2, 0.2, vFacade2.w - height );
		// Amber, as Baku's floodlit stone photographs at night (about 1.4 red to green, 2.2 red to blue).
		totalEmissiveRadiance += diffuseColor.rgb * vec3( 1.0, 0.62, 0.3 ) * flood * floodlit * ( 1.0 - 0.8 * fGlass ) * 0.26 * cityLights;
	}
}`,
      );
  });
  // Street lamps light the lower floors (not the roofs, whose v is negative).
  addLampLight(material, { height: '( vFacade.y < -0.5 ? 1000.0 : vFacade.y )', strength: 0.8 });
  return material;
}
