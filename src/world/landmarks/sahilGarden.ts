import { Group } from 'three';
import type { Footprint } from '../buildings';
import { clearFurniture } from '../streetFurniture';
import type { Terrain } from '../terrain';
import { clearTrees } from '../trees';
import { createSahilFountains, levelPlaza } from './sahilFountain';
import { createSahilGround, cutCityGround } from './sahilGround';
import { inside, OUTLINE } from './sahilLayout';

/**
 * Sahil garden (Sahil bağı, the old 26 Commissars garden) between Bülbül
 * Avenue, Üzeyir Hacıbəyli, Rəşid Behbudov and Xaqani streets, drawn whole:
 * its floor of lawns, granite paths and the fountain plaza (sahilGround), the
 * fountains (sahilFountain), its lamps and benches (sahilFurniture) and its
 * trees (sahilPlanting), in place of the city's generic park there.
 */
export function createSahilGarden(terrain: Terrain): { group: Group; footprints: Footprint[] } {
  const group = new Group();
  group.name = 'sahil-garden';
  const inGarden = (x: number, z: number) => inside(x, z, OUTLINE);
  clearTrees(inGarden);
  clearFurniture(inGarden);
  const level = levelPlaza(terrain);
  group.add(createSahilGround(terrain));
  const fountains = createSahilFountains(terrain, level);
  group.add(fountains.group);
  cutCityGround();
  return { group, footprints: fountains.footprints };
}
