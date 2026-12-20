import { Color, Group, Mesh, MeshStandardMaterial } from 'three';
import { addLampLight } from '../../render/lampLight';
import { QUALITY } from '../../render/quality';
import { addDrapeCut, DrapeBuilder } from '../drape';
import { dabKeepOut } from '../driveAtBaku';
import { addGroundDetail, GROUND_KIND } from '../groundDetail';
import { DRAPE_LIFT, LAYER, surfaceMaterial, surfaceMesh } from '../surfaces';
import type { Terrain } from '../terrain';
import { MeshBuilder, offsetRing, type V2 } from './meshBuilder';
import { ccw, fill, withWorld } from './sahilKit';
import { BASIN_R, C, distToLine, EDGE_WALK, OUTLINE, PATHS, PLAZA_R, type Path } from './sahilLayout';

/**
 * The garden's floor, drawn whole instead of the city's park, footpaths and
 * pools there: the lawn, the paths paved in big pale granite slabs, edged in
 * granite curbs, and the plaza round the fountain in darker granite with a
 * star of cream marble bands, the way the 2009 rebuilding laid it.
 */

/** The city's drapes are cut this far inside the outline; the edge walk's outer curb covers the seam. */
const CUT_INSET = 0.3;
const CURB_W = 0.14;
const CURB_TOP = 0.07;
const LAWN = new Color('#7d9568');

/** Every path as a ribbon: the edge walk first, then OSM's. */
export function gardenPaths(): Path[] {
  const outline = ccw(OUTLINE);
  return [{ pts: offsetRing(outline, -(CUT_INSET + EDGE_WALK.width / 2)), width: EDGE_WALK.width, closed: true, main: true }, ...PATHS];
}

/** Whether (x, z) is on a path or the plaza (with `margin` meters to spare). */
export function onPaving(x: number, z: number, margin = 0, paths = gardenPaths()): boolean {
  if (Math.hypot(x - C[0], z - C[1]) < PLAZA_R + margin) return true;
  return paths.some((p) => distToLine(x, z, p.pts, p.closed) < p.width / 2 + margin);
}

export function createSahilGround(terrain: Terrain): Group {
  const group = new Group();
  group.name = 'sahil-ground';
  const outline = ccw(OUTLINE);
  const cut = offsetRing(outline, -CUT_INSET);
  const paths = gardenPaths();

  // The lawn: the land under the city's park and paths, in their place.
  const lawn = new DrapeBuilder(terrain, 0, true);
  lawn.setColor(LAWN);
  lawn.setSurface(GROUND_KIND.grass);
  fill(lawn, cut);
  const lawnMaterial = new MeshStandardMaterial({ vertexColors: true, roughness: 0.95, metalness: 0, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 4 });
  addGroundDetail(lawnMaterial);
  addLampLight(lawnMaterial);
  const lawnMesh = new Mesh(lawn.build(), lawnMaterial);
  lawnMesh.name = 'sahil-lawn';
  lawnMesh.receiveShadow = true;
  group.add(lawnMesh);

  // The paving: paths as ribbons with round joints, and the plaza's disc, in one mesh.
  const paving = new DrapeBuilder(terrain, DRAPE_LIFT, false);
  paving.setSurface(GROUND_KIND.plaza);
  for (const p of paths) ribbon(paving, p);
  const disc: V2[] = [];
  for (let k = 0; k < 96; k++) {
    const t = (k / 96) * Math.PI * 2;
    disc.push([C[0] + Math.cos(t) * PLAZA_R, C[1] + Math.sin(t) * PLAZA_R]);
  }
  fill(paving, ccw(disc));
  group.add(surfaceMesh(paving.build(), pavingMaterial(), LAYER.roads + 0.5, 'sahil-paving'));

  // Granite curbs along the paths' edges and round the plaza, broken where paths meet (not on phones, where they're a few pixels).
  if (QUALITY.low) return group;
  const curbs = new MeshBuilder();
  curbs.floodlit = false;
  const covered = (x: number, z: number, self: Path | null) =>
    Math.hypot(x - C[0], z - C[1]) < PLAZA_R + 0.02 ||
    paths.some((p) => distToLine(x, z, p.pts, p.closed) < p.width / 2 + (p === self ? -0.03 : 0.02));
  for (const p of paths) {
    for (const side of [-1, 1]) {
      const edge = offsetRing(p.pts, side * (p.width / 2 + CURB_W / 2), p.closed);
      curbRun(curbs, edge, p.closed ?? false, (x, z) => covered(x, z, p), terrain);
    }
  }
  disc.length = 0;
  for (let k = 0; k < 160; k++) {
    const t = (k / 160) * Math.PI * 2;
    disc.push([C[0] + Math.cos(t) * (PLAZA_R + CURB_W / 2), C[1] + Math.sin(t) * (PLAZA_R + CURB_W / 2)]);
  }
  curbRun(curbs, disc, true, (x, z) => paths.some((p) => distToLine(x, z, p.pts, p.closed) < p.width / 2 + 0.02), terrain);
  const curbMesh = new Mesh(curbs.build(), new MeshStandardMaterial({ color: 0xb4b1a9, roughness: 0.8, metalness: 0 }));
  curbMesh.name = 'sahil-curbs';
  curbMesh.receiveShadow = true;
  group.add(curbMesh);

  return group;
}

/**
 * From here on, the city's drapes (land, park, footpaths, OSM's pools) leave
 * the garden to us, and so does the DriveAtBaku district's ground where it
 * reaches in from Xaqani Street and Bülbül Avenue: call once the garden's own are built.
 */
export function cutCityGround(): void {
  const ring = offsetRing(ccw(OUTLINE), -CUT_INSET).flat();
  addDrapeCut(ring);
  dabKeepOut(ring);
}

/** A path's paving: a quad per segment and a disc at each joint. */
function ribbon(b: DrapeBuilder, p: Path): void {
  const pts = p.pts;
  const h = p.width / 2;
  const n = pts.length;
  const segs = p.closed ? n : n - 1;
  for (let i = 0; i < segs; i++) {
    const [ax, az] = pts[i];
    const [bx, bz] = pts[(i + 1) % n];
    const l = Math.hypot(bx - ax, bz - az);
    if (l < 1e-6) continue;
    const nx = (-(bz - az) / l) * h;
    const nz = ((bx - ax) / l) * h;
    b.triangle(ax + nx, az + nz, bx + nx, bz + nz, bx - nx, bz - nz);
    b.triangle(ax + nx, az + nz, bx - nx, bz - nz, ax - nx, az - nz);
  }
  for (let i = p.closed ? 0 : 1; i < (p.closed ? n : n - 1); i++) {
    const [x, z] = pts[i];
    for (let k = 0; k < 10; k++) {
      const t0 = (k / 10) * Math.PI * 2;
      const t1 = ((k + 1) / 10) * Math.PI * 2;
      b.triangle(x, z, x + Math.cos(t0) * h, z + Math.sin(t0) * h, x + Math.cos(t1) * h, z + Math.sin(t1) * h);
    }
  }
}

/** Curb along a line, in runs between the stretches `skip` says are covered (another path, the plaza). */
function curbRun(m: MeshBuilder, line: V2[], closed: boolean, skip: (x: number, z: number) => boolean, terrain: Terrain): void {
  const fine: V2[] = [];
  const n = line.length;
  for (let i = 0; i < (closed ? n : n - 1); i++) {
    const [a, b] = [line[i], line[(i + 1) % n]];
    const k = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 1.5));
    for (let j = 0; j < k; j++) fine.push([a[0] + ((b[0] - a[0]) * j) / k, a[1] + ((b[1] - a[1]) * j) / k]);
  }
  if (closed) fine.push(fine[0]);
  else fine.push(line[n - 1]);
  const keep = fine.map(([x, z]) => !skip(x, z));
  const h = CURB_W / 2;
  for (let i = 0; i + 1 < fine.length; i++) {
    if (!keep[i] || !keep[i + 1]) continue;
    const [a, b] = [fine[i], fine[i + 1]];
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (l < 1e-4) continue;
    const nx = (-(b[1] - a[1]) / l) * h;
    const nz = ((b[0] - a[0]) / l) * h;
    const ya = terrain.heightAt(a[0], a[1]);
    const yb = terrain.heightAt(b[0], b[1]);
    // Two long sides and the top; the ends where a run starts or stops.
    m.wall(a[0] + nx, a[1] + nz, b[0] + nx, b[1] + nz, ya - 0.08, ya + CURB_TOP, yb - 0.08, yb + CURB_TOP);
    m.wall(b[0] - nx, b[1] - nz, a[0] - nx, a[1] - nz, yb - 0.08, yb + CURB_TOP, ya - 0.08, ya + CURB_TOP);
    m.face(
      [[a[0] + nx, ya + CURB_TOP, a[1] + nz], [b[0] + nx, yb + CURB_TOP, b[1] + nz], [b[0] - nx, yb + CURB_TOP, b[1] - nz], [a[0] - nx, ya + CURB_TOP, a[1] - nz]],
      [0, 1, 0],
      [[0, 0], [l, 0], [l, CURB_W], [0, CURB_W]],
    );
    if (i === 0 || !keep[i - 1]) m.wall(a[0] - nx, a[1] - nz, a[0] + nx, a[1] + nz, ya - 0.08, ya + CURB_TOP, ya - 0.08, ya + CURB_TOP);
    if (i + 2 >= fine.length || !keep[i + 2]) m.wall(b[0] + nx, b[1] + nz, b[0] - nx, b[1] - nz, yb - 0.08, yb + CURB_TOP, yb - 0.08, yb + CURB_TOP);
  }
}

/**
 * Pale granite slabs on the paths (courses 0.6 m wide laid along the garden's
 * axis, slabs 0.6 or 1.2 m long), and on the plaza a darker gray granite
 * field with cream marble bands: a ring at the coping, the two squares of an
 * eight-pointed star, and a ring at the plaza's edge.
 */
function pavingMaterial(): MeshStandardMaterial {
  const material = surfaceMaterial({ vertexColors: false, roughness: 0.75 });
  const r = (v: number) => v.toFixed(2);
  withWorld(material, 'paving', {
    common: /* glsl */ `
float bandAA( float d, float halfW, float fw ) {
	return 1.0 - smoothstep( halfW - fw, halfW + fw, abs( d ) );
}`,
    color: /* glsl */ `{
	vec2 q = gardenLocal( vGardenWorld.xz );
	float rho = length( q );
	float fw = max( fwidth( q.x ) + fwidth( q.y ), 1e-4 );
	float far = smoothstep( 0.06, 0.35, fw );
	bool plaza = rho < ${r(PLAZA_R)};
	float cw = plaza ? 0.6 : 0.6;
	float course = floor( q.y / cw );
	float len = plaza ? 0.6 : ( gHash( vec2( course, 7.7 ) ) < 0.5 ? 0.6 : 1.2 );
	float along = q.x + gHash( vec2( course, 3.1 ) ) * ( plaza ? 0.0 : 1.2 );
	float slab = floor( along / len );
	float h = gHash( vec2( slab, course ) );
	// Granite: fine dark and light grains, each slab a little different.
	float grain = gNoise( vGardenWorld.xz * 23.0 ) * 0.6 + gNoise( vGardenWorld.xz * 61.0 + 4.0 ) * 0.4;
	// The plaza in dark gray granite, the paths in pale, faintly warm granite.
	float tone = plaza ? 0.2 + 0.035 * ( h - 0.5 ) : 0.42 + 0.05 * ( h - 0.5 );
	vec3 col = vec3( tone ) * ( plaza ? vec3( 0.97, 0.99, 1.0 ) : vec3( 1.0, 0.98, 0.94 ) );
	col *= mix( 1.0, 0.86 + 0.28 * grain, 1.0 - far );
	if ( plaza ) {
		// Cream marble bands.
		float band = 0.0;
		band = max( band, bandAA( rho - ${r(BASIN_R + 0.3)}, 0.3, fw ) );
		band = max( band, bandAA( rho - ${r(PLAZA_R - 0.35)}, 0.3, fw ) );
		vec2 a = abs( q );
		float sq1 = max( a.x, a.y );
		float sq2 = max( abs( q.x + q.y ), abs( q.x - q.y ) ) * 0.70710678;
		float star = 12.45;
		band = max( band, bandAA( sq1 - star, 0.22, fw ) * step( sq2, star + 0.2 ) );
		band = max( band, bandAA( sq2 - star, 0.22, fw ) * step( sq1, star + 0.2 ) );
		// Out from the star's points to the edge band, and the points' own outline.
		float sq1b = bandAA( sq1 - star, 0.22, fw ) * step( star + 0.2, sq2 );
		float sq2b = bandAA( sq2 - star, 0.22, fw ) * step( star + 0.2, sq1 );
		band = max( band, max( sq1b, sq2b ) * step( rho, ${r(PLAZA_R - 0.6)} ) );
		vec3 marble = vec3( 0.62, 0.57, 0.47 ) * ( 0.95 + 0.1 * gNoise( vGardenWorld.xz * 3.0 ) );
		col = mix( col, marble, band );
		// The paving round the basin stays damp from the spray.
		col *= 1.0 - 0.22 * ( 1.0 - smoothstep( ${r(BASIN_R)}, ${r(BASIN_R + 2.2)}, rho ) );
	}
	// Joints between slabs.
	float jy = abs( fract( q.y / cw + 0.5 ) - 0.5 ) * cw;
	float jx = abs( fract( along / len + 0.5 ) - 0.5 ) * len;
	float joint = max( 1.0 - smoothstep( 0.004, 0.004 + fw, jy ), 1.0 - smoothstep( 0.004, 0.004 + fw, jx ) ) * ( 1.0 - far );
	col *= 1.0 - 0.28 * joint;
	diffuseColor.rgb = col;
}`,
    roughness: /* glsl */ `{
	float rho = length( gardenLocal( vGardenWorld.xz ) );
	roughnessFactor = mix( 0.42, roughnessFactor, smoothstep( ${r(BASIN_R)}, ${r(BASIN_R + 2.2)}, rho ) );
}`,
    // The basin's lights spill onto the paving round it after dark.
    emissive: /* glsl */ `{
	float rho = length( gardenLocal( vGardenWorld.xz ) );
	totalEmissiveRadiance += diffuseColor.rgb * vec3( 1.0, 0.86, 0.66 ) * exp( - max( rho - ${r(BASIN_R)}, 0.0 ) * 0.7 ) * 0.25 * cityLights;
}`,
  });
  addLampLight(material);
  return material;
}
