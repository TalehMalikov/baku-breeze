import { Group, Mesh } from 'three';
import { QUALITY } from '../../render/quality';
import type { Footprint } from '../buildings';
import { footprintFromPolygon } from '../collision';
import { hideDabBuildings } from '../driveAtBaku';
import { MeshBuilder, type V2 } from '../landmarks/meshBuilder';
import { nearOnly } from '../landmarks/nearOnly';
import { clearFurniture } from '../streetFurniture';
import type { Terrain } from '../terrain';
import { clearTrees } from '../trees';
import { insideRing } from './building';
import type { Builders } from './kit';
import { bulbulMaterials } from './material';
import { BULBUL8, BULBUL10, BULBUL10_FRONTS, buildBulbul10 } from './bulbul10';
import { BULBUL11, BULBUL11_FRONTS, BULBUL11_ID, buildBulbul11 } from './bulbul11';
import { buildHotel, HOTEL, HOTEL_FRONTS, HOTEL_ID } from './hotel';
import { buildSahilIncisi, SAHIL_FRONTS, SAHIL_ID, SAHIL_RINGS } from './sahilIncisi';
import { buildSeamen, SEAMEN, SEAMEN_FRONTS, SEAMEN_ID } from './seamen';
import { furnishBulbul } from './street';
import { buildWhiteTower, WHITE_TOWER, WHITE_TOWER_FRONTS, WHITE_TOWER_ID } from './whiteTower';

/**
 * Bülbül Avenue from Nizami Street down past Sahil metro to Zərifə Əliyeva
 * Street: the buildings along it, modeled front by front from photos
 * (bulbul/*.ts), in place of the generic OSM boxes and of DriveAtBaku's
 * buildings there. Desktop only: phones keep the plain outlines.
 */

/** OSM buildings drawn here instead (the city skips them on desktop). */
export const BULBUL_REPLACED: number[] = QUALITY.low ? [] : [SAHIL_ID, WHITE_TOWER_ID, SEAMEN_ID, BULBUL11_ID, HOTEL_ID];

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
  const b: Builders = { stone: new MeshBuilder(), iron: new MeshBuilder() };
  b.iron.floodlit = false;

  const rings: V2[][] = [...SAHIL_RINGS, WHITE_TOWER, SEAMEN, BULBUL11, HOTEL, BULBUL10, BULBUL8];
  buildSahilIncisi(b, terrain);
  buildWhiteTower(b, terrain);
  buildSeamen(b, terrain);
  buildBulbul11(b, terrain);
  buildHotel(b, terrain);
  buildBulbul10(b, terrain);

  // Nothing of the city's stands inside the walls, and DriveAtBaku's buildings there give way
  // (theirs stand a meter or two out from OSM's outlines: up to 3.5 m out of the fronts).
  const inside = (x: number, z: number) => rings.some((r) => insideRing(x, z, r));
  clearTrees(inside);
  clearFurniture(inside);
  const fronts = [...SAHIL_FRONTS, ...WHITE_TOWER_FRONTS, ...SEAMEN_FRONTS, ...BULBUL11_FRONTS, ...HOTEL_FRONTS, ...BULBUL10_FRONTS];
  hideDabBuildings((x, z) => inside(x, z) || fronts.some((f) => nearRun(x, z, f, 3.5)));
  furnishBulbul(b, terrain, fronts, inside);
  for (const r of rings) footprints.push(footprintFromPolygon([r.flat()], 1));

  const stone = new Mesh(b.stone.build(), facade);
  stone.name = 'bulbul-buildings';
  stone.castShadow = stone.receiveShadow = true;
  const rails = new Mesh(b.iron.build(), iron);
  rails.name = 'bulbul-iron';
  rails.receiveShadow = true;
  group.add(stone, nearOnly(rails, 500, 0));
  return { group, footprints };
}
