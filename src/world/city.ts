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
import { GOVERNMENT_SQUARE_CLEARED } from './landmarks/governmentHouse';
import { ACADEMY_REPLACED } from './landmarks/academy';
import { FOUNTAIN_SQUARE_REPLACED } from './landmarks/nizamiMuseum';
import { HIGHLAND_REPLACED } from './landmarks/highlandSite';
import { PORT_BAKU_REPLACED } from './landmarks/portBakuSite';
import { SAHIL_BUILDING, sahilParts } from './landmarks/sahilMetro';
import { SCHOOL_REPLACED } from './landmarks/stNinaSchool';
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
  // Except the block over Sahil metro, which its map paves over: drawn here, in parts (see sahilMetro.ts).
  const sahil = landmarks ? sahilParts(data) : [];
  if (sahil.length) district.delete(SAHIL_BUILDING);
  const skip = new Set([...(landmarks?.replaces ?? []), ...(landmarks ? [...GOVERNMENT_SQUARE_CLEARED, ...HIGHLAND_REPLACED, ...FOUNTAIN_SQUARE_REPLACED, ...ACADEMY_REPLACED, ...SCHOOL_REPLACED, ...PORT_BAKU_REPLACED] : []), ...district]);
  const drawn = sahil.length ? { ...data, buildings: [...data.buildings.filter((b) => b[0] !== SAHIL_BUILDING), ...sahil] } : data;
  const { group: buildings, footprints } = createBuildings(drawn, terrain, skip);
  // Their buildings stand on OSM's outlines (within a meter or two): those still block walking.
  for (const [id, , mh, , polygon] of data.buildings) if (district.has(id) && mh * s < 2) footprints.push(footprintFromPolygon(polygon, s));
  const built = landmarks ? createLandmarks(landmarks, terrain) : null;
  if (built) footprints.push(...built.footprints);
  // The shore comes first: the Boulevard's promenade decides which footpaths it paves over.
  const land = createLand(terrain, data.land, s, bboxToWorld(data.context), new PromenadeSite(data, footprints, terrain));
  // Tarqovu (Nizami Street) is measured facade to facade, then paved over its footpath.
  buildTarqovu(data);
  const decorate = (builder: DrapeBuilder) => {
    decorateRoads?.(builder);
    paveTarqovu(builder);
  };
  group.add(
    ...land,
    ...createSurfaces(data, terrain),
    createRoads(data, terrain, landmarks?.oldCity ?? null, promenadeGround, decorate),
    buildings,
    createMosques(data, terrain, skip, landmarks?.oldCity ?? null),
  );
  const piers = createPiers(data, terrain);
  if (piers) group.add(piers);
  const tarqovu = createTarqovu(terrain);
  if (tarqovu) group.add(tarqovu);
  if (built) group.add(built.group);
  const sea = data.areas
    .filter(([kind]) => AREA_KINDS[kind] === 'sea')
    .map(([, polygon]) => footprintFromPolygon(polygon, s));
  return { group, collision: new CollisionWorld(footprints, sea) };
}
