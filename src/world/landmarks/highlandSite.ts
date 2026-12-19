import { Group, type Material, type Mesh } from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { PropsData } from '../../data/propsData';
import type { Footprint } from '../buildings';
import type { Terrain } from '../terrain';
import { createFunicular } from './funicular';
import { createHighlandStairs, type Surface } from './highlandStairs';
import type { V2 } from './meshBuilder';

/**
 * OpenStreetMap buildings that the hand-built landmarks round Highland Park
 * and the Old City's west side draw instead: the funicular's two stations
 * ("Funikulyor", ways 153134123 and 153134223) and the Icherisheher metro
 * pyramid (way 153520484).
 */
export const HIGHLAND_REPLACED: readonly number[] = [153134123, 153134223, 153520484];

/** Where the map's trees, lamps and benches would stand in the stairs and cuttings (convex rings). */
const clearRings: V2[][] = [];
/** Lanterns of our own: x, z, heading (degrees). */
const lanterns: [number, number, number][] = [];

/**
 * Highland Park's grand staircase and terrace, and the funicular. Their steps,
 * terraces and cuttings become the ground people and the player walk on,
 * through the terrain's overlay (see standOn), once everything that sits on
 * the bare hillside has been built.
 */
export function createHighlandSite(terrain: Terrain, limestone: Material): { group: Group; footprints: Footprint[]; surfaces: Surface[] } {
  const group = new Group();
  group.name = 'highland-site';
  const stairs = createHighlandStairs(terrain, limestone);
  const funicular = createFunicular(terrain, limestone);
  group.add(stairs.group, funicular.group);
  // The stairs' and the funicular's limestone walls share their material: one mesh.
  const a = group.getObjectByName('highland-walls') as Mesh | undefined;
  const b = group.getObjectByName('funicular-walls') as Mesh | undefined;
  const merged = a && b ? mergeGeometries([a.geometry, b.geometry]) : null;
  if (a && b && merged) {
    a.geometry.dispose();
    b.geometry.dispose();
    a.geometry = merged;
    b.removeFromParent();
  }
  clearRings.push(...stairs.clear, ...funicular.clear);
  lanterns.push(...funicular.lanterns);
  return { group, footprints: [], surfaces: [...stairs.surfaces, ...funicular.surfaces] };
}

/** Makes the terrain report the surfaces' heights where they are. */
export function standOn(terrain: Terrain, surfaces: Surface[]): void {
  if (!surfaces.length) return;
  let x0 = Infinity;
  let z0 = Infinity;
  let x1 = -Infinity;
  let z1 = -Infinity;
  for (const s of surfaces) {
    x0 = Math.min(x0, s.box.x0);
    z0 = Math.min(z0, s.box.z0);
    x1 = Math.max(x1, s.box.x1);
    z1 = Math.max(z1, s.box.z1);
  }
  terrain.overlay = (x, z, ground) => {
    if (x < x0 || x > x1 || z < z0 || z > z1) return ground;
    for (const s of surfaces) {
      if (x < s.box.x0 || x > s.box.x1 || z < s.box.z0 || z > s.box.z1) continue;
      const h = s.at(x, z, ground);
      if (h !== null) return h;
    }
    return ground;
  };
}

function inside(ring: V2[], x: number, z: number): boolean {
  // Convex, either winding: the point is on the same side of every edge.
  let sign = 0;
  for (let i = 0; i < ring.length; i++) {
    const [ax, az] = ring[i];
    const [bx, bz] = ring[(i + 1) % ring.length];
    const c = (bx - ax) * (z - az) - (bz - az) * (x - ax);
    if (c === 0) continue;
    if (sign === 0) sign = Math.sign(c);
    else if (Math.sign(c) !== sign) return false;
  }
  return true;
}

/** The map's trees, lamps and benches, less those standing in the stairs, terraces and cuttings. */
export function highlandProps(props: PropsData): PropsData {
  if (!clearRings.length) return props;
  const k = props.precision;
  const blocked = (x: number, z: number) => clearRings.some((r) => inside(r, x / k, z / k));
  const sift = (flat: readonly number[], stride: number): { flat: number[]; kept: boolean[] } => {
    const out: number[] = [];
    const kept: boolean[] = [];
    for (let i = 0; i < flat.length; i += stride) {
      const keep = !blocked(flat[i], flat[i + 1]);
      kept.push(keep);
      if (keep) for (let j = 0; j < stride; j++) out.push(flat[i + j]);
    }
    return { flat: out, kept };
  };
  const trees = sift(props.trees, 4);
  const beds = props.treeBeds ? [...props.treeBeds].filter((_, n) => trees.kept[n]).join('') : props.treeBeds;
  const lamps = sift(props.lamps, 4).flat;
  for (const [x, z, heading] of lanterns) lamps.push(Math.round(x * k), Math.round(z * k), 0, Math.round(heading));
  return { ...props, trees: trees.flat, treeBeds: beds, lamps, benches: sift(props.benches, 3).flat };
}
