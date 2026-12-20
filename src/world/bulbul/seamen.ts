import type { V2 } from '../landmarks/meshBuilder';
import type { Terrain } from '../terrain';
import { buildPart, frontBase } from './building';
import type { FrontSpec } from './facade';
import { PROFILE, type Builders } from './kit';
import { FRAME, PAL } from './material';
import { storeys, win } from './styles';

/**
 * The House of Seamen, the Caspian Shipping Company's palace of culture, on
 * the corner of Bülbül Avenue and Xaqani Street (OSM way 3793153; photos:
 * Commons "Building of the House of Seamans", "Xəzər Dəniz Gəmiçiliyi QSC
 * mədəniyyət binası"): three tall storeys of brown-sand sawn limestone in
 * small courses, a rusticated ground floor with arched windows along Xaqani,
 * windows in plain surrounds under cornices on consoles, black iron balconies
 * over the doors, belts between the storeys, a deep cornice and a light iron
 * railing round the roof. Floodlit from the pavement at night.
 */

export const SEAMEN_ID = 3793153;

export const SEAMEN: V2[] = [
  [595.2, -718.4],
  [578.2, -712.8],
  [585.1, -691.0],
  [553.4, -675.9],
  [545.1, -700.3],
  [530.7, -740.4],
  [579.2, -757.7],
];
export const SEAMEN_FRONTS: V2[][] = [[SEAMEN[5], SEAMEN[6], SEAMEN[0]]];
const COURTYARD: V2[] = [
  [548.8, -731.8],
  [556.9, -708.6],
  [577.5, -715.7],
  [569.4, -738.9],
];

export function buildSeamen(b: Builders, terrain: Terrain): void {
  const T = PAL.seamen;
  const upper = storeys(2, 4.3, (k) => ({
    h: k === 0 ? 4.5 : 4.2,
    win: win(k === 0 ? 'hood' : 'key', T, 1.45, k === 0 ? 2.7 : 2.5, 0.9, { surround: 0.18, frame: FRAME.brown, depth: 0.3 }),
    belt: PROFILE.belt,
    balcony: (bay, bays) => (bay === 1 || bay === bays - 2 || bay === Math.floor(bays / 2) ? 'full' : null),
  }));
  const spec: FrontSpec = {
    pal: PAL.seamen,
    course: 0.34,
    // Arched windows along Xaqani, square ones and the doors on Bülbül.
    ground: {
      h: 4.8,
      kind: 'windows',
      rustic: true,
      win: win('key', T, 1.5, 2.2, 0.9, { arch: true, surround: 0, frame: FRAME.brown, depth: 0.35, sill: true }),
    },
    groundFor: (wall) =>
      wall === 1 ? { h: 4.8, kind: 'windows', rustic: true, win: win('none', T, 1.5, 2.6, 0.9, { surround: 0, frame: FRAME.brown, depth: 0.35 }) } : null,
    storeys: upper,
    bay: 3.7,
    pier: 1.6,
    cornice: PROFILE.bigCornice,
    parapet: 'iron',
    parapetH: 1.0,
    bayKind: (bay, bays, wall) => (wall === 1 && bay === Math.floor(bays / 2) ? 'door' : 'win'),
  };
  const base = frontBase(terrain, [SEAMEN[5], SEAMEN[6], SEAMEN[0]]);
  b.stone.ground = base;
  buildPart(b, {
    ring: SEAMEN,
    holes: [COURTYARD],
    base,
    fronts: [{ from: 5, to: 7, spec }],
    back: { pal: PAL.seamen, storey: 4.3, bay: 3.6 },
  });
}
