import type { V2 } from '../landmarks/meshBuilder';
import type { Terrain } from '../terrain';
import { buildPart, frontBase } from './building';
import type { BalconyKind, FrontSpec } from './facade';
import { PROFILE, type Builders } from './kit';
import { PAL, signIndex } from './material';
import { storeys, win } from './styles';

/**
 * The Sahil İncisi, the block over Sahil metro on the corner of Bülbül Avenue
 * and Üzeyir Hacıbəyli Street (OSM relation 3793136; photos: Commons "Sahil
 * bağından Üzeyir Hacıbəyov və Bülbül küçələrinin kəsişməsi", 2018, and the
 * Bülbül Avenue crowd photos of 2020). Warm cream limestone in courses; a
 * corner pavilion of eleven storeys over a tall ground floor of shops, with
 * curved balconies stacked up its cut corner, slots of dark glass running up
 * where it meets its wings, windows in stone surrounds under alternating
 * pediments, belts every few storeys, arched windows under the big cornice;
 * the wings along both streets two and three storeys lower under a slate
 * mansard with arched dormers; old houses of three tall storeys at the west
 * end. The crown on the pavilion's roof (gable, cupolas, the red letters) and
 * the metro portals are sahilMetro.ts's.
 */

export const SAHIL_ID = 3793136;

const PAVILION: V2[] = [
  [584.4, -652.9],
  [612.3, -665.1],
  [617.8, -663.2],
  [631.5, -631.4],
  [617.9, -625.5],
  [608.9, -646.4],
  [591.4, -638.6],
];
const BULBUL_WING: V2[] = [
  [631.5, -631.4],
  [640.5, -610.7],
  [626.8, -604.8],
  [617.9, -625.5],
];
const UH_WING: V2[] = [
  [528.3, -627.9],
  [584.4, -652.9],
  [591.4, -638.6],
  [579.1, -633.4],
  [582.8, -625.0],
  [538.2, -605.5],
];
const OLD_HOUSES: V2[] = [
  [489.5, -610.7],
  [528.3, -627.9],
  [538.2, -605.5],
  [550.2, -574.7],
  [501.7, -555.9],
  [487.3, -606.5],
];
const LIGHT_WELL: V2[] = [
  [514.0, -589.8],
  [510.0, -588.2],
  [511.9, -583.7],
  [510.6, -583.2],
  [512.5, -578.5],
  [533.4, -587.1],
  [526.5, -603.8],
  [520.9, -601.5],
  [522.3, -598.0],
  [512.3, -593.9],
];

/** Every outline of the block, for clearing trees and hiding other drawings inside it. */
export const SAHIL_RINGS: V2[][] = [PAVILION, BULBUL_WING, UH_WING, OLD_HOUSES];
/** Its street fronts. */
export const SAHIL_FRONTS: V2[][] = [PAVILION.slice(0, 4), BULBUL_WING.slice(0, 2), UH_WING.slice(0, 2), OLD_HOUSES.slice(0, 2)];

const T = PAL.cream;
const COURSE = 0.45;
const BACK = { pal: PAL.sand, storey: 3.3, bay: 3.3 };

/** The window heads storey by storey up the new building: pediments, hoods and keystones. */
const heads = ['hood', 'tri', 'seg', 'key', 'tri', 'seg', 'key', 'tri', 'seg', 'key'] as const;
const altHeads = ['hood', 'seg', 'tri', 'key', 'seg', 'tri', 'key', 'seg', 'tri', 'key'] as const;

function newStoreys(count: number, balcony: (k: number) => ((bay: number, bays: number, wall: number) => BalconyKind) | undefined): FrontSpec['storeys'] {
  return storeys(count, 3.3, (k) => {
    if (k === count - 1) {
      // Under the cornice: arched windows.
      return { win: win('none', T, 1.3, 1.75, 0.55, { arch: true, surround: 0.14 }), h: 3.2, belt: PROFILE.belt };
    }
    const tall = k === 0;
    return {
      h: tall ? 3.5 : 3.3,
      win: win(heads[k % heads.length], T, 1.45, tall ? 2.3 : 2.1, tall ? 0.75 : 0.8),
      alt: win(altHeads[k % altHeads.length], T, 1.45, tall ? 2.3 : 2.1, tall ? 0.75 : 0.8),
      belt: k === 0 || k === 3 || k === 6 ? PROFILE.belt : undefined,
      balcony: balcony(k),
    };
  });
}

const SHOPS = ['APTEK', 'KAFE', 'BANK', 'ZƏRGƏR', 'OPTİKA', 'MOBİL', 'ƏTİR EVİ', 'SAAT'].map(signIndex);

export function buildSahilIncisi(b: Builders, terrain: Terrain): void {
  // The pavilion stands on its lowest ground, as the crown on its roof (sahilMetro.ts) expects: 43 m up to the parapet's top.
  const flat = PAVILION.flatMap((p) => p);
  const pavBase = terrain.minHeightUnder(flat) - 0.1;
  const pavilion: FrontSpec = {
    pal: PAL.sahil,
    course: COURSE,
    ground: { h: 5.2, kind: 'shops', signs: SHOPS, rustic: true },
    // Eleven storeys: 3.5 + 9 x 3.3 + 3.2 = 36.4 over the ground floor, the cornice's foot at 41.6.
    storeys: newStoreys(11, (k) => (bay, bays, wall) => {
      if (wall === 1) return k < 10 ? 'round' : null;
      if ((bay === 1 || bay === bays - 2) && k % 3 === 1) return 'full';
      return null;
    }),
    bay: 3.3,
    pier: 0.9,
    cornice: PROFILE.bigCornice,
    parapet: 'solid',
    parapetH: 0.58,
    bayKind: (bay, bays, wall) => ((wall === 0 && bay === 0) || (wall === 2 && bay === bays - 1) ? 'strip' : 'win'),
  };
  b.stone.ground = pavBase;
  buildPart(b, { ring: PAVILION, base: pavBase, fronts: [{ from: 0, to: 3, spec: pavilion }], back: BACK });

  // The wing down Bülbül Avenue: shops between pilasters, bay windows and curved balconies, nine storeys.
  const bwBase = frontBase(terrain, BULBUL_WING.slice(0, 2));
  const bulbulWing: FrontSpec = {
    pal: PAL.sahil,
    course: COURSE,
    ground: { h: 5.2, kind: 'shops', signs: [signIndex('GEYİM'), signIndex('KOSMETİKA'), signIndex('QƏNNADI'), signIndex('AYAQQABI')], pilasters: true },
    storeys: newStoreys(9, (k) => (bay, bays) => (bay > 1 && bay < bays - 2 && k % 2 === 1 && k < 8 ? 'round' : null)),
    bay: 3.4,
    pier: 0.9,
    cornice: PROFILE.bigCornice,
    parapet: 'solid',
    parapetH: 0.5,
    bayKind: (bay, bays) => (bay === 1 || bay === bays - 2 ? 'bay' : 'win'),
  };
  b.stone.ground = bwBase;
  buildPart(b, { ring: BULBUL_WING, base: bwBase, fronts: [{ from: 0, to: 1, spec: bulbulWing }], back: BACK, mansard: { h: 3.0, d: 1.5, bay: 3.4, pal: PAL.sahil } });

  // The wing along Üzeyir Hacıbəyli Street: eight storeys, two slots of glass.
  const uhBase = frontBase(terrain, UH_WING.slice(0, 2));
  const uhWing: FrontSpec = {
    pal: PAL.sahil,
    course: COURSE,
    ground: { h: 5.2, kind: 'shops', signs: [signIndex('MARKET'), signIndex('TELEFON'), signIndex('KİTAB'), signIndex('ÇİÇƏK'), signIndex('DƏRMAN'), signIndex('FOTO')], rustic: true },
    storeys: newStoreys(8, (k) => (bay, bays) => {
      if ((bay === 2 || bay === bays - 3) && k % 2 === 1 && k < 7) return 'full';
      if (bay === Math.floor(bays / 2) && k < 7) return 'round';
      return null;
    }),
    bay: 3.4,
    pier: 0.9,
    cornice: PROFILE.bigCornice,
    parapet: 'solid',
    parapetH: 0.5,
    bayKind: (bay, bays) => (bay === 5 || bay === bays - 6 ? 'strip' : 'win'),
  };
  b.stone.ground = uhBase;
  buildPart(b, { ring: UH_WING, base: uhBase, fronts: [{ from: 0, to: 1, spec: uhWing }], back: BACK, mansard: { h: 3.0, d: 1.5, bay: 3.4, pal: PAL.sahil } });

  // The old houses at the west end: three tall storeys of sawn stone over arched shops.
  const oldBase = frontBase(terrain, OLD_HOUSES.slice(0, 2));
  const old: FrontSpec = {
    pal: PAL.sand,
    course: 0.36,
    ground: { h: 4.6, kind: 'arches', signs: [signIndex('XALÇA'), signIndex('ÇAY EVİ'), signIndex('PARFÜM')], rustic: true },
    storeys: storeys(3, 4.0, (k) => ({
      win: win(k === 0 ? 'tri' : k === 1 ? 'hood' : 'key', PAL.trimWhite, 1.35, k === 2 ? 2.2 : 2.5, 0.75),
      alt: k === 0 ? win('seg', PAL.trimWhite, 1.35, 2.5, 0.75) : undefined,
      belt: k < 2 ? PROFILE.belt : undefined,
      balcony: (bay, bays) => (k < 2 && (bay === 1 || bay === bays - 2 || bay === Math.floor(bays / 2)) ? 'full' : k === 0 ? 'french' : null),
    })),
    bay: 3.6,
    pier: 1.0,
    cornice: PROFILE.cornice,
    parapet: 'balustrade',
    parapetH: 0.8,
  };
  b.stone.ground = oldBase;
  buildPart(b, { ring: OLD_HOUSES, holes: [LIGHT_WELL], base: oldBase, fronts: [{ from: 0, to: 1, spec: old }], back: { pal: PAL.sand, storey: 4.0, bay: 3.4 } });
}
