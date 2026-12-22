import { Group, MeshStandardMaterial } from 'three';
import type { LandmarkData } from '../../data/landmarkData';
import { createBulbul } from '../bulbul';
import type { Footprint } from '../buildings';
import type { Terrain } from '../terrain';
import { createAcademy } from './academy';
import { createAzneftUnderpass } from './azneftUnderpass';
import { createBakuEye, updateBakuEye } from './bakuEye';
import { createCityWalls } from './cityWalls';
import { siteUniforms } from './crescentSite';
import { createCrystalHall, crystalUniforms } from './crystalHall';
import { createDenizMall } from './denizMall';
import { updateFlag } from './flag';
import { createFlagSquare } from './flagSquare';
import { createFlameTowers, ledUniforms } from './flameTowers';
import { createFountainSquare } from './fountainSquare';
import { createGovernmentHouse } from './governmentHouse';
import { createHighlandPark, flameUniforms } from './highlandPark';
import { updateFunicular } from './funicular';
import { createHighlandSite, standOn } from './highlandSite';
import { createMaidenTower } from './maidenTower';
import { createMarriott } from './marriott';
import { createMetroPyramid } from './metroPyramid';
import { createMirvariCafe } from './mirvariCafe';
import { createPortBaku, updatePortBaku } from './portBaku';
import { createSahilGarden } from './sahilGarden';
import { createSahilMetro } from './sahilMetro';
import { createShirvanshahsPalace } from './shirvanshahs';
import { createStNinaSchool } from './stNinaSchool';
import { createTvTower, updateTvTower } from './tvTower';
import { createSkyline } from './skyline';
import { stoneMaterial } from './stone';
import { createVictoryPark } from './victoryPark';
import { waterUniforms } from './waterFx';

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

  const maiden = createMaidenTower(data.maidenTower, terrain, dark);
  group.add(maiden.group);
  footprints.push(...maiden.footprints);

  const limestone = stoneMaterial('limestone');
  const walls = createCityWalls(data.oldCityWall, terrain, limestone, dark);
  group.add(walls.group);
  footprints.push(...walls.footprints);

  const palace = createShirvanshahsPalace(data.palace, terrain, limestone, dark);
  group.add(palace.group);
  footprints.push(...palace.footprints);

  const flame = createFlameTowers(data.flameTowers, data.flamePodium, terrain);
  group.add(flame.group);
  footprints.push(...flame.footprints);

  const skyline = createSkyline(data, terrain);
  group.add(skyline.group);
  footprints.push(...skyline.footprints);

  for (const built of [
    createFlagSquare(data.flagSquare, terrain),
    createCrystalHall(data.crystalHall, terrain),
    createHighlandPark(data, terrain),
    createGovernmentHouse(data.governmentHouse, terrain),
    createMarriott(data.marriott, terrain),
    createMetroPyramid(terrain, limestone),
    createFountainSquare(terrain),
    createSahilMetro(terrain),
    createBulbul(terrain),
    createSahilGarden(terrain),
    createAcademy(terrain),
    createStNinaSchool(terrain),
    createAzneftUnderpass(terrain),
    createPortBaku(data, terrain),
    createTvTower(terrain),
    ...(data.denizMall ? [createDenizMall(data.denizMall, terrain)] : []),
    createMirvariCafe(terrain),
    createBakuEye(terrain),
    ...(data.victoryPark ? [createVictoryPark(data.victoryPark, terrain)] : []),
  ]) {
    group.add(built.group);
    footprints.push(...built.footprints);
  }

  // Last, since its stairs and terraces become ground the others would otherwise stand on.
  const highland = createHighlandSite(terrain, limestone);
  group.add(highland.group);
  footprints.push(...highland.footprints);
  standOn(terrain, highland.surfaces);

  return { group, footprints };
}

/** Advances animated landmarks (LED shows, the flag, the Eternal Flame); `seconds` since the page loaded. */
export function updateLandmarks(seconds: number): void {
  ledUniforms.ledTime.value = seconds;
  crystalUniforms.crystalTime.value = seconds;
  updateFlag(seconds);
  flameUniforms.flameTime.value = seconds;
  updateFunicular(seconds);
  siteUniforms.siteTime.value = seconds;
  waterUniforms.waterTime.value = seconds;
  updatePortBaku();
  updateTvTower(seconds);
  updateBakuEye(seconds);
}
