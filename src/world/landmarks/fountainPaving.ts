import type { MeshStandardMaterial } from 'three';
import { addLampLight } from '../../render/lampLight';
import { patchMaterial } from '../../render/patches';
import { addGroundDetail } from '../groundDetail';
import { surfaceMaterial } from '../surfaces';

/**
 * Fountain Square's paving, after photos: blue-gray granite setts laid in fans,
 * framed by bands of cream limestone into rows of fish scales, half a scale
 * offset row to row. The Nizami Museum's forecourt is pale gray slabs with long
 * panels outlined in dark red granite; the children's corner round the
 * hippopotamus fountain is ochre tile ringed in terracotta; and round the
 * palms' planters lie smooth pale slabs.
 *
 * The draped geometry carries GROUND_KIND.land (0) with its half width set to
 * 100 + one of these types, which the lawn and soil shading of the ground
 * ignores; the ochre disc's (along, across) are meters from its middle.
 */
export const PAVING = { scales: 0, slabs: 1, ochre: 2, pale: 3 } as const;
export const PAVING_BASE = 100;

/** The square's rows run along its long north side (and the city grid), about 18 degrees south of east. */
const AXIS = [Math.cos((-18.3 * Math.PI) / 180), Math.sin((-18.3 * Math.PI) / 180)];
/** Fish scale radius and the width of the limestone bands, meters. */
const SCALE_R = 1.4;
const BAND = 0.15;

const f = (v: number) => v.toFixed(4);

const GLSL = /* glsl */ `
if ( gKind < 0.5 && vSurface.w > 99.5 ) {
	float fsType = floor( vSurface.w - 99.5 );
	vec2 fsAxis = vec2( ${f(AXIS[0])}, ${f(AXIS[1])} );
	vec2 fq = vec2( dot( gp, fsAxis ), dot( gp, vec2( - fsAxis.y, fsAxis.x ) ) );
	float fsPx = max( gw.x, gw.y );
	vec3 fsc;
	float fsRough = 0.8;
	if ( fsType < 0.5 ) {
		// Fish scales: circles of radius R in rows R apart, every other row shifted by R; each
		// row lies over the one before, so a point belongs to the first circle (from the
		// row above down) that holds it, and the cream band runs inside that circle's rim.
		float R = ${f(SCALE_R)};
		vec2 c = fq / R;
		float row = floor( c.y );
		vec2 cen = vec2( 0.0, row );
		float d = 2.0;
		for ( int k = 1; k >= 0; k-- ) {
			float j = row + float( k );
			float off = mod( j, 2.0 );
			vec2 cc = vec2( 2.0 * floor( ( c.x - off ) * 0.5 + 0.5 ) + off, j );
			float dd = length( c - cc );
			if ( d > 1.5 && dd < 1.0 ) { d = dd; cen = cc; }
		}
		if ( d > 1.5 ) { d = 0.99; }
		float rim = ( 1.0 - d ) * R; // meters in from the scale's rim
		float far = clamp( fsPx / ${f(BAND)} * 1.2 - 0.6, 0.0, 1.0 );
		float band = mix( 1.0 - smoothstep( ${f(BAND)} - fsPx, ${f(BAND)} + fsPx, rim ), ${f((Math.PI * BAND) / (2 * SCALE_R))}, far );
		// Setts laid in arcs round the scale's middle, about 12 cm.
		vec2 rel = ( c - cen ) * R;
		float rr = length( rel );
		float ringI = floor( rr / 0.125 );
		float ang = atan( rel.y, rel.x ) * max( rr, 0.2 ) / 0.13 + gHash( vec2( ringI, cen.x * 7.0 + cen.y ) ) * 3.0;
		float angI = floor( ang );
		float id = gHash( vec2( ringI + cen.x * 31.0, angI + cen.y * 17.0 ) );
		vec2 jf = vec2( fract( rr / 0.125 ), fract( ang ) );
		vec2 jw = vec2( fsPx / 0.125, fsPx / 0.13 ) * 1.5;
		float joint = 1.0 - ( smoothstep( 0.0, 0.08 + jw.x, jf.x ) * smoothstep( 0.0, 0.08 + jw.x, 1.0 - jf.x ) * smoothstep( 0.0, 0.1 + jw.y, jf.y ) * smoothstep( 0.0, 0.1 + jw.y, 1.0 - jf.y ) );
		float sfar = clamp( fsPx / 0.06 - 0.5, 0.0, 1.0 );
		joint = mix( joint, 0.3, sfar );
		id = mix( id, 0.5, sfar );
		vec3 sett = mix( vec3( 0.085, 0.097, 0.118 ), vec3( 0.135, 0.148, 0.172 ), id ) * ( 0.9 + 0.2 * gFine );
		sett *= 1.0 - 0.38 * joint;
		vec3 lime = mix( vec3( 0.5, 0.48, 0.43 ), vec3( 0.58, 0.56, 0.5 ), gHash( cen * 3.1 ) ) * ( 0.92 + 0.12 * gFine );
		fsc = mix( sett, lime, band );
		fsRough = mix( 0.82, 0.7, band );
	} else if ( fsType < 1.5 ) {
		// The museum's forecourt: pale gray slabs, with panels outlined in red granite.
		vec2 s = gSlabs( fq, gw, vec2( 1.0, 0.6 ), 0.006 );
		vec3 stone = mix( vec3( 0.4, 0.39, 0.365 ), vec3( 0.47, 0.46, 0.43 ), s.y ) * ( 0.94 + 0.1 * gFine );
		fsc = mix( stone * 0.82, stone, s.x );
		vec2 cell = fq - vec2( 11.0, 7.0 ) * floor( fq / vec2( 11.0, 7.0 ) );
		vec2 e = min( cell, vec2( 11.0, 7.0 ) - cell );
		float inPanel = step( 1.2, e.x ) * step( 1.2, e.y );
		float edge = min( e.x, e.y ) - 1.2;
		float line = inPanel * ( 1.0 - smoothstep( 0.22 - fsPx, 0.22 + fsPx, edge ) );
		line = mix( line, 0.1, clamp( fsPx / 0.22 - 0.5, 0.0, 1.0 ) );
		fsc = mix( fsc, vec3( 0.2, 0.055, 0.045 ) * ( 0.9 + 0.2 * gFine ), line );
		fsRough = 0.66;
	} else if ( fsType < 2.5 ) {
		// The children's corner: ochre tile, a terracotta ring at its edge.
		float rad = length( vSurface.yz );
		vec2 s = gSlabs( fq, gw, vec2( 0.24, 0.12 ), 0.008 );
		vec3 ochre = mix( vec3( 0.46, 0.3, 0.1 ), vec3( 0.56, 0.38, 0.14 ), s.y );
		vec3 terra = mix( vec3( 0.38, 0.14, 0.11 ), vec3( 0.46, 0.18, 0.14 ), s.y );
		float ring = smoothstep( 6.2 - fsPx, 6.2 + fsPx, rad );
		fsc = mix( ochre, terra, ring ) * ( 0.92 + 0.12 * gFine );
		fsc = mix( fsc * 0.78, fsc, s.x );
		fsRough = 0.75;
	} else {
		// Smooth pale limestone slabs.
		vec2 s = gSlabs( fq, gw, vec2( 0.8, 0.8 ), 0.005 );
		vec3 stone = mix( vec3( 0.5, 0.47, 0.41 ), vec3( 0.57, 0.54, 0.47 ), s.y ) * ( 0.95 + 0.08 * gFine );
		fsc = mix( stone * 0.85, stone, s.x );
		fsRough = 0.62;
	}
	diffuseColor.rgb = fsc;
	gRough = fsRough;
}`;

/** The draped paving's material: the ground's own shading (lawns in the beds) plus the square's patterns. */
export function pavingMaterial(): MeshStandardMaterial {
  const material = surfaceMaterial();
  addGroundDetail(material);
  addLampLight(material);
  patchMaterial(material, 'fountain-square-paving', (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>\n${GLSL}`);
  });
  return material;
}
