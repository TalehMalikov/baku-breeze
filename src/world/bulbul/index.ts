import { Group, Mesh, type Object3D } from 'three';
import { QUALITY } from '../../render/quality';
import type { Footprint } from '../buildings';
import { footprintFromPolygon } from '../collision';
import { hideDabBuildings } from '../driveAtBaku';
import { MeshBuilder, type V2 } from '../landmarks/meshBuilder';
import { nearOnly } from '../landmarks/nearOnly';
import type { Terrain } from '../terrain';
import { clearFurniture } from '../streetFurniture';
import { clearTrees } from '../trees';
import { insideRing } from './building';
import type { Builders } from './kit';
import { bulbulMaterials } from './material';
import { BULBUL8, BULBUL8_FRONTS, BULBUL10, BULBUL10_FRONTS, buildBulbul8, buildBulbul10 } from './bulbul10';
import { BULBUL11, BULBUL11_FRONTS, BULBUL11_ID, buildBulbul11 } from './bulbul11';
import { buildHotel, HOTEL, HOTEL_FRONTS, HOTEL_ID } from './hotel';
import { buildSahilIncisi, SAHIL_FRONTS, SAHIL_ID, SAHIL_RINGS } from './sahilIncisi';
import { buildSeamen, SEAMEN, SEAMEN_FRONTS, SEAMEN_ID } from './seamen';
import { furnishBulbul } from './street';
import { buildWhiteTower, WHITE_TOWER, WHITE_TOWER_FRONTS, WHITE_TOWER_ID } from './whiteTower';

/**
 * Bülbül Avenue from Nizami Street down past Sahil metro to Zərifə Əliyeva
 * Street: its pavements (street.ts), and the buildings along it that
 * DriveAtBaku's map lacks or has wrong, modeled front by front from photos
 * (bulbul/*.ts). Where his textured building is the right one in the right
 * shape, it stays (see KEEP_DAB). Desktop only: phones keep the plain outlines.
 */

interface Entry {
  /** OSM building drawn here instead, if any. */
  id?: number;
  rings: V2[][];
  fronts: V2[][];
  build: (b: Builders, terrain: Terrain) => void;
}

const ENTRIES: Record<string, Entry> = {
  // DriveAtBaku paves over the block over the metro.
  sahil: { id: SAHIL_ID, rings: SAHIL_RINGS, fronts: SAHIL_FRONTS, build: buildSahilIncisi },
  // His is cream; the photos show white stone with a dark glass corner and the red-ringed arch.
  whiteTower: { id: WHITE_TOWER_ID, rings: [WHITE_TOWER], fronts: WHITE_TOWER_FRONTS, build: buildWhiteTower },
  // His map leaves its plot empty.
  bulbul11: { id: BULBUL11_ID, rings: [BULBUL11], fronts: BULBUL11_FRONTS, build: buildBulbul11 },
  // His is a plain block; the photos show the attic gables and the zinc dome on the corner.
  bulbul10: { rings: [BULBUL10], fronts: BULBUL10_FRONTS, build: buildBulbul10 },
  seamen: { id: SEAMEN_ID, rings: [SEAMEN], fronts: SEAMEN_FRONTS, build: buildSeamen },
  bulbul8: { rings: [BULBUL8], fronts: BULBUL8_FRONTS, build: buildBulbul8 },
  hotel: { id: HOTEL_ID, rings: [HOTEL], fronts: HOTEL_FRONTS, build: buildHotel },
};

/**
 * Buildings left to DriveAtBaku's map, his textured models reading closer to
 * the photos from the street than ours: the House of Seamen and Bülbül 8 (the
 * right buildings in the right shape) and the hotel (no photo to model it from).
 */
const KEEP_DAB = new Set(['seamen', 'bulbul8']);

/** In development, `?bb=-sahil,seamen` turns ours off or on building by building, to compare. */
function wanted(): string[] {
  const keys = Object.keys(ENTRIES).filter((k) => !KEEP_DAB.has(k));
  const arg = import.meta.env.DEV && typeof location !== 'undefined' ? new URLSearchParams(location.search).get('bb') : null;
  if (!arg) return keys;
  const set = new Set(keys);
  for (const raw of arg.split(',')) {
    const t = raw.trim(); // a '+' in a query string arrives as a space
    if (t.startsWith('-')) set.delete(t.slice(1));
    else if (t.replace(/^\+/, '') in ENTRIES) set.add(t.replace(/^\+/, ''));
  }
  return [...set];
}
const OURS = QUALITY.low ? [] : wanted();

/** OSM buildings drawn here instead (the city skips them on desktop). */
export const BULBUL_REPLACED: number[] = OURS.map((k) => ENTRIES[k].id).filter((id): id is number => id !== undefined);

/** Whether (x, z) is within d of the run of points. */
function nearRun(x: number, z: number, run: V2[], d: number): boolean {
  for (let i = 0; i + 1 < run.length; i++) {
    const [ax, az] = run[i];
    const [bx, bz] = run[i + 1];
    const dx = bx - ax;
    const dz = bz - az;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz)));
    if (Math.hypot(x - ax - dx * t, z - az - dz * t) < d) return true;
  }
  return false;
}

export function createBulbul(terrain: Terrain): { group: Group; footprints: Footprint[] } {
  const group = new Group();
  group.name = 'bulbul';
  const footprints: Footprint[] = [];
  if (QUALITY.low) return { group, footprints };

  const { facade, iron } = bulbulMaterials();
  const b: Builders = { stone: new MeshBuilder(), iron: new MeshBuilder(), detail: new MeshBuilder() };
  b.iron.floodlit = false;

  // Each building's small relief in a mesh of its own, left out from afar.
  const details: Object3D[] = [];
  const ours = OURS.map((k) => ENTRIES[k]);
  for (const k of OURS) {
    b.detail = new MeshBuilder();
    ENTRIES[k].build(b, terrain);
    const g = b.detail.build();
    if (!g.getAttribute('position')?.count) continue;
    const m = new Mesh(g, facade);
    m.name = `bulbul-detail-${k}`;
    // Too small for the sun's shadow map to draw their shadows well: they only take shadow.
    m.receiveShadow = true;
    details.push(nearOnly(m, 140, 0));
  }
  const rings = ours.flatMap((e) => e.rings);
  const fronts = ours.flatMap((e) => e.fronts);

  // Nothing of the city's stands inside our walls, and DriveAtBaku's buildings there give way
  // (theirs stand a meter or two out from OSM's outlines: up to 3.5 m out of the fronts).
  const inside = (x: number, z: number) => rings.some((r) => insideRing(x, z, r));
  clearTrees(inside);
  clearFurniture(inside);
  // (Everything the test can pass lies within 3.5 m of our rings and fronts: his faces elsewhere aren't tested.)
  const box = { x0: Infinity, z0: Infinity, x1: -Infinity, z1: -Infinity };
  for (const [x, z] of [...rings.flat(), ...fronts.flat()]) {
    box.x0 = Math.min(box.x0, x - 3.6);
    box.z0 = Math.min(box.z0, z - 3.6);
    box.x1 = Math.max(box.x1, x + 3.6);
    box.z1 = Math.max(box.z1, z + 3.6);
  }
  hideDabBuildings((x, z) => inside(x, z) || fronts.some((f) => nearRun(x, z, f, 3.5)), box);
  // The street trees keep clear of every front along the avenue, ours or his.
  const allRings = Object.values(ENTRIES).flatMap((e) => e.rings);
  furnishBulbul(b, terrain, Object.values(ENTRIES).flatMap((e) => e.fronts), (x, z) => allRings.some((r) => insideRing(x, z, r)));
  for (const r of rings) footprints.push(footprintFromPolygon([r.flat()], 1));

  const stone = new Mesh(b.stone.build(), facade);
  stone.name = 'bulbul-buildings';
  stone.castShadow = stone.receiveShadow = true;
  const rails = new Mesh(b.iron.build(), iron);
  rails.name = 'bulbul-iron';
  rails.receiveShadow = true;
  // In development, `?bbd=0` leaves the relief out (to measure what it costs).
  const noDetail = import.meta.env.DEV && typeof location !== 'undefined' && new URLSearchParams(location.search).get('bbd') === '0';
  group.add(stone, nearOnly(rails, 500, 0), ...(noDetail ? [] : details));
  return { group, footprints };
}
