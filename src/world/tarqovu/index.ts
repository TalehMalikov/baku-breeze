import { Group } from 'three';
import type { Terrain } from '../terrain';
import { createTarqovuFurniture } from './furniture';
import { createTarqovuGarlands } from './garlands';
import { lightShopfronts } from './night';

/**
 * Tarqovu (Nizami Street) beyond its paving: the furniture down its middle,
 * the winter chandeliers over it and its shop windows' light on the setts.
 * Built after buildTarqovu has measured the street, and before the street
 * lamps' light is baked (its lanterns and shop windows join the lamp map).
 */
export function createTarqovu(terrain: Terrain): Group | null {
  lightShopfronts();
  const group = new Group();
  group.name = 'tarqovu';
  const furniture = createTarqovuFurniture(terrain);
  if (furniture) group.add(furniture);
  const garlands = createTarqovuGarlands(terrain);
  if (garlands) group.add(garlands);
  return group.children.length ? group : null;
}
