import { Color, ShapeUtils, Vector2 } from 'three';
import type { DrapeBuilder } from '../drape';
import { tarqovu, WEST_SQUARE } from './layout';

/**
 * Tarqovu's paving, as photographed: small dark-gray granite setts laid in
 * fans, crossed by rows of pale limestone arcs, the "fish scales" that run
 * facade to facade down the whole street. Each arc is a half circle 4 m
 * across, its ends resting on the tops of the two arcs of the next row, which
 * sit half an arc over; inside each scale the setts follow its arc.
 */

/** The ground shader's surface kind for this paving (groundDetail.ts). Its y is meters along the street, z meters across it. */
export const TARQOVU_KIND = 24;

const COLOR = new Color('#45474b');

/** Lays the street's paving into the roads' mesh, over the plain footpath OSM gives it. */
export function paveTarqovu(builder: DrapeBuilder): void {
  const street = tarqovu();
  if (!street) return;
  builder.setColor(COLOR);
  builder.setSurface(TARQOVU_KIND, 1);
  // The square at the west end, in the first run's frame (that run is straight), so the scales carry on into it.
  const o = street.runs[0].stations[0];
  const uv = (x: number, z: number): [number, number] => [o.s + (x - o.x) * o.dx + (z - o.z) * o.dz, (x - o.x) * o.nx + (z - o.z) * o.nz];
  const square: Vector2[] = [];
  for (let i = 0; i < WEST_SQUARE.length; i += 2) square.push(new Vector2(WEST_SQUARE[i], WEST_SQUARE[i + 1]));
  for (const [a, b, c] of ShapeUtils.triangulateShape(square, [])) {
    const [p, q, r] = [square[a], square[b], square[c]];
    builder.roadTriangle(p.x, p.y, q.x, q.y, r.x, r.y, [...uv(p.x, p.y), ...uv(q.x, q.y), ...uv(r.x, r.y)]);
  }
  // Each run facade to facade, a quad between every pair of stations.
  for (const run of street.runs) {
    const st = run.stations;
    for (let i = 0; i + 1 < st.length; i++) {
      const a = st[i];
      const b = st[i + 1];
      const alx = a.x + a.nx * a.left;
      const alz = a.z + a.nz * a.left;
      const arx = a.x - a.nx * a.right;
      const arz = a.z - a.nz * a.right;
      const blx = b.x + b.nx * b.left;
      const blz = b.z + b.nz * b.left;
      const brx = b.x - b.nx * b.right;
      const brz = b.z - b.nz * b.right;
      builder.roadTriangle(alx, alz, blx, blz, arx, arz, [a.s, a.left, b.s, b.left, a.s, -a.right]);
      builder.roadTriangle(arx, arz, blx, blz, brx, brz, [a.s, -a.right, b.s, b.left, b.s, -b.right]);
    }
  }
}

/**
 * GLSL for the ground shader's branch of this kind (groundDetail.ts): sets gc (linear albedo) and gRough.
 * It can use gHash, gFine and gMid from there.
 */
export const TARQOVU_PAVING_GLSL = /* glsl */ `
	vec2 tq = vSurface.yz; // meters along, meters across
	vec2 tqw = max( fwidth( tq ), vec2( 1e-4 ) );
	float tpx = max( tqw.x, tqw.y ); // meters per pixel
	const float TR = 2.0; // the arcs' radius: 4 m across, rows 2 m apart
	const float THW = 0.11; // half the limestone band's width
	// This row's arc: its center lies ahead along the street, so the point is on its near half.
	float trow = ceil( tq.x / TR );
	float tshift = mod( trow, 2.0 ) * TR;
	vec2 tc = vec2( trow * TR, floor( ( tq.y - tshift ) / ( 2.0 * TR ) + 0.5 ) * 2.0 * TR + tshift );
	vec2 td = tq - tc;
	float tr = length( td );
	// The scale the point lies in: inside this row's arc, that one; outside it, the row behind's,
	// whose far half shows here.
	vec2 sc = tc;
	if ( tr > TR ) sc = vec2( tc.x - TR, tc.y + ( td.y > 0.0 ? TR : - TR ) );
	vec2 sd = tq - sc;
	float sr = length( sd );
	// Setts in courses round the scale's center, each about 11 by 12 cm.
	float course = sr / 0.115;
	float ci = floor( course );
	float ang = atan( sd.y, abs( sd.x ) ); // mirrored front and back, so there is no seam
	float along = ang * max( ci, 0.5 ) * 0.115 / 0.125 + gHash( vec2( ci, sc.y + sc.x * 7.0 ) );
	float ai = floor( along );
	float sid = gHash( vec2( ai + sc.x * 13.1, ci + sc.y * 3.7 ) );
	// Joints: a course every 11.5 cm, a sett every 12.5 cm along it; faded out once smaller than a pixel.
	float jw = tpx / 0.115;
	float jfar = smoothstep( 0.25, 0.6, jw );
	float jc = min( fract( course ), 1.0 - fract( course ) );
	float jaw = max( fwidth( along ), 1e-4 );
	float ja = min( fract( along ), 1.0 - fract( along ) );
	float joint = max( 1.0 - smoothstep( 0.05, 0.05 + jw * 1.5, jc ), 1.0 - smoothstep( 0.05, 0.05 + jaw * 1.5, ja ) );
	joint = mix( joint, 0.18, jfar );
	// Dark granite, gray with a slight blue, each sett its own shade; some lighter, a few warmer.
	vec3 sett = vec3( 0.155, 0.158, 0.166 ) * mix( 0.72 + 0.56 * sid, 1.0, jfar );
	sett = mix( sett, sett * vec3( 1.12, 1.0, 0.9 ), step( 0.86, fract( sid * 7.3 ) ) * ( 1.0 - jfar ) );
	sett *= 0.92 + 0.12 * gFine + 0.06 * gMid;
	vec3 tgc = mix( sett, sett * 0.45, joint * 0.8 );
	// The limestone arcs, in pieces about 45 cm long.
	float tdist = abs( tr - TR );
	float tline = 1.0 - smoothstep( THW - tpx, THW + tpx, tdist );
	float tband = mix( tline, 3.1416 * THW / TR, smoothstep( 0.6, 2.5, tpx / THW ) );
	float tang = atan( td.y, - td.x ) * TR / 0.45;
	float tpiece = gHash( vec2( floor( tang ) + tc.x * 5.3, tc.y ) );
	float tpj = min( fract( tang ), 1.0 - fract( tang ) );
	float tpjoint = ( 1.0 - smoothstep( 0.01, 0.01 + fwidth( tang ) * 1.5, tpj ) ) * ( 1.0 - smoothstep( 0.02, 0.06, tpx ) );
	vec3 lime = vec3( 0.6, 0.585, 0.545 ) * ( 0.9 + 0.14 * tpiece * ( 1.0 - jfar ) ) * ( 0.94 + 0.08 * gFine );
	lime = mix( lime, lime * 0.6, tpjoint );
	gc = mix( tgc, lime, tband );
	// Polished by feet: the stone shines a little where the light skims it.
	gRough = mix( 0.6, 0.5, tband );
`;
