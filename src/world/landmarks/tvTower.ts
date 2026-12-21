import { Group, Mesh, type Points } from 'three';
import { cityLightUniforms } from '../../render/patches';
import { QUALITY } from '../../render/quality';
import type { Footprint } from '../buildings';
import type { Terrain } from '../terrain';
import { MeshBuilder, type V3 } from './meshBuilder';
import { aviationLights, type AviationLight } from './tvTowerLights';
import { TK, tvTowerMaterial, tvUniforms } from './tvTowerMaterial';
import { drum, strut } from './tvTowerParts';
import { buildTowerSite, levelTowerSite, TV } from './tvTowerSite';

/**
 * The Baku TV Tower (Teleqüllə, 1996), 310 m on the Bayil hill above the
 * bay: a white concrete shaft rising from a sleeve with four tall lattice
 * windows, a pod of four widening trays (the revolving restaurant at 175 m in
 * the widest) under a dome, an equipment deck, and the steel mast in red and
 * white bands. Its profile was measured off photos on Wikimedia Commons
 * scaled to the published heights (see CREDITS.md); the outline of the base
 * building, the service road and the fence come from OpenStreetMap.
 */

/** Pod trays from the bottom: fascia from y0 to y1 (above the foot), glazing from g0 to g1 set back to rg (rg1 at its top). */
const TRAYS = [
  { y0: 153.6, g0: 155.6, g1: 158.8, y1: 160.8, r: 8.9, rg: 8.4, rg1: 8.4, rest: 0 },
  { y0: 160.8, g0: 161.9, g1: 164.3, y1: 166.0, r: 11.0, rg: 10.4, rg1: 10.4, rest: 0 },
  { y0: 166.0, g0: 167.2, g1: 169.8, y1: 171.6, r: 14.3, rg: 13.7, rg1: 13.7, rest: 0 },
  { y0: 171.6, g0: 173.4, g1: 178.2, y1: 180.6, r: 17.8, rg: 17.0, rg1: 17.4, rest: 1 },
];
/** The mast's radius at heights above the foot. */
const MAST: [number, number][] = [
  [3.0, 200.8],
  [2.62, 215],
  [2.25, 230],
  [1.95, 248],
  [1.65, 266],
  [1.4, 276],
  [1.15, 286],
];
const ANTENNA: [number, number][] = [
  [0.55, 286],
  [0.42, 300],
  [0.3, 310],
];
/** The mast's platforms (above the foot). */
const PLATFORMS = [230, 266.6, 286.2, 305];

function mastRadius(y: number): number {
  const p = y >= 286 ? ANTENNA : MAST;
  for (let k = 0; k + 1 < p.length; k++) {
    const [r0, y0] = p[k];
    const [r1, y1] = p[k + 1];
    if (y <= y1) return r0 + ((r1 - r0) * (y - y0)) / (y1 - y0);
  }
  return p[p.length - 1][0];
}

let lights: Points | null = null;

export function createTvTower(terrain: Terrain): { group: Group; footprints: Footprint[] } {
  const group = new Group();
  group.name = 'tv-tower';
  const g = levelTowerSite(terrain);
  tvUniforms.tvAxis.value.set(TV.x, g, TV.z);
  const low = QUALITY.low;
  const material = tvTowerMaterial();

  const b = new MeshBuilder();
  b.floodlit = false;
  buildTower(b, g, low);
  // Phones draw the obstruction lights in the tower's mesh; computers as points with a halo.
  if (low) for (const l of lightSpots(g)) beacon(b, l, g);
  const site = buildTowerSite(b, terrain, g, low);
  const mesh = new Mesh(b.build(), material);
  mesh.name = 'tv-tower';
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  group.add(mesh);
  for (const o of site.extras) group.add(o);

  if (!low) {
    // Shown until the first frame decides, so the warm-up compiles its shader too.
    lights = aviationLights(lightSpots(g));
    group.add(lights);
  }

  return { group, footprints: site.footprints };
}

/** Sets the LED show's clock and shows the aviation lights after dark. */
export function updateTvTower(seconds: number): void {
  tvUniforms.tvTime.value = seconds;
  if (lights) lights.visible = cityLightUniforms.cityLights.value > 0.01;
}

function buildTower(b: MeshBuilder, g: number, low: boolean): void {
  const seg = low ? 28 : 72;
  const fine = low ? 16 : 32;
  const lathe = (tag: [number, number, number, number], pts: [number, number][], n = seg) => {
    b.tag = tag;
    b.lathe(TV.x, TV.z, pts.map(([r, y]) => ({ r, y: g + y })), n);
  };
  const at = (r: number, a: number, y: number): V3 => [TV.x + Math.cos(a) * r, g + y, TV.z + Math.sin(a) * r];

  // The sleeve (its foot is inside the base building), its sloping shoulder, the tapering shaft.
  lathe([TK.sleeve, 0, 0, 0], [[11.0, -0.5], [10.45, 58]]);
  lathe([TK.shaft, 0, 0, 0], [[10.45, 58], [8.35, 61.6]]);
  lathe([TK.shaft, 0, 0, 0], [[8.35, 61.6], [5.7, 153.6]]);

  // The pod: four trays, each wider than the one below, a band of glazing set back in each.
  let rPrev = 5.7;
  for (const t of TRAYS) {
    const joints = Math.round((2 * Math.PI * t.r) / 1.6);
    lathe([TK.soffit, (rPrev + t.r) / 2, 0, 0], [[rPrev, t.y0], [t.r, t.y0]]);
    lathe([TK.fascia, t.y0, t.g0, joints], [[t.r, t.y0], [t.r, t.g0]]);
    lathe([TK.fascia, -10, -9, joints], [[t.r, t.g0], [t.rg, t.g0]]);
    lathe([TK.glass, t.g0, t.g1, t.rest], [[t.rg, t.g0], [t.rg1, t.g1]]);
    lathe([TK.soffit, 0, 0, 0], [[t.rg1, t.g1], [t.r, t.g1]]);
    lathe([TK.fascia, t.g1, t.y1, joints], [[t.r, t.g1], [t.r, t.y1]]);
    rPrev = t.r;
  }
  // The dome over the restaurant with its ring of portholes.
  lathe(
    [TK.dome, 182.7, 0, 0],
    [[17.8, 180.6], [17.65, 181.3], [17.1, 182.2], [16.0, 183.3], [14.2, 184.4], [11.6, 185.4], [8.4, 186.15], [4.6, 186.6]],
  );

  // The equipment deck: a concrete core, two steel grating platforms, panel antennas and microwave dishes.
  lathe([TK.shaft, 0, 0, 0], [[4.6, 186.6], [4.6, 200.8]], fine);
  for (const y of [190.8, 196.6]) {
    lathe([TK.steel, 0.32, 0, 0], [[4.6, y], [9.2, y]], fine);
    lathe([TK.steel, 0.32, 0, 0], [[9.2, y], [9.2, y + 0.3]], fine);
    lathe([TK.steel, 0.32, 0, 0], [[9.2, y + 0.3], [4.6, y + 0.3]], fine);
  }
  // Steel posts round the deck's rim from the dome to the mast's foot.
  b.tag = [TK.steel, 0.3, 0, 0];
  const posts = low ? 6 : 12;
  for (let k = 0; k < posts; k++) {
    const a = 0.13 + (k / posts) * Math.PI * 2;
    const [x, , z] = at(8.7, a, 0);
    b.box(x, z, g + 185.4, g + 200.8, 0.22, 0.22, a);
  }
  // Panel antennas, white and gray, crowded round the platforms' edges.
  const panels = low ? 8 : 18;
  for (const [y0, r, phase] of [[187.0, 7.2, 0.05], [191.1, 8.3, 0.2], [196.9, 8.1, 0.45]] as const) {
    for (let k = 0; k < panels; k++) {
      if (y0 < 190 && k % 2) continue;
      const a = phase + ((k + 0.3 * Math.sin(k * 7.1)) / panels) * Math.PI * 2;
      b.tag = [TK.steel, k % 3 === 0 ? 0.45 : 0.85, 0, 0];
      const [x, , z] = at(r - (k % 2) * 0.6, a, 0);
      b.box(x, z, g + y0, g + y0 + (k % 2 ? 2.4 : 3.2), 0.5, 0.25, a + Math.PI / 2);
    }
  }
  if (!low) {
    // Microwave links: dark radome drums on short arms.
    for (const [y, a, r] of [[192.4, 0.7, 0.95], [192.1, 2.4, 0.8], [192.5, 4.1, 0.95], [193.6, 5.3, 0.6], [198.2, 1.5, 0.75], [198.0, 3.3, 0.9], [198.3, 5.4, 0.7]] as const) {
      b.tag = [TK.steel, 0.26, 0, 0];
      drum(b, at(7.4, a, y), [Math.cos(a), 0, Math.sin(a)], r, 0.6, 12);
      b.tag = [TK.steel, 0.4, 0, 0];
      strut(b, at(5.0, a, y - 0.1), at(7.4, a, y - 0.1), 0.15);
    }
  }

  // The mast in red and white bands, the thin antenna on top.
  const mastSeg = low ? 10 : 24;
  lathe([TK.steel, 0.7, 0, 0], [[4.6, 200.8], [3.0, 200.8]], fine);
  lathe([TK.mast, 0, 0, 0], MAST, mastSeg);
  lathe([TK.steel, 0.6, 0, 0], [[1.15, 286], [0.55, 286]], mastSeg);
  lathe([TK.mast, 0, 0, 0], ANTENNA, low ? 8 : 12);
  lathe([TK.steel, 0.5, 0, 0], [[0.3, 310], [0.05, 310.7]], 8);
  // Platforms ringing the mast, each with brackets carrying short antennas.
  for (const y of PLATFORMS) {
    const rIn = mastRadius(y);
    const rOut = rIn + (y > 290 ? 0.9 : 1.4);
    lathe([TK.steel, 0.22, 0, 0], [[rIn, y], [rOut, y]], mastSeg);
    lathe([TK.steel, 0.22, 0, 0], [[rOut, y], [rOut, y + 0.3]], mastSeg);
    lathe([TK.steel, 0.22, 0, 0], [[rOut, y + 0.3], [rIn, y + 0.3]], mastSeg);
    b.tag = [TK.steel, 0.35, 0, 0];
    for (const a of [0.4, 0.4 + Math.PI]) {
      strut(b, at(rOut - 0.1, a, y + 0.15), at(rOut + 0.9, a, y + 0.15), 0.16);
      strut(b, at(rOut + 0.9, a, y - 0.4), at(rOut + 0.9, a, y + 2.4), 0.14);
    }
  }
  // Panel antennas on the white lengths of the mast.
  if (!low) {
    b.tag = [TK.steel, 0.82, 0, 0];
    for (const y0 of [204, 226, 253, 280]) {
      for (let k = 0; k < 6; k++) {
        const a = 0.2 + (k / 6) * Math.PI * 2 + y0;
        const r = mastRadius(y0 + 1) + 0.12;
        const [x, , z] = at(r, a, 0);
        b.box(x, z, g + y0, g + y0 + 2.2, 0.42, 0.18, a + Math.PI / 2);
      }
    }
  }
}

/** An obstruction light as a small diamond in the tower's mesh (see the material's beacons). */
function beacon(b: MeshBuilder, l: AviationLight, g: number): void {
  const r = 0.45;
  const c: V3 = [l.x, l.y, l.z];
  b.tag = [l.flash ? TK.flasher : TK.beacon, l.x - TV.x, l.y - g, l.z - TV.z];
  const tip = (dx: number, dy: number, dz: number): V3 => [c[0] + dx * r, c[1] + dy * r, c[2] + dz * r];
  const ring: V3[] = [tip(1, 0, 0), tip(0, 0, 1), tip(-1, 0, 0), tip(0, 0, -1)];
  for (let k = 0; k < 4; k++) {
    const p = ring[k];
    const q = ring[(k + 1) % 4];
    for (const s of [1, -1]) {
      const n: V3 = [(p[0] + q[0]) / 2 - c[0], s * r * 0.7, (p[2] + q[2]) / 2 - c[2]];
      b.face([p, q, tip(0, s, 0)], n, [[0, 0], [1, 0], [0.5, 1]]);
    }
  }
}

/** Where the red obstruction lights are: flashing on the mast, steady lower down. */
function lightSpots(g: number): AviationLight[] {
  const out: AviationLight[] = [{ x: TV.x, y: g + 310.9, z: TV.z, flash: true }];
  const ring = (y: number, r: number, flash: boolean) => {
    for (let k = 0; k < 4; k++) {
      const a = Math.PI / 4 + (k * Math.PI) / 2;
      out.push({ x: TV.x + Math.cos(a) * r, y: g + y, z: TV.z + Math.sin(a) * r, flash });
    }
  };
  for (const y of PLATFORMS) ring(y + 0.5, mastRadius(y) + (y > 290 ? 0.9 : 1.4), true);
  ring(201.1, 3.9, false);
  ring(180.9, 17.9, false);
  ring(120, 6.85, false);
  ring(57.6, 10.6, false);
  return out;
}
