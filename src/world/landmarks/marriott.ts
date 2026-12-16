import { Group, Mesh, MeshStandardMaterial } from 'three';
import { cityLightUniforms, patchMaterial } from '../../render/patches';
import type { Footprint } from '../buildings';
import { footprintFromRing } from '../collision';
import type { Terrain } from '../terrain';
import { MeshBuilder, offsetRing, ringArea, toV2, type V2 } from './meshBuilder';
import { glassMaterial, orientedBox, sculptedTower } from './towerKit';

/**
 * The JW Marriott Absheron (2012, ReardonSmith Architects), next to Government
 * House: a flat glass slab between two rounded wings whose floors are drawn
 * by white balcony slabs, on a glazed podium, under a white brim at the top.
 */
const PODIUM = 15;
const FLOOR = 3.6;
const BALCONY = 1.6; // how far the balcony slabs stand out
const BRIM = 2.4;
/** Points this far from the middle of the long axis belong to the rounded wings. */
const WING_START = 0.55;

/** Splits a ring into dense points (at most `step` apart). */
function densify(ring: V2[], step: number): V2[] {
  const out: V2[] = [];
  for (let i = 0; i < ring.length; i++) {
    const p = ring[i];
    const q = ring[(i + 1) % ring.length];
    const n = Math.max(Math.ceil(Math.hypot(q[0] - p[0], q[1] - p[1]) / step), 1);
    for (let k = 0; k < n; k++) out.push([p[0] + ((q[0] - p[0]) * k) / n, p[1] + ((q[1] - p[1]) * k) / n]);
  }
  return out;
}

/** The runs of a closed ring where `keep` holds, as open polylines in ring order. */
function runs(pts: V2[], keep: (p: V2) => boolean): V2[][] {
  const n = pts.length;
  const flags = pts.map(keep);
  const start = flags.findIndex((f, i) => f && !flags[(i - 1 + n) % n]);
  if (start < 0) return flags[0] ? [pts.concat([pts[0]])] : [];
  const out: V2[][] = [];
  let cur: V2[] | null = null;
  for (let k = 0; k <= n; k++) {
    const i = (start + k) % n;
    if (flags[i]) {
      if (!cur) out.push((cur = []));
      cur.push(pts[i]);
    } else if (cur) {
      cur.push(pts[i]); // close the run on the first point outside it
      cur = null;
    }
  }
  return out;
}

/** A flat slab along an open polyline, from the wall out by `out`. */
function slab(b: MeshBuilder, line: V2[], out: number, y0: number, y1: number): void {
  const outer = offsetRing(line, out, false);
  const inner = offsetRing(line, -0.05, false);
  const poly = inner.concat(outer.slice().reverse());
  if (ringArea(poly) < 0) poly.reverse();
  b.cap(poly, y1, true);
  b.cap(poly, y0, false);
  b.prism(outer, y0, y1, false);
}

function whiteMaterial(): MeshStandardMaterial {
  const material = new MeshStandardMaterial({ color: 0xe9e5dc, roughness: 0.55, metalness: 0 });
  // The slab edges are lit from below after dark, a warm line on every floor.
  patchMaterial(material, 'marriott-white', (shader) => {
    shader.uniforms.cityLights = cityLightUniforms.cityLights;
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float cityLights;')
      .replace(
        '#include <emissivemap_fragment>',
        '#include <emissivemap_fragment>\n\ttotalEmissiveRadiance += vec3( 1.0, 0.74, 0.4 ) * 0.07 * clamp( cityLights / 0.5, 0.0, 1.0 );',
      );
  });
  return material;
}

export function createMarriott(data: { ring: number[]; height: number }, terrain: Terrain): { group: Group; footprints: Footprint[] } {
  let ring = toV2(data.ring);
  if (ringArea(ring) < 0) ring = ring.slice().reverse();
  const base = terrain.minHeightUnder(data.ring) - 0.3;
  const top = base + data.height - 1.6;
  const { center, axis, half } = orientedBox(ring);
  const group = new Group();
  group.name = 'marriott';

  const glass = glassMaterial({ tint: 0x6d8ea8, floor: FLOOR, occupancy: 0.42, warmth: 0.85, frame: [0.74, 0.73, 0.7] });
  const podiumGlass = glassMaterial({ tint: 0x5d7c90, floor: 5, occupancy: 0.6, warmth: 0.9, frame: [0.8, 0.78, 0.74] });
  const podiumRing = offsetRing(ring, 4);
  const podium = new Mesh(sculptedTower(podiumRing, base, PODIUM, { scale: () => 1, column: 1.8 }), podiumGlass);
  podium.name = 'marriott-podium';
  const tower = new Mesh(sculptedTower(ring, base + PODIUM, top - base - PODIUM, { scale: () => 1, column: 1.5, samples: 160 }), glass);
  tower.name = 'marriott-tower';

  const white = new MeshBuilder();
  white.floodlit = false;
  // The podium's roof terrace and its overhanging edge.
  white.cap(podiumRing, base + PODIUM + 0.02, true);
  white.prism(offsetRing(podiumRing, 0.8), base + PODIUM - 0.9, base + PODIUM + 0.4);
  white.cap(offsetRing(podiumRing, 0.8), base + PODIUM + 0.4, true, [podiumRing]);
  white.cap(offsetRing(podiumRing, 0.8), base + PODIUM - 0.9, false, [podiumRing]);
  // Balcony slabs around the rounded wings, one per floor.
  const along = (p: V2) => Math.abs((p[0] - center[0]) * axis[0] + (p[1] - center[1]) * axis[1]) / half[0];
  const wings = runs(densify(ring, 1.2), (p) => along(p) > WING_START);
  for (let y = base + PODIUM + FLOOR; y < top - 1; y += FLOOR) {
    for (const line of wings) slab(white, line, BALCONY, y - 0.32, y);
  }
  // The brim around the top, and the roof.
  const brim = offsetRing(ring, BRIM);
  white.prism(brim, top, top + 1.6);
  white.cap(brim, top + 1.6, true);
  white.cap(brim, top, false, [ring]);
  const whiteMesh = new Mesh(white.build(), whiteMaterial());
  whiteMesh.name = 'marriott-slabs';

  for (const m of [podium, tower, whiteMesh]) {
    m.castShadow = true;
    m.receiveShadow = true;
    group.add(m);
  }
  return { group, footprints: [footprintFromRing(podiumRing)] };
}
