import { Group, Mesh } from 'three';
import type { LandmarkData } from '../../data/landmarkData';
import { cityLightUniforms } from '../../render/patches';
import type { Footprint } from '../buildings';
import type { Terrain } from '../terrain';
import { MeshBuilder } from './meshBuilder';
import { buildPortBakuGallery } from './portBakuGallery';
import { buildPortBakuMall } from './portBakuMall';
import { LedLines, ledLineMaterial, portBakuMaterial } from './portBakuMaterial';
import { buildPortBakuResidence } from './portBakuResidence';
import { createPortBakuTowers } from './portBakuTowers';

/**
 * Port Baku: the two towers, the mall with its canopy, the stepped Residence
 * behind it and the gallery of shops round the South Tower (see the modules
 * for each and portBakuSite.ts for the outlines).
 */

let leds: Mesh | null = null;

export function createPortBaku(data: LandmarkData, terrain: Terrain): { group: Group; footprints: Footprint[] } {
  const group = new Group();
  group.name = 'port-baku';
  const footprints: Footprint[] = [];
  const material = portBakuMaterial();
  const lines = new LedLines();

  const east = new MeshBuilder();
  const towers = createPortBakuTowers(data, terrain, east, lines);
  group.add(towers.group);
  footprints.push(...towers.footprints);
  footprints.push(...buildPortBakuGallery(east, terrain));

  const mall = new MeshBuilder();
  footprints.push(...buildPortBakuMall(mall, terrain));
  const residence = new MeshBuilder();
  footprints.push(...buildPortBakuResidence(residence, terrain));

  for (const [b, name] of [[east, 'port-baku-gallery'], [mall, 'port-baku-mall'], [residence, 'port-baku-residence']] as const) {
    const mesh = new Mesh(b.build(), material);
    mesh.name = name;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
  }
  if (!lines.empty) {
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
