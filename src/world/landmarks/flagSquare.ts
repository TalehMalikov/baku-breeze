import {
  BoxGeometry,
  BufferGeometry,
  CanvasTexture,
  CylinderGeometry,
  Group,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  PlaneGeometry,
  Quaternion,
  SRGBColorSpace,
  Vector3,
} from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { LandmarkData } from '../../data/landmarkData';
import { addFloodlight, cityLightUniforms, patchMaterial } from '../../render/patches';
import { createFlag } from './flag';
import type { Footprint } from '../buildings';
import { footprintFromRing } from '../collision';
import type { Terrain } from '../terrain';
import { MeshBuilder, ringArea, toV2, type ProfilePoint, type V2 } from './meshBuilder';
import { stoneMaterial } from './stone';

const POLE_BASE_RADIUS = 2.85; // 5.7 m across at the foot
const POLE_TOP_RADIUS = 1.03; // 2.06 m across at the top
const POLE_SECTIONS = 10;
const POLE_TOP = 201.1; // meters from the square to the top of the pole
/** The housing at the top of the pole (for the halyard's sheaves), wider than the pole as in photos. */
const HEAD_RADIUS = 1.45;
const HEAD_HEIGHT = 2.8;
/** The pole's white base: a low eight-sided pyramid on a pad, as in aerial photos. */
const BASE_RADIUS = 25; // to the pad's corners
const BASE_RIM = 0.6;
const BASE_RISE = 3.0;
const PEDESTAL = BASE_RIM + BASE_RISE; // where the pole starts
/** The retaining walls around the upper square: tiers, how far each steps out, and how much each drops. */
const TIERS = 3;
const TERRACE = 2.6;
const RISE = 2.5;
const COPING = 0.35;
const LAMP_SPACING = 30; // meters between the square's lamps along its edge
const LAMP_INSET = 9; // meters in from the edge
/** The wind's heading: the flag streams east-southeast, toward the city. */
const WIND: V2 = [Math.cos(0.3), Math.sin(0.3)];

/**
 * State Flag Square on the Bayil cape: the paved upper square, the white
 * octagonal base under the pole, the tapered ten-section flagpole and the flag
 * itself, a simulated cloth in the wind, floodlit at night.
 */
export function createFlagSquare(square: LandmarkData['flagSquare'], terrain: Terrain): { group: Group; footprints: Footprint[] } {
  const group = new Group();
  group.name = 'state-flag-square';
  const [px, pz] = square.pole;
  const ground = terrain.heightAt(px, pz);
  const top = ground + 0.25;

  // The upper square: a granite deck on a fortress of dark split-face stone, three
  // stepped tiers of retaining wall with pale coping, around its real outline and
  // rounded bastions.
  const platform = toV2(square.platform);
  if (ringArea(platform) < 0) platform.reverse();
  const deck = new MeshBuilder();
  deck.floodlit = false;
  deck.cap(platform, top);
  const walls = new MeshBuilder();
  let upper = platform;
  for (let k = 0; k < TIERS; k++) {
    const ring = k === 0 ? platform : offsetRing(platform, k * TERRACE);
    const yTop = top - k * RISE;
    const low = terrain.minHeightUnder(ring.flat()) - 1;
    const yBottom = k === TIERS - 1 ? low : Math.max(yTop - RISE, low);
    walls.prism(ring, yBottom, yTop - COPING);
    const lip = offsetRing(ring, 0.15);
    deck.prism(lip, yTop - COPING, yTop);
    deck.cap(lip, yTop, true, [upper]); // the coping strip (k = 0) or the terrace out to it
    upper = lip;
  }
  // The two stone blocks flanking the main stairs, a little below the square; the southern
  // one carries the square's name in big white letters, as in photos.
  let sign: Mesh | null = null;
  (square.blocks ?? []).forEach((stored) => {
    const ring = toV2(stored);
    if (ringArea(ring) < 0) ring.reverse();
    const yTop = top - RISE * 0.5;
    walls.prism(ring, terrain.minHeightUnder(stored) - 1, yTop - COPING);
    const lip = offsetRing(ring, 0.15);
    deck.prism(lip, yTop - COPING, yTop);
    deck.cap(lip, yTop);
    const cz = ring.reduce((a, p) => a + p[1], 0) / ring.length;
    if (sign || cz < pz) return;
    // The face looking most directly away from the pole.
    let best = -Infinity;
    for (let i = 0; i < ring.length; i++) {
      const [ax, az] = ring[i];
      const [bx, bz] = ring[(i + 1) % ring.length];
      const len = Math.hypot(bx - ax, bz - az);
      const n: V2 = [(bz - az) / len, -(bx - ax) / len];
      const mx = (ax + bx) / 2;
      const mz = (az + bz) / 2;
      const score = (n[0] * (mx - px) + n[1] * (mz - pz)) / Math.hypot(mx - px, mz - pz) + len * 0.01;
      if (len < 8 || score <= best) continue;
      best = score;
      const ground = terrain.heightAt(mx, mz);
      sign = nameSign(Math.min(len * 0.8, 26));
      sign.position.set(mx + n[0] * 0.08, Math.max(ground + 1.5, (ground + yTop) / 2 + 0.6), mz + n[1] * 0.08);
      sign.rotation.y = Math.atan2(n[0], n[1]);
    }
  });
  if (sign) group.add(sign);
  const granite = stoneMaterial('granite', { roughness: 0.55 });
  const deckMesh = new Mesh(deck.build(), granite);
  deckMesh.receiveShadow = true;
  deckMesh.castShadow = true;
  deckMesh.name = 'flag-square-deck';
  const wallMesh = new Mesh(walls.build(), stoneMaterial('rubble', { roughness: 0.92 }));
  wallMesh.receiveShadow = true;
  wallMesh.castShadow = true;
  wallMesh.name = 'flag-square-walls';
  group.add(deckMesh, wallMesh, squareLamps(platform, top));

  // The pole's base: a white octagonal pad with a low rim, and on it a shallow eight-sided
  // pyramid rising to the pole's foot, as in aerial photos of the square.
  const marble = stoneMaterial('marble', { roughness: 0.45 });
  const base = new MeshBuilder();
  base.ground = top;
  const facets = { faceted: true, phase: Math.PI / 8 };
  const inset = BASE_RADIUS - 1.6;
  const foot = POLE_BASE_RADIUS + 1.3;
  base.lathe(px, pz, [{ r: BASE_RADIUS, y: top - 0.5 }, { r: BASE_RADIUS, y: top + BASE_RIM }], 8, facets);
  base.lathe(px, pz, [{ r: BASE_RADIUS, y: top + BASE_RIM }, { r: inset, y: top + BASE_RIM }], 8, facets);
  base.lathe(px, pz, [{ r: inset, y: top + BASE_RIM }, { r: foot, y: top + PEDESTAL }], 8, facets);
  base.lathe(px, pz, [{ r: foot, y: top + PEDESTAL }, { r: POLE_BASE_RADIUS, y: top + PEDESTAL }], 8, facets);
  const baseMesh = new Mesh(base.build(), marble);
  baseMesh.castShadow = true;
  baseMesh.receiveShadow = true;
  baseMesh.name = 'flagpole-base';
  group.add(baseMesh);
  const outline: V2[] = [];
  for (let i = 0; i < 8; i++) {
    const a = Math.PI / 8 + (i / 8) * Math.PI * 2;
    outline.push([px + BASE_RADIUS * Math.cos(a), pz + BASE_RADIUS * Math.sin(a)]);
  }

  // The pole: ten sections tapering from 5.7 m to 2.06 m, painted white, with faint seams at
  // the joints, under the wider housing for the halyard's sheaves, a railing and a lightning rod.
  const paint = new MeshStandardMaterial({ color: 0xecedea, metalness: 0.15, roughness: 0.36 });
  addFloodlight(paint, 0.5, 40);
  const pole = new MeshBuilder();
  pole.ground = top + PEDESTAL;
  const headY = top + POLE_TOP - HEAD_HEIGHT + 0.4; // the housing's underside
  const shaft = headY - (top + PEDESTAL);
  pole.lathe(px, pz, poleProfile(top + PEDESTAL, shaft), 28);
  pole.lathe(px, pz, [{ r: POLE_TOP_RADIUS, y: headY }, { r: HEAD_RADIUS - 0.08, y: headY }], 28);
  pole.lathe(px, pz, [{ r: HEAD_RADIUS - 0.08, y: headY }, { r: HEAD_RADIUS, y: headY + 0.1 }], 28);
  pole.lathe(px, pz, [{ r: HEAD_RADIUS, y: headY + 0.1 }, { r: HEAD_RADIUS, y: headY + HEAD_HEIGHT }], 28);
  pole.lathe(px, pz, [{ r: HEAD_RADIUS, y: headY + HEAD_HEIGHT }, { r: 0.12, y: headY + HEAD_HEIGHT }], 28);
  const roof = headY + HEAD_HEIGHT;
  // A low railing around the housing's roof, on eight posts.
  pole.lathe(px, pz, [{ r: HEAD_RADIUS - 0.12, y: roof + 0.5 }, { r: HEAD_RADIUS - 0.05, y: roof + 0.5 }, { r: HEAD_RADIUS - 0.05, y: roof + 0.56 }, { r: HEAD_RADIUS - 0.12, y: roof + 0.56 }], 28);
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    pole.lathe(px + (HEAD_RADIUS - 0.09) * Math.cos(a), pz + (HEAD_RADIUS - 0.09) * Math.sin(a), [{ r: 0.03, y: roof }, { r: 0.03, y: roof + 0.53 }], 6);
  }
  // The lightning rod on a short stub.
  pole.lathe(px, pz, [{ r: 0.12, y: roof }, { r: 0.12, y: roof + 0.35 }, { r: 0.05, y: roof + 0.45 }, { r: 0.035, y: roof + 2.6 }, { r: 0, y: roof + 2.75 }], 10);
  const poleMesh = new Mesh(pole.build(), paint);
  poleMesh.castShadow = true;
  poleMesh.name = 'flagpole';
  group.add(poleMesh);

  // The flag hangs from just below the housing on the downwind side, lit at night from the
  // square on both sides of it.
  const flagTop = headY - 0.6;
  const shaftRadius = (y: number) => POLE_BASE_RADIUS + (POLE_TOP_RADIUS - POLE_BASE_RADIUS) * ((y - top - PEDESTAL) / shaft);
  const across: V2 = [-WIND[1], WIND[0]];
  const floods = [-1, 1].map((s) => new Vector3(px + WIND[0] * 30 + across[0] * s * 125, top + 1, pz + WIND[1] * 30 + across[1] * s * 125));
  group.add(createFlag(new Vector3(px, flagTop, pz), WIND, shaftRadius(flagTop), (POLE_BASE_RADIUS - POLE_TOP_RADIUS) / shaft, floods));

  return { group, footprints: [footprintFromRing(outline)] };
}

/** "DÖVLƏT BAYRAĞI MEYDANI" (State Flag Square) in white capitals on two lines, `width` meters across. */
function nameSign(width: number): Mesh {
  const canvas = document.createElement('canvas');
  canvas.width = 2048;
  canvas.height = 640;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#ffffff';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = 'bold 250px Georgia, "Times New Roman", serif';
  ctx.fillText('DÖVLƏT BAYRAĞI', 1024, 175, 2000);
  ctx.fillText('MEYDANI', 1024, 470, 2000);
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  texture.anisotropy = 4;
  const material = new MeshStandardMaterial({ map: texture, alphaTest: 0.5, roughness: 0.4, metalness: 0.2, color: 0xe8e8e4 });
  const mesh = new Mesh(new PlaneGeometry(width, (width * 640) / 2048), material);
  mesh.name = 'flag-square-name';
  return mesh;
}

/**
 * A ring moved outward by d meters (inward if negative), mitered at the
 * corners. The ring is counterclockwise in x/z, so edge normals (dz, -dx) point out.
 */
function offsetRing(ring: V2[], d: number): V2[] {
  const n = ring.length;
  return ring.map(([x, z], i) => {
    const [ax, az] = ring[(i + n - 1) % n];
    const [bx, bz] = ring[(i + 1) % n];
    const l0 = Math.hypot(x - ax, z - az) || 1;
    const l1 = Math.hypot(bx - x, bz - z) || 1;
    const n0: V2 = [(z - az) / l0, -(x - ax) / l0];
    const n1: V2 = [(bz - z) / l1, -(bx - x) / l1];
    let mx = n0[0] + n1[0];
    let mz = n0[1] + n1[1];
    const ml = Math.hypot(mx, mz) || 1;
    mx /= ml;
    mz /= ml;
    const k = d / Math.max(mx * n1[0] + mz * n1[1], 0.4);
    return [x + mx * k, z + mz * k];
  });
}

/**
 * The square's lamps: a dark post that opens into a heart-shaped loop, with an
 * arm on each side carrying a flat lamp head, as on the State Flag Square.
 * Lined up a few meters in from the upper square's edge.
 */
function squareLamps(platform: V2[], y: number): Group {
  const metal: BufferGeometry[] = [];
  const tube = (pts: [number, number][], r: number) => {
    for (let i = 0; i + 1 < pts.length; i++) {
      const a = new Vector3(pts[i][0], pts[i][1], 0);
      const b = new Vector3(pts[i + 1][0], pts[i + 1][1], 0);
      const len = a.distanceTo(b);
      const g = new CylinderGeometry(r, r, len + r, 6, 1, true);
      g.translate(0, len / 2, 0);
      g.applyQuaternion(new Quaternion().setFromUnitVectors(new Vector3(0, 1, 0), b.clone().sub(a).normalize()));
      g.translate(a.x, a.y, a.z);
      metal.push(g);
    }
  };
  tube([[0, 0], [0, 6.4]], 0.1);
  metal.push(new CylinderGeometry(0.2, 0.24, 0.8, 8).translate(0, 0.4, 0));
  for (const s of [-1, 1]) {
    // One lobe of the heart: out from the post's top and back in to meet above it.
    const lobe: [number, number][] = [];
    for (let i = 0; i <= 8; i++) {
      const t = i / 8;
      const a = -Math.PI / 2 + t * Math.PI * 1.25;
      lobe.push([s * (0.32 + 0.32 * Math.cos(a)) * (1 - 0.35 * (1 - t)), 7.1 + 0.62 * Math.sin(a) + 0.08 * t]);
    }
    lobe[0] = [0, 6.4];
    tube(lobe, 0.045);
    // The arm reaching out from the top of the lobe, rising slightly.
    tube([[s * 0.3, 7.7], [s * 0.9, 7.85], [s * 1.55, 7.95]], 0.045);
  }
  const heads: BufferGeometry[] = [-1, 1].map((s) => new BoxGeometry(0.85, 0.12, 0.3).translate(s * 1.7, 7.95, 0));
  const strip = (list: BufferGeometry[]) => {
    const g = mergeGeometries(list.map((x) => (x.index ? x.toNonIndexed() : x)).map((x) => (x.deleteAttribute('uv'), x)));
    if (!g) throw new Error('Could not build the square lamps');
    return g;
  };

  const spots: { x: number; z: number; angle: number }[] = [];
  const edge = offsetRing(platform, -LAMP_INSET);
  let carry = LAMP_SPACING / 2;
  for (let i = 0; i < edge.length; i++) {
    const [ax, az] = edge[i];
    const [bx, bz] = edge[(i + 1) % edge.length];
    const len = Math.hypot(bx - ax, bz - az);
    while (carry < len) {
      const t = carry / len;
      spots.push({ x: ax + (bx - ax) * t, z: az + (bz - az) * t, angle: -Math.atan2(bz - az, bx - ax) });
      carry += LAMP_SPACING;
    }
    carry -= len;
  }

  const posts = new InstancedMesh(strip(metal), new MeshStandardMaterial({ color: 0x2b2d30, metalness: 0.6, roughness: 0.45 }), spots.length);
  const glow = new MeshStandardMaterial({ color: 0x3a3c40, metalness: 0.4, roughness: 0.4 });
  patchMaterial(glow, 'square-lamp-heads', (shader) => {
    shader.uniforms.cityLights = cityLightUniforms.cityLights;
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float cityLights;')
      .replace(
        '#include <emissivemap_fragment>',
        // The heads glow after dark.
        '#include <emissivemap_fragment>\n\ttotalEmissiveRadiance += vec3( 1.0, 0.86, 0.66 ) * 6.0 * cityLights;',
      );
  });
  const lights = new InstancedMesh(strip(heads), glow, spots.length);
  const m = new Matrix4();
  spots.forEach((p, i) => {
    m.makeRotationY(p.angle).setPosition(p.x, y, p.z);
    posts.setMatrixAt(i, m);
    lights.setMatrixAt(i, m);
  });
  posts.castShadow = true;
  posts.receiveShadow = true;
  const group = new Group();
  group.name = 'flag-square-lamps';
  group.add(posts, lights);
  return group;
}

function poleProfile(y0: number, len: number): ProfilePoint[] {
  const radius = (y: number) => POLE_BASE_RADIUS + (POLE_TOP_RADIUS - POLE_BASE_RADIUS) * (y / len);
  const p: ProfilePoint[] = [
    { r: POLE_BASE_RADIUS + 0.9, y: y0 },
    { r: POLE_BASE_RADIUS + 0.9, y: y0 + 1.2 },
    { r: POLE_BASE_RADIUS + 0.35, y: y0 + 1.6 },
    { r: radius(2.2), y: y0 + 2.2 },
  ];
  // The joints between sections: a faint seam, as in close photos (no flanges show).
  for (let k = 1; k < POLE_SECTIONS; k++) {
    const y = (k / POLE_SECTIONS) * len;
    const r = radius(y);
    p.push({ r, y: y0 + y - 0.12 }, { r: r + 0.025, y: y0 + y - 0.06 }, { r: r + 0.025, y: y0 + y + 0.06 }, { r, y: y0 + y + 0.12 });
  }
  p.push({ r: POLE_TOP_RADIUS, y: y0 + len });
  return p;
}
