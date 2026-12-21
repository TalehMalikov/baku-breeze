import { Color, ShapeUtils, Vector2, type Mesh } from 'three';
import { addLampLight } from '../../render/lampLight';
import type { Footprint } from '../buildings';
import { footprintFromRing } from '../collision';
import { DrapeBuilder } from '../drape';
import { GROUND_KIND } from '../groundDetail';
import { DRAPE_LIFT, LAYER, surfaceMaterial, surfaceMesh } from '../surfaces';
import type { Terrain } from '../terrain';
import { withWorld } from './crescentKit';
import { CrystalBuilder, KIND, type HallPlan } from './crystalHallKit';
import { HALL_COLORS, PROFILE, WALL, type Crown } from './crystalHallShell';
import { ringArea, type V2, type V3 } from './meshBuilder';

/**
 * Around Baku Crystal Hall: the glass doors in its arches, the "CRYSTAL HALL"
 * letters standing on the plaza in front of the north entrance (as in photos),
 * the paved apron round the hall, and the low modern buildings east of it
 * (OSM's outlines, which the generic city drew as old stone houses).
 */

/** The OSM buildings drawn here instead of by the city (way ids). */
export const CRYSTAL_REPLACED = [249204037, 249204039, 249204045, 249204048, 249204050, 1425945573];

/** Their outlines (OSM, world meters) and heights: the link to the hall, the annex and its neighbors. */
const ANNEX: { ring: number[]; h: number }[] = [
  // The glazed link from the hall's east door to the annex.
  { ring: [1259.4, 2437.1, 1259.2, 2443.9, 1186, 2440.9, 1186.3, 2434.1], h: 6 },
  // The annex: a long low hall, glass between white bands.
  { ring: [1378.9, 2425.4, 1377.9, 2458.7, 1377.7, 2463.2, 1371.6, 2463.0, 1258.8, 2459.7, 1259.4, 2437.1, 1259.9, 2421.9], h: 10 },
  { ring: [1371.6, 2463.0, 1377.7, 2463.2, 1377.9, 2458.7, 1382.3, 2458.8, 1381.4, 2490.5, 1370.7, 2490.2], h: 11 },
  { ring: [1394.9, 2425.1, 1470.7, 2404.6, 1482.0, 2446.3, 1406.3, 2466.7], h: 9 },
  { ring: [1230.9, 2499.7, 1243.7, 2512.5, 1233.3, 2522.9, 1212.2, 2528.8, 1206.3, 2522.0], h: 5 },
  { ring: [1344.5, 2479.3, 1344.5, 2490.6, 1316.9, 2490.5, 1317.0, 2479.2], h: 4.5 },
];

const C = {
  doorFrame: new Color(0xd6d3cc),
  letters: new Color(0xd9d9d6),
  annexWall: new Color(0xd9d6cf),
  annexRoof: new Color(0xb8b4ac),
  annexGlass: new Color(0x51606c),
};

/** Glass doors in every arch: a glazed bay with slim white mullions under a white transom beam. */
export function buildEntrances(mb: CrystalBuilder, plan: HallPlan, crown: Crown, y0: number, phone: boolean): void {
  const width = 8.4;
  const doorTop = 3.3;
  for (const { s } of crown.arches) {
    const d = WALL.d - 0.12;
    const out = plan.normal(s);
    // Along the wall (which curves a little at the corners): split the bay into panels.
    const panels = phone ? 1 : 6;
    for (let k = 0; k < panels; k++) {
      const p = plan.at(s - width / 2 + (k * width) / panels, d);
      const q = plan.at(s - width / 2 + ((k + 1) * width) / panels, d);
      mb.wall(p, q, y0, y0 + doorTop, out, KIND.glass, HALL_COLORS.glass);
    }
    if (phone) continue;
    // The transom beam and the mullions, standing a little proud of the glass.
    const f = WALL.d - 0.3;
    const a = plan.at(s - width / 2 - 0.2, f);
    const b = plan.at(s + width / 2 + 0.2, f);
    const mid: V2 = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    const dir: V2 = [(b[0] - a[0]) / Math.hypot(b[0] - a[0], b[1] - a[1]), (b[1] - a[1]) / Math.hypot(b[0] - a[0], b[1] - a[1])];
    mb.box(mid[0], mid[1], y0 + doorTop, y0 + doorTop + 0.45, Math.hypot(b[0] - a[0], b[1] - a[1]), 0.36, dir, C.doorFrame);
    for (let k = 0; k <= panels; k++) {
      const m = plan.at(s - width / 2 + (k * width) / panels, f);
      mb.box(m[0], m[1], y0, y0 + doorTop, 0.12, 0.2, dir, C.doorFrame);
    }
  }
}

/**
 * Block letters from strokes in a unit box (x right, y up): enough of a
 * typeface for the hall's name.
 */
const GLYPHS: Record<string, [number, number, number, number][]> = {
  C: [[1, 1, 0, 1], [0, 1, 0, 0], [0, 0, 1, 0]],
  R: [[0, 0, 0, 1], [0, 1, 1, 1], [1, 1, 1, 0.5], [1, 0.5, 0, 0.5], [0.35, 0.5, 1, 0]],
  Y: [[0, 1, 0.5, 0.5], [1, 1, 0.5, 0.5], [0.5, 0.5, 0.5, 0]],
  S: [[1, 1, 0, 1], [0, 1, 0, 0.5], [0, 0.5, 1, 0.5], [1, 0.5, 1, 0], [1, 0, 0, 0]],
  T: [[0, 1, 1, 1], [0.5, 1, 0.5, 0]],
  A: [[0, 0, 0.5, 1], [0.5, 1, 1, 0], [0.24, 0.45, 0.76, 0.45]],
  L: [[0, 1, 0, 0], [0, 0, 1, 0]],
  H: [[0, 0, 0, 1], [1, 0, 1, 1], [0, 0.5, 1, 0.5]],
};

/** "CRYSTAL HALL" in brushed-steel letters 1.9 m tall, on the plaza before the north entrance, facing the city. */
export function buildSign(mb: CrystalBuilder, plan: HallPlan, terrain: Terrain): void {
  const text = 'CRYSTAL HALL';
  const H = 1.9;
  const W = 1.25;
  const gap = 0.55;
  const stroke = 0.3;
  const depth = 0.3;
  const total = text.length * W + (text.length - 1) * gap;
  // Facing north, its left end to the west: reading direction is +u (east) seen from the north.
  const base = plan.at(0, -15);
  const n = plan.normal(0);
  const along: V2 = [-n[1], n[0]];
  const right: V2 = along[0] >= 0 ? along : [-along[0], -along[1]];
  const y = terrain.heightAt(base[0], base[1]);
  for (let i = 0; i < text.length; i++) {
    const strokes = GLYPHS[text[i]];
    if (!strokes) continue;
    const x0 = -total / 2 + i * (W + gap);
    for (const [ax, ay, bx, by] of strokes) {
      // A stroke: a box from (ax, ay) to (bx, by) in the letter's plane, extended by half the stroke at each end.
      const u0 = x0 + ax * (W - stroke) + stroke / 2;
      const u1 = x0 + bx * (W - stroke) + stroke / 2;
      const v0 = ay * (H - stroke) + stroke / 2;
      const v1 = by * (H - stroke) + stroke / 2;
      const len = Math.hypot(u1 - u0, v1 - v0) + stroke;
      const du = (u1 - u0) / (len - stroke || 1);
      const dv = (v1 - v0) / (len - stroke || 1);
      const cu = (u0 + u1) / 2;
      const cv = (v0 + v1) / 2;
      // Corners in the letter plane (u along, v up), then out to the world.
      const hu = (len / 2) * du;
      const hv = (len / 2) * dv;
      const pu = (-dv * stroke) / 2;
      const pv = (du * stroke) / 2;
      const quad: [number, number][] = [
        [cu - hu - pu, cv - hv - pv],
        [cu + hu - pu, cv + hv - pv],
        [cu + hu + pu, cv + hv + pv],
        [cu - hu + pu, cv - hv + pv],
      ];
      const toW = (u: number, v: number, front: number): V3 => [
        base[0] + right[0] * u + n[0] * front,
        y + v,
        base[1] + right[1] * u + n[1] * front,
      ];
      const fr = quad.map(([u, v]) => toW(u, v, depth / 2));
      const bk = quad.map(([u, v]) => toW(u, v, -depth / 2));
      const nF: V3 = [n[0], 0, n[1]];
      mb.quad(fr[0], fr[1], fr[2], fr[3], nF, KIND.solid, C.letters);
      mb.quad(bk[0], bk[1], bk[2], bk[3], [-n[0], 0, -n[1]], KIND.solid, C.letters);
      for (let k = 0; k < 4; k++) {
        const j = (k + 1) % 4;
        const mx = (fr[k][0] + fr[j][0]) / 2 - (fr[0][0] + fr[2][0]) / 2;
        const my = (fr[k][1] + fr[j][1]) / 2 - (fr[0][1] + fr[2][1]) / 2;
        const mz = (fr[k][2] + fr[j][2]) / 2 - (fr[0][2] + fr[2][2]) / 2;
        mb.quad(fr[k], fr[j], bk[j], bk[k], [mx, my, mz], KIND.solid, C.letters);
      }
    }
  }
}

/** The modern buildings east of the hall: white bands and dark glass, flat roofs. Returns their footprints. */
export function buildAnnex(mb: CrystalBuilder, terrain: Terrain, phone: boolean): Footprint[] {
  const footprints: Footprint[] = [];
  for (const { ring: flat, h } of ANNEX) {
    let ring: V2[] = [];
    for (let i = 0; i < flat.length; i += 2) ring.push([flat[i], flat[i + 1]]);
    if (ringArea(ring) < 0) ring = ring.reverse();
    const y0 = terrain.minHeightUnder(flat) - 0.2;
    const top = y0 + 0.2 + h;
    // Bands up the walls: glass at the street, a white band, a ribbon of glass, the parapet.
    const bands: [number, number, number, Color][] = h > 6 && !phone
      ? [
          [y0, y0 + 3.8, KIND.glass, C.annexGlass],
          [y0 + 3.8, y0 + 4.9, KIND.solid, C.annexWall],
          [y0 + 4.9, top - 1.3, KIND.louvre, HALL_COLORS.glass],
          [top - 1.3, top, KIND.solid, C.annexWall],
        ]
      : [
          [y0, y0 + 3.0, KIND.glass, C.annexGlass],
          [y0 + 3.0, top, KIND.solid, C.annexWall],
        ];
    for (let i = 0; i < ring.length; i++) {
      const p = ring[i];
      const q = ring[(i + 1) % ring.length];
      const l = Math.hypot(q[0] - p[0], q[1] - p[1]);
      if (l < 0.05) continue;
      const out: V2 = [(q[1] - p[1]) / l, -(q[0] - p[0]) / l];
      for (const [b0, b1, kind, color] of bands) mb.wall(p, q, b0, b1, out, kind, color);
    }
    const contour = ring.map(([x, z]) => new Vector2(x, z));
    for (const [a, b, c] of ShapeUtils.triangulateShape(contour, [])) {
      mb.tri([contour[a].x, top, contour[a].y], [contour[b].x, top, contour[b].y], [contour[c].x, top, contour[c].y], [0, 1, 0], KIND.solid, C.annexRoof);
    }
    footprints.push(footprintFromRing(ring));
  }
  return footprints;
}

/**
 * The paved apron round the hall, from 12 m out to the wall under the crown:
 * warm beige granite slabs, 60 by 60 cm, laid square to the hall, with a
 * darker band every few meters, as on the plaza in photos.
 */
export function createApron(plan: HallPlan, terrain: Terrain): Mesh {
  const pave = new DrapeBuilder(terrain, DRAPE_LIFT, false);
  pave.setSurface(GROUND_KIND.plaza);
  const n = 160;
  const outer = plan.ring(-12, n);
  const inner = plan.ring(WALL.d - 0.5, n);
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    pave.triangle(outer[i][0], outer[i][1], outer[j][0], outer[j][1], inner[j][0], inner[j][1]);
    pave.triangle(outer[i][0], outer[i][1], inner[j][0], inner[j][1], inner[i][0], inner[i][1]);
  }
  const [ux, uz] = plan.u;
  const [vx, vz] = plan.v;
  const material = surfaceMaterial({ vertexColors: false, roughness: 0.8 });
  withWorld(
    material,
    'crystal-apron',
    /* glsl */ `{
	vec2 w = vSiteWorld.xz - vec2( ${plan.center[0].toFixed(2)}, ${plan.center[1].toFixed(2)} );
	vec2 q = vec2( dot( w, vec2( ${ux.toFixed(5)}, ${uz.toFixed(5)} ) ), dot( w, vec2( ${vx.toFixed(5)}, ${vz.toFixed(5)} ) ) );
	vec2 cell = q / 0.6;
	vec2 cw = max( fwidth( cell ), vec2( 1e-4 ) );
	float far = smoothstep( 0.1, 0.4, max( cw.x, cw.y ) );
	vec2 f = abs( fract( cell ) - 0.5 );
	float joint = max( 1.0 - smoothstep( 0.5 - cw.x * 1.2, 0.5, f.x ), 1.0 - smoothstep( 0.5 - cw.y * 1.2, 0.5, f.y ) );
	// Darker bands of slabs every 6 m both ways.
	vec2 band = step( abs( mod( q + 3.0, 6.0 ) - 3.0 ), vec2( 0.3 ) );
	float dark = max( band.x, band.y );
	vec3 stone = mix( vec3( 0.5, 0.45, 0.4 ), vec3( 0.41, 0.36, 0.33 ), dark );
	stone *= 0.94 + 0.1 * sHash( floor( cell ) ) * ( 1.0 - far );
	stone *= 1.0 - 0.18 * joint * ( 1.0 - far );
	stone *= 0.95 + 0.07 * sNoise( q * 0.3 );
	diffuseColor.rgb = stone;
}`,
  );
  addLampLight(material);
  return surfaceMesh(pave.build(), material, LAYER.roads + 0.62, 'crystal-hall-apron');
}

export { PROFILE };
