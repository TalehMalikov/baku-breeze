import { Group, type Object3D, type PerspectiveCamera, type WebGLRenderer } from 'three';
import { cityLightUniforms } from '../../render/patches';
import type { Terrain } from '../terrain';
import { AZNEFT, createAzneftTree } from './azneft';
import { ledUniforms } from './leds';
import { NEW_YEAR_ON, onSeason } from './season';
import { createFair } from './fair';
import { FAIR_TREE } from './fairLayout';
import { createStreetDecorations, TARQOVU_MUSIC } from './streets';

export { onSeason, setSeasonDate } from './season';

/** Where the New Year music plays from (world x, height above the ground there, z). */
export const MUSIC_SPOTS: readonly { x: number; z: number; y: number }[] = [
  { x: AZNEFT.x, z: AZNEFT.z, y: 4 },
  { x: FAIR_TREE.x, z: FAIR_TREE.z, y: 3 },
  ...TARQOVU_MUSIC.map(([x, z]) => ({ x, z, y: 4 })),
];

/**
 * Baku's New Year: the main tree at Azneft, the "Soyuq Əllər, İsti Ürək" fair
 * with its tree on Fountain Square, and the lights on Tarqovu. All of it is built at startup (and compiled with the
 * rest of the scene), and shown only in the season on the app's clock.
 */
export class NewYear {
  readonly group = new Group();
  /** Drawn only after dark: the net lights on Azneft's lawn, the bulbs' light on the fair's paving. */
  private readonly nightOnly: Object3D[] = [];

  constructor(terrain: Terrain) {
    this.group.name = 'new-year';
    if (!NEW_YEAR_ON) return;
    const azneft = createAzneftTree(terrain);
    this.group.add(azneft.group);
    if (azneft.carpet) this.nightOnly.push(azneft.carpet);
    const fair = createFair(terrain);
    if (fair) this.group.add(fair.group);
    if (fair?.nightOnly) this.nightOnly.push(fair.nightOnly);
    const streets = createStreetDecorations(terrain);
    if (streets) this.group.add(streets);
    this.group.visible = false;
    onSeason((on) => (this.group.visible = on));
  }

  /** Per frame: the bulbs' clock and their size limit; the net lights only after dark. */
  update(seconds: number, camera: PerspectiveCamera, renderer: WebGLRenderer): void {
    if (!this.group.visible) return;
    ledUniforms.ledTime.value = seconds % 3600;
    const h = renderer.domElement.height || 1;
    ledUniforms.ledPixel.value = (2 * Math.tan((camera.fov * Math.PI) / 360)) / (camera.zoom * h);
    const night = cityLightUniforms.cityLights.value > 0.01;
    for (const o of this.nightOnly) o.visible = night;
  }
}
