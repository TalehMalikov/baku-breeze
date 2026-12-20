import type { Footprint } from '../buildings';
import { footprintFromRing } from '../collision';
import type { Terrain } from '../terrain';
import { type MeshBuilder, offsetRing, ringArea, type V2 } from './meshBuilder';
import { wallFacing } from './portBakuKit';
import { PB } from './portBakuMaterial';
import { WALK_RINGS } from './portBakuSite';

/**
 * Port Baku Walk: two low blocks of cafés and restaurants along a pedestrian
 * lane north of Üzeyir Hacıbəyli, in the gallery's manner: shop windows in
 * bays between slim dark columns, a white canopy over the pavement with
 * downlights under it, a band of cream stone above and a dark roof edge.
 */

const GLASS = 4.4;
const CANOPY = 1.8;
const TOP = 7.0;
const BAY = 6;

export function buildPortBakuWalk(b: MeshBuilder, terrain: Terrain): Footprint[] {
  const footprints: Footprint[] = [];
  for (const raw of WALK_RINGS) {
    const ring = ringArea(raw) < 0 ? raw.slice().reverse() : raw;
    const g = terrain.minHeightUnder(ring.flat()) - 0.2;
    b.ground = g;
    b.floodlit = true;
    const eave = offsetRing(ring, 0.35);
    let s = 0;
    for (let i = 0; i < ring.length; i++) {
      const p = ring[i];
      const q = ring[(i + 1) % ring.length];
      const len = Math.hypot(q[0] - p[0], q[1] - p[1]);
      // Counterclockwise: the outside is on the right of p -> q.
      const out: V2 = [(q[1] - p[1]) / len, -(q[0] - p[0]) / len];
      if (len < 4) {
        b.tag = [PB.stone, 1, 0, 0];
        wallFacing(b, p, q, g, g + TOP, out, s);
      } else {
        b.tag = [PB.shop, GLASS - 0.4, g, 0];
        wallFacing(b, p, q, g, g + GLASS, out, s);
        const bays = Math.max(1, Math.round(len / BAY));
        b.tag = [PB.dark, 0, 0, 0];
        for (let k = 0; k <= bays; k++) {
          const t = k / bays;
          b.box(p[0] + (q[0] - p[0]) * t + out[0] * 0.12, p[1] + (q[1] - p[1]) * t + out[1] * 0.12, g, g + GLASS, 0.28, 0.28, Math.atan2(q[1] - p[1], q[0] - p[0]));
        }
        // The canopy over the pavement.
        const pa: V2 = [p[0] + out[0] * CANOPY, p[1] + out[1] * CANOPY];
        const qa: V2 = [q[0] + out[0] * CANOPY, q[1] + out[1] * CANOPY];
        b.tag = [PB.white, 0, 0, 0];
        b.face([[p[0], g + GLASS + 0.3, p[1]], [q[0], g + GLASS + 0.3, q[1]], [qa[0], g + GLASS + 0.3, qa[1]], [pa[0], g + GLASS + 0.3, pa[1]]], [0, 1, 0], [[0, 0], [1, 0], [1, 1], [0, 1]]);
        wallFacing(b, pa, qa, g + GLASS, g + GLASS + 0.3, out, s);
        b.tag = [PB.soffit, 0, 2.0, 0];
        b.face([[p[0], g + GLASS, p[1]], [q[0], g + GLASS, q[1]], [qa[0], g + GLASS, qa[1]], [pa[0], g + GLASS, pa[1]]], [0, -1, 0], [[s, 0], [s + len, 0], [s + len, CANOPY], [s, CANOPY]]);
        b.tag = [PB.stone, 1, 0, 0];
        wallFacing(b, p, q, g + GLASS, g + TOP, out, s);
      }
      // The dark roof edge.
      const po = eave[i];
      const qo = eave[(i + 1) % eave.length];
      b.tag = [PB.dark, 0, 0, 0];
      wallFacing(b, po, qo, g + TOP, g + TOP + 0.45, out, s);
      b.face([[p[0], g + TOP + 0.45, p[1]], [q[0], g + TOP + 0.45, q[1]], [qo[0], g + TOP + 0.45, qo[1]], [po[0], g + TOP + 0.45, po[1]]], [0, 1, 0], [[0, 0], [1, 0], [1, 1], [0, 1]]);
      b.face([[p[0], g + TOP, p[1]], [q[0], g + TOP, q[1]], [qo[0], g + TOP, qo[1]], [po[0], g + TOP, po[1]]], [0, -1, 0], [[0, 0], [1, 0], [1, 1], [0, 1]]);
      s += len;
    }
    b.tag = [PB.roof, 0, 0, 0];
    b.cap(ring, g + TOP + 0.3, true);
    footprints.push(footprintFromRing(ring));
  }
  return footprints;
}
