import { Group } from 'three';
import type { Footprint } from '../buildings';
import { drapeHole, setDrapeHole } from '../drape';
import { clearFurniture } from '../streetFurniture';
import type { Terrain } from '../terrain';
import { clearTrees } from '../trees';
import { createSahilFountains, levelPlaza } from './sahilFountain';
import { createSahilFurniture } from './sahilFurniture';
import { createSahilGround, cutCityGround } from './sahilGround';
import { inside, OUTLINE } from './sahilLayout';
import { plantSahilGarden } from './sahilPlanting';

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
  // The district's hole (its ground covers the strip along Xaqani Street) doesn't hold for ours.
  const hole = drapeHole();
  setDrapeHole(null);
  group.add(createSahilGround(terrain));
  const fountains = createSahilFountains(terrain, level);
  group.add(fountains.group);
  setDrapeHole(hole);
  cutCityGround();
  group.add(createSahilFurniture(terrain));
  group.add(plantSahilGarden(terrain));
  // Nor does its relief (his pavements' height over the road): people walk on our lawns and paving.
  const below = terrain.overlay;
  terrain.overlay = (x, z, h) => {
    const g = terrain.relief && x > 600 && x < 853 && z > -868 && z < -693 && inGarden(x, z) ? h - terrain.relief(x, z) : h;
    return below ? below(x, z, g) : g;
  };
  return { group, footprints: fountains.footprints };
}
