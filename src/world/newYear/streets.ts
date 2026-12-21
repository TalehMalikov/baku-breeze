import { Group, Mesh } from 'three';
import { nearOnly } from '../landmarks/nearOnly';
import { tarqovuStations } from '../tarqovu/furniture';
import { rng } from '../treeCrowns';
import type { Terrain } from '../terrain';
import { LedBuilder, ledMaterial } from './leds';

/**
 * New Year on Tarqovu, whose winter chandeliers already hang over the street
 * (tarqovu/garlands.ts): every clipped thuja in the planters down the middle
 * wound with a string of warm fairy lights (computers only, like the street's
 * furniture). Fountain Square's tree stands in its fair (fair.ts).
 */

/** Where Tarqovu's music plays from: the middle of its first run and of its last. */
export const TARQOVU_MUSIC: readonly [number, number][] = [
  [216, -742],
  [640, -897],
];

const PLANTER_AT = 9; // meters past each lamp to its planter (tarqovu/furniture.ts)

/** A string of bulbs wound round one of Tarqovu's thujas (their shape: thuja() in boulevardProps.ts, scaled 0.75 on a 0.5 m planter). */
function windThuja(leds: LedBuilder, x: number, y: number, z: number, rand: () => number): void {
  const turns = 7;
  const h0 = 0.62;
  const h1 = 2.12;
  const steps = 150;
  const phase = rand() * Math.PI * 2;
  for (let i = 0; i < steps; i++) {
    const t = i / steps;
    const h = (t * (h1 - h0)) / 1.725 + (h0 - 0.5) / 1.725;
    const r = 0.75 * 0.4 * (1.15 - 0.7 * h) * 0.98 + 0.02;
    const a = phase + t * turns * Math.PI * 2;
    leds.add(x + Math.cos(a) * r, y + h0 + t * (h1 - h0), z + Math.sin(a) * r, 0, rand());
  }
}

export function createStreetDecorations(terrain: Terrain): Group | null {
  const group = new Group();
  group.name = 'new-year-streets';
  const rand = rng(77);

  // Tarqovu's thujas, wound with lights (computers only, like the street's furniture).
  tarqovuStations().forEach((run, r) => {
    const strings = new LedBuilder();
    for (const p of run) {
      const x = p.x + p.dx * PLANTER_AT;
      const z = p.z + p.dz * PLANTER_AT;
      windThuja(strings, x, terrain.heightAt(x, z) - 0.03, z, rand);
    }
    const g = strings.build();
    if (!g) return;
    const mesh = new Mesh(g, ledMaterial());
    mesh.name = `tarqovu-thuja-lights-${r}`;
    mesh.renderOrder = 2;
    group.add(nearOnly(mesh, 320, 0));
  });
  return group.children.length ? group : null;
}
