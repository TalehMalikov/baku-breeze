import {
  CanvasTexture,
  Group,
  Mesh,
  MeshStandardMaterial,
  ShapeUtils,
  SRGBColorSpace,
  Vector2,
  type Material,
} from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { addLampLight } from '../../render/lampLight';
import { cityLightUniforms, patchMaterial } from '../../render/patches';
import { QUALITY } from '../../render/quality';
import type { Footprint } from '../buildings';
import { footprintFromRing } from '../collision';
import { DrapeBuilder } from '../drape';
import { addGroundDetail, GROUND_KIND } from '../groundDetail';
import { DRAPE_LIFT, LAYER, surfaceMaterial, surfaceMesh } from '../surfaces';
import type { Terrain } from '../terrain';
import { paneGlass, steelMaterial } from './highlandMaterials';
import { MeshBuilder, offsetRing, ringArea, type V2, type V3 } from './meshBuilder';
import { nearOnly } from './nearOnly';

/**
 * Icherisheher metro station's pavilion (2008): a low three-sided glass
 * pyramid in a white steel grid over a right-angled triangle of ground between
 * Istiglaliyyat Street and the Old City's west wall, on a limestone plinth,
 * with its entrance in the middle of the long west face under a flat canopy
 * hung from two masts, in a paved plaza.
 *
 * The triangle is OpenStreetMap's outline of the pavilion (way 153520484):
 * its corners and the entrance footway's end at the middle of the west face.
 */
const CORNERS: V2[] = [
  [-494.4, -7.6], // north-west
  [-465.5, 49.9], // south
  [-453.8, 4.4], // north-east, the right angle
];
const APEX_HEIGHT = 11.5; // meters above the plinth
const PLINTH_ABOVE = 0.45; // the plinth's top above the highest ground round it
const TRANSOM = 0.56; // the heavy steel band across each face, as a share of its slant height

export function createMetroPyramid(terrain: Terrain, stone: Material): { group: Group; footprints: Footprint[] } {
  const group = new Group();
  group.name = 'icherisheher-metro';
  let ring = CORNERS.map((p) => [p[0], p[1]] as V2);
  if (ringArea(ring) < 0) ring.reverse();
  ring = offsetRing(ring, 0.4);

  // The plinth stands level on the ground's highest point round it.
  let top = -Infinity;
  let low = Infinity;
  for (let k = 0; k < ring.length; k++) {
    const [ax, az] = ring[k];
    const [bx, bz] = ring[(k + 1) % ring.length];
    for (let t = 0; t <= 1.0001; t += 0.05) {
      const h = terrain.heightAt(ax + (bx - ax) * t, az + (bz - az) * t);
      top = Math.max(top, h);
      low = Math.min(low, h);
    }
  }
  const base = top + PLINTH_ABOVE;

  // The apex stands over the triangle's incenter, so the three faces slope alike.
  const side = (i: number) => Math.hypot(ring[(i + 2) % 3][0] - ring[(i + 1) % 3][0], ring[(i + 2) % 3][1] - ring[(i + 1) % 3][1]);
  const [la, lb, lc] = [side(0), side(1), side(2)];
  const sum = la + lb + lc;
  const inc: V2 = [(la * ring[0][0] + lb * ring[1][0] + lc * ring[2][0]) / sum, (la * ring[0][1] + lb * ring[1][1] + lc * ring[2][1]) / sum];
  const apex: V3 = [inc[0], base + APEX_HEIGHT, inc[1]];

  // Plinth: limestone walls from below the ground to the base, a projecting coping on top.
  const plinth = new MeshBuilder();
  plinth.ground = low;
  const coping = offsetRing(ring, 0.18);
  for (let k = 0; k < ring.length; k++) {
    const a = ring[k];
    const b = ring[(k + 1) % ring.length];
    const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 3));
    let s = 0;
    for (let i = 0; i < n; i++) {
      const p = lerp2(a, b, i / n);
      const q = lerp2(a, b, (i + 1) / n);
      plinth.wall(p[0], p[1], q[0], q[1], terrain.heightAt(p[0], p[1]) - 0.4, base - 0.14, terrain.heightAt(q[0], q[1]) - 0.4, base - 0.14, s);
      s += Math.hypot(q[0] - p[0], q[1] - p[1]);
    }
  }
  plinth.prism(coping, base - 0.14, base);
  plinth.cap(coping, base);
  plinth.cap(coping, base - 0.14, false);
  const plinthMesh = new Mesh(plinth.build(), stone);
  plinthMesh.name = 'metro-plinth';
  plinthMesh.castShadow = plinthMesh.receiveShadow = true;
  group.add(plinthMesh);

  // Glass faces: uv in meters along the base edge and up the slope, for the pane grid.
  const glass = new MeshBuilder();
  glass.floodlit = false;
  const steel = new MeshBuilder();
  steel.floodlit = false;
  const faces: { a: V3; b: V3; n: V3; slant: number; len: number }[] = [];
  for (let k = 0; k < 3; k++) {
    const pa = ring[k];
    const pb = ring[(k + 1) % 3];
    const a: V3 = [pa[0], base, pa[1]];
    const b: V3 = [pb[0], base, pb[1]];
    const len = Math.hypot(pb[0] - pa[0], pb[1] - pa[1]);
    const dir: V2 = [(pb[0] - pa[0]) / len, (pb[1] - pa[1]) / len];
    // Distance from the base line to the apex's foot, then the slant height.
    const out: V2 = [dir[1], -dir[0]]; // outward for a counterclockwise ring
    const run = -((inc[0] - pa[0]) * out[0] + (inc[1] - pa[1]) * out[1]);
    const slant = Math.hypot(run, APEX_HEIGHT);
    const along = (inc[0] - pa[0]) * dir[0] + (inc[1] - pa[1]) * dir[1];
    const n = normalize3([out[0] * APEX_HEIGHT, run, out[1] * APEX_HEIGHT]);
    glass.triangle(a, b, apex, n, n, n, [0, 0], [len, 0], [along, slant], n);
    faces.push({ a, b, n, slant, len });
  }
  // Steel: the three hips, the base beams, and a heavy transom band across each face.
  const hipW = 0.32;
  for (const f of faces) {
    beam(steel, f.a, apex, hipW, f.n);
    beam(steel, f.a, f.b, 0.28, f.n, 0.06);
    const t = TRANSOM;
    const p = lerp3(f.a, apex, t);
    const q = lerp3(f.b, apex, t);
    beam(steel, p, q, 0.22, f.n, 0.05);
  }

  const glassMaterial = paneGlass({
    tint: 0x78c4c2,
    pane: [1.62, 1.5],
    mullion: 0.024,
    frame: [0.8, 0.83, 0.84],
    night: 0.11,
    nightFade: 5,
    nightColor: [1.0, 0.74, 0.46],
  });
  const glassMesh = new Mesh(glass.build(), glassMaterial);
  glassMesh.name = 'metro-glass';
  glassMesh.receiveShadow = true;
  // Glass this clear casts no solid shadow.
  glassMesh.castShadow = false;
  group.add(glassMesh);

  // The entrance: a glass porch in the middle of the west face, a flat canopy
  // reaching out over the plaza on two columns, hung from two masts by rods.
  // The long side (the hypotenuse, facing the street) carries the entrance.
  let wk = 0;
  for (let k = 1; k < 3; k++) if (edgeLength(ring, k) > edgeLength(ring, wk)) wk = k;
  const w0 = ring[wk];
  const w1 = ring[(wk + 1) % 3];
  const wl = Math.hypot(w1[0] - w0[0], w1[1] - w0[1]);
  const along: V2 = [(w1[0] - w0[0]) / wl, (w1[1] - w0[1]) / wl];
  const outward: V2 = [along[1], -along[0]];
  const mid = lerp2(w0, w1, 0.5);
  const P = (u: number, o: number): V2 => [mid[0] + along[0] * u + outward[0] * o, mid[1] + along[1] * u + outward[1] * o];
  const angle = Math.atan2(along[1], along[0]);
  const porchW = 8.6;
  const porchD = 3.4;
  const porchH = 3.9;
  // The porch runs back into the pyramid until the glass is above its roof.
  const BACK = 5.2;
  const groundAt = terrain.heightAt(...P(0, porchD + 4));
  const floor = Math.min(base, groundAt + 0.15);
  // Porch: steel posts and a deep fascia; dark glass walls and doors.
  const porchGlass = new MeshBuilder();
  porchGlass.floodlit = false;
  const fascia = 0.75;
  for (const u of [-porchW / 2, porchW / 2]) {
    const c = P(u, porchD);
    steel.box(c[0], c[1], floor, floor + porchH, 0.3, 0.3, angle);
    const back = P(u, -BACK);
    steel.box((c[0] + back[0]) / 2, (c[1] + back[1]) / 2, floor + porchH - fascia, floor + porchH, 0.3, porchD + BACK, angle);
  }
  {
    const c = P(0, porchD);
    steel.box(c[0], c[1], floor + porchH - fascia, floor + porchH, porchW + 0.3, 0.3, angle);
    const roof = P(0, (porchD - BACK) / 2);
    steel.box(roof[0], roof[1], floor + porchH - 0.12, floor + porchH + 0.05, porchW + 0.3, porchD + BACK, angle);
  }
  // Front and side glass, mullions every 1.4 m (uv in meters).
  const fl = P(-porchW / 2, porchD);
  const fr = P(porchW / 2, porchD);
  const bl = P(-porchW / 2, -BACK);
  const br = P(porchW / 2, -BACK);
  const gTop = floor + porchH - fascia;
  porchGlass.wall(fl[0], fl[1], fr[0], fr[1], floor, gTop, floor, gTop);
  porchGlass.wall(fr[0], fr[1], fl[0], fl[1], floor, gTop, floor, gTop);
  porchGlass.wall(bl[0], bl[1], fl[0], fl[1], floor, gTop, floor, gTop);
  porchGlass.wall(fr[0], fr[1], br[0], br[1], floor, gTop, floor, gTop);
  // Steps up from the plaza to the porch floor, and the floor itself.
  const stepsMb = new MeshBuilder();
  stepsMb.ground = low;
  const rise = floor - groundAt;
  const nSteps = Math.max(0, Math.ceil(rise / 0.15));
  for (let i = 0; i < nSteps; i++) {
    const y = groundAt + (rise * (i + 1)) / nSteps;
    const o0 = porchD + 0.5 + (nSteps - 1 - i) * 0.38;
    const c = P(0, (o0 - BACK) / 2 + 0.25);
    stepsMb.box(c[0], c[1], groundAt - 0.4, y, porchW + 1.2, o0 + BACK + 0.5, angle);
  }
  {
    const c = P(0, (porchD + 0.5 - BACK) / 2);
    stepsMb.box(c[0], c[1], groundAt - 0.4, floor, porchW + 0.6, porchD + 0.5 + BACK, angle);
  }
  // The canopy: a thin plate sloping up a little toward its front edge.
  const cy0 = floor + porchH + 0.35;
  const cy1 = cy0 + 0.55;
  const cw = 10.4;
  const reach = 9.5;
  const c00 = P(-cw / 2, porchD - 1.0);
  const c01 = P(cw / 2, porchD - 1.0);
  const c10 = P(-cw / 2, reach);
  const c11 = P(cw / 2, reach);
  const down: V3 = [0, -1, 0];
  const t = 0.22;
  steel.quad([c00[0], cy0 + t, c00[1]], [c10[0], cy1 + t, c10[1]], [c11[0], cy1 + t, c11[1]], [c01[0], cy0 + t, c01[1]], [[0, 0], [1, 0], [1, 1], [0, 1]]);
  steel.face([[c00[0], cy0, c00[1]], [c01[0], cy0, c01[1]], [c11[0], cy1, c11[1]], [c10[0], cy1, c10[1]]], down, [[0, 0], [1, 0], [1, 1], [0, 1]]);
  steel.wall(c10[0], c10[1], c11[0], c11[1], cy1, cy1 + t, cy1, cy1 + t);
  steel.wall(c11[0], c11[1], c10[0], c10[1], cy1, cy1 + t, cy1, cy1 + t);
  steel.wall(c00[0], c00[1], c10[0], c10[1], cy0, cy0 + t, cy1, cy1 + t);
  steel.wall(c10[0], c10[1], c00[0], c00[1], cy1, cy1 + t, cy0, cy0 + t);
  steel.wall(c11[0], c11[1], c01[0], c01[1], cy1, cy1 + t, cy0, cy0 + t);
  steel.wall(c01[0], c01[1], c11[0], c11[1], cy0, cy0 + t, cy1, cy1 + t);
  // Two round columns under its front edge, two masts behind it with rods down to the edge.
  for (const u of [-cw / 2 + 0.9, cw / 2 - 0.9]) {
    const c = P(u, reach - 0.8);
    const g = terrain.heightAt(c[0], c[1]);
    steel.lathe(c[0], c[1], [{ r: 0.17, y: g - 0.2 }, { r: 0.14, y: cy1 }], 10);
    const m = P(u * 0.92, porchD - 0.2);
    const mastTop = floor + porchH + 6.4;
    steel.lathe(m[0], m[1], [{ r: 0.16, y: floor + porchH }, { r: 0.11, y: mastTop }, { r: 0, y: mastTop + 0.3 }], 10);
    for (const [ru, ro] of [
      [u, reach - 0.3],
      [u * 0.4, reach - 0.3],
      [u, (porchD + reach) / 2],
    ]) {
      const e = P(ru, ro);
      const ey = cy0 + ((cy1 - cy0) * (ro - porchD + 1)) / (reach - porchD + 1) + t;
      rod(steel, [m[0], mastTop - 0.3, m[1]], [e[0], ey, e[1]], 0.025);
    }
  }

  const steelMesh = new Mesh(steel.build(), steelMaterial(0xd4d7d9));
  steelMesh.name = 'metro-steel';
  steelMesh.receiveShadow = true;
  steelMesh.castShadow = !QUALITY.low;
  group.add(steelMesh);

  const porchMaterial = paneGlass({ tint: 0x4a5c62, pane: [1.43, 3.0], mullion: 0.025, frame: [0.78, 0.8, 0.81], night: 1.1, nightFade: 3, reflection: 0.8 });
  const porchMesh = new Mesh(porchGlass.build(), porchMaterial);
  porchMesh.name = 'metro-porch-glass';
  group.add(porchMesh);

  // The porch's steps are the plinth's stone: one mesh.
  const plinthGeometry = mergeGeometries([plinthMesh.geometry, stepsMb.build()]);
  if (plinthGeometry) {
    plinthMesh.geometry.dispose();
    plinthMesh.geometry = plinthGeometry;
  }

  // The sign over the doors: BAKI METROPOLİTENİ and the station's name, white on blue.
  const signMb = new MeshBuilder();
  signMb.floodlit = false;
  {
    const sl = P(-porchW / 2 + 0.3, porchD + 0.17);
    const sr = P(porchW / 2 - 0.3, porchD + 0.17);
    const y0 = floor + porchH - fascia + 0.08;
    const y1 = floor + porchH - 0.08;
    const n: V3 = [outward[0], 0, outward[1]];
    signMb.face([[sl[0], y0, sl[1]], [sr[0], y0, sr[1]], [sr[0], y1, sr[1]], [sl[0], y1, sl[1]]], n, [[0, 0], [1, 0], [1, 1], [0, 1]]);
  }
  const signMesh = new Mesh(signMb.build(), signMaterial());
  signMesh.name = 'metro-sign';
  group.add(nearOnly(signMesh, 600, 250));

  group.add(plazaMesh(ring, P, terrain));

  return { group, footprints: [footprintFromRing(ring)] };
}

/** The paved plaza round the pavilion and out to the street in front of its entrance. */
function plazaMesh(ring: V2[], P: (u: number, o: number) => V2, terrain: Terrain): Mesh {
  const builder = new DrapeBuilder(terrain, DRAPE_LIFT + 0.01, true);
  const color = { r: 0.62, g: 0.61, b: 0.59 } as never;
  builder.setColor(color);
  builder.setSurface(GROUND_KIND.plaza);
  const apron = offsetRing(ring, 5.5);
  const front: V2[] = [P(-19, 0), P(19, 0), P(17, 24), P(-17, 24)];
  for (const poly of [apron, front]) {
    const contour = poly.map(([x, z]) => new Vector2(x, z));
    for (const [a, b, c] of ShapeUtils.triangulateShape(contour, [])) builder.triangle(contour[a].x, contour[a].y, contour[b].x, contour[b].y, contour[c].x, contour[c].y);
  }
  const material = surfaceMaterial();
  addGroundDetail(material);
  addLampLight(material);
  return surfaceMesh(builder.build(), material, LAYER.areas + 0.6, 'metro-plaza');
}

function signMaterial(): MeshStandardMaterial {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 96;
  const g = canvas.getContext('2d')!;
  g.fillStyle = '#163a6b';
  g.fillRect(0, 0, 1024, 96);
  g.fillStyle = '#ffffff';
  g.font = 'bold 40px Arial, sans-serif';
  g.textBaseline = 'middle';
  g.textAlign = 'left';
  g.fillText('BAKI METROPOLİTENİ', 30, 50);
  g.textAlign = 'right';
  g.fillText('İÇƏRİŞƏHƏR', 994, 50);
  // The metro's red M in a white disc.
  g.beginPath();
  g.arc(560, 48, 34, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = '#d42a2a';
  g.font = 'bold 50px Arial, sans-serif';
  g.textAlign = 'center';
  g.fillText('M', 560, 51);
  const map = new CanvasTexture(canvas);
  map.colorSpace = SRGBColorSpace;
  map.anisotropy = 4;
  const material = new MeshStandardMaterial({ map, roughness: 0.5, metalness: 0 });
  patchMaterial(material, 'hp-sign-night', (shader) => {
    shader.uniforms.cityLights = cityLightUniforms.cityLights;
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float cityLights;')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n\ttotalEmissiveRadiance += diffuseColor.rgb * 0.9 * cityLights;');
  });
  return material;
}

/** A square steel member from a to b, its top face turned toward `n`; `drop` lowers it along -n. */
function beam(mb: MeshBuilder, a: V3, b: V3, w: number, n: V3, drop = 0): void {
  const d = normalize3([b[0] - a[0], b[1] - a[1], b[2] - a[2]]);
  // Side vector across the member, in the face plane.
  const s = normalize3(cross3(d, n));
  const up = normalize3(cross3(s, d));
  const h = w / 2;
  const off = (p: V3, ks: number, ku: number): V3 => [p[0] + s[0] * ks + up[0] * (ku - drop), p[1] + s[1] * ks + up[1] * (ku - drop), p[2] + s[2] * ks + up[2] * (ku - drop)];
  const corners: [number, number][] = [
    [-h, h * 0.4],
    [h, h * 0.4],
    [h, -h],
    [-h, -h],
  ];
  const len = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
  for (let k = 0; k < 4; k++) {
    const [s0, u0] = corners[k];
    const [s1, u1] = corners[(k + 1) % 4];
    const fn = normalize3([s[0] * (s0 + s1) + up[0] * (u0 + u1), s[1] * (s0 + s1) + up[1] * (u0 + u1), s[2] * (s0 + s1) + up[2] * (u0 + u1)]);
    mb.face([off(a, s0, u0), off(b, s0, u0), off(b, s1, u1), off(a, s1, u1)], fn, [[0, 0], [len, 0], [len, w], [0, w]]);
  }
}

/** A thin round rod (six-sided) from a to b. */
export function rod(mb: MeshBuilder, a: V3, b: V3, r: number, sides = 6): void {
  const d = normalize3([b[0] - a[0], b[1] - a[1], b[2] - a[2]]);
  const ref: V3 = Math.abs(d[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  const s = normalize3(cross3(d, ref));
  const u = cross3(s, d);
  const len = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
  for (let k = 0; k < sides; k++) {
    const t0 = (k / sides) * Math.PI * 2;
    const t1 = ((k + 1) / sides) * Math.PI * 2;
    const o = (t: number): V3 => [s[0] * Math.cos(t) + u[0] * Math.sin(t), s[1] * Math.cos(t) + u[1] * Math.sin(t), s[2] * Math.cos(t) + u[2] * Math.sin(t)];
    const o0 = o(t0);
    const o1 = o(t1);
    const om = o((t0 + t1) / 2);
    mb.face(
      [
        [a[0] + o0[0] * r, a[1] + o0[1] * r, a[2] + o0[2] * r],
        [b[0] + o0[0] * r, b[1] + o0[1] * r, b[2] + o0[2] * r],
        [b[0] + o1[0] * r, b[1] + o1[1] * r, b[2] + o1[2] * r],
        [a[0] + o1[0] * r, a[1] + o1[1] * r, a[2] + o1[2] * r],
      ],
      om,
      [[0, 0], [len, 0], [len, r], [0, r]],
    );
  }
}

function edgeLength(ring: V2[], k: number): number {
  const a = ring[k];
  const b = ring[(k + 1) % ring.length];
  return Math.hypot(b[0] - a[0], b[1] - a[1]);
}

export function lerp2(a: V2, b: V2, t: number): V2 {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
}

export function lerp3(a: V3, b: V3, t: number): V3 {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

export function normalize3(v: V3): V3 {
  const l = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
}

export function cross3(a: V3, b: V3): V3 {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}
