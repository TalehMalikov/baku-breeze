import { Group, Mesh, type BufferGeometry, type Material } from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { DenizMallData } from '../../data/denizMallData';
import type { Footprint } from '../buildings';
import { footprintFromRing } from '../collision';
import type { Terrain } from '../terrain';
import { bud } from './denizBud';
import { normalize, SurfaceBuilder } from './denizKit';
import { copperMaterial, darkMaterial, latticeMaterial, mallGlass, podiumMaterial, roofMaterial, shellMaterial, stoneTrimMaterial } from './denizMaterials';
import { GlassWalls, HALF, PETALS, PetalShape, petalShells, PODIUM_TOP, type MallLayout } from './denizPetals';
import { MeshBuilder, ringArea, toV2, type V2, type V3 } from './meshBuilder';
import { shopInteriorMaterial } from './denizShops';
import { createDenizCafes } from './denizCafe';
import { QUALITY } from '../../render/quality';

/**
 * Deniz Mall (2023) at the end of its pier on the Boulevard: a lotus of eight
 * white shell petals round a copper-clad bud, on a dark podium with a curved
 * glass ground floor. Fitted to its OpenStreetMap outline (the star its
 * petals draw from above); heights and proportions read off photos taken from
 * the sea and from above: the podium 12 m, the notches between petals 28.5 m,
 * the petal tips 39 m, their spines up to 43.5 m, the bud 67 m with its
 * lantern to about 72 m.
 */

/** The podium's radius (for 88 m petal tips), the height of its shop glass, and its fascia's setback. */
const PODIUM_R = 78;
const SHOP_TOP = 8.3;
const FASCIA_BACK = 2;
/** Grand stairs up to the podium's roof terrace on either flank: run and width, meters. */
const STAIR_RUN = 24;
const STAIR_WIDTH = 6;
const STAIR_STEPS = 64;

export function createDenizMall(data: DenizMallData, terrain: Terrain): { group: Group; footprints: Footprint[] } {
  let ring = toV2(data.ring);
  if (ringArea(ring) < 0) ring = ring.slice().reverse();
  const L = layout(ring);
  const podiumR = PODIUM_R * L.sc;
  const podiumRing: V2[] = Array.from({ length: 48 }, (_, i) => {
    const a = (i / 48) * Math.PI * 2;
    return [L.cx + Math.cos(a) * podiumR, L.cz + Math.sin(a) * podiumR];
  });
  L.y0 = terrain.minHeightUnder(podiumRing.flat()) - 0.05;

  const group = new Group();
  group.name = 'deniz-mall';
  const sea: V2 = [Math.cos(L.phase), Math.sin(L.phase)];
  const add = (name: string, geometry: BufferGeometry, material: Material, shadow = true) => {
    const mesh = new Mesh(geometry, material);
    mesh.name = name;
    mesh.castShadow = shadow;
    mesh.receiveShadow = true;
    group.add(mesh);
  };

  const shape = new PetalShape(L);
  const walls = new GlassWalls(L, shape);
  const shell = shellMaterial();
  const dark = darkMaterial();
  // Phones get coarser petals and glass, which pays for the finer piers and glass walls, and draw
  // the parts that share a material as one mesh (the petals with the piers, the slots with the vents).
  const petals = petalShells(L, shape, QUALITY.low);
  const piers = walls.piers();
  const phoneDark: BufferGeometry[] = [];
  if (QUALITY.low) {
    add('deniz-petals', mergeGeometries([petals, piers.white]) ?? petals, shell);
    petals.dispose();
    piers.white.dispose();
    phoneDark.push(piers.dark);
  } else {
    add('deniz-petals', petals, shell);
    add('deniz-piers', piers.white, shell);
    add('deniz-pier-slots', piers.dark, dark, false);
  }
  // Pale grey-green glass crossed by a light transom every 1.05 m (the walls' strong horizontal lines), thin mullions 3.6 m apart.
  add('deniz-glass', QUALITY.low ? walls.glass(10, 24) : walls.glass(), mallGlass('walls', { tint: 0x3a6a88, floor: 1.05, slab: 5.25, level: 0.13, band: 0.05, mullion: 0.004, frame: [0.3, 0.34, 0.37], metalness: 0.72, canopy: true }));

  const b = bud(L);
  add('deniz-bud-glass', b.glass, mallGlass('bud', { tint: 0x2c5f72, floor: 2.1, slab: 4.2, level: 0.2, metalness: 0.66, diagrid: true }));
  add('deniz-bud-copper', b.copper, copperMaterial());
  add('deniz-bud-lattice', b.metal, latticeMaterial());

  const podium = podiumGeometry(L, podiumR, walls.at);
  add('deniz-podium', podium.panels, podiumMaterial());
  add('deniz-roof', podium.roof, roofMaterial());
  add('deniz-podium-trim', podium.trim, stoneTrimMaterial());
  if (QUALITY.low) {
    add('deniz-podium-vents', mergeGeometries([...phoneDark, podium.vents]) ?? podium.vents, dark, false);
    for (const g of phoneDark) g.dispose();
    podium.vents.dispose();
  } else add('deniz-podium-vents', podium.vents, dark, false);
  // Phones keep the plain mirror glass; elsewhere the shops show through it.
  add('deniz-shop-glass', podium.shops, QUALITY.low ? mallGlass('shops', { tint: 0x557a84, floor: 4.15, slab: 8.3, level: 0.2, sea, band: 0.035, mullion: 0.022 }) : shopInteriorMaterial());

  if (!QUALITY.low) group.add(createDenizCafes(L, terrain));

  return { group, footprints: [footprintFromRing(podiumRing), ...podium.stairs.map((r) => footprintFromRing(r))] };
}

/**
 * The mall's middle, the turn of its petals and their tip and notch radii,
 * from the mapped outline. Petal 0 is the one reaching out east, to the sea
 * at the end of the pier.
 */
function layout(ring: V2[]): MallLayout {
  // Area centroid.
  let a2 = 0;
  let cx = 0;
  let cz = 0;
  for (let i = 0; i < ring.length; i++) {
    const [x0, z0] = ring[i];
    const [x1, z1] = ring[(i + 1) % ring.length];
    const c = x0 * z1 - x1 * z0;
    a2 += c;
    cx += (x0 + x1) * c;
    cz += (z0 + z1) * c;
  }
  cx /= 3 * a2;
  cz /= 3 * a2;
  // Points along the outline every half meter, in polar form around the middle.
  const polar: [number, number][] = [];
  for (let i = 0; i < ring.length; i++) {
    const [x0, z0] = ring[i];
    const [x1, z1] = ring[(i + 1) % ring.length];
    const n = Math.max(Math.ceil(Math.hypot(x1 - x0, z1 - z0) / 0.5), 1);
    for (let k = 0; k < n; k++) {
      const x = x0 + ((x1 - x0) * k) / n - cx;
      const z = z0 + ((z1 - z0) * k) / n - cz;
      polar.push([Math.hypot(x, z), Math.atan2(z, x)]);
    }
  }
  // The eightfold wave of the outline's radius peaks at the tips.
  let sc8 = 0;
  let ss8 = 0;
  for (const [r, a] of polar) {
    sc8 += r * Math.cos(PETALS * a);
    ss8 += r * Math.sin(PETALS * a);
  }
  const phase = Math.atan2(ss8, sc8) / PETALS; // within half a petal of east
  let tip = 0;
  let valley = 0;
  for (let p = 0; p < PETALS; p++) {
    const at = phase + p * 2 * HALF;
    let hi = 0;
    let lo = Infinity;
    for (const [r, a] of polar) {
      const d = Math.abs(Math.atan2(Math.sin(a - at), Math.cos(a - at)));
      if (d < 0.06) hi = Math.max(hi, r);
      if (Math.abs(d - HALF) < 0.06) lo = Math.min(lo, r);
    }
    tip += hi / PETALS;
    valley += lo / PETALS;
  }
  return { cx, cz, y0: 0, phase, tip, valley, sc: tip / 88 };
}

/**
 * The podium: a round base with a curved glass ground floor all round, under
 * a dark metal fascia that leans back to the roof terrace, a pale coping, the
 * roof itself out from the glass walls, and grand stairs up to it on the two
 * flanks.
 */
function podiumGeometry(
  L: MallLayout,
  R: number,
  glassAt: number,
): { panels: BufferGeometry; roof: BufferGeometry; trim: BufferGeometry; vents: BufferGeometry; shops: BufferGeometry; stairs: V2[][] } {
  const SEG = 160;
  const panels = new SurfaceBuilder();
  const trim = new SurfaceBuilder();
  const vents = new SurfaceBuilder();
  const shops = new SurfaceBuilder(true);
  const y0 = L.y0;
  const at = (r: number, a: number, y: number): V3 => [L.cx + r * Math.cos(a), y0 + y, L.cz + r * Math.sin(a)];
  const ang = (j: number) => L.phase + (j / SEG) * Math.PI * 2;
  const rShop = R - 1.0;
  const cols = (2 * Math.PI * rShop) / 2.0;
  // The shop glass stands tallest facing the sea, so its top and the fascia over it sweep up
  // in a long arch along the front.
  const shopTop = (a: number) => SHOP_TOP - 2.2 + 2.6 * Math.max(0, Math.cos(a - L.phase)) ** 2;
  // A band of the lathe between two profile points (heights may vary round it), with its normal.
  const band = (bld: SurfaceBuilder, r0: number, y0b: number | ((a: number) => number), r1: number, y1: number | ((a: number) => number), n: (a: number) => [number, number]) =>
    bld.grid(1, SEG, (i, j) => {
      const a = ang(j);
      const r = i ? r1 : r0;
      const yy = i ? y1 : y0b;
      const y = typeof yy === 'number' ? yy : yy(a);
      const [nr, ny] = n(a);
      return bld.vertex(at(r, a, y), normalize([nr * Math.cos(a), ny, nr * Math.sin(a)]), a * R, y);
    });
  const fixed = (nr: number, ny: number) => () => [nr, ny] as [number, number];
  // Shop glass, 2 m panes, a transom halfway.
  shops.grid(2, SEG, (i, j) => {
    const a = ang(j);
    const y = 0.05 + (i / 2) * (shopTop(a) - 0.05);
    return shops.vertex(at(rShop, a, y), [Math.cos(a), 0, Math.sin(a)], a * rShop, y, [(j / SEG) * cols, y, cols, 20]);
  });
  // The soffit over the shop fronts, the fascia leaning back, the coping and the roof's edge.
  band(panels, rShop, shopTop, R + 0.3, shopTop, fixed(0, -1));
  const fascia = (a: number): [number, number] => {
    const [nr, , ny] = normalize([PODIUM_TOP - shopTop(a), 0, FASCIA_BACK + 0.3]);
    return [nr, ny];
  };
  band(panels, R + 0.3, shopTop, R - FASCIA_BACK, PODIUM_TOP, fascia);
  band(trim, R - FASCIA_BACK, PODIUM_TOP, R - FASCIA_BACK, PODIUM_TOP + 0.4, fixed(1, 0));
  band(trim, R - FASCIA_BACK, PODIUM_TOP + 0.4, R - FASCIA_BACK - 0.5, PODIUM_TOP + 0.4, fixed(0, 1));
  band(trim, R - FASCIA_BACK - 0.5, PODIUM_TOP + 0.4, R - FASCIA_BACK - 0.5, PODIUM_TOP, fixed(-1, 0));
  // A plinth under the glass.
  band(panels, rShop + 0.15, -0.3, rShop + 0.15, 0.05, fixed(1, 0));
  band(panels, rShop + 0.15, 0.05, rShop, 0.05, fixed(0, 1));
  // Vents along the fascia: rows of small dark louvres every 3 m, in runs of seven with plain panels between.
  const fy = (f: number, a: number) => shopTop(a) + (PODIUM_TOP - shopTop(a)) * f;
  const fr = (f: number) => R + 0.3 - (FASCIA_BACK + 0.3) * f + 0.03;
  const nv = Math.round((2 * Math.PI * R) / 3);
  for (let k = 0; k < nv; k++) {
    if (k % 12 >= 7) continue;
    const a0 = L.phase + ((k + 0.12) / nv) * Math.PI * 2;
    const a1 = L.phase + ((k + 0.88) / nv) * Math.PI * 2;
    const am = (a0 + a1) / 2;
    const [nr, ny] = fascia(am);
    vents.flat([at(fr(0.5), a0, fy(0.5, a0)), at(fr(0.5), a1, fy(0.5, a1)), at(fr(0.66), a1, fy(0.66, a1)), at(fr(0.66), a0, fy(0.66, a0))], normalize([nr * Math.cos(am), ny, nr * Math.sin(am)]));
  }

  // The roof terrace: from the coping in to the glass walls' octagon.
  const mb = new MeshBuilder();
  mb.floodlit = false;
  const outer: V2[] = Array.from({ length: SEG }, (_, j) => [L.cx + (R - FASCIA_BACK - 0.5) * Math.cos(ang(j)), L.cz + (R - FASCIA_BACK - 0.5) * Math.sin(ang(j))]);
  const oct = Array.from({ length: PETALS }, (_, p): V2 => {
    const a = L.phase + (2 * p + 1) * HALF;
    const r = (glassAt - 0.4) / Math.cos(HALF);
    return [L.cx + r * Math.cos(a), L.cz + r * Math.sin(a)];
  });
  const roof = new MeshBuilder();
  roof.floodlit = false;
  roof.cap(outer, y0 + PODIUM_TOP, true, [oct]);

  // Grand stairs on the flanks, rising from the sea end to the roof terrace.
  const stairs: V2[][] = [];
  const steps = new MeshBuilder();
  steps.floodlit = false;
  const d: V2 = [Math.cos(L.phase), Math.sin(L.phase)];
  for (const side of [1, -1]) {
    const n: V2 = [-d[1] * side, d[0] * side]; // outward across the flank
    const mid = (R + 0.1 + STAIR_WIDTH / 2) * L.sc;
    const c: V2 = [L.cx + n[0] * mid, L.cz + n[1] * mid];
    const P = (s: number, w: number): V2 => [c[0] + d[0] * s + n[0] * w, c[1] + d[1] * s + n[1] * w];
    const hw = STAIR_WIDTH / 2;
    const half = STAIR_RUN / 2;
    // s = +half at the bottom (seaward), -half at the top.
    const yAt = (s: number) => y0 + PODIUM_TOP * ((half - s) / STAIR_RUN);
    for (let k = 0; k < STAIR_STEPS; k++) {
      const s0 = half - (k / STAIR_STEPS) * STAIR_RUN;
      const s1 = half - ((k + 1) / STAIR_STEPS) * STAIR_RUN;
      const yb = yAt(s0);
      const yt = yAt(s1);
      const [a, bq, cq, dq] = [P(s0, -hw), P(s0, hw), P(s1, hw), P(s1, -hw)];
      // Riser facing down the stairs, tread on top.
      steps.face([[a[0], yb, a[1]], [bq[0], yb, bq[1]], [bq[0], yt, bq[1]], [a[0], yt, a[1]]], [d[0], 0, d[1]], [[0, yb], [STAIR_WIDTH, yb], [STAIR_WIDTH, yt], [0, yt]]);
      steps.face([[a[0], yt, a[1]], [bq[0], yt, bq[1]], [cq[0], yt, cq[1]], [dq[0], yt, dq[1]]], [0, 1, 0], [[a[0], a[1]], [bq[0], bq[1]], [cq[0], cq[1]], [dq[0], dq[1]]]);
    }
    // The landing at the top, reaching back to the coping.
    {
      const [a, bq] = [P(-half, -hw - 2.2), P(-half, hw)];
      const [cq, dq] = [P(-half - 4, hw), P(-half - 4, -hw - 2.2)];
      const y = y0 + PODIUM_TOP;
      steps.face([[a[0], y, a[1]], [bq[0], y, bq[1]], [cq[0], y, cq[1]], [dq[0], y, dq[1]]], [0, 1, 0], [[a[0], a[1]], [bq[0], bq[1]], [cq[0], cq[1]], [dq[0], dq[1]]]);
      for (const [p, q] of [[bq, cq], [cq, dq]] as [V2, V2][]) mb.wall(p[0], p[1], q[0], q[1], y0 - 0.3, y, y0 - 0.3, y);
    }
    // The flight is a sloped slab on two pairs of columns, open underneath, with a parapet
    // either side: from the side a dark band climbing to the roof, a pale rail along its top.
    const SLAB = 1.4;
    const RAIL = 1.0;
    const PT = 0.35;
    const sFoot = half - (SLAB * STAIR_RUN) / PODIUM_TOP; // where the slab's underside meets the deck
    const up = PODIUM_TOP / STAIR_RUN;
    for (const [w, out] of [[hw + PT, 1], [-hw - PT, -1]] as [number, number][]) {
      const q = (sv: number, y: number): V3 => {
        const [x, z] = P(sv, w);
        return [x, y0 + y, z];
      };
      steps.face([q(half, 0), q(sFoot, 0), q(-half, PODIUM_TOP - SLAB), q(-half, PODIUM_TOP + RAIL), q(half, RAIL)], [n[0] * out, 0, n[1] * out], [
        [0, 0], [half - sFoot, 0], [STAIR_RUN, PODIUM_TOP - SLAB], [STAIR_RUN, PODIUM_TOP + RAIL], [0, RAIL],
      ]);
      // The parapet's face toward the steps, and its rail.
      const wi = w - out * PT;
      const r = (sv: number, y: number, ww: number): V3 => {
        const [x, z] = P(sv, ww);
        return [x, y0 + y, z];
      };
      steps.face([r(half, 0, wi), r(-half, PODIUM_TOP, wi), r(-half, PODIUM_TOP + RAIL, wi), r(half, RAIL, wi)], [-n[0] * out, 0, -n[1] * out], [
        [0, 0], [STAIR_RUN, PODIUM_TOP], [STAIR_RUN, PODIUM_TOP + RAIL], [0, RAIL],
      ]);
      steps.face([r(half, RAIL, wi), r(half, RAIL, w), r(-half, PODIUM_TOP + RAIL, w), r(-half, PODIUM_TOP + RAIL, wi)], normalize([d[0] * up, 1, d[1] * up]), [
        [0, 0], [PT, 0], [PT, STAIR_RUN], [0, STAIR_RUN],
      ]);
    }
    {
      // The slab's underside.
      const r = (sv: number, y: number, ww: number): V3 => {
        const [x, z] = P(sv, ww);
        return [x, y0 + y, z];
      };
      mb.face([r(sFoot, 0, -hw - PT), r(sFoot, 0, hw + PT), r(-half, PODIUM_TOP - SLAB, hw + PT), r(-half, PODIUM_TOP - SLAB, -hw - PT)], normalize([-d[0] * up, -1, -d[1] * up]), [
        [0, 0], [STAIR_WIDTH, 0], [STAIR_WIDTH, STAIR_RUN], [0, STAIR_RUN],
      ]);
      for (const sv of [-half + 1.5, -half * 0.25]) {
        const yTop = PODIUM_TOP * ((half - sv) / STAIR_RUN) - SLAB;
        for (const ww of [-hw + 0.2, hw - 0.2]) {
          const [x, z] = P(sv, ww);
          mb.box(x, z, y0 - 0.3, y0 + yTop + 0.1, 0.7, 0.7, Math.atan2(d[1], d[0]));
        }
      }
    }
    stairs.push([P(half, -hw - 0.35), P(half, hw + 0.35), P(-half - 4, hw + 0.35), P(-half - 4, -hw - 0.35)]);
  }
  // Fold the flat parts (MeshBuilder) into the lathe-built ones by drawing them as their own meshes' geometry.
  return {
    panels: mergeInto(panels, mb),
    roof: roof.build(),
    trim: mergeInto(trim, steps),
    vents: vents.build(),
    shops: shops.build(),
    stairs: stairs.map((r) => (ringArea(r) < 0 ? r.slice().reverse() : r)),
  };
}

/** Appends a MeshBuilder's triangles to a SurfaceBuilder and builds it. */
function mergeInto(target: SurfaceBuilder, flat: MeshBuilder): BufferGeometry {
  const g = flat.build();
  const p = g.getAttribute('position');
  const n = g.getAttribute('normal');
  const uv = g.getAttribute('uv');
  for (let i = 0; i + 2 < p.count; i += 3) {
    const ids = [i, i + 1, i + 2].map((k) => target.vertex([p.getX(k), p.getY(k), p.getZ(k)], [n.getX(k), n.getY(k), n.getZ(k)], uv.getX(k), uv.getY(k)));
    target.tri(ids[0], ids[1], ids[2]);
  }
  g.dispose();
  return target.build();
}
