import type { V2 } from '../landmarks/meshBuilder';
import type { Terrain } from '../terrain';
import { buildPart, frontBase } from './building';
import type { FrontSpec } from './facade';
import { PROFILE, type Builders } from './kit';
import { FRAME, PAL, signIndex } from './material';
import { storeys, win } from './styles';

/**
 * The hotel on the corner of Bülbül Avenue and Zərifə Əliyeva Street (OSM way
 * 469204315, tagged InterContinental, eleven levels). No clearly licensed
 * photo of it was found: it's drawn in the manner of the new stone buildings
 * round it, beige limestone in courses over a rusticated base of shops and
 * the lobby, French balconies, belts every few storeys, arched windows under
 * the cornice and a slate mansard with dormers.
 */

export const HOTEL_ID = 469204315;

export const HOTEL: V2[] = [
  [669.8, -605.3],
  [704.5, -621.7],
  [705.6, -619.3],
  [717.0, -624.7],
  [719.6, -625.8],
  [733.8, -596.8],
  [684.0, -573.0],
];

export const HOTEL_FRONTS: V2[][] = [[HOTEL[5], HOTEL[6], HOTEL[0]]];

export function buildHotel(b: Builders, terrain: Terrain): void {
  const T = PAL.cream;
  const spec: FrontSpec = {
    pal: PAL.hotel,
    course: 0.5,
    ground: { h: 5.6, kind: 'shops', signs: [signIndex('InterContinental'), signIndex('RESTORAN'), signIndex('KAFE'), signIndex('HOTEL'), signIndex('TURİZM')], rustic: true, pilasters: true },
    storeys: storeys(10, 3.4, (k) => {
      if (k === 9) return { win: win('none', T, 1.4, 1.9, 0.5, { arch: true, frame: FRAME.graphite }), h: 3.3, belt: PROFILE.belt };
      return {
        h: k === 0 ? 3.9 : 3.4,
        win: win(k === 0 ? 'tri' : k % 3 === 1 ? 'hood' : 'key', T, 1.5, k === 0 ? 2.6 : 2.25, 0.4, { frame: FRAME.graphite }),
        alt: k === 0 ? win('seg', T, 1.5, 2.6, 0.4, { frame: FRAME.graphite }) : undefined,
        belt: k === 0 || k === 4 ? PROFILE.belt : undefined,
        balcony: (bay, bays) => (k === 0 && bay % 2 === 1 ? 'full' : k > 0 && k < 9 && bay % 2 === 0 && bay > 0 && bay < bays - 1 ? 'french' : null),
      };
    }),
    bay: 3.5,
    pier: 1.2,
    cornice: PROFILE.bigCornice,
    parapet: 'balustrade',
    parapetH: 0.8,
  };
  const base = frontBase(terrain, [HOTEL[5], HOTEL[6], HOTEL[0]]);
  b.stone.ground = base;
  buildPart(b, {
    ring: HOTEL,
    base,
    fronts: [{ from: 5, to: 7, spec }],
    back: { pal: PAL.hotel, storey: 3.4, bay: 3.5 },
    mansard: { h: 3.4, d: 1.6, bay: 3.5, pal: PAL.cream },
  });
}
