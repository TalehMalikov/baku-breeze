import { Group, MeshStandardMaterial } from 'three';
import type { LandmarkData } from '../../data/landmarkData';
import type { Footprint } from '../buildings';
import type { Terrain } from '../terrain';
import { createCityWalls } from './cityWalls';
import { createFlameTowers, ledUniforms } from './flameTowers';
import { createMaidenTower } from './maidenTower';
import { createShirvanshahsPalace } from './shirvanshahs';
import { stoneMaterial } from './stone';

/**
 * Hand-built landmarks, modeled in code from their OSM footprints and
 * published measurements (see CREDITS.md). They replace the generic boxes for
 * the buildings listed in `data.replaces`.
 */
export function createLandmarks(data: LandmarkData, terrain: Terrain): { group: Group; footprints: Footprint[] } {
  const group = new Group();
  group.name = 'landmarks';
  const footprints: Footprint[] = [];
  const dark = new MeshStandardMaterial({ color: 0x17120e, roughness: 1, metalness: 0 });

  const maiden = createMaidenTower(data.maidenTower, terrain, stoneMaterial('maiden'), dark);
  group.add(maiden.group);
  footprints.push(...maiden.footprints);

  const limestone = stoneMaterial('limestone');
  const walls = createCityWalls(data.oldCityWall, terrain, limestone, dark);
  group.add(walls.group);
  footprints.push(...walls.footprints);

  const palace = createShirvanshahsPalace(data.palace, terrain, limestone, dark);
  group.add(palace.group);
  footprints.push(...palace.footprints);

  const flame = createFlameTowers(data.flameTowers, terrain);
  group.add(flame.group);
  footprints.push(...flame.footprints);

  return { group, footprints };
}

/** Advances animated landmarks (the Flame Towers' LED show); `seconds` since the page loaded. */
export function updateLandmarks(seconds: number): void {
  ledUniforms.ledTime.value = seconds;
}
