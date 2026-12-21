import { Group, Mesh } from 'three';
import type { LandmarkData } from '../../data/landmarkData';
import { QUALITY } from '../../render/quality';
import type { Footprint } from '../buildings';
import { footprintFromRing } from '../collision';
import type { Terrain } from '../terrain';
import { CrystalBuilder, HallPlan } from './crystalHallKit';
import { crystalHallMaterial, crystalUniforms } from './crystalHallMaterial';
import { buildShell, MODULES, PROFILE, WALL } from './crystalHallShell';
import { buildAnnex, buildEntrances, buildSign, createApron } from './crystalHallSite';
import { toV2, type V2 } from './meshBuilder';

export { crystalUniforms };
export { CRYSTAL_REPLACED } from './crystalHallSite';

/**
 * Baku Crystal Hall (gmp, 2012), the arena on the Bayil cape next to State
 * Flag Square: a box with a flat white roof wrapped in a crown of folded,
 * silvery membrane diamonds that stand on points at the plaza and rise to
 * peaks above the roof (crystalHallShell.ts), with an LED show across the
 * facets after dark (crystalHallMaterial.ts); glass doors in its arches, its
 * name in steel letters on the plaza, a paved apron and the low modern
 * buildings east of it (crystalHallSite.ts).
 *
 * The hall and its neighbors are one mesh with one material; the apron is a
 * draped ground layer (desktops only).
 */
export function createCrystalHall(hall: LandmarkData['crystalHall'], terrain: Terrain): { group: Group; footprints: Footprint[] } {
  const group = new Group();
  group.name = 'crystal-hall';
  const ring = toV2(hall.ring);
  const plan = new HallPlan(ring);
  const y0 = terrain.minHeightUnder(hall.ring);
  const scale = hall.height / 24;
  const low = QUALITY.low;

  const mb = new CrystalBuilder();
  const crown = buildShell(mb, plan, y0, scale, low);
  buildEntrances(mb, plan, crown, y0, low);
  if (!low) buildSign(mb, plan, terrain);
  const footprints = buildAnnex(mb, terrain, low);
  const material = crystalHallMaterial(plan.center, y0, PROFILE.peak.h * scale, MODULES, low);
  const mesh = new Mesh(mb.build(), material);
  mesh.name = 'Baku Crystal Hall';
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  // For DEV probes (freezing the show at a moment).
  mesh.userData.crystalUniforms = crystalUniforms;
  group.add(mesh);
  if (!low) group.add(createApron(plan, terrain));

  // Walls block walking; between the feet the arches let people up to the doors.
  const outline: V2[] = [];
  const step = plan.perimeter / MODULES;
  for (let i = 0; i < MODULES; i++) {
    outline.push(plan.at((i + 0.5) * step, PROFILE.foot.d - 0.6));
    outline.push(plan.at((i + 1) * step, WALL.d - 0.4));
  }
  footprints.push(footprintFromRing(outline));
  return { group, footprints };
}
