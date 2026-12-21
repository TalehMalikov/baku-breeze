import { MeshStandardMaterial, Vector3 } from 'three';
import { addFloodlight, addSkyReflection, cityLightUniforms, patchMaterial } from '../../render/patches';

/**
 * One material for the Baku TV Tower and its base: what a surface is comes
 * from the `tag` attribute (MeshBuilder.tag): [kind, a, b, c]. The shader
 * knows the tower's axis and foot (tvAxis), so it draws the concrete's
 * details from the height above the foot and the bearing round the axis:
 * formwork lifts and rain streaks, the little square windows up the shaft,
 * the four tall pointed lattice windows of the sleeve (one to each point of
 * the compass), the red and white bands of the mast. After dark the tower is
 * washed in colored LED light, mostly blue, now and then the flag's three
 * colors or a lime green, as night photos show it.
 */
export const TK = {
  /** A plain color (a, b, c: linear RGB). */
  plain: 0,
  /** The shaft's white concrete with its little windows. */
  shaft: 1,
  /** The sleeve round the foot of the shaft with its four lattice windows. */
  sleeve: 2,
  /** A tray's white fascia (a, b: its bottom and top above the foot; c: panel joints round it). */
  fascia: 3,
  /** The steel mast in red and white bands. */
  mast: 4,
  /** Walls in bands of windows (a: storeys, negative where glazed floor to ceiling; b: storey height; c: the floor's height above the tower's foot). */
  building: 5,
  /** Galvanized steel (a: 0 dark gray .. 1 white). */
  steel: 6,
  /** The pod's crowning dome with its ring of portholes (a: their height above the foot). */
  dome: 7,
  /** A tray's soffit with downlights. */
  soffit: 8,
  /** A band of glazing (a, b: its bottom and top above the foot; c: 1 for the restaurant). */
  glass: 9,
  /** Flat roofs. */
  roof: 10,
  /** Concrete paving round the base. */
  paving: 11,
  /** A satellite dish's white face. */
  dish: 12,
  /** An obstruction light burning steadily (phones: a, b, c are its middle from the tower's foot). */
  beacon: 13,
  /** An obstruction light flashing on the mast (phones). */
  flasher: 14,
} as const;

/** Shared by the tower's material and its aviation lights; tvTime is set every frame. */
export const tvUniforms = {
  tvTime: { value: 0 },
  /** The axis (x, z) and the height of the tower's foot (y). */
  tvAxis: { value: new Vector3() },
};

let shared: MeshStandardMaterial | null = null;

export function tvTowerMaterial(): MeshStandardMaterial {
  if (shared) return shared;
  const material = new MeshStandardMaterial({ color: 0xffffff, roughness: 0.8, metalness: 0 });
  patchMaterial(material, 'tv-tower', (shader) => {
    shader.uniforms.cityLights = cityLightUniforms.cityLights;
    shader.uniforms.tvTime = tvUniforms.tvTime;
    shader.uniforms.tvAxis = tvUniforms.tvAxis;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 tag;\nuniform vec3 tvAxis;\nuniform float cityLights;\nvarying vec4 vTvTag;\nvarying vec2 vTvUv;\nvarying vec3 vTvW;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>\n${BEACON_VERTEX}\nvTvTag = tag;\nvTvUv = uv;\nvTvW = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${GLSL}`)
      .replace('#include <color_fragment>', `#include <color_fragment>\n${COLOR}`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n\troughnessFactor = tvRough;')
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\n\tmetalnessFactor = tvMetal;')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n\ttotalEmissiveRadiance += tvEmit * cityLights + tvDay * ( 1.0 - min( cityLights * 1.5, 1.0 ) );');
  });
  addFloodlight(material, 0.32, 6);
  addSkyReflection(material, 0.8);
  // Shared with the aviation lights' ShaderMaterial and reachable from the scene (for test renders).
  material.userData.tvUniforms = tvUniforms;
  shared = material;
  return material;
}

/**
 * On phones the obstruction lights are little lamps in the tower's own mesh (no draw call of
 * their own): after dark each grows with its distance from the camera, so it stays a dot a few
 * pixels across however far off it is.
 */
const BEACON_VERTEX = /* glsl */ `
if ( tag.x > 12.5 ) {
	vec3 tvC = tvAxis + tag.yzw;
	float tvS = 1.0 + cityLights * clamp( distance( cameraPosition, ( modelMatrix * vec4( tvC, 1.0 ) ).xyz ) / 200.0, 0.0, 40.0 );
	transformed = tvC + ( transformed - tvC ) * tvS;
}`;

const GLSL = /* glsl */ `
// (cityLights is declared by the floodlight patch.)
uniform float tvTime;
uniform vec3 tvAxis;
varying vec4 vTvTag;
varying vec2 vTvUv;
varying vec3 vTvW;
float tvHash( vec2 p ) {
	vec3 q = fract( vec3( p.xyx ) * vec3( 0.1031, 0.1030, 0.0973 ) );
	q += dot( q, q.yzx + 33.33 );
	return fract( ( q.x + q.y ) * q.z );
}
// 1 on a line of half-width w (in cells) at every whole x, antialiased over fw cells.
float tvLine( float x, float w, float fw ) {
	return 1.0 - smoothstep( w, w + fw, abs( fract( x + 0.5 ) - 0.5 ) );
}
// 1 inside [a, b], antialiased.
float tvBand( float x, float a, float b, float fw ) {
	return smoothstep( a - fw, a + fw, x ) * ( 1.0 - smoothstep( b - fw, b + fw, x ) );
}
// The LED light at height h above the foot: blue most of the time; every four minutes
// the flag's blue, red and green from the top down for a while, then a lime green.
vec3 tvLed( float h ) {
	float t = mod( tvTime + 40.0, 240.0 );
	float toFlag = smoothstep( 118.0, 128.0, t ) * ( 1.0 - smoothstep( 168.0, 178.0, t ) );
	float toLime = smoothstep( 168.0, 178.0, t ) * ( 1.0 - smoothstep( 228.0, 238.0, t ) );
	vec3 blue = vec3( 0.025, 0.2, 1.0 );
	vec3 flag = mix( vec3( 0.12, 0.8, 0.1 ), vec3( 1.0, 0.08, 0.1 ), smoothstep( 62.0, 66.0, h ) );
	flag = mix( flag, vec3( 0.0, 0.48, 1.0 ), smoothstep( 128.0, 132.0, h ) );
	vec3 lime = vec3( 0.6, 1.0, 0.08 );
	vec3 c = blue * ( 1.0 - toFlag - toLime ) + flag * toFlag + lime * toLime;
	// A slow swell of light climbing the tower.
	return c * ( 0.86 + 0.14 * sin( h * 0.045 - tvTime * 0.6 ) );
}
`;

const COLOR = /* glsl */ `
	float tvKind = floor( vTvTag.x + 0.5 );
	vec2 tvD = vTvW.xz - tvAxis.xz;
	float tvR = max( length( tvD ), 1e-3 );
	float tvA = atan( tvD.y, tvD.x );
	float tvH = vTvW.y - tvAxis.y;
	float tvFwH = max( fwidth( tvH ), 1e-4 );
	// The bearing's change across a pixel (without the jump where atan wraps round).
	float tvFa = max( min( fwidth( tvA ), fwidth( mod( tvA + 6.2832, 6.2832 ) ) ), 1e-6 );
	float tvArc = tvFa * tvR; // meters round the tower per pixel
	float tvFar = smoothstep( 0.06, 0.45, max( tvFwH, tvArc ) );
	vec2 tvFw = max( fwidth( vTvUv ), vec2( 1e-4 ) );
	// Offset round from the nearest of the four compass points, in radians and in meters.
	float tvQa = mod( tvA + 0.7854, 1.5708 ) - 0.7854;
	float tvQs = tvQa * tvR;
	vec3 tvLedC = tvLed( tvH );
	float tvRough = 0.8;
	float tvMetal = 0.0;
	vec3 tvEmit = vec3( 0.0 );
	vec3 tvDay = vec3( 0.0 );
	vec3 tvCol = vec3( 0.75 );
	if ( tvKind < 0.5 ) {
		tvCol = vTvTag.yzw;
		tvRough = 0.7;
	} else if ( tvKind < 2.5 ) {
		// White-painted concrete: a faint mottle, darker streaks where rain runs down, the lines of the 4 m formwork lifts.
		// Streaks: smooth noise round the tower (seamless: 120 cells to a turn), fading in and out with height.
		float sx = ( tvA + 3.14159 ) / 6.2832 * 120.0;
		float s0 = floor( sx );
		float sf = smoothstep( 0.0, 1.0, fract( sx ) );
		float streak = mix( tvHash( vec2( mod( s0, 120.0 ), 7.0 ) ), tvHash( vec2( mod( s0 + 1.0, 120.0 ), 7.0 ) ), sf );
		streak *= smoothstep( 0.3, 0.8, mix( tvHash( vec2( mod( s0, 120.0 ), floor( tvH / 9.0 ) ) ), tvHash( vec2( mod( s0 + 1.0, 120.0 ), floor( tvH / 9.0 ) ) ), sf ) );
		float mottle = tvHash( vec2( floor( sx / 2.0 ), floor( tvH / 4.0 ) ) );
		vec3 c = vec3( 0.78, 0.78, 0.755 ) * ( 0.975 + 0.035 * mottle * ( 1.0 - tvFar ) );
		c *= 1.0 - 0.08 * streak * ( 1.0 - 0.5 * tvFar );
		float lift = tvLine( tvH / 4.0, 0.004, tvFwH / 4.0 * 1.5 ) * ( 1.0 - tvFar );
		c *= 1.0 - 0.1 * lift;
		// Grime gathers just above each lift line and at the foot.
		c *= 1.0 - 0.05 * ( 1.0 - smoothstep( 0.0, 0.6, fract( tvH / 4.0 ) ) ) * ( 1.0 - tvFar );
		c *= 0.9 + 0.1 * smoothstep( 8.0, 20.0, tvH );
		float wash = 0.7 - 0.2 * smoothstep( 20.0, 150.0, tvH );
		float glowIn = 0.0;
		if ( tvKind < 1.5 ) {
			// Little windows straight up from the lattice windows, every 11 m, small and tall by turns, with a stain under each.
			float wy = tvH - 66.0;
			float wi = floor( wy / 11.0 + 0.5 );
			float wc = wy - wi * 11.0;
			float tall = mod( wi, 2.0 );
			float wh = mix( 0.42, 0.8, tall );
			float on = step( -0.5, wi ) * step( wi, 7.5 );
			float s = abs( tvQs );
			float win = ( 1.0 - smoothstep( 0.42, 0.42 + tvArc * 1.5, s ) ) * ( 1.0 - smoothstep( wh, wh + tvFwH * 1.5, abs( wc ) ) ) * on;
			float stain = ( 1.0 - smoothstep( 0.3, 0.7, s ) ) * smoothstep( -wh - 5.0, -wh, wc ) * step( wc, -wh ) * on * ( 1.0 - tvFar );
			c *= 1.0 - 0.1 * stain;
			c = mix( c, vec3( 0.05, 0.055, 0.06 ), win * ( 1.0 - 0.5 * tvFar ) );
			glowIn = win * 0.5;
		} else {
			// The sleeve's four tall pointed windows, filled with a lattice in a raised frame.
			const float HW = 2.3;
			const float SPRING = 52.4;
			const float RISE = 4.8;
			float R = ( HW * HW + RISE * RISE ) / ( 2.0 * HW );
			float cc = R - HW;
			float s = abs( tvQs );
			float top = SPRING + sqrt( max( R * R - ( s + cc ) * ( s + cc ), 0.0 ) );
			float inside = min( min( HW - s, top - tvH ), tvH - 2.0 );
			float aa = max( tvArc, tvFwH ) * 1.2;
			float slot = smoothstep( -aa, aa, inside );
			float frame = smoothstep( -aa, aa, inside + 0.32 ) - slot;
			// The lattice: bars every 0.46 m and ties every 1.84 m in front of a dark recess.
			float bars = max( tvLine( tvQs / 0.46, 0.1, tvArc / 0.46 * 1.5 ), tvLine( tvH / 1.84, 0.025, tvFwH / 1.84 * 1.5 ) );
			float lat = mix( bars, 0.42, smoothstep( 0.1, 0.35, max( tvArc, tvFwH ) ) );
			float reveal = 1.0 - smoothstep( 0.0, 0.35, inside ); // the shaded reveal at the edge
			vec3 grille = mix( vec3( 0.025, 0.03, 0.035 ), vec3( 0.5, 0.5, 0.49 ), lat ) * ( 1.0 - 0.55 * reveal );
			c = mix( c, vec3( 0.86, 0.86, 0.84 ), frame * ( 1.0 - tvFar * 0.5 ) );
			c = mix( c, grille, slot );
			tvRough = mix( 0.8, 0.45, slot * lat );
			tvMetal = 0.3 * slot * lat;
			// Lit from inside after dark.
			glowIn = slot * ( 1.0 - lat ) * 1.6;
			tvEmit += tvLedC * slot * lat * 0.35;
		}
		tvCol = c;
		tvEmit += c * tvLedC * wash + tvLedC * glowIn;
	} else if ( tvKind < 3.5 ) {
		// A tray's fascia: white panels with fine joints, lines of LEDs along its top and bottom edges.
		float n = vTvTag.w;
		float x = ( tvA + 3.14159 ) / 6.2832 * n;
		float joint = tvLine( x, 0.006, tvFa / 6.2832 * n * 1.5 ) * ( 1.0 - tvFar );
		float y0 = vTvTag.y;
		float y1 = vTvTag.z;
		float lip = tvBand( tvH, y1 - 0.18, y1, tvFwH ) + tvBand( tvH, y0, y0 + 0.18, tvFwH );
		vec3 c = vec3( 0.8, 0.8, 0.78 ) * ( 1.0 - 0.07 * joint );
		c *= 1.0 - 0.07 * ( 1.0 - smoothstep( y0, y0 + 0.6, tvH ) ); // a little grime on the bottom edge
		tvCol = c;
		tvRough = 0.55;
		tvEmit = c * tvLedC * 0.75 + mix( tvLedC, vec3( 0.9, 0.95, 1.0 ), 0.35 ) * lip * 2.2;
	} else if ( tvKind < 4.5 ) {
		// The mast: red and white bands, panel seams every 2 m.
		float h = tvH;
		float red = tvBand( h, 211.5, 224.9, tvFwH ) + tvBand( h, 237.8, 250.9, tvFwH ) + tvBand( h, 267.3, 277.8, tvFwH );
		vec3 white = vec3( 0.8, 0.8, 0.78 );
		vec3 c = mix( white, vec3( 0.55, 0.05, 0.035 ), red );
		c = mix( c, vec3( 0.62, 0.63, 0.63 ), step( 286.0, h ) );
		// Bolted flanges between the mast's sections every 6.5 m, a cable tray up one side.
		float seam = tvLine( ( h - 200.8 ) / 6.5, 0.012, tvFwH / 6.5 * 1.5 ) * ( 1.0 - tvFar );
		float tray = ( 1.0 - smoothstep( 0.09, 0.09 + tvArc * 1.5, abs( tvA - 1.2 ) * tvR ) ) * ( 1.0 - tvFar );
		c *= ( 1.0 - 0.2 * seam ) * ( 1.0 - 0.35 * tray );
		tvCol = c;
		tvRough = 0.5;
		tvMetal = 0.2;
		tvEmit = mix( white, c, 0.5 ) * tvLedC * 0.42;
	} else if ( tvKind < 5.5 ) {
		// The base building: cream render in bands of windows, a storey to each.
		float storeys = abs( vTvTag.y );
		float glazed = step( vTvTag.y, 0.0 );
		float sh = vTvTag.z;
		float fy = ( tvH - vTvTag.w ) / sh;
		float fl = floor( fy );
		float fr = fract( fy );
		float fwy = tvFwH / sh;
		float bay = vTvUv.x / 1.6;
		float far = smoothstep( 0.15, 0.6, max( fwy, tvFw.x / 1.6 ) );
		float band = tvBand( fr, 0.28, 0.82, fwy * 1.5 ) * step( fy, storeys ) * step( 0.0, fy );
		if ( glazed > 0.5 ) band = step( fy, storeys ) * step( 0.0, fy ) * tvBand( fr, 0.02, 0.92, fwy * 1.5 );
		float mull = tvLine( bay, 0.03, tvFw.x / 1.6 * 1.5 ) * ( 1.0 - far );
		float h = tvHash( vec2( floor( bay / 3.0 ), fl ) );
		vec3 wall = vec3( 0.74, 0.71, 0.64 ) * ( 0.95 + 0.07 * tvHash( floor( vTvUv * vec2( 0.25, 0.5 ) ) ) * ( 1.0 - far ) );
		vec3 glass = mix( vec3( 0.05, 0.065, 0.075 ) * ( 0.8 + 0.4 * h ), vec3( 0.22 ), mull );
		tvCol = mix( wall, glass, band );
		tvRough = mix( 0.85, mix( 0.08, 0.5, mull ), band );
		tvMetal = 0.45 * band * ( 1.0 - mull );
		float lit = step( 0.45, h ) + glazed;
		tvEmit = vec3( 1.0, 0.8, 0.58 ) * band * ( 1.0 - mull ) * min( lit, 1.0 ) * ( 0.35 + 0.4 * fract( h * 7.1 ) );
	} else if ( tvKind < 6.5 ) {
		tvCol = mix( vec3( 0.2, 0.205, 0.21 ), vec3( 0.8, 0.8, 0.78 ), vTvTag.y );
		tvRough = 0.5;
		tvMetal = 0.35;
		tvEmit = tvCol * tvLedC * 0.35 * step( 140.0, tvH );
	} else if ( tvKind < 7.5 ) {
		// The dome over the restaurant: white, a ring of square portholes, lit after dark.
		float n = 24.0;
		float x = ( tvA + 3.14159 ) / 6.2832 * n;
		float px = abs( fract( x ) - 0.5 ) * 6.2832 / n * tvR; // meters from the porthole's middle, round
		float py = abs( tvH - vTvTag.y );
		float hole = ( 1.0 - smoothstep( 0.45, 0.45 + tvArc * 1.5, px ) ) * ( 1.0 - smoothstep( 0.45, 0.45 + tvFwH * 1.5, py ) );
		vec3 c = vec3( 0.8, 0.8, 0.78 ) * ( 0.97 + 0.03 * tvHash( vec2( floor( x * 3.0 ), 1.0 ) ) );
		tvCol = mix( c, vec3( 0.04, 0.05, 0.06 ), hole );
		tvRough = mix( 0.6, 0.1, hole );
		tvEmit = c * tvLedC * 0.7 + vec3( 0.75, 0.88, 1.0 ) * hole * 3.0;
	} else if ( tvKind < 8.5 ) {
		// A soffit: pale gray with a ring of downlights.
		float n = 36.0;
		float x = ( tvA + 3.14159 ) / 6.2832 * n;
		float lamp = ( 1.0 - smoothstep( 0.12, 0.2, abs( fract( x ) - 0.5 ) * 6.2832 / n * tvR ) ) * ( 1.0 - smoothstep( 0.12, 0.2, abs( tvR - vTvTag.y ) ) );
		tvCol = vec3( 0.62, 0.62, 0.6 );
		tvRough = 0.7;
		tvEmit = tvCol * tvLedC * 0.55 + vec3( 1.0, 0.92, 0.8 ) * lamp * 4.0;
	} else if ( tvKind < 9.5 ) {
		// Glazing: dark glass in narrow panes; the restaurant's in white frames 0.75 m apart under a
		// valance of brown drapes (photo of its dining room). Warm light inside after dark.
		float rest = vTvTag.w;
		float n = mix( 64.0, 144.0, rest );
		float x = ( tvA + 3.14159 ) / 6.2832 * n;
		float mull = tvLine( x, mix( 0.04, 0.06, rest ), tvFa / 6.2832 * n * 1.5 );
		float v = ( tvH - vTvTag.y ) / max( vTvTag.z - vTvTag.y, 0.1 );
		float fwv = tvFwH / max( vTvTag.z - vTvTag.y, 0.1 );
		mull = max( mull, tvLine( v, 0.04, fwv * 1.5 ) );
		float far = smoothstep( 0.2, 0.7, tvFa / 6.2832 * n );
		mull = mix( mull, mix( 0.25, 0.15, rest ), far );
		float drape = rest * smoothstep( 0.78 - fwv, 0.78 + fwv, v );
		float h = tvHash( vec2( floor( x / 3.0 ), floor( vTvTag.y ) ) );
		vec3 frame = mix( vec3( 0.2 ), vec3( 0.72, 0.72, 0.7 ), rest );
		tvCol = mix( mix( vec3( 0.025, 0.035, 0.045 ), vec3( 0.06, 0.04, 0.03 ), drape * 0.6 ), frame, mull );
		tvRough = mix( 0.05, 0.5, mull );
		tvMetal = mix( 0.6, 0.2, mull );
		// Inside: the restaurant's warm light, brightest at table height, the drapes dim above; the
		// technical floors mostly dark with a few cool lit rooms.
		float tables = 0.7 + 0.3 * tvBand( v, 0.15, 0.55, fwv * 2.0 );
		vec3 warm = vec3( 1.0, 0.72, 0.42 ) * ( 0.8 + 0.2 * h ) * mix( tables, 0.8, far ) * ( 1.0 - 0.75 * drape );
		vec3 cool = vec3( 0.78, 0.86, 1.0 ) * step( 0.68, h ) * ( 0.25 + 0.2 * fract( h * 9.7 ) );
		tvEmit = mix( cool, warm * 0.8, rest ) * ( 1.0 - mull );
		tvDay = vec3( 0.9, 0.75, 0.55 ) * 0.02 * rest * ( 1.0 - mull ) * ( 1.0 - drape );
	} else if ( tvKind < 10.5 ) {
		// Flat roofs: gray membrane in strips, a little patchy.
		float n = tvHash( floor( vTvW.xz / 3.0 ) );
		float seam = tvLine( vTvW.x / 1.0, 0.02, tvFw.x * 1.5 ) * ( 1.0 - smoothstep( 0.1, 0.4, tvFw.x ) );
		tvCol = vec3( 0.42, 0.41, 0.39 ) * ( 0.9 + 0.15 * n ) * ( 1.0 - 0.12 * seam );
		tvRough = 0.9;
	} else if ( tvKind < 11.5 ) {
		// Concrete pavers 0.6 m square, a darker border course every 6 m.
		vec2 p = vTvW.xz;
		float far = smoothstep( 0.08, 0.35, max( tvFw.x, tvFw.y ) / 0.6 );
		float joint = max( tvLine( p.x / 0.6, 0.02, tvFw.x / 0.6 * 1.5 ), tvLine( p.y / 0.6, 0.02, tvFw.y / 0.6 * 1.5 ) ) * ( 1.0 - far );
		float course = max( tvLine( p.x / 6.0, 0.05, tvFw.x / 6.0 * 1.5 ), tvLine( p.y / 6.0, 0.05, tvFw.y / 6.0 * 1.5 ) );
		float n = tvHash( floor( p / 0.6 ) );
		tvCol = mix( vec3( 0.6, 0.58, 0.54 ), vec3( 0.46, 0.44, 0.41 ), course ) * ( 0.94 + 0.08 * n * ( 1.0 - far ) ) * ( 1.0 - 0.2 * joint );
		tvRough = 0.9;
	} else if ( tvKind < 12.5 ) {
		tvCol = vec3( 0.84, 0.84, 0.82 );
		tvRough = 0.35;
		tvMetal = 0.1;
	} else {
		// An obstruction light's red lens: the mast's flash together, on a second and off a second.
		float flash = step( 13.5, tvKind );
		float f = fract( tvTime * 0.5 );
		float blink = mix( 1.0, smoothstep( 0.0, 0.05, f ) * ( 1.0 - smoothstep( 0.45, 0.5, f ) ), flash );
		tvCol = vec3( 0.3, 0.025, 0.02 );
		tvRough = 0.3;
		tvEmit = vec3( 1.0, 0.1, 0.04 ) * mix( 4.0, 9.0, flash ) * blink;
	}
	diffuseColor.rgb = tvCol;
`;
