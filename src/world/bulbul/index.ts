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
import { buildSahilIncisi, SAHIL_ID, SAHIL_RINGS } from './sahilIncisi';

/**
 * Bülbül Avenue from Nizami Street down past Sahil metro to Zərifə Əliyeva
 * Street: the buildings along it, modeled front by front from photos
 * (bulbul/*.ts), in place of the generic OSM boxes and of DriveAtBaku's
 * buildings there. Desktop only: phones keep the plain outlines.
 */

/** OSM buildings drawn here instead (the city skips them on desktop). */
export const BULBUL_REPLACED: number[] = QUALITY.low ? [] : [SAHIL_ID];

export function createBulbul(terrain: Terrain): { group: Group; footprints: Footprint[] } {
  const group = new Group();
  group.name = 'bulbul';
  const footprints: Footprint[] = [];
  if (QUALITY.low) return { group, footprints };

  const { facade, iron } = bulbulMaterials();
  const b: Builders = { stone: new MeshBuilder(), iron: new MeshBuilder() };
  b.iron.floodlit = false;

  const rings: V2[][] = [...SAHIL_RINGS];
  buildSahilIncisi(b, terrain);

  // Nothing of the city's stands inside the walls, and DriveAtBaku's buildings there give way.
  const inside = (x: number, z: number) => rings.some((r) => insideRing(x, z, r));
  clearTrees(inside);
  clearFurniture(inside);
  hideDabBuildings(inside);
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
