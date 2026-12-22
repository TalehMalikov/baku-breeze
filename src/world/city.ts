import { Group } from 'three';
import { AREA_KINDS, type CityData } from '../data/cityData';
import type { LandmarkData } from '../data/landmarkData';
import { bboxToWorld } from '../data/geo';
import { promenadeGround, PromenadeSite } from './boulevard';
import { createBuildings } from './buildings';
import { CollisionWorld, footprintFromPolygon } from './collision';
import { dabBuildings } from './driveAtBaku';
import { createLand } from './land';
import { createLandmarks } from './landmarks';
import { AZNEFT_REPLACED } from './landmarks/azneftUnderpass';
import { CRYSTAL_REPLACED } from './landmarks/crystalHall';
import { GOVERNMENT_SQUARE_CLEARED } from './landmarks/governmentHouse';
import { ACADEMY_REPLACED } from './landmarks/academy';
import { FOUNTAIN_SQUARE_REPLACED } from './landmarks/nizamiMuseum';
import { HIGHLAND_REPLACED } from './landmarks/highlandSite';
import { MIRVARI_REPLACED } from './landmarks/mirvariCafe';
import { PORT_BAKU_REPLACED } from './landmarks/portBakuSite';
import { SCHOOL_REPLACED } from './landmarks/stNinaSchool';
import { BULBUL_REPLACED } from './bulbul';
import { createMosques } from './mosques';
import { createPiers } from './piers';
import type { DrapeBuilder } from './drape';
import { createRoads } from './roads';
import { createSurfaces } from './surfaces';
import { createTarqovu } from './tarqovu';
import { buildTarqovu } from './tarqovu/layout';
import { paveTarqovu } from './tarqovu/paving';
import type { Terrain } from './terrain';

/** Builds the city from processed OSM data on the terrain, with the hand-built landmarks if given. */
export function createCity(
  data: CityData,
  terrain: Terrain,
  landmarks: LandmarkData | null,
  /** Drawn over the roads, in their mesh: the junctions' markings. */
  decorateRoads: ((builder: DrapeBuilder) => void) | null = null,
): { group: Group; collision: CollisionWorld } {
  const group = new Group();
  group.name = 'city';
  const s = 1 / data.precision;
  // The Government House district is drawn from DriveAtBaku's map instead (see driveAtBaku.ts).
  const district = dabBuildings(data);
  // Bülbül Avenue's buildings (the block over Sahil metro among them, which his map paves over) are bulbul/*.ts's.
  const skip = new Set([...(landmarks?.replaces ?? []), ...(landmarks ? [...GOVERNMENT_SQUARE_CLEARED, ...HIGHLAND_REPLACED, ...FOUNTAIN_SQUARE_REPLACED, ...ACADEMY_REPLACED, ...SCHOOL_REPLACED, ...PORT_BAKU_REPLACED, ...BULBUL_REPLACED, ...MIRVARI_REPLACED, ...CRYSTAL_REPLACED, ...AZNEFT_REPLACED] : []), ...district]);
  performance.mark('load:c-start');
  const { group: buildings, footprints } = createBuildings(data, terrain, skip);
  performance.mark('load:c-buildings');
  // Their buildings stand on OSM's outlines (within a meter or two): those still block walking.
  for (const [id, , mh, , polygon] of data.buildings) if (district.has(id) && mh * s < 2) footprints.push(footprintFromPolygon(polygon, s));
  const built = landmarks ? createLandmarks(landmarks, terrain) : null;
  if (built) footprints.push(...built.footprints);
  performance.mark('load:c-landmarks');
  // The shore comes first: the Boulevard's promenade decides which footpaths it paves over.
  const land = createLand(terrain, data.land, s, bboxToWorld(data.context), new PromenadeSite(data, footprints, terrain));
  // Tarqovu (Nizami Street) is measured facade to facade, then paved over its footpath.
  performance.mark('load:c-land');
  buildTarqovu(data);
  const decorate = (builder: DrapeBuilder) => {
    decorateRoads?.(builder);
    paveTarqovu(builder);
  };
  const surfaces = createSurfaces(data, terrain);
  performance.mark('load:c-surfaces');
  const roads = createRoads(data, terrain, landmarks?.oldCity ?? null, promenadeGround, decorate);
  performance.mark('load:c-roads');
  group.add(...land, ...surfaces, roads, buildings, createMosques(data, terrain, skip, landmarks?.oldCity ?? null));
  performance.mark('load:c-mosques');
  const piers = createPiers(data, terrain);
  if (piers) group.add(piers);
  const tarqovu = createTarqovu(terrain);
  if (tarqovu) group.add(tarqovu);
  if (built) group.add(built.group);
  performance.mark('load:c-tarqovu');
  const sea = data.areas
    .filter(([kind]) => AREA_KINDS[kind] === 'sea')
    .map(([, polygon]) => footprintFromPolygon(polygon, s));
  return { group, collision: new CollisionWorld(footprints, sea) };
}
