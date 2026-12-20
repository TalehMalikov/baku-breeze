import { Group, Mesh, type BufferGeometry } from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { addLampLight } from '../../render/lampLight';
import { QUALITY } from '../../render/quality';
import type { Footprint } from '../buildings';
import { drapeHole, setDrapeHole } from '../drape';
import { clearFurniture, propMaterial } from '../streetFurniture';
import type { Terrain } from '../terrain';
import { clearTrees } from '../trees';
import { createSahilFountains, levelPlaza } from './sahilFountain';
import { sahilFurnitureParts } from './sahilFurniture';
import { nearOnly } from './nearOnly';
import { createSahilGround, cutCityGround } from './sahilGround';
import { inside, local, OUTLINE } from './sahilLayout';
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
  group.add(smallThings([...sahilFurnitureParts(terrain), ...plantSahilGarden(terrain)]));
  // Nor does its relief (his pavements' height over the road): people walk on our lawns and paving.
  const below = terrain.overlay;
  terrain.overlay = (x, z, h) => {
    const g = terrain.relief && x > 600 && x < 853 && z > -868 && z < -693 && inGarden(x, z) ? h - terrain.relief(x, z) : h;
    return below ? below(x, z, g) : g;
  };
  return { group, footprints: fountains.footprints };
}

/**
 * The garden's small things (lamps, benches, bins, camera poles, clipped
 * shrubs) in a few meshes, one for each quarter of the garden's length (half on phones): a
 * draw call each near the camera (and the quarters out of view not drawn),
 * lit by the lamps after dark.
 */
function smallThings(parts: BufferGeometry[]): Group {
  const group = new Group();
  group.name = 'sahil-small-things';
  const material = propMaterial();
  addLampLight(material, { perVertex: true });
  // Phones, drawing less of the garden at a time, take it in halves: two draw calls fewer.
  const n = QUALITY.low ? 2 : 4;
  const quarters: BufferGeometry[][] = Array.from({ length: n }, () => []);
  for (const g of parts) {
    g.computeBoundingSphere();
    const [a] = local(g.boundingSphere!.center.x, g.boundingSphere!.center.z);
    quarters[Math.min(Math.max(Math.floor(a / (240 / n)) + n / 2, 0), n - 1)].push(g);
  }
  quarters.forEach((list, k) => {
    const geometry = list.length ? mergeGeometries(list) : null;
    if (!geometry) return;
    const mesh = new Mesh(geometry, material);
    mesh.name = `sahil-furniture-${k}`;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(nearOnly(mesh, 420, 220));
  });
  return group;
}
