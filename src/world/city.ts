import { Group } from 'three';
import { AREA_KINDS, type CityData } from '../data/cityData';
import { createBuildings } from './buildings';
import { CollisionWorld, footprintFromPolygon } from './collision';
import { createRoads } from './roads';
import { createSurfaces } from './surfaces';

/** Builds the gray-box city from processed OSM data. */
export function createCity(data: CityData): { group: Group; collision: CollisionWorld } {
  const group = new Group();
  group.name = 'city';
  const { group: buildings, footprints } = createBuildings(data);
  group.add(...createSurfaces(data), createRoads(data), buildings);
  const sea = data.areas
    .filter(([kind]) => AREA_KINDS[kind] === 'sea')
    .map(([, polygon]) => footprintFromPolygon(polygon, 1 / data.precision));
  return { group, collision: new CollisionWorld(footprints, sea) };
}
