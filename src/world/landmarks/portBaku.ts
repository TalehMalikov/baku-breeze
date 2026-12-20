import { Group, Mesh } from 'three';
import type { LandmarkData } from '../../data/landmarkData';
import { cityLightUniforms } from '../../render/patches';
import { QUALITY } from '../../render/quality';
import type { Footprint } from '../buildings';
import type { Terrain } from '../terrain';
import { plantTrees } from '../trees';
import { MeshBuilder } from './meshBuilder';
import { buildPortBakuGallery } from './portBakuGallery';
import { buildPortBakuGround } from './portBakuGround';
import { buildPortBakuMall, MALL_ROOF_TREES } from './portBakuMall';
import { LedLines, ledLineMaterial, portBakuMaterial } from './portBakuMaterial';
import { buildPortBakuResidence } from './portBakuResidence';
import { createPortBakuTowers } from './portBakuTowers';
import { buildPortBakuWalk } from './portBakuWalk';

/**
 * Port Baku: the two towers, the mall with its canopy, the stepped Residence
 * behind it, the gallery of shops round the South Tower and the cafés of Port
 * Baku Walk (see the modules for each and portBakuSite.ts for the outlines).
 */

let leds: Mesh | null = null;

export function createPortBaku(data: LandmarkData, terrain: Terrain): { group: Group; footprints: Footprint[] } {
  const group = new Group();
  group.name = 'port-baku';
  const footprints: Footprint[] = [];
  const material = portBakuMaterial();
  const lines = new LedLines();

  // Everything but the towers' glass in one mesh (one material, one draw call).
  const b = new MeshBuilder();
  const towers = createPortBakuTowers(data, terrain, b, lines);
  group.add(towers.group);
  footprints.push(...towers.footprints);
  footprints.push(...buildPortBakuGallery(b, terrain));
  footprints.push(...buildPortBakuMall(b, terrain));
  footprints.push(...buildPortBakuResidence(b, terrain));
  footprints.push(...buildPortBakuWalk(b, terrain));
  // Fashion Avenue's and the park's trees, lamps, benches and fountains (phones keep the city's own).
  if (!QUALITY.low) footprints.push(...buildPortBakuGround(b, terrain, group));
  const mesh = new Mesh(b.build(), material);
  mesh.name = 'port-baku-buildings';
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  group.add(mesh);
  // The pines and olives on the mall's roof (phones leave them out).
  if (!QUALITY.low) plantTrees(MALL_ROOF_TREES);
  // Phones leave out the LED outlines (one more draw call after dark).
  if (!lines.empty && !QUALITY.low) {
    leds = new Mesh(lines.build(), ledLineMaterial());
    leds.name = 'port-baku-leds';
    leds.frustumCulled = false;
    leds.renderOrder = 5;
    leds.visible = false;
    group.add(leds);
  }
  return { group, footprints };
}

/** The LED lines only draw after dark. */
export function updatePortBaku(): void {
  if (leds) leds.visible = cityLightUniforms.cityLights.value > 0.01;
}
