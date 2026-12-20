import { Group, Mesh } from 'three';
import type { CrescentData } from '../../data/crescentData';
import type { Footprint } from '../buildings';
import { footprintFromRing } from '../collision';
import type { Terrain } from '../terrain';
import { mirrorSurroundings } from './crescentGlass';
import { indexForPhones } from './crescentKit';
import { createCrescentMall } from './crescentMall';
import { toV2, type V2 } from './meshBuilder';
import { chaikin, glassMaterial, orientedBox, sculptedTower } from './towerKit';

/**
 * The Crescent Mall (crescentMall.ts) and the tower of Crescent Place rising
 * from its west end, the inland half of the Crescent Development. The tower
 * is a rounded triangle of blue-gray glass whose crown is sliced at a slant,
 * rising toward the sea.
 */

export function createCrescentPlace(site: CrescentData, terrain: Terrain): { group: Group; footprints: Footprint[] } {
  const group = new Group();
  group.name = 'crescent-place';
  const footprints: Footprint[] = [];

  // --- The mall ---
  const mall = createCrescentMall(site, terrain, toV2(site.cityTower.ring));
  group.add(mall.group);
  footprints.push(...mall.footprints);

  // --- The City Tower ---
  const towerRing = toV2(site.cityTower.ring);
  const plan = chaikin(towerRing, 3);
  const tb = orientedBox(plan);
  const towerBase = terrain.minHeightUnder(site.cityTower.ring) - 0.3;
  // The crown slopes up toward the sea (south): find which way along the box's axes that is.
  const [cx, cz] = tb.center;
  const dirs: V2[] = [tb.axis, [-tb.axis[1], tb.axis[0]]];
  const halves = [tb.half[0], tb.half[1]];
  const k = Math.abs(dirs[0][1]) > Math.abs(dirs[1][1]) ? 0 : 1;
  const sea: V2 = dirs[k][1] > 0 ? dirs[k] : [-dirs[k][0], -dirs[k][1]];
  const slope = 16;
  const geometry = sculptedTower(plan, towerBase, site.cityTower.height - slope, {
    scale: (t) => 1 - 0.07 * t * t,
    top: (x, z) => slope * (0.5 + 0.5 * Math.max(-1, Math.min(1, ((x - cx) * sea[0] + (z - cz) * sea[1]) / halves[k]))),
    rows: 44,
    column: 1.5,
  });
  const towerMat = glassMaterial({ tint: 0x6688a3, floor: 3.9, occupancy: 0.28, warmth: 0.35, frame: [0.1, 0.13, 0.16], seamless: 0.45, band: 0.12, mullion: 0.03 });
  mirrorSurroundings(towerMat, 'city-tower', sea, 3.9);
  const tower = new Mesh(geometry, towerMat);
  tower.name = 'crescent-city-tower';
  tower.castShadow = true;
  tower.receiveShadow = true;
  group.add(tower);
  footprints.push(footprintFromRing(towerRing));
  indexForPhones(group);
  return { group, footprints };
}
