import { Group, Mesh, MeshStandardMaterial } from 'three';
import { cityLightUniforms } from '../../render/patches';
import type { Footprint } from '../buildings';
import { footprintFromRing } from '../collision';
import type { Terrain } from '../terrain';
import { MeshBuilder, ringArea, type V2 } from './meshBuilder';
import { stoneMaterial } from './stone';

export interface MaidenSiteInput {
  center: V2;
  radius: number;
  /** Lowest ground under the tower. */
  ground: number;
  terrain: Terrain;
  /** The doorway: middle of its threshold at the wall face, outward direction, sill height and width. */
  door: { x: number; z: number; dx: number; dz: number; sill: number; width: number };
  /** The tower's plan frame (a along the buttress, p across it toward its south side) to world x/z. */
  frame: (a: number, p: number) => V2;
  outline: number[];
}

/**
 * Around the Maiden Tower: the later fortification walls that hug the
 * buttress (after the measured plan and photos: a wall along its north face
 * with a round bastion, and a wall running on east from its end to a round
 * tower), the
 * steps up to the door, and the uplights at the foot that floodlight the tower
 * at night.
 */
export function createMaidenTowerSite(s: MaidenSiteInput): { group: Group; footprints: Footprint[] } {
  const { terrain, frame: W } = s;
  const group = new Group();
  group.name = 'maiden-tower-site';
  const stone = stoneMaterial('limestone', { tint: 0xeadcc4 });
  const b = new MeshBuilder();
  b.ground = s.ground;
  const footprints: Footprint[] = [];
  const top = s.ground + 9.6;

  /** A solid block on a plan ring (a/p corners), from below the ground to y, with a coping. */
  const block = (ringAP: V2[], y: number) => {
    let ring = ringAP.map(([a, p]) => W(a, p));
    if (ringArea(ring) < 0) ring = ring.slice().reverse();
    const low = Math.min(...ring.map(([x, z]) => terrain.heightAt(x, z))) - 1;
    b.prism(ring, low, y);
    b.cap(ring, y, true);
    footprints.push(footprintFromRing(ring));
    return ring;
  };
  /** A round bastion (a/p center, radius in plan meters). */
  const round = (c: V2, r: number, from = 0, to = Math.PI * 2, steps = 40) => {
    const pts: V2[] = [];
    for (let i = 0; i <= steps; i++) {
      const t = from + ((to - from) * i) / steps;
      pts.push([c[0] + Math.cos(t) * r, c[1] + Math.sin(t) * r]);
    }
    return pts;
  };

  // The wall along the buttress's north face, 3 m thick, from the drum to the end.
  const n1: V2 = [2.5, -7.85];
  const n2: V2 = [21.4, -2.2];
  const along: V2 = [(n2[0] - n1[0]) / Math.hypot(n2[0] - n1[0], n2[1] - n1[1]), (n2[1] - n1[1]) / Math.hypot(n2[0] - n1[0], n2[1] - n1[1])];
  const outN: V2 = [along[1], -along[0]]; // away from the buttress
  const pt = (t: number, off: number): V2 => [n1[0] + along[0] * t + outN[0] * off, n1[1] + along[1] * t + outN[1] * off];
  block([pt(-3.5, -0.4), pt(19.2, -0.4), pt(19.2, 3.0), pt(-3.5, 3.0)], top - 0.4);
  // Its round bastion.
  block(round([15.2, -9.7], 2.7, 0, Math.PI * 2, 36), top - 0.2);
  // The wall east from the buttress's end, and the round tower that ends it.
  block([[20.6, -4.9], [28.0, -5.2], [28.0, -1.6], [23.2, -1.3], [20.6, -1.8]], top - 0.3);
  block(round([29.6, -3.9], 3.1, 0, Math.PI * 2, 40), top);

  // Steps up to the door, if its sill stands above the ground in front.
  {
    const { x, z, dx, dz, sill, width } = s.door;
    const groundAt = terrain.heightAt(x + dx * 1.2, z + dz * 1.2);
    const rise = sill - groundAt;
    const n = Math.max(Math.ceil(rise / 0.17 - 0.3), 0);
    const ang = Math.atan2(dz, dx);
    // Threshold slab.
    b.box(x + dx * 0.15, z + dz * 0.15, sill - 0.4, sill, 0.5, width + 0.3, ang);
    for (let k = 0; k < n; k++) {
      const yTop = sill - ((k + 1) * rise) / (n + 1);
      const d = 0.4 + k * 0.34 + 0.17;
      b.box(x + dx * d, z + dz * d, groundAt - 0.4, yTop, 0.34, width + 0.5 + k * 0.2, ang);
    }
  }

  const mesh = new Mesh(b.build(), stone);
  mesh.name = 'maiden-tower-walls-around';
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  group.add(mesh);

  // Uplights in the ground round the foot: low dark boxes with a warm lens facing the wall.
  const lights = new MeshBuilder();
  lights.floodlit = false;
  const lens = new MeshBuilder();
  lens.floodlit = false;
  const [cx, cz] = s.center;
  for (let i = 0; i < 14; i++) {
    const a = (i / 14) * Math.PI * 2 + 0.11;
    const rr = s.radius + 2.2;
    const x = cx + Math.cos(a) * rr;
    const z = cz + Math.sin(a) * rr;
    // Not inside the buttress or the walls.
    if (footprints.some((f) => inside(f, x, z)) || inButtress(s, x, z)) continue;
    const y = terrain.heightAt(x, z);
    lights.box(x, z, y - 0.1, y + 0.22, 0.42, 0.3, a + Math.PI / 2);
    const fx = x - Math.cos(a) * 0.152;
    const fz = z - Math.sin(a) * 0.152;
    const t: V2 = [-Math.sin(a), Math.cos(a)];
    lens.face(
      [[fx - t[0] * 0.16, y + 0.03, fz - t[1] * 0.16], [fx + t[0] * 0.16, y + 0.03, fz + t[1] * 0.16], [fx + t[0] * 0.16, y + 0.19, fz + t[1] * 0.16], [fx - t[0] * 0.16, y + 0.19, fz - t[1] * 0.16]],
      [-Math.cos(a), 0, -Math.sin(a)],
      [[0, 0], [1, 0], [1, 1], [0, 1]],
    );
  }
  const housing = new Mesh(lights.build(), new MeshStandardMaterial({ color: 0x2a2b2c, metalness: 0.5, roughness: 0.5 }));
  housing.name = 'maiden-tower-uplights';
  housing.receiveShadow = true;
  const lensMaterial = new MeshStandardMaterial({ color: 0x9a8f7a, emissive: 0xffd9a0, emissiveIntensity: 0, roughness: 0.3 });
  const glow = new Mesh(lens.build(), lensMaterial);
  glow.name = 'maiden-tower-uplight-lenses';
  glow.onBeforeRender = () => (lensMaterial.emissiveIntensity = 0.08 * cityLightUniforms.cityLights.value);
  group.add(housing, glow);
  return { group, footprints };
}

function inside(f: Footprint, x: number, z: number): boolean {
  if (x < f.minX || x > f.maxX || z < f.minZ || z > f.maxZ) return false;
  const r = f.rings[0];
  let c = false;
  for (let i = 0, j = r.length / 2 - 1; i < r.length / 2; j = i++) {
    const xi = r[i * 2];
    const zi = r[i * 2 + 1];
    const xj = r[j * 2];
    const zj = r[j * 2 + 1];
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) c = !c;
  }
  return c;
}

function inButtress(s: MaidenSiteInput, x: number, z: number): boolean {
  // Rough wedge test in the tower's frame: invert the frame from two of its points.
  const o = s.frame(0, 0);
  const ea = s.frame(1, 0);
  const ep = s.frame(0, 1);
  const ax: V2 = [ea[0] - o[0], ea[1] - o[1]];
  const px: V2 = [ep[0] - o[0], ep[1] - o[1]];
  const la = ax[0] * ax[0] + ax[1] * ax[1];
  const a = ((x - o[0]) * ax[0] + (z - o[1]) * ax[1]) / la;
  const p = ((x - o[0]) * px[0] + (z - o[1]) * px[1]) / la;
  return a > 1 && a < 23 && p > -9.5 && p < 3.5;
}
