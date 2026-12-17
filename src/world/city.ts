import { Group } from 'three';
import { AREA_KINDS, type CityData } from '../data/cityData';
import type { LandmarkData } from '../data/landmarkData';
import { bboxToWorld } from '../data/geo';
import { createBuildings } from './buildings';
import { CollisionWorld, footprintFromPolygon } from './collision';
import { createLand } from './land';
import { createLandmarks } from './landmarks';
import { createMosques } from './mosques';
import { createPiers } from './piers';
import { createRoads } from './roads';
import { createSurfaces } from './surfaces';
import type { Terrain } from './terrain';

/** Builds the city from processed OSM data on the terrain, with the hand-built landmarks if given. */
export function createCity(
  data: CityData,
  terrain: Terrain,
  landmarks: LandmarkData | null,
): { group: Group; collision: CollisionWorld } {
  const group = new Group();
  group.name = 'city';
  const s = 1 / data.precision;
  const skip = new Set(landmarks?.replaces);
  const { group: buildings, footprints } = createBuildings(data, terrain, skip);
  group.add(
    ...createLand(terrain, data.land, s, bboxToWorld(data.context)),
    ...createSurfaces(data, terrain),
    createRoads(data, terrain, landmarks?.oldCity ?? null),
    buildings,
    createMosques(data, terrain, skip, landmarks?.oldCity ?? null),
  );
  const piers = createPiers(data, terrain);
  if (piers) group.add(piers);
  if (landmarks) {
    const built = createLandmarks(landmarks, terrain);
    group.add(built.group);
    footprints.push(...built.footprints);
  }
  const sea = data.areas
    .filter(([kind]) => AREA_KINDS[kind] === 'sea')
    .map(([, polygon]) => footprintFromPolygon(polygon, s));
  return { group, collision: new CollisionWorld(footprints, sea) };
}
