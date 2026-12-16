import { Color, type Mesh } from 'three';
import type { CityData } from '../data/cityData';
import { addStreetGlow } from '../render/patches';
import { DrapeBuilder } from './drape';
import { DRAPE_LIFT, LAYER, surfaceMaterial, surfaceMesh } from './surfaces';
import type { Terrain } from './terrain';

/** Gray-box road colors: dark asphalt for traffic, pale paving for people. */
const PAVING = new Color('#c4bcae');
const ASPHALT = new Color('#56585c');
const SERVICE = new Color('#6a6c70');
const FOOT_CLASSES = new Set(['footway', 'pedestrian', 'steps', 'path', 'cycleway', 'bridleway', 'living_street', 'track']);

const STREET_GLOW = 0.035; // lamp light on the streets at night, before exposure
const MAX_MITER = 2.5; // limit on how far a sharp corner's miter may stick out, in half-widths

/** Road centerlines as ribbons draped on the terrain, one mesh. Roads arrive widest first, so paths draw on top. */
export function createRoads(data: CityData, terrain: Terrain): Mesh {
  const s = 1 / data.precision;
  const builder = new DrapeBuilder(terrain, DRAPE_LIFT, true);
  const edge: number[] = []; // left x, z, right x, z per centerline point

  for (const [cls, widthDm, line] of data.roads) {
    const name = data.roadClasses[cls];
    const color = FOOT_CLASSES.has(name) ? PAVING : name === 'service' ? SERVICE : ASPHALT;
    const half = (widthDm * s) / 2;
    const n = line.length / 2;
    builder.setColor(color);
    edge.length = 0;

    for (let i = 0; i < n; i++) {
      const x = line[i * 2] * s;
      const z = line[i * 2 + 1] * s;
      // Unit directions of the segments before and after this point.
      let dx0 = 0;
      let dz0 = 0;
      let dx1 = 0;
      let dz1 = 0;
      if (i > 0) {
        dx0 = x - line[(i - 1) * 2] * s;
        dz0 = z - line[(i - 1) * 2 + 1] * s;
        const l = Math.hypot(dx0, dz0) || 1;
        dx0 /= l;
        dz0 /= l;
      }
      if (i < n - 1) {
        dx1 = line[(i + 1) * 2] * s - x;
        dz1 = line[(i + 1) * 2 + 1] * s - z;
        const l = Math.hypot(dx1, dz1) || 1;
        dx1 /= l;
        dz1 /= l;
      }
      if (i === 0) [dx0, dz0] = [dx1, dz1];
      if (i === n - 1) [dx1, dz1] = [dx0, dz0];

      // Miter: the left normal of the averaged direction, stretched to keep the width.
      let tx = dx0 + dx1;
      let tz = dz0 + dz1;
      const tl = Math.hypot(tx, tz);
      if (tl < 1e-6) {
        tx = dx1;
        tz = dz1;
      } else {
        tx /= tl;
        tz /= tl;
      }
      const nx = -tz;
      const nz = tx;
      const cos = nx * -dz1 + nz * dx1; // between the miter normal and the segment normal
      const miter = Math.min(half / Math.max(cos, 1e-3), half * MAX_MITER);

      edge.push(x + nx * miter, z + nz * miter, x - nx * miter, z - nz * miter);
      if (i > 0) {
        // Quad between the previous left/right pair and this one.
        const [l0x, l0z, r0x, r0z, l1x, l1z, r1x, r1z] = edge.slice(-8);
        builder.triangle(l0x, l0z, l1x, l1z, r0x, r0z);
        builder.triangle(r0x, r0z, l1x, l1z, r1x, r1z);
      }
    }
  }

  const material = surfaceMaterial({ roughness: 0.9 });
  addStreetGlow(material, STREET_GLOW);
  return surfaceMesh(builder.build(), material, LAYER.roads, 'roads');
}
