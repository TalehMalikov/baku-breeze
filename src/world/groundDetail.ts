import { CanvasTexture, NoColorSpace, RepeatWrapping, Vector4, type Material } from 'three';
import { LANE_WIDTH } from '../data/cityData';
import { bboxToWorld, CITY_AREAS } from '../data/geo';
import { patchMaterial } from '../render/patches';
import { arrowAtlas, JUNCTION_GLSL, JUNCTION_GLSL_TOP, JUNCTION_KIND, JUNCTIONS_ON } from './junctionPaint';
import { TARQOVU_KIND, TARQOVU_PAVING_GLSL } from './tarqovu/paving';

/** The city's boxes in world x/z (minX, minZ, maxX, maxZ): paving inside them, soil far outside. */
const cityRects = {
  value: CITY_AREAS.map((b) => {
    const r = bboxToWorld(b);
    return new Vector4(r.minX, r.minZ, r.maxX, r.maxZ);
  }),
};

/**
 * Lawn grass seen from above: thousands of short blade strokes, darker underneath and lighter
 * on top, with gaps where the soil shows. A tiling gray map (mean about 0.5) painted at
 * startup; mipmaps and anisotropic filtering keep it from shimmering at a glance across a lawn.
 */
let grass: CanvasTexture | null = null;
function grassTexture(): CanvasTexture {
  if (grass) return grass;
  const size = 512;
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d')!;
  let seed = 7;
  const r = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
  g.fillStyle = '#6e6e6e';
  g.fillRect(0, 0, size, size);
  // Tiles seamlessly: anything near an edge is drawn again on the far side.
  const wrapped = (draw: (ox: number, oy: number) => void, x: number, y: number, reach: number) => {
    for (const ox of [-size, 0, size]) for (const oy of [-size, 0, size]) {
      if (x + ox < -reach || x + ox > size + reach || y + oy < -reach || y + oy > size + reach) continue;
      draw(ox, oy);
    }
  };
  // Soil and thatch showing between the clumps.
  for (let i = 0; i < 260; i++) {
    const x = r() * size;
    const y = r() * size;
    const rad = 2 + r() * 5;
    g.fillStyle = `rgba(20, 20, 20, ${0.25 + r() * 0.3})`;
    wrapped((ox, oy) => { g.beginPath(); g.arc(x + ox, y + oy, rad, 0, Math.PI * 2); g.fill(); }, x, y, rad);
  }
  g.lineCap = 'round';
  const blades = 14000;
  for (let i = 0; i < blades; i++) {
    const x = r() * size;
    const y = r() * size;
    const a = r() * Math.PI * 2;
    const len = 5 + r() * 12;
    const v = Math.round(40 + (i / blades) * 150 + r() * 45); // later (upper) blades lighter
    g.strokeStyle = `rgb(${v}, ${v}, ${v})`;
    g.lineWidth = 1 + r() * 1.4;
    const dx = Math.cos(a) * len;
    const dy = Math.sin(a) * len;
    wrapped((ox, oy) => { g.beginPath(); g.moveTo(x + ox, y + oy); g.quadraticCurveTo(x + ox + dx * 0.5 + dy * 0.15, y + oy + dy * 0.5 - dx * 0.15, x + ox + dx, y + oy + dy); g.stroke(); }, x, y, len);
  }
  grass = new CanvasTexture(c);
  grass.wrapS = grass.wrapT = RepeatWrapping;
  grass.colorSpace = NoColorSpace;
  grass.anisotropy = 2; // 8 cost several fps where lawns fill the screen
  return grass;
}

/** Surface kinds carried by draped ground geometry (the `surface` attribute's x). */
export const GROUND_KIND = {
  land: 0,
  asphalt: 1,
  paving: 2,
  grass: 3,
  plaza: 4,
  water: 5,
  service: 6,
  cobbles: 7,
  promenade: 8,
} as const;

/**
 * Procedural ground detail drawn in world space: asphalt with patches, curbs
 * and lane markings; stone paving laid along footpaths; cobbles in the Old
 * City; grass with lighter and darker patches; big slabs on squares; and
 * sidewalk paving in town fading to the dry Absheron soil beyond it.
 *
 * The `surface` attribute is (kind, meters along the road, -1..1 across it,
 * half the road's width). Every pattern fades to its average where it gets
 * smaller than a pixel, so nothing shimmers in the distance.
 */
export function addGroundDetail(material: Material): void {
  patchMaterial(material, 'ground-detail', (shader) => {
    shader.uniforms.cityRects = cityRects;
    shader.uniforms.grassMap = { value: grassTexture() };
    if (JUNCTIONS_ON) shader.uniforms.junctionArrows = { value: arrowAtlas() };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 surface;\nvarying vec4 vSurface;\nvarying vec2 vGroundXZ;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvSurface = surface;\nvGroundXZ = ( modelMatrix * vec4( transformed, 1.0 ) ).xz;');
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        /* glsl */ `#include <common>
#define SNOW_GROUND
varying vec4 vSurface;
varying vec2 vGroundXZ;
uniform vec4 cityRects[ ${CITY_AREAS.length} ];
uniform sampler2D grassMap;
${JUNCTIONS_ON ? 'uniform sampler2D junctionArrows;' : ''}
// Distance to the nearest of the city's boxes (0 inside one).
float cityDistance( vec2 p ) {
	float d = 1e9;
	for ( int i = 0; i < ${CITY_AREAS.length}; i++ ) {
		vec2 q = max( max( cityRects[ i ].xy - p, p - cityRects[ i ].zw ), 0.0 );
		d = min( d, length( q ) );
	}
	return d;
}
float gHash( vec2 p ) {
	vec3 q = fract( vec3( p.xyx ) * vec3( 0.1031, 0.1030, 0.0973 ) );
	q += dot( q, q.yzx + 33.33 );
	return fract( ( q.x + q.y ) * q.z );
}
float gNoise( vec2 p ) {
	vec2 i = floor( p );
	vec2 f = fract( p );
	f = f * f * ( 3.0 - 2.0 * f );
	return mix( mix( gHash( i ), gHash( i + vec2( 1.0, 0.0 ) ), f.x ), mix( gHash( i + vec2( 0.0, 1.0 ) ), gHash( i + vec2( 1.0, 1.0 ) ), f.x ), f.y );
}
// Noise that fades to 0.5 where its cells shrink below a pixel. w = fwidth of p.
float gNoiseAA( vec2 p, vec2 w ) {
	return mix( gNoise( p ), 0.5, clamp( max( w.x, w.y ) * 1.5 - 0.5, 0.0, 1.0 ) );
}
// Slabs of the given size in running bond: x = 1 inside a slab, 0 on the joints (averaged when tiny); y = slab id hash.
vec2 gSlabs( vec2 p, vec2 w, vec2 size, float joint ) {
	vec2 q = p / size;
	q.x += mod( floor( q.y ), 2.0 ) * 0.5;
	vec2 f = fract( q );
	vec2 ww = w / size;
	vec2 j = joint / size;
	vec2 e = smoothstep( j - ww, j + ww, f ) * smoothstep( j - ww, j + ww, 1.0 - f );
	float inside = e.x * e.y;
	float average = ( 1.0 - 2.0 * j.x ) * ( 1.0 - 2.0 * j.y );
	float far = clamp( max( ww.x, ww.y ) * 3.0 - 0.3, 0.0, 1.0 );
	return vec2( mix( inside, average, far ), mix( gHash( floor( q ) ), 0.5, far ) );
}
// A painted line of half-width hw centered at 0 on coordinate x (w = fwidth), antialiased.
float gLine( float x, float hw, float w ) {
	return 1.0 - smoothstep( hw - w, hw + w, abs( x ) );
}`,
      )
      .replace(
        '#include <color_fragment>',
        /* glsl */ `#include <color_fragment>
float gKind = floor( vSurface.x + 0.5 );
bool gOneway = vSurface.x - gKind > 0.1; // one-way roads carry kind + 0.25
vec2 gp = vGroundXZ;
vec2 gw = fwidth( gp );
vec2 gRoad = vec2( vSurface.y, vSurface.z * vSurface.w ); // meters along, meters across (left +)
vec2 grw = fwidth( gRoad );${JUNCTION_GLSL_TOP}
float gBig = gNoise( gp * 0.013 + 3.1 );
float gMid = gNoiseAA( gp * 0.11, gw * 0.11 );
float gFine = gNoiseAA( gp * 1.9, gw * 1.9 );
float gRough = 0.92;
float gBump = 0.0; // height for the bump below (grass blades)
vec3 gc;
if ( gKind == ${TARQOVU_KIND.toFixed(1)} ) {
	// Tarqovu (Nizami Street): dark setts and pale limestone fish scales (tarqovu/paving.ts).
	${TARQOVU_PAVING_GLSL}
} else if ( gKind == 1.0 || gKind == 6.0 || gKind > 8.5 ) {
	// Asphalt: fine grain, darker patches, lighter repairs; curbs and markings on main roads.
	float half_ = vSurface.w;
	// Worn, sun-bleached asphalt: Baku's streets are a mid gray, not fresh black (photos of its
	// avenues in sun read 105-120 on screen, about the albedo of aged asphalt). Service roads a
	// touch lighter; the junctions' kinds take the main roads' asphalt.
	vec3 asphalt = gKind == 6.0 ? vec3( 0.15, 0.147, 0.142 ) : vec3( 0.13, 0.13, 0.13 );
	gc = asphalt * ( 0.82 + 0.3 * gFine + 0.25 * gMid );
	gc = mix( gc, gc * 1.45, smoothstep( 0.68, 0.72, gNoise( gp * 0.07 + 9.0 ) ) * 0.6 );
	// Road paint and kerb stones (the junctions' markings use them too, junctionPaint.ts).
	vec3 gPaint = vec3( 0.55, 0.55, 0.52 ) * ( 0.8 + 0.2 * gFine );
	vec3 gKerb = vec3( 0.36, 0.35, 0.33 ) * ( 0.85 + 0.2 * gFine );
	float across = abs( gRoad.y );
	if ( gKind == 1.0 && half_ >= 3.0 ) {
		float paint = 0.0;
		// Lanes as many as fit (the same count traffic uses), dashed lines between them.
		float lanes = max( 1.0, floor( ( gOneway ? 2.0 : 1.0 ) * half_ / ${LANE_WIDTH.toFixed(2)} + 0.25 ) );
		float dash6 = mix( step( 0.5, fract( gRoad.x / 6.0 ) ), 0.5, clamp( grw.x * 0.4, 0.0, 1.0 ) );
		float laneW;
		float pos;
		if ( gOneway ) {
			laneW = 2.0 * half_ / lanes;
			pos = gRoad.y + half_;
		} else {
			// Centre line: dashed with one lane each way, double solid with more.
			if ( lanes < 1.5 ) {
				paint = gLine( gRoad.y, 0.06, grw.y ) * mix( step( 0.5, fract( gRoad.x / 9.0 ) ), 0.5, clamp( grw.x * 0.5, 0.0, 1.0 ) );
			} else {
				paint = max( gLine( gRoad.y - 0.15, 0.06, grw.y ), gLine( gRoad.y + 0.15, 0.06, grw.y ) );
			}
			laneW = half_ / lanes;
			pos = across;
		}
		float k = floor( pos / laneW + 0.5 );
		if ( k > 0.5 && k < lanes - 0.5 ) paint = max( paint, gLine( pos - k * laneW, 0.05, grw.y ) * dash6 );
		// Edge lines.
		paint = max( paint, gLine( across - ( half_ - 0.45 ), 0.05, grw.y ) );
		gc = mix( gc, gPaint, paint * 0.85 );
	}
	// Curb stones along both edges.
	if ( gKind == 1.0 ) {
		float curb = smoothstep( half_ - 0.22 - grw.y, half_ - 0.22 + grw.y, across );
		gc = mix( gc, gKerb, curb );
	}
	${JUNCTION_GLSL}
	gRough = 0.88;
} else if ( gKind == 2.0 ) {
	// Stone slabs laid along the path.
	vec2 s = gSlabs( gRoad, grw, vec2( 0.6, 0.4 ), 0.012 );
	vec3 stone = mix( vec3( 0.54, 0.47, 0.37 ), vec3( 0.66, 0.58, 0.47 ), s.y ) * ( 0.9 + 0.15 * gFine );
	gc = mix( stone * 0.68, stone, s.x );
	gRough = 0.8;
} else if ( gKind == 7.0 ) {
	// Old City cobbles: small worn limestone setts.
	vec2 s = gSlabs( gp, gw, vec2( 0.26, 0.19 ), 0.025 );
	vec3 stone = mix( vec3( 0.43, 0.36, 0.26 ), vec3( 0.58, 0.5, 0.38 ), s.y ) * ( 0.88 + 0.2 * gFine );
	gc = mix( stone * 0.55, stone, s.x );
	gRough = 0.78;
} else if ( gKind == 3.0 ) {
	// Watered park lawns (Baku's stay green through the winter: ryegrass and fescue, a deep,
	// slightly blue green), with lighter and darker patches and a few dry, straw-colored spots.
	vec3 lush = vec3( 0.05, 0.125, 0.028 );
	vec3 light = vec3( 0.1, 0.19, 0.042 );
	vec3 dry = vec3( 0.22, 0.21, 0.1 );
	gc = mix( lush, light, gMid * 0.8 + gBig * 0.3 );
	gc = mix( gc, dry, smoothstep( 0.62, 0.8, gNoise( gp * 0.045 + 4.0 ) ) * 0.55 );
	gc *= 0.85 + 0.3 * gFine;
	// Blades from the painted grass map at two scales, turned against each other so the tiling
	// doesn't show; filtered by the GPU, so they fade to their average far off without shimmering.
	float blades = texture( grassMap, gp / 1.3 ).r * 0.55 + texture( grassMap, mat2( 0.8, -0.6, 0.6, 0.8 ) * gp / 0.47 + 0.37 ).r * 0.45;
	gc *= 0.45 + 1.1 * blades;
	gc = mix( gc, gc * vec3( 1.18, 1.14, 0.84 ), smoothstep( 0.55, 0.8, blades ) * 0.35 ); // sunlit tips
	// Clover and weeds: small darker, bluer clumps here and there.
	float clover = smoothstep( 0.66, 0.78, gNoiseAA( gp * 0.9 + 2.3, gw * 0.9 ) ) * ( 1.0 - smoothstep( 0.0, 0.6, gBig ) );
	gc = mix( gc, vec3( 0.05, 0.12, 0.05 ), clover * 0.5 );
	gBump = blades * 0.01; // meters: the clumps stand about a centimeter proud
	// Seen low across a lawn, the blades' sides and the sky they mirror make it paler.
	vec3 upView = normalize( ( viewMatrix * vec4( 0.0, 1.0, 0.0, 0.0 ) ).xyz );
	float graze = 1.0 - abs( dot( normalize( vViewPosition ), upView ) );
	gc = mix( gc, gc * vec3( 1.3, 1.32, 1.25 ) + vec3( 0.025, 0.03, 0.035 ), pow( graze, 5.0 ) * 0.7 );
	gRough = 0.97;
} else if ( gKind == 4.0 ) {
	// Squares: big pale slabs with darker bands every few meters.
	vec2 s = gSlabs( gp, gw, vec2( 1.0, 1.0 ), 0.01 );
	vec3 stone = mix( vec3( 0.57, 0.51, 0.42 ), vec3( 0.67, 0.61, 0.51 ), s.y ) * ( 0.92 + 0.12 * gFine );
	gc = mix( stone * 0.7, stone, s.x );
	// Darker stone bands on an 8 m grid.
	vec2 cell = abs( fract( gp / 8.0 ) - 0.5 ) * 8.0;
	float border = 4.0 - max( cell.x, cell.y );
	float band = 1.0 - smoothstep( 0.25 - max( gw.x, gw.y ), 0.25 + max( gw.x, gw.y ), border );
	gc = mix( gc, vec3( 0.25, 0.22, 0.19 ) * ( 0.9 + 0.2 * gFine ), band * 0.85 );
	gRough = 0.75;
} else if ( gKind == 8.0 ) {
	// The Boulevard's promenade, laid along the shore (meters along, meters inland; w = its width):
	// pale limestone slabs in courses, a lattice of gray granite bands across them, and gray
	// borders along the balustrade and the inland edge.
	vec2 q = vSurface.yz;
	vec2 qw = max( fwidth( q ), vec2( 1e-4 ) );
	vec2 s = gSlabs( q, qw, vec2( 1.2, 0.6 ), 0.006 );
	vec3 stone = mix( vec3( 0.6, 0.575, 0.52 ), vec3( 0.68, 0.655, 0.6 ), s.y ) * ( 0.95 + 0.07 * gFine + 0.04 * gMid );
	gc = mix( stone * 0.8, stone, s.x );
	// The lattice is a mid-gray granite, darker than the slabs but far from black.
	vec3 granite = vec3( 0.43, 0.425, 0.41 ) * ( 0.92 + 0.12 * gFine );
	// Two families of diagonals, 11 m along and 7.5 m across, 0.24 m wide.
	vec2 inv = vec2( 1.0 / 11.0, 1.0 / 7.5 );
	float g = length( inv );
	float band = 0.0;
	for ( int k = 0; k < 2; k++ ) {
		float f = q.x * inv.x + ( k == 0 ? 1.0 : -1.0 ) * ( q.y - 0.9 ) * inv.y;
		float d = abs( fract( f + 0.5 ) - 0.5 ) / g; // meters to the band's center line
		float px = fwidth( f ) / g;
		float line = 1.0 - smoothstep( 0.12 - px, 0.12 + px, d );
		band = max( band, mix( line, 0.24 * g, clamp( px / 0.12 - 1.0, 0.0, 1.0 ) ) );
	}
	// Borders: a gray course along the balustrade and another at the inland edge.
	float pw = qw.y;
	float edgeIn = vSurface.w - q.y;
	float border = max( 1.0 - smoothstep( 0.9 - pw, 0.9 + pw, q.y ), 1.0 - smoothstep( 0.7 - pw, 0.7 + pw, edgeIn ) );
	band = max( band * step( 0.9, q.y ) * step( 0.7, edgeIn ), border );
	gc = mix( gc, granite, band );
	gRough = 0.72;
} else if ( gKind == 5.0 ) {
	gc = vec3( 0.03, 0.07, 0.09 ) * ( 0.9 + 0.2 * gFine );
	gRough = 0.08;
} else {
	// Open ground: sidewalk paving in town, fading to dry soil and scrub beyond.
	vec2 s = gSlabs( gp, gw, vec2( 0.4, 0.4 ), 0.01 );
	vec3 paving = mix( vec3( 0.47, 0.42, 0.35 ), vec3( 0.56, 0.5, 0.42 ), s.y ) * ( 0.9 + 0.15 * gFine + 0.1 * gMid );
	paving = mix( paving * 0.7, paving, s.x );
	// Gray-brown rather than sandy: from the air a sandy plain beyond the city read as dust.
	vec3 soil = mix( vec3( 0.29, 0.275, 0.24 ), vec3( 0.36, 0.34, 0.3 ), gMid );
	soil = mix( soil, vec3( 0.15, 0.16, 0.11 ), smoothstep( 0.55, 0.75, gNoise( gp * 0.02 + 1.7 ) * 0.7 + gMid * 0.3 ) * 0.7 );
	float town = 1.0 - smoothstep( 250.0, 1100.0, cityDistance( gp ) );
	gc = mix( soil, paving, town ) * ( 0.85 + 0.3 * gBig );
	gRough = 0.9;
}
// What winter's snow lies on (render/snowCover.ts): 0 paving and open ground, 1 asphalt, 2 lawn, 3 water, 4 a path.
float gSnowKind = gKind == 5.0 ? 3.0 : gKind == 3.0 ? 2.0 : gKind == 2.0 ? 4.0
	: ( gKind == 1.0 || gKind == 6.0 || ( gKind > 8.5 && gKind != ${JUNCTION_KIND.kerb.toFixed(1)} && gKind < ${(JUNCTION_KIND.tactile - 0.5).toFixed(1)} ) ) ? 1.0 : 0.0;
diffuseColor.rgb = gc;`,
      )
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = gRough;')
      .replace(
        '#include <normal_fragment_maps>',
        /* glsl */ `#include <normal_fragment_maps>
{
	// Bump from the grass blades' height (Mikkelsen's surface-gradient method), so the low sun picks them out.
	vec3 sp = - vViewPosition;
	vec3 sx = dFdx( sp );
	vec3 sy = dFdy( sp );
	vec2 dh = vec2( dFdx( gBump ), dFdy( gBump ) );
	vec3 r1 = cross( sy, normal );
	vec3 r2 = cross( normal, sx );
	float det = dot( sx, r1 );
	normal = normalize( abs( det ) * normal - sign( det ) * ( dh.x * r1 + dh.y * r2 ) );
}`,
      );
  });
}
