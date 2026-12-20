import type { V2 } from '../landmarks/meshBuilder';
import type { Terrain } from '../terrain';
import { buildPart, frontBase } from './building';
import type { FrontSpec } from './facade';
import { PROFILE, type Builders } from './kit';
import { FRAME, PAL, signIndex } from './material';
import { storeys, win } from './styles';

/**
 * Bülbül Avenue 11, on the corner of Zərifə Əliyeva Street (OSM way
 * 249200550; photo: Commons "Yaşayış binası, Bülbül prospekti, 11"): four
 * storeys over a tall ground floor of shops under red signs, butter-yellow
 * render with white ornament, window surrounds under small pediments and
 * hoods, single iron balconies all along and wide ones stacked on the corner,
 * a deep cornice. DriveAtBaku's map leaves its outline empty.
 */

export const BULBUL11_ID = 249200550;

export const BULBUL11: V2[] = [
  [640.5, -610.7],
  [660.1, -565.2],
  [577.5, -529.9],
  [571.2, -544.7],
  [576.4, -546.9],
  [576.9, -545.8],
  [585.1, -549.3],
  [640.5, -573.1],
  [630.7, -595.8],
  [626.8, -604.8],
];

export const BULBUL11_FRONTS: V2[][] = [BULBUL11.slice(0, 3)];

export function buildBulbul11(b: Builders, terrain: Terrain): void {
  const T = PAL.trimWhite;
  const corner = (bay: number, bays: number, wall: number) => (wall === 0 && bay === bays - 1) || (wall === 1 && bay === 0);
  const spec: FrontSpec = {
    pal: PAL.butter,
    course: 0,
    ground: {
      h: 4.6,
      kind: 'shops',
      signs: [signIndex('ASSORTİ'), signIndex('ASSORTİ'), signIndex('MARKET'), signIndex('ASSORTİ'), signIndex('APTEK'), signIndex('ASSORTİ'), signIndex('ŞİRNİYYAT')],
      rustic: true,
    },
    storeys: storeys(4, 3.6, (k) => ({
      h: k === 0 ? 3.8 : k === 3 ? 3.4 : 3.6,
      win: win(k === 0 ? 'tri' : k === 3 ? 'key' : 'hood', T, 1.3, k === 0 ? 2.35 : 2.15, 0.8, { frame: FRAME.brown }),
      alt: win(k === 0 ? 'seg' : k === 3 ? 'key' : 'hood', T, 1.3, k === 0 ? 2.35 : 2.15, 0.8, { frame: FRAME.brown }),
      belt: k === 0 || k === 3 ? PROFILE.belt : undefined,
      balcony: (bay, bays, wall) => {
        if (k < 3 && corner(bay, bays, wall)) return 'wide';
        if (k < 3 && bay % 3 === 1) return 'full';
        return null;
      },
    })),
    bay: 3.2,
    pier: 1.1,
    cornice: PROFILE.bigCornice,
    parapet: 'solid',
    parapetH: 0.7,
  };
  const base = frontBase(terrain, BULBUL11.slice(0, 3));
  b.stone.ground = base;
  buildPart(b, { ring: BULBUL11, base, fronts: [{ from: 0, to: 2, spec }], back: { pal: PAL.butter, storey: 3.6, bay: 3.2 } });
}
