import {
  BufferGeometry,
  CanvasTexture,
  Color,
  CylinderGeometry,
  DoubleSide,
  Float32BufferAttribute,
  IcosahedronGeometry,
  MeshStandardMaterial,
  Object3D,
  SRGBColorSpace,
  Vector3,
} from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { TreeSpecies } from '../data/propsData';
import { addLampLight } from '../render/lampLight';
import { patchMaterial } from '../render/patches';

/**
 * Near trees: a trunk with limbs, a dark inner core, and a crown of leaf
 * cards (crossed quads showing a cluster of leaves) from a texture atlas
 * painted in code at startup. Card normals point out from the crown's middle,
 * so the crown is lit as one volume while its edges stay leafy and see-through.
 */

export interface Blob {
  x: number;
  y: number;
  z: number;
  r: number;
  ry?: number;
}

export interface CrownSpec {
  trunk: { height: number; radius: number };
  blobs: Blob[];
  cards: number;
  cardSize: [number, number];
  /** 0: cards face outward; 1: cards lie flat (pine tiers). */
  flat: number;
  tile: number; // atlas tile
  leaf: string; // core and far-version color
  bark: string;
  limbs: 'spread' | 'tiers' | 'none' | 'twisted';
  /** Cards stand upright with the tile's top edge up (cypress sprays) instead of turned at random. */
  upright?: boolean;
  /** Size of the dark inner core relative to the lobes (default 0.5; 0 for none). */
  core?: number;
  /** The core's color as a share of the leaf color (default 0.58); lighter where leaves are sparse. */
  coreShade?: number;
}

// ---------------------------------------------------------------------------
// Leaf atlas: 2 x 2 tiles of 512 px (plane tree, pine, cypress, olive).

const TILE = 512;

function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A random point in the tile's leafy disc, denser toward the middle. */
function discPoint(r: () => number, spread = 0.43): [number, number] {
  const a = r() * Math.PI * 2;
  const d = Math.sqrt(r()) * spread * TILE;
  return [TILE / 2 + Math.cos(a) * d, TILE / 2 + Math.sin(a) * d];
}

function twigs(g: CanvasRenderingContext2D, r: () => number, count: number, color: string, width: number): [number, number][] {
  const tips: [number, number][] = [];
  g.strokeStyle = color;
  g.lineCap = 'round';
  for (let i = 0; i < count; i++) {
    const a = r() * Math.PI * 2;
    let x = TILE / 2 + Math.cos(a) * TILE * 0.05;
    let y = TILE / 2 + Math.sin(a) * TILE * 0.05;
    let dir = a + (r() - 0.5) * 0.6;
    g.lineWidth = width;
    g.beginPath();
    g.moveTo(x, y);
    const steps = 6;
    for (let k = 0; k < steps; k++) {
      dir += (r() - 0.5) * 0.5;
      x += Math.cos(dir) * TILE * 0.06;
      y += Math.sin(dir) * TILE * 0.06;
      g.lineTo(x, y);
      tips.push([x, y]);
    }
    g.stroke();
  }
  return tips;
}

function paintPlaneTree(g: CanvasRenderingContext2D, r: () => number): void {
  twigs(g, r, 9, '#4a3b2c', 3);
  const leaves = 420;
  for (let i = 0; i < leaves; i++) {
    const [x, y] = discPoint(r);
    const s = 13 + r() * 12;
    const rot = r() * Math.PI * 2;
    // Back leaves darker, front leaves lighter: drawn in that order.
    const light = 18 + (i / leaves) * 22 + r() * 8;
    g.fillStyle = `hsl(${82 + r() * 18}, ${38 + r() * 18}%, ${light}%)`;
    g.save();
    g.translate(x, y);
    g.rotate(rot);
    g.beginPath();
    // Palmate leaf with five pointed lobes.
    for (let k = 0; k <= 60; k++) {
      const t = (k / 60) * Math.PI * 2;
      const lobe = Math.pow(Math.abs(Math.cos(2.5 * t)), 0.7);
      const rr = s * (0.5 + 0.5 * lobe) * (t > Math.PI * 0.85 && t < Math.PI * 1.15 ? 0.6 : 1);
      g.lineTo(Math.cos(t) * rr, Math.sin(t) * rr);
    }
    g.closePath();
    g.fill();
    g.restore();
  }
}

function paintPine(g: CanvasRenderingContext2D, r: () => number): void {
  const tips = twigs(g, r, 8, '#3d3024', 4);
  g.lineCap = 'round';
  const tufts = 120;
  for (let i = 0; i < tufts; i++) {
    const [cx, cy] = i < tips.length && r() < 0.7 ? tips[i] : discPoint(r, 0.4);
    const n = 34;
    const base = 18 + (i / tufts) * 14;
    for (let k = 0; k < n; k++) {
      const a = r() * Math.PI * 2;
      const len = 14 + r() * 20;
      g.strokeStyle = `hsl(${105 + r() * 25}, ${30 + r() * 15}%, ${base + r() * 10}%)`;
      g.lineWidth = 1.4 + r();
      g.beginPath();
      g.moveTo(cx, cy);
      g.lineTo(cx + Math.cos(a) * len, cy + Math.sin(a) * len);
      g.stroke();
    }
  }
}

/**
 * Cypress: an upright spray of scale-leaf sprigs, flame-shaped with its tip at the top of the
 * tile (the cards stand with that edge up). Sprigs bunch into clumps with gaps between them, so
 * the outline is ragged rather than a clean disc.
 */
function paintCypress(g: CanvasRenderingContext2D, r: () => number): void {
  // Half-width of the flame at height t (0 top, 1 bottom), as a fraction of the tile.
  const flame = (t: number): number => 0.36 * Math.pow(Math.sin(Math.PI * Math.min(t * 0.92 + 0.04, 1)), 0.8) * (0.55 + 0.45 * t);
  const clumps: [number, number, number][] = [];
  for (let i = 0; i < 46; i++) {
    const t = 0.06 + 0.88 * Math.pow(r(), 0.85);
    const w = flame(t) * (r() * 2 - 1) * 0.85;
    clumps.push([TILE * (0.5 + w), TILE * t, TILE * (0.05 + 0.05 * r()) * (0.6 + 0.6 * t)]);
  }
  clumps.sort((a, b) => a[2] - b[2]); // small (top) clumps last, so the tip stays crisp
  g.lineCap = 'round';
  clumps.forEach(([cx, cy, size], i) => {
    // The sprig's stem, angled up and out from the spray's middle.
    const lean = (cx - TILE / 2) / TILE;
    g.strokeStyle = '#2a2a1c';
    g.lineWidth = 1.5;
    g.beginPath();
    g.moveTo(cx - lean * size * 1.5, cy + size * 0.9);
    g.lineTo(cx, cy);
    g.stroke();
    const n = 150;
    for (let k = 0; k < n; k++) {
      // Scale leaves packed along short twigs that fan upward.
      const a = -Math.PI / 2 + lean * 2.2 + (r() - 0.5) * 2.2;
      const d = Math.pow(r(), 0.7) * size;
      const x = cx + Math.cos(a) * d;
      const y = cy + Math.sin(a) * d * 1.25;
      const s = 2.2 + r() * 3.2;
      const light = 13 + (k / n) * 10 + (i / clumps.length) * 6 + r() * 7;
      g.fillStyle = `hsl(${100 + r() * 30}, ${26 + r() * 16}%, ${light}%)`;
      g.beginPath();
      g.ellipse(x, y, s * 0.6, s, a + Math.PI / 2 + (r() - 0.5) * 0.6, 0, Math.PI * 2);
      g.fill();
    }
  });
}

function paintOlive(g: CanvasRenderingContext2D, r: () => number): void {
  twigs(g, r, 10, '#5a4b3a', 2.5);
  const n = 380;
  for (let i = 0; i < n; i++) {
    const [x, y] = discPoint(r);
    const len = 14 + r() * 10;
    const silver = r() < 0.35;
    g.fillStyle = silver
      ? `hsl(${70 + r() * 20}, ${8 + r() * 10}%, ${52 + r() * 12}%)`
      : `hsl(${72 + r() * 18}, ${16 + r() * 14}%, ${26 + (i / n) * 18 + r() * 8}%)`;
    g.beginPath();
    g.ellipse(x, y, len, 2.6 + r() * 1.6, r() * Math.PI, 0, Math.PI * 2);
    g.fill();
  }
}

function leafAtlas(): CanvasTexture {
  const c = document.createElement('canvas');
  c.width = TILE * 2;
  c.height = TILE * 2;
  const g = c.getContext('2d')!;
  const painters = [paintPlaneTree, paintPine, paintCypress, paintOlive];
  painters.forEach((paint, k) => {
    g.save();
    g.translate((k % 2) * TILE, Math.floor(k / 2) * TILE);
    g.beginPath();
    g.rect(4, 4, TILE - 8, TILE - 8); // keep tiles apart so mipmaps don't bleed
    g.clip();
    paint(g, rng(1234 + k * 977));
    g.restore();
  });
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

// ---------------------------------------------------------------------------
// Materials.

let leafMat: MeshStandardMaterial | null = null;

/** Leaf cards: alpha-tested, two-sided, keeping the crown's outward normals on both sides. */
export function leafMaterial(): MeshStandardMaterial {
  if (leafMat) return leafMat;
  const m = new MeshStandardMaterial({ map: leafAtlas(), alphaTest: 0.5, side: DoubleSide, vertexColors: true, roughness: 1, metalness: 0, envMapIntensity: 0.7 });
  patchMaterial(m, 'leaf-cards', (shader) => {
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <map_fragment>',
        /* glsl */ `#include <map_fragment>
#ifdef USE_MAP
	// Mipmaps average alpha away, so distant crowns would thin out: push it back up.
	vec2 leafTexel = vMapUv * vec2( textureSize( map, 0 ) );
	float leafLod = max( 0.5 * log2( max( dot( dFdx( leafTexel ), dFdx( leafTexel ) ), dot( dFdy( leafTexel ), dFdy( leafTexel ) ) ) ), 0.0 );
	diffuseColor.a *= 1.0 + leafLod * 0.3;
#endif
	// Cards seen edge-on would show as streaks: fade them out.
	vec3 leafFaceN = normalize( cross( dFdx( vViewPosition ), dFdy( vViewPosition ) ) );
	diffuseColor.a *= smoothstep( 0.1, 0.35, abs( dot( leafFaceN, normalize( vViewPosition ) ) ) );`,
      )
      .replace(
        '#include <normal_fragment_begin>',
        /* glsl */ `#include <normal_fragment_begin>
#ifdef DOUBLE_SIDED
	normal *= faceDirection; // undo the back-face flip: both sides face out of the crown
#endif`,
      );
  });
  // Crowns over a lit street glow from below.
  addLampLight(m, { perVertex: true, strength: 0.5 });
  leafMat = m;
  return m;
}

let woodMat: MeshStandardMaterial | null = null;
export function woodMaterial(): MeshStandardMaterial {
  if (!woodMat) {
    woodMat = new MeshStandardMaterial({ vertexColors: true, roughness: 0.92, metalness: 0 });
    addLampLight(woodMat, { perVertex: true, strength: 0.8 });
  }
  return woodMat;
}

// ---------------------------------------------------------------------------
// Geometry.

function withColor(g: BufferGeometry, color: Color | ((p: Vector3) => Color)): BufferGeometry {
  const ng = g.index ? g.toNonIndexed() : g;
  ng.deleteAttribute('uv');
  const pos = ng.getAttribute('position');
  const colors = new Float32Array(pos.count * 3);
  const p = new Vector3();
  for (let i = 0; i < pos.count; i++) {
    const c = typeof color === 'function' ? color(p.fromBufferAttribute(pos, i)) : color;
    colors.set([c.r, c.g, c.b], i * 3);
  }
  ng.setAttribute('color', new Float32BufferAttribute(colors, 3));
  return ng;
}

const helper = new Object3D();
const UP = new Vector3(0, 1, 0);

/** A tapered branch from a to b, radius r0 at a and r1 at b. */
function branch(a: Vector3, b: Vector3, r0: number, r1: number, sides: number): BufferGeometry {
  const len = a.distanceTo(b);
  const g = new CylinderGeometry(r1, r0, len, sides, 1, true).translate(0, len / 2, 0);
  helper.position.copy(a);
  helper.quaternion.setFromUnitVectors(UP, b.clone().sub(a).normalize());
  helper.scale.set(1, 1, 1);
  helper.updateMatrix();
  return g.applyMatrix4(helper.matrix);
}

function crownBounds(blobs: Blob[]): { center: Vector3; top: number; bottom: number; radius: number } {
  const top = Math.max(...blobs.map((b) => b.y + (b.ry ?? b.r)));
  const bottom = Math.min(...blobs.map((b) => b.y - (b.ry ?? b.r)));
  const radius = Math.max(...blobs.map((b) => Math.hypot(b.x, b.z) + b.r));
  return { center: new Vector3(0, (top + bottom) / 2, 0), top, bottom, radius };
}

/** Trunk, limbs and the dark inner core of the crown (vertex colored, opaque). */
export function woodGeometry(spec: CrownSpec, seed: number): BufferGeometry {
  const r = rng(seed);
  const bark = new Color(spec.bark);
  const core = new Color(spec.leaf).multiplyScalar(spec.coreShade ?? 0.58);
  const { trunk, blobs } = spec;
  const parts: BufferGeometry[] = [];
  const base = new Vector3(0, -0.3, 0);
  const top = new Vector3(0, trunk.height, 0);
  parts.push(withColor(branch(base, top, trunk.radius, trunk.radius * 0.72, 7), bark));

  const limb = (a: Vector3, b: Vector3, r0: number, r1: number): void => {
    parts.push(withColor(branch(a, b, r0, r1, 4), bark));
  };
  if (spec.limbs === 'spread' || spec.limbs === 'twisted') {
    // Main limbs fork from the trunk top toward the crown's lobes, with twigs off their ends.
    const crown = blobs.slice(0, spec.limbs === 'twisted' ? 3 : 5);
    for (const b of crown) {
      const tip = new Vector3(b.x * 0.75, b.y - (b.ry ?? b.r) * 0.15, b.z * 0.75);
      const mid = top.clone().lerp(tip, 0.5).add(new Vector3((r() - 0.5) * 0.5, 0, (r() - 0.5) * 0.5));
      limb(top, mid, trunk.radius * 0.62, trunk.radius * 0.42);
      limb(mid, tip, trunk.radius * 0.42, trunk.radius * 0.15);
    }
  } else if (spec.limbs === 'tiers') {
    // Pine: whorls of limbs up the trunk, reaching out and slightly up.
    const crownTop = Math.max(...blobs.map((b) => b.y + (b.ry ?? b.r)));
    // How far the crown spreads at height y, so no limb pokes out of it.
    const spread = (y: number) => Math.max(0, ...blobs.map((b) => { const t = (y - b.y) / (b.ry ?? b.r); return t * t < 1 ? b.r * Math.sqrt(1 - t * t) : 0; }));
    limb(top, new Vector3(0, crownTop * 0.8, 0), trunk.radius * 0.72, 0.04);
    for (let y = trunk.height * 0.85; y < crownTop * 0.8; y += 0.9) {
      const n = 2;
      const reach = Math.min(1.2 + (1 - y / crownTop) * 2.2, spread(y + 0.5) * 0.75);
      for (let k = 0; k < n; k++) {
        const a = r() * Math.PI * 2;
        const from = new Vector3(0, y, 0);
        limb(from, new Vector3(Math.cos(a) * reach, y + 0.35 + r() * 0.4, Math.sin(a) * reach), 0.09 * (1 - y / crownTop) + 0.03, 0.02);
      }
    }
  }

  // Inner core: the lobes shrunk, dark, so the crown never looks hollow.
  // Lumpy and rounded, so where it shows through the leaves it reads as shade, not a gem.
  const k = spec.core ?? 0.5;
  const { bottom: crownBottom, top: crownTop } = crownBounds(blobs);
  if (k > 0) blobs.forEach((b) => {
    // Rounder only where the leaves are thin enough for it to show (it costs vertices in every tree).
    const g = new IcosahedronGeometry(1, spec.upright || spec.limbs === 'twisted' ? 1 : 0);
    const pos = g.getAttribute('position');
    const p = new Vector3();
    for (let i = 0; i < pos.count; i++) {
      p.fromBufferAttribute(pos, i);
      const bump = 0.85 + 0.3 * Math.abs(Math.sin(p.x * 5.1 + seed) * Math.cos(p.y * 4.3 - p.z * 3.7));
      pos.setXYZ(i, p.x * b.r * k * bump + b.x, p.y * (b.ry ?? b.r) * k * 1.1 * bump + b.y, p.z * b.r * k * bump + b.z);
    }
    // Normals stay the sphere's (smooth), so light wraps round the lumps.
    // Darker low in the crown, as the leaves are.
    parts.push(withColor(g, (q) => core.clone().multiplyScalar(0.7 + 0.45 * Math.min(Math.max((q.y - crownBottom) / Math.max(crownTop - crownBottom, 1e-3), 0), 1))));
  });
  const merged = mergeGeometries(parts);
  if (!merged) throw new Error('Could not merge tree wood');
  return merged;
}

/** The crown's leaf cards. */
export function leafGeometry(spec: CrownSpec, seed: number): BufferGeometry {
  const r = rng(seed);
  const { blobs } = spec;
  const { center, top, bottom, radius } = crownBounds(blobs);
  // Shared out by each lobe's surface rather than its volume, so small lobes (a crown's tip) aren't bare.
  const volumes = blobs.map((b) => b.r * Math.max(b.r, b.ry ?? b.r));
  const total = volumes.reduce((a, v) => a + v, 0);
  const pos: number[] = [];
  const nrm: number[] = [];
  const uv: number[] = [];
  const col: number[] = [];
  const index: number[] = [];
  const u0 = (spec.tile % 2) * 0.5 + 6 / (TILE * 2);
  const v1 = 1 - Math.floor(spec.tile / 2) * 0.5 - 6 / (TILE * 2);
  const span = 0.5 - 12 / (TILE * 2);
  const p = new Vector3();
  const n = new Vector3();
  const t = new Vector3();
  const b = new Vector3();
  const out = new Vector3();
  const corner = new Vector3();
  const vn = new Vector3();
  for (let i = 0; i < spec.cards; i++) {
    // Pick a lobe by volume, then a point in it, mostly toward its surface.
    let pick = r() * total;
    let blob = blobs[0];
    for (let k = 0; k < blobs.length; k++) {
      pick -= volumes[k];
      if (pick <= 0) {
        blob = blobs[k];
        break;
      }
    }
    const dir = new Vector3(r() * 2 - 1, r() * 2 - 1, r() * 2 - 1);
    if (dir.lengthSq() > 1 || dir.lengthSq() < 1e-4) {
      i--;
      continue;
    }
    dir.normalize();
    // Upright sprays only cover the dense core's surface; others fill the crown more deeply.
    const f = spec.upright ? 0.78 + 0.22 * r() : 0.45 + 0.55 * Math.sqrt(r());
    p.set(blob.x + dir.x * blob.r * f, blob.y + dir.y * (blob.ry ?? blob.r) * f, blob.z + dir.z * blob.r * f);
    out.copy(p).sub(center).normalize();
    // Card facing: outward, tilted at random; pines lie flatter.
    if (spec.upright) {
      // Facing out sideways, the spray's tip up, leaning a little at random.
      n.set(out.x + (r() - 0.5) * 2.2, (r() - 0.5) * 0.3, out.z + (r() - 0.5) * 2.2).normalize();
      t.crossVectors(UP, n).normalize();
      b.crossVectors(n, t);
      const lean = (r() - 0.5) * 0.5;
      const c = Math.cos(lean);
      const sn = Math.sin(lean);
      const t0 = t.clone();
      t.multiplyScalar(c).addScaledVector(b, sn);
      b.multiplyScalar(c).addScaledVector(t0, -sn);
    } else {
      n.set(r() * 2 - 1, r() * 2 - 1, r() * 2 - 1).multiplyScalar(0.9).add(out).lerp(UP, spec.flat * 0.7).normalize();
      t.set(r() - 0.5, r() - 0.5, r() - 0.5).cross(n).normalize();
      b.crossVectors(n, t);
    }
    // No card wider than the lobe it sits in, or small lobes (a pine's tip) wear them like plates.
    const half = Math.min((spec.cardSize[0] + r() * (spec.cardSize[1] - spec.cardSize[0])) / 2, blob.r * 0.6);
    const base = pos.length / 3;
    const corners: [number, number][] = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
    for (const [cx, cy] of corners) {
      corner.copy(p).addScaledVector(t, cx * half).addScaledVector(b, cy * half);
      pos.push(corner.x, corner.y, corner.z);
      vn.copy(corner).sub(center).normalize().lerp(n.dot(out) < 0 ? n.clone().negate() : n, 0.3).normalize();
      nrm.push(vn.x, vn.y, vn.z);
      uv.push(u0 + ((cx + 1) / 2) * span, v1 - span + ((cy + 1) / 2) * span);
      // Ambient occlusion: darker low in the crown and deep inside it.
      const height = (corner.y - bottom) / Math.max(top - bottom, 1e-3);
      const depth = Math.min(corner.clone().sub(center).length() / Math.max(radius, top - center.y), 1);
      const ao = (0.55 + 0.45 * height) * (0.7 + 0.3 * depth);
      col.push(ao, ao, ao);
    }
    index.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new Float32BufferAttribute(nrm, 3));
  g.setAttribute('uv', new Float32BufferAttribute(uv, 2));
  g.setAttribute('color', new Float32BufferAttribute(col, 3));
  g.setIndex(index);
  g.computeBoundingSphere();
  return g;
}

export const CROWNS: Record<TreeSpecies, CrownSpec> = {
  broadleaf: {
    trunk: { height: 3.6, radius: 0.2 },
    blobs: [
      { x: 0, y: 5.6, z: 0, r: 2.5 },
      { x: 1.5, y: 4.9, z: 0.6, r: 1.8 },
      { x: -1.3, y: 5.0, z: -0.9, r: 1.9 },
      { x: 0.3, y: 4.7, z: -1.6, r: 1.6 },
      { x: -0.5, y: 6.7, z: 0.9, r: 1.7 },
      { x: 0.8, y: 4.4, z: 1.6, r: 1.5 },
    ],
    cards: 130,
    cardSize: [1.7, 2.6],
    flat: 0,
    tile: 0,
    leaf: '#4f6b2a',
    bark: '#6b5c4c',
    limbs: 'spread',
  },
  pine: {
    trunk: { height: 4.2, radius: 0.22 },
    blobs: [
      { x: 0, y: 4.6, z: 0, r: 2.6, ry: 1.5 },
      { x: 0.4, y: 6.4, z: 0.2, r: 2.0, ry: 1.4 },
      { x: -0.2, y: 8.0, z: -0.3, r: 1.4, ry: 1.2 },
      { x: 0.1, y: 9.2, z: 0.1, r: 0.8, ry: 0.9 },
    ],
    cards: 130,
    cardSize: [1.4, 2.1],
    flat: 0.3,
    tile: 1,
    leaf: '#2f4a2c',
    bark: '#5b4636',
    limbs: 'tiers',
  },
  cypress: {
    trunk: { height: 1.0, radius: 0.15 },
    blobs: [
      { x: 0, y: 4.6, z: 0, r: 0.95, ry: 3.9 },
      { x: 0.15, y: 3.0, z: 0.1, r: 1.05, ry: 2.2 },
      { x: 0, y: 7.6, z: 0, r: 0.5, ry: 1.2 },
    ],
    cards: 170,
    cardSize: [0.75, 1.1],
    upright: true,
    core: 0.82,
    coreShade: 0.8,
    flat: 0,
    tile: 2,
    leaf: '#26381f',
    bark: '#4d3d30',
    limbs: 'none',
  },
  olive: {
    trunk: { height: 1.4, radius: 0.14 },
    blobs: [
      { x: 0, y: 2.7, z: 0, r: 1.4 },
      { x: 0.8, y: 2.4, z: 0.4, r: 1.0 },
      { x: -0.7, y: 2.5, z: -0.5, r: 1.05 },
    ],
    cards: 90,
    cardSize: [0.95, 1.45],
    core: 0, // olives are airy: no solid core to show through
    flat: 0,
    tile: 3,
    leaf: '#6b7a4a',
    bark: '#6a5a48',
    limbs: 'twisted',
  },
};
