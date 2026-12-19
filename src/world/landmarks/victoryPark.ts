import { CanvasTexture, CatmullRomCurve3, Group, Mesh, MeshStandardMaterial, SRGBColorSpace, TubeGeometry, Vector3 } from 'three';
import type { VictoryParkData } from '../../data/victoryParkData';
import { addFloodlight, cityLightUniforms, patchMaterial } from '../../render/patches';
import { QUALITY } from '../../render/quality';
import type { Footprint } from '../buildings';
import { footprintFromRing } from '../collision';
import type { Terrain } from '../terrain';
import { createGovernmentFlag } from './governmentFlag';
import { MeshBuilder, offsetRing, ringArea, toV2, type V2, type V3 } from './meshBuilder';
import { createVictoryArch, Frame, lampMaterial } from './victoryArch';

/**
 * Victory Park (Zəfər Parkı, opened 8 November 2024; Simmetrico), on the
 * seafront east of Port Baku: the Victory Arch at its entrance, then the round
 * Victory Museum (2025) under a tilted roof lawn ringed in white, with a Karabakh
 * carpet motif paved into the lawn and the silver Victory Monument at its
 * middle; past it the cascade pools, the stepped terraces, a fan of paths
 * through rows of young trees with white sculptures on round plazas, and the
 * flag at the far end. Layout from OSM; forms after the owner's photos and
 * Wikimedia Commons (President.az, CC BY 4.0).
 */

/** The roof lawn rises from this far above the ground at its far (east) edge to this at the arch's side. */
const ROOF_EAST = 1.6;
const ROOF_WEST = 7.8;
/** The walkway around the lawn, and the white ring outside it. */
const WALK = 3;
const RING = 1.6;
const PARAPET = 1.1;
/** How far the white ring's fascia reaches down where the roof is high; the museum's glass stands below. */
const FASCIA = 3.2;
const GLASS_SET = 3; // how far the glass stands back from the fascia's face

function material(color: number, roughness: number, opts: { metalness?: number; flood?: [number, number] } = {}): MeshStandardMaterial {
  const m = new MeshStandardMaterial({ color, roughness, metalness: opts.metalness ?? 0 });
  if (opts.flood) addFloodlight(m, opts.flood[0], opts.flood[1]);
  return m;
}

/** Dark glass with warm rooms behind it after dark. */
function glassMaterial(): MeshStandardMaterial {
  const m = new MeshStandardMaterial({ color: 0x24333a, roughness: 0.08, metalness: 0.75 });
  patchMaterial(m, 'victory-glass', (shader) => {
    shader.uniforms.cityLights = cityLightUniforms.cityLights;
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float cityLights;')
      .replace(
        '#include <emissivemap_fragment>',
        '#include <emissivemap_fragment>\n\ttotalEmissiveRadiance += vec3( 1.0, 0.8, 0.55 ) * 0.55 * cityLights;',
      );
  });
  return m;
}

/**
 * The roof lawn and its walkway, seen from above: grass with the paved motif
 * (from OSM's outline), dark planting in the motif's lobes, the monument's
 * base, and the pale stone walkway around the edge. Covers ±half meters in
 * the museum's frame (x along the axis, y to its left).
 */
function roofTexture(data: VictoryParkData, f: Frame, half: number, size: number): CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d')!;
  let seed = 8;
  const r = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
  const px = (m: number) => ((m + half) / (2 * half)) * size;
  // World x/z to canvas (u right, v up the canvas, matching the disc's texture coordinates).
  const [ax, az] = f.axis;
  const toCanvas = (x: number, z: number): [number, number] => {
    const dx = x - f.origin[0];
    const dz = z - f.origin[1];
    const u = dx * ax + dz * az;
    const v = dx * az - dz * ax;
    return [px(u), size - px(v)];
  };
  g.fillStyle = '#d6d1c6';
  g.fillRect(0, 0, size, size);
  const R = data.museum.radius;
  // The lawn, mottled.
  g.fillStyle = '#5b7f37';
  g.beginPath();
  g.arc(size / 2, size / 2, (R / (2 * half)) * size, 0, Math.PI * 2);
  g.fill();
  g.save();
  g.clip();
  for (let i = 0; i < 1800; i++) {
    const x = r() * size;
    const y = r() * size;
    const l = 40 + r() * 30;
    g.fillStyle = `hsla(${84 + r() * 18}, ${38 + r() * 12}%, ${l * 0.6}%, 0.22)`;
    g.beginPath();
    g.arc(x, y, size * (0.004 + r() * 0.012), 0, Math.PI * 2);
    g.fill();
  }
  // The motif, in pale limestone paving.
  const poly = (flat: number[], fill: string) => {
    g.fillStyle = fill;
    g.beginPath();
    for (let i = 0; i < flat.length; i += 2) {
      const [x, y] = toCanvas(flat[i], flat[i + 1]);
      if (i === 0) g.moveTo(x, y);
      else g.lineTo(x, y);
    }
    g.closePath();
    g.fill();
  };
  poly(data.ornament, '#ddd7ca');
  // Dark planting in the lobes at the ends of the motif's arms: the points farthest out.
  const [cx, cz] = data.museum.center;
  const pts = toV2(data.ornament);
  const rad = pts.map(([x, z]) => Math.hypot(x - cx, z - cz));
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    const a = rad[(i - 2 + n) % n];
    const b = rad[(i + 2) % n];
    if (rad[i] < a || rad[i] < b || rad[i] < 14) continue;
    const k = (rad[i] - 2.6) / rad[i];
    const [x, y] = toCanvas(cx + (pts[i][0] - cx) * k, cz + (pts[i][1] - cz) * k);
    g.fillStyle = r() < 0.5 ? '#3f3a2a' : '#4a2f2c';
    g.beginPath();
    g.arc(x, y, (1.5 / (2 * half)) * size, 0, Math.PI * 2);
    g.fill();
  }
  // A lawn diamond around the monument's base, as in the photos.
  const [hx, hy] = toCanvas(cx, cz);
  const dd = (7 / (2 * half)) * size;
  g.fillStyle = '#5f8439';
  g.beginPath();
  g.moveTo(hx - dd, hy);
  g.lineTo(hx, hy - dd);
  g.lineTo(hx + dd, hy);
  g.lineTo(hx, hy + dd);
  g.closePath();
  g.fill();
  poly(data.hub, '#cfc8ba');
  g.restore();
  // The walkway's joints, and a thin bright curb along the lawn.
  g.strokeStyle = 'rgba(120, 112, 100, 0.35)';
  g.lineWidth = Math.max(1, size / 1400);
  for (let a = 0; a < 360; a += 3) {
    const t = (a * Math.PI) / 180;
    g.beginPath();
    g.moveTo(size / 2 + Math.cos(t) * (px(R) - size / 2), size / 2 + Math.sin(t) * (px(R) - size / 2));
    g.lineTo(size / 2 + Math.cos(t) * (px(R + WALK) - size / 2), size / 2 + Math.sin(t) * (px(R + WALK) - size / 2));
    g.stroke();
  }
  g.strokeStyle = '#eeebe4';
  g.lineWidth = Math.max(2, (0.3 / (2 * half)) * size);
  g.beginPath();
  g.arc(size / 2, size / 2, px(R) - size / 2, 0, Math.PI * 2);
  g.stroke();
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

/**
 * The silver Victory Monument at the middle of the roof lawn: a ribbon looping
 * up in a tall figure of eight (a stylised xarıbülbül flower), on a dark base.
 */
function monument(f: Frame, base: number, chrome: MeshStandardMaterial, granite: MeshStandardMaterial): Mesh[] {
  const H = 7.6;
  const w = 1.7;
  const pts: Vector3[] = [];
  for (let k = 0; k < 64; k++) {
    const t = (k / 64) * Math.PI * 2;
    const lateral = w * Math.sin(2 * t) * (1 - 0.25 * Math.cos(t));
    const depth = 0.45 * Math.sin(t);
    const p = f.at(depth, lateral, base + 1.6 + (H / 2) * (1 - Math.cos(t)) + 0.35);
    pts.push(new Vector3(p[0], p[1], p[2]));
  }
  const ribbon = new Mesh(new TubeGeometry(new CatmullRomCurve3(pts, true), QUALITY.low ? 64 : 128, 0.26, QUALITY.low ? 5 : 8, true), chrome);
  ribbon.name = 'victory-monument';
  const plinth = new MeshBuilder();
  plinth.floodlit = false;
  const oct: V2[] = Array.from({ length: 8 }, (_, k) => f.xz(Math.cos(((k + 0.5) / 8) * Math.PI * 2) * 2.3, Math.sin(((k + 0.5) / 8) * Math.PI * 2) * 2.3));
  if (ringArea(oct) < 0) oct.reverse();
  plinth.prism(oct, f.base + base - 0.5, f.base + base + 1.6);
  plinth.cap(oct, f.base + base + 1.6, true);
  const top: V2[] = oct.map(([x, z]) => [f.origin[0] + (x - f.origin[0]) * 0.55, f.origin[1] + (z - f.origin[1]) * 0.55]);
  plinth.prism(top, f.base + base + 1.6, f.base + base + 1.95);
  plinth.cap(top, f.base + base + 1.95, true);
  const stone = new Mesh(plinth.build(), granite);
  stone.name = 'victory-monument-base';
  for (const m of [ribbon, stone]) {
    m.castShadow = true;
    m.receiveShadow = true;
  }
  return [ribbon, stone];
}

/** A solid strip along an open polyline (world x/z): `width` across, from y0 to y1, with a top. */
function strip(b: MeshBuilder, line: V2[], width: number, y0: number, y1: number): void {
  const left = offsetRing(line, width / 2, false);
  const right = offsetRing(line, -width / 2, false);
  const poly = left.concat(right.slice().reverse());
  if (ringArea(poly) < 0) poly.reverse();
  b.prism(poly, y0, y1);
  b.cap(poly, y1, true);
}

export function createVictoryPark(data: VictoryParkData, terrain: Terrain): { group: Group; footprints: Footprint[] } {
  const group = new Group();
  group.name = 'victory-park';
  const footprints: Footprint[] = [];
  const axis = data.axis;

  // The arch, on the lowest ground under it.
  const archFrame = new Frame(data.arch, axis, 0);
  const archGround: number[] = [];
  for (const [u, v] of [[-12, -12], [-12, 12], [12, -7], [12, 7], [0, 0]]) archGround.push(...archFrame.xz(u, v));
  const arch = createVictoryArch(data.arch, axis, terrain.minHeightUnder(archGround) - 0.15);
  group.add(arch.group);
  footprints.push(...arch.footprints);

  // The museum: frame at the lawn's middle, roof heights from the ground there.
  const R = data.museum.radius;
  const g0 = terrain.heightAt(data.museum.center[0], data.museum.center[1]);
  const f = new Frame(data.museum.center, axis, g0);
  const roofAt = (u: number) => (ROOF_EAST + ROOF_WEST) / 2 - (u / R) * ((ROOF_WEST - ROOF_EAST) / 2);
  const groundAt = (u: number, v: number) => {
    const [x, z] = f.xz(u, v);
    return terrain.heightAt(x, z) - g0;
  };

  const white = material(0xefece5, 0.55, { flood: [0.5, 10] });
  const lawnMat = new MeshStandardMaterial({ map: roofTexture(data, f, R + WALK, QUALITY.low ? 512 : 1024), roughness: 0.92, metalness: 0 });
  const glass = glassMaterial();
  const lamps = lampMaterial();
  const water = new MeshStandardMaterial({ color: 0x4d8796, roughness: 0.06, metalness: 0.3 });
  const chrome = material(0xdfe2e5, 0.16, { metalness: 1 });
  const granite = material(0x2c2a29, 0.45);

  // Roof lawn and walkway: one tilted disc.
  const roof = new MeshBuilder();
  roof.floodlit = false;
  const segs = QUALITY.low ? 72 : 128;
  const outerR = R + WALK;
  const ring = (rad: number, k: number): [number, number] => [Math.cos((k / segs) * Math.PI * 2) * rad, Math.sin((k / segs) * Math.PI * 2) * rad];
  const roofUV = (u: number, v: number): V2 => [(u / outerR + 1) / 2, (v / outerR + 1) / 2];
  for (let k = 0; k < segs; k++) {
    const [u0, v0] = ring(outerR, k);
    const [u1, v1] = ring(outerR, k + 1);
    roof.triangle(f.at(0, 0, roofAt(0)), f.at(u0, v0, roofAt(u0)), f.at(u1, v1, roofAt(u1)), [0, 1, 0], [0, 1, 0], [0, 1, 0], roofUV(0, 0), roofUV(u0, v0), roofUV(u1, v1), [0, 1, 0]);
  }
  const roofMesh = new Mesh(roof.build(), lawnMat);
  roofMesh.name = 'victory-museum-roof';
  roofMesh.receiveShadow = true;

  // The white ring: parapet, top, and the ribbed fascia, which reaches the ground where the roof is low.
  const band = new MeshBuilder();
  band.ground = g0;
  const ribs = QUALITY.low ? 120 : 240;
  const rIn = outerR;
  const rOut = outerR + RING;
  const bottomAt = (u: number, v: number) => Math.max(groundAt(u, v) - 0.3, roofAt(u) - FASCIA);
  const glassR = rOut - GLASS_SET;
  const columns: number[] = [];
  for (let k = 0; k < ribs; k++) {
    const t0 = (k / ribs) * Math.PI * 2;
    const t1 = ((k + 1) / ribs) * Math.PI * 2;
    const tm = (t0 + t1) / 2;
    const at = (t: number, rad: number): V2 => [Math.cos(t) * rad, Math.sin(t) * rad];
    const [ia, ib] = [at(t0, rIn), at(t1, rIn)];
    const top = (p: V2) => roofAt(p[0]) + PARAPET;
    // Parapet's inner face and top.
    band.floodlit = false;
    band.face([f.at(ia[0], ia[1], roofAt(ia[0])), f.at(ib[0], ib[1], roofAt(ib[0])), f.at(ib[0], ib[1], top(ib)), f.at(ia[0], ia[1], top(ia))], f.dir(-Math.cos(tm), -Math.sin(tm)), [[0, 0], [1, 0], [1, 1], [0, 1]]);
    const [oa, ob] = [at(t0, rOut), at(t1, rOut)];
    band.face([f.at(ia[0], ia[1], top(ia)), f.at(ib[0], ib[1], top(ib)), f.at(ob[0], ob[1], top(ob)), f.at(oa[0], oa[1], top(oa))], [0, 1, 0], [[0, 0], [1, 0], [1, 1], [0, 1]]);
    // The fascia: two faces per rib, the middle set back, so it reads ribbed in raking light.
    band.floodlit = true;
    const om = at(tm, rOut - 0.12);
    for (const [a, c] of [[oa, om], [om, ob]] as [V2, V2][]) {
      let n: V2 = [c[1] - a[1], -(c[0] - a[0])];
      if (n[0] * Math.cos(tm) + n[1] * Math.sin(tm) < 0) n = [-n[0], -n[1]];
      const l = Math.hypot(n[0], n[1]);
      band.face(
        [f.at(a[0], a[1], bottomAt(a[0], a[1])), f.at(c[0], c[1], bottomAt(c[0], c[1])), f.at(c[0], c[1], top(c)), f.at(a[0], a[1], top(a))],
        f.dir(n[0] / l, n[1] / l),
        [[0, 0], [1, 0], [1, 1], [0, 1]],
      );
    }
    // Where the fascia stops short of the ground: its underside, and the glass behind it.
    const ga = at(t0, glassR);
    const gb = at(t1, glassR);
    const clear = (p: V2) => bottomAt(p[0], p[1]) - groundAt(p[0], p[1]);
    if (clear(oa) > 0.2 || clear(ob) > 0.2) {
      band.floodlit = false;
      band.face([f.at(ga[0], ga[1], bottomAt(oa[0], oa[1])), f.at(gb[0], gb[1], bottomAt(ob[0], ob[1])), f.at(ob[0], ob[1], bottomAt(ob[0], ob[1])), f.at(oa[0], oa[1], bottomAt(oa[0], oa[1]))], [0, -1, 0], [[0, 0], [1, 0], [1, 1], [0, 1]]);
      if (k % 6 === 0 && clear(oa) > 2.4) columns.push(tm);
    }
  }
  // Slim columns under the fascia where the museum's entrance front is tall.
  band.floodlit = true;
  for (const t of columns) {
    const [u, v] = [Math.cos(t) * (rOut - 0.9), Math.sin(t) * (rOut - 0.9)];
    const [x, z] = f.xz(u, v);
    band.box(x, z, f.base + groundAt(u, v) - 0.3, f.base + bottomAt(u, v), 0.45, 0.45, Math.atan2(axis[1], axis[0]) + t);
  }
  const bandMesh = new Mesh(band.build(), white);
  bandMesh.name = 'victory-museum-ring';
  bandMesh.castShadow = true;
  bandMesh.receiveShadow = true;

  // The museum's glass front under the ring, and the round skylight in the lawn beside it.
  const glazing = new MeshBuilder();
  glazing.floodlit = false;
  for (let k = 0; k < ribs; k += 2) {
    const t0 = (k / ribs) * Math.PI * 2;
    const t1 = ((k + 2) / ribs) * Math.PI * 2;
    const a: V2 = [Math.cos(t0) * glassR, Math.sin(t0) * glassR];
    const b: V2 = [Math.cos(t1) * glassR, Math.sin(t1) * glassR];
    const ta = bottomAt(Math.cos(t0) * rOut, Math.sin(t0) * rOut) + 0.3;
    const tb = bottomAt(Math.cos(t1) * rOut, Math.sin(t1) * rOut) + 0.3;
    const ya = groundAt(a[0], a[1]) - 0.4;
    const yb = groundAt(b[0], b[1]) - 0.4;
    if (ta - ya < 0.9 && tb - yb < 0.9) continue;
    const tm = (t0 + t1) / 2;
    glazing.face([f.at(a[0], a[1], ya), f.at(b[0], b[1], yb), f.at(b[0], b[1], tb), f.at(a[0], a[1], ta)], f.dir(Math.cos(tm), Math.sin(tm)), [[0, 0], [1, 0], [1, 1], [0, 1]]);
  }
  const sk = data.skylight;
  const skyBase = terrain.heightAt(sk.center[0], sk.center[1]);
  const drum: V2[] = Array.from({ length: 24 }, (_, k) => [sk.center[0] + Math.cos((k / 24) * Math.PI * 2) * sk.radius, sk.center[1] + Math.sin((k / 24) * Math.PI * 2) * sk.radius]);
  if (ringArea(drum) < 0) drum.reverse();
  glazing.prism(drum, skyBase - 0.2, skyBase + 1.1);
  glazing.cap(drum, skyBase + 1.1, true);
  const glassMesh = new Mesh(glazing.build(), glass);
  glassMesh.name = 'victory-museum-glass';
  footprints.push(footprintFromRing(drum));

  // White stone in the park: the skylight's rim, the pools' curbs, the terraces' seats, the plazas' sculptures.
  const stone = new MeshBuilder();
  stone.floodlit = false;
  const rim = offsetRing(drum, 0.35);
  stone.prism(rim, skyBase - 0.2, skyBase + 0.35);
  stone.cap(rim, skyBase + 0.35, true, [drum]);
  const pools = new MeshBuilder();
  pools.floodlit = false;
  for (const flat of data.pools) {
    const ring = toV2(flat);
    const y = terrain.minHeightUnder(flat);
    const inner = offsetRing(ring, -0.45);
    stone.prism(ring, y - 0.3, y + 0.4);
    stone.prism(inner.slice().reverse(), y + 0.1, y + 0.4);
    stone.cap(ring, y + 0.4, true, [inner]);
    pools.cap(inner, y + 0.22, true);
    // Low weirs across each pool, where the water steps down in a cascade.
    const c = inner.reduce((s, p) => [s[0] + p[0] / inner.length, s[1] + p[1] / inner.length] as V2, [0, 0] as V2);
    for (let w = -2; w <= 2; w++) {
      const along: V2 = [c[0] + axis[0] * w * 6, c[1] + axis[1] * w * 6];
      const half = 9;
      const line: V2[] = [[along[0] + axis[1] * half, along[1] - axis[0] * half], [along[0] - axis[1] * half, along[1] + axis[0] * half]];
      const clipped = line.map(([x, z]) => {
        // Pull the ends in until they're inside the pool.
        let p: V2 = [x, z];
        for (let i = 0; i < 20 && !inside(p, inner); i++) p = [p[0] + (along[0] - p[0]) * 0.1, p[1] + (along[1] - p[1]) * 0.1];
        return p;
      });
      if (Math.hypot(clipped[1][0] - clipped[0][0], clipped[1][1] - clipped[0][1]) > 2) strip(stone, clipped, 0.3, y + 0.1, y + 0.3);
    }
  }
  const poolMesh = new Mesh(pools.build(), water);
  poolMesh.name = 'victory-pools';
  poolMesh.receiveShadow = true;
  for (const flat of data.terraces) {
    // The terraces fan out from the museum in grass strips with white stone seats between
    // them: a seat along one long side of each strip (its long axis from the points' spread).
    const ring = toV2(flat);
    const c = ring.reduce((s, p) => [s[0] + p[0] / ring.length, s[1] + p[1] / ring.length] as V2, [0, 0] as V2);
    let [sxx, sxz, szz] = [0, 0, 0];
    for (const [x, z] of ring) {
      sxx += (x - c[0]) ** 2;
      sxz += (x - c[0]) * (z - c[1]);
      szz += (z - c[1]) ** 2;
    }
    const ang = 0.5 * Math.atan2(2 * sxz, sxx - szz);
    const e: V2 = [Math.cos(ang), Math.sin(ang)];
    const nrm: V2 = [-e[1], e[0]];
    const along = ring.map(([x, z]) => (x - c[0]) * e[0] + (z - c[1]) * e[1]);
    const across = Math.max(...ring.map(([x, z]) => (x - c[0]) * nrm[0] + (z - c[1]) * nrm[1]));
    const [t0, t1] = [Math.min(...along) * 0.9, Math.max(...along) * 0.9];
    const off = across + 0.3;
    const line: V2[] = [[c[0] + e[0] * t0 + nrm[0] * off, c[1] + e[1] * t0 + nrm[1] * off], [c[0] + e[0] * t1 + nrm[0] * off, c[1] + e[1] * t1 + nrm[1] * off]];
    if (t1 - t0 < 2) continue;
    const y = terrain.minHeightUnder(flat);
    strip(stone, line, 0.55, y - 0.2, y + 0.45);
  }
  stone.floodlit = true;
  stone.ground = 0;
  for (const [i, p] of data.plazas.entries()) {
    // A white swoop on each round plaza, like a wing or a petal, turned a different way on each.
    const y = terrain.heightAt(p.center[0], p.center[1]);
    stone.ground = y;
    const rad = Math.min(p.radius * 0.5, 4);
    const turn = i * 2.1 + 0.6;
    const n = 18;
    const pt = (k: number, rr: number): V2 => {
      const a = turn + (k / n) * 2.6;
      return [p.center[0] + Math.cos(a) * rr, p.center[1] + Math.sin(a) * rr];
    };
    const hAt = (k: number) => 0.5 + 2.8 * Math.pow(Math.sin((Math.PI * k) / n), 1.6) * (0.6 + 0.4 * (k / n));
    for (let k = 0; k < n; k++) {
      const [ia, ib, oa, ob] = [pt(k, rad - 0.17), pt(k + 1, rad - 0.17), pt(k, rad + 0.17), pt(k + 1, rad + 0.17)];
      const [ha, hb] = [y + hAt(k), y + hAt(k + 1)];
      const out: V3 = [(oa[0] + ob[0]) / 2 - p.center[0], 0, (oa[1] + ob[1]) / 2 - p.center[1]];
      stone.face([[oa[0], y - 0.1, oa[1]], [ob[0], y - 0.1, ob[1]], [ob[0], hb, ob[1]], [oa[0], ha, oa[1]]], out, [[0, 0], [1, 0], [1, 1], [0, 1]]);
      stone.face([[ia[0], y - 0.1, ia[1]], [ib[0], y - 0.1, ib[1]], [ib[0], hb, ib[1]], [ia[0], ha, ia[1]]], [-out[0], 0, -out[2]], [[0, 0], [1, 0], [1, 1], [0, 1]]);
      stone.face([[ia[0], ha, ia[1]], [ib[0], hb, ib[1]], [ob[0], hb, ob[1]], [oa[0], ha, oa[1]]], [0, 1, 0], [[0, 0], [1, 0], [1, 1], [0, 1]]);
    }
  }
  // The flag's plinth at the far end.
  const flagY = terrain.heightAt(data.flag[0], data.flag[1]);
  const plinth: V2[] = Array.from({ length: 8 }, (_, k) => [data.flag[0] + Math.cos(((k + 0.5) / 8) * Math.PI * 2) * 1.5, data.flag[1] + Math.sin(((k + 0.5) / 8) * Math.PI * 2) * 1.5]);
  if (ringArea(plinth) < 0) plinth.reverse();
  stone.floodlit = false;
  stone.prism(plinth, flagY - 0.3, flagY + 1.2);
  stone.cap(plinth, flagY + 1.2, true);
  const stoneMesh = new Mesh(stone.build(), white);
  stoneMesh.name = 'victory-park-stone';
  stoneMesh.castShadow = true;
  stoneMesh.receiveShadow = true;

  // Lights: a line along the fascia's lower edge where the museum's front is glazed, and
  // low lamps along the walkway round the lawn.
  const lights = new MeshBuilder();
  lights.floodlit = false;
  for (let k = 0; k < ribs; k += QUALITY.low ? 4 : 2) {
    const t = (k / ribs) * Math.PI * 2;
    const [u, v] = [Math.cos(t) * (rOut - 0.25), Math.sin(t) * (rOut - 0.25)];
    if (bottomAt(u, v) - groundAt(u, v) > 0.6) {
      const [x, z] = f.xz(u, v);
      lights.box(x, z, f.base + bottomAt(u, v) - 0.08, f.base + bottomAt(u, v) - 0.02, 0.6, 0.12, Math.atan2(axis[1], axis[0]) + t + Math.PI / 2, true);
    }
    if (k % 8 === 0) {
      const [lu, lv] = [Math.cos(t) * (rIn - 0.3), Math.sin(t) * (rIn - 0.3)];
      const [x, z] = f.xz(lu, lv);
      lights.box(x, z, f.base + roofAt(lu), f.base + roofAt(lu) + 0.35, 0.14, 0.14);
    }
  }
  const lightMesh = new Mesh(lights.build(), lamps);
  lightMesh.name = 'victory-park-lights';

  group.add(roofMesh, bandMesh, glassMesh, stoneMesh, poolMesh, lightMesh, ...monument(f, roofAt(0), chrome, granite));

  // The roof can't be walked onto from the park (it stands above the ground on most sides).
  const disc: V2[] = Array.from({ length: 48 }, (_, k) => f.xz(Math.cos((k / 48) * Math.PI * 2) * rOut, Math.sin((k / 48) * Math.PI * 2) * rOut));
  if (ringArea(disc) < 0) disc.reverse();
  footprints.push(footprintFromRing(disc));

  // The flag, flying southeast on Baku's north wind.
  const heading: V2 = [0.75, 0.66];
  group.add(createGovernmentFlag(data.flag, flagY + 1.2, [-heading[0] / 0.92, -heading[1] / 0.92], [0, 0]));
  return { group, footprints };
}

function inside(p: V2, ring: V2[]): boolean {
  let hit = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, zi] = ring[i];
    const [xj, zj] = ring[j];
    if (zi > p[1] !== zj > p[1] && p[0] < ((xj - xi) * (p[1] - zi)) / (zj - zi) + xi) hit = !hit;
  }
  return hit;
}
