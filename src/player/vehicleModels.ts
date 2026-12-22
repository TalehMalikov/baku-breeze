import { Group } from 'three';
import type { VehicleModel } from './models/kit';

export type { VehicleModel } from './models/kit';
export { createCarModel } from './models/car';
export { createBikeModel } from './models/bike';

/** Nothing yet: the car's place in the scene until its file arrives (models/ferrari.ts). */
export function emptyModel(): VehicleModel {
  return { root: new Group(), body: new Group(), wheels: [], steering: [], hideInFirstPerson: [] };
}
