import { BufferGeometry, Group, Mesh } from 'three';
import type { LandmarkData } from '../../data/landmarkData';
import type { Footprint } from '../buildings';
import { footprintFromRing } from '../collision';
import type { Terrain } from '../terrain';
import { mirrorSurroundings } from './crescentGlass';
import { createCrescentHotel } from './crescentHotel';
import { indexForPhones } from './crescentKit';
import { createCrescentPlace } from './crescentPlace';
import { createCrescentSite } from './crescentSite';
import { toV2 } from './meshBuilder';
import { chaikin, ellipseRing, glassMaterial, orientedBox, sculptedTower } from './towerKit';

/**
 * The newer skyline east of the center: Crescent City, the two Port Baku
 * Towers and the Crescent Hotel (see crescentHotel.ts), with the Crescent Mall,
 * the City Tower and the plaza between them (crescentPlace.ts, crescentSite.ts).
 * Shapes follow the OSM footprints and published heights (see CREDITS.md).
 */
export function createSkyline(data: LandmarkData, terrain: Terrain): { group: Group; footprints: Footprint[] } {
  const group = new Group();
  group.name = 'skyline';
  const footprints: Footprint[] = [];
  // Port Baku's towers are clad in silvery-blue mirror glass, almost frameless: they read as
  // sheets reflecting the sky and the bay, not as grids.
  const portGlass = glassMaterial({ tint: 0x7aa6cf, floor: 3.9, occupancy: 0.32, warmth: 0.2, frame: [0.16, 0.2, 0.25], seamless: 0.8 });
  const cityGlass = glassMaterial({ tint: 0x87a0b4, floor: 4.0, occupancy: 0.3, warmth: 0.55, frame: [0.4, 0.44, 0.48], seamless: 0.45 });
  // Crescent City stands by the sea, to its south: its glass mirrors the bay and the plaza, not only the sky.
  mirrorSurroundings(cityGlass, 'crescent-city', [-0.16, 0.99], 4.0);

  for (const s of data.sculpted) {
    if (s.kind !== 'crescent-city') continue; // the Port Baku Towers are drawn by portBakuTowers.ts
    const ring = toV2(s.ring);
    const base = terrain.minHeightUnder(s.ring) - 0.3;
    let geometry: BufferGeometry;
    let material = portGlass;
    if (s.kind === 'crescent-city') {
      // An elliptical drum that widens as it rises, its roof dipping into a
      // notch between two raised ends: the "torch".
      const box = orientedBox(ring);
      const plan = ellipseRing(box.center, box.axis, box.half[0], box.half[1], 128);
      const [cx, cz] = box.center;
      const [ax, az] = box.axis;
      const half = box.half[0] * 1.12;
      geometry = sculptedTower(plan, base, s.height - 14, {
        scale: (t) => 0.86 + 0.26 * Math.pow(t, 1.4),
        top: (x, z) => {
          const u = ((x - cx) * ax + (z - cz) * az) / half;
          return 14 * Math.min(u * u, 1) - 0.6;
        },
        rows: 48,
        column: 1.6,
      });
      material = cityGlass;
    } else {
      // Rounded triangles: the taller one narrows over its top third and both
      // end in a crown sliced at an angle.
      const plan = chaikin(ring, 3);
      const box = orientedBox(plan);
      const [cx, cz] = box.center;
      const [ax, az] = box.axis;
      const north = s.kind === 'port-baku-north';
      const slope = north ? 12 : 8;
      const taper = north ? 0.74 : 0.9;
      geometry = sculptedTower(plan, base, s.height - slope, {
        scale: (t) => 1 - (1 - taper) * smooth((t - (north ? 0.5 : 0.7)) / (north ? 0.5 : 0.3)),
        top: (x, z) => slope * (0.5 + 0.5 * Math.max(-1, Math.min(1, ((x - cx) * ax + (z - cz) * az) / box.half[0]))),
        rows: 44,
        column: 1.5,
      });
    }
    const mesh = new Mesh(geometry, material);
    mesh.name = s.name;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
    footprints.push(footprintFromRing(ring));
  }

  const hotel = createCrescentHotel(data.crescentHotel, terrain);
  indexForPhones(hotel.group);
  group.add(hotel.group);
  footprints.push(...hotel.footprints);
  if (data.crescent) {
    const place = createCrescentPlace(data.crescent, terrain);
    const site = createCrescentSite(data.crescent, hotel.podium, hotel.deckY, terrain);
    group.add(place.group, site.group);
    footprints.push(...place.footprints, ...site.footprints);
  }
  return { group, footprints };
}

function smooth(t: number): number {
  const x = Math.max(0, Math.min(1, t));
  return x * x * (3 - 2 * x);
}
