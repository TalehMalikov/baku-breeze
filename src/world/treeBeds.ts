import { BoxGeometry, BufferGeometry, CanvasTexture, Color, CylinderGeometry, Float32BufferAttribute, MeshStandardMaterial, PlaneGeometry, RingGeometry, SRGBColorSpace } from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { TreeBed } from '../data/propsData';
import { addLampLight } from '../render/lampLight';

/**
 * What street trees stand in: a square pit in the sidewalk with a cast-iron
 * grate in a granite frame, a pit of bare soil inside a raised stone curb, or
 * a round limestone planter. Built in the bed's own frame, origin on the
 * ground at the trunk, x along the street.
 */

// A small atlas: the grate, soil and stone, side by side.
const T = 128;

function bedAtlas(): CanvasTexture {
  const c = document.createElement('canvas');
  c.width = T * 3;
  c.height = T;
  const g = c.getContext('2d')!;
  let s = 99;
  const r = () => ((s = (Math.imul(s, 1103515245) + 12345) >>> 0) / 4294967296);
  // Cast iron: rings of slots round a hole for the trunk, worn bright on the bars.
  g.fillStyle = '#2b2a28';
  g.fillRect(0, 0, T, T);
  g.strokeStyle = '#151413';
  g.lineCap = 'round';
  for (let ring = 0; ring < 5; ring++) {
    const rad = T * (0.16 + ring * 0.075);
    const slots = 12 + ring * 6;
    g.lineWidth = 3.2;
    for (let k = 0; k < slots; k++) {
      const a0 = ((k + 0.15) / slots) * Math.PI * 2;
      const a1 = ((k + 0.85) / slots) * Math.PI * 2;
      g.beginPath();
      g.arc(T / 2, T / 2, rad, a0, a1);
      g.stroke();
    }
  }
  g.fillStyle = '#1b1612';
  g.beginPath();
  g.arc(T / 2, T / 2, T * 0.12, 0, Math.PI * 2);
  g.fill();
  g.strokeStyle = '#4a4742';
  g.lineWidth = 3;
  g.strokeRect(2, 2, T - 4, T - 4);
  // Soil: dark crumbly earth with a few dry leaves.
  for (let i = 0; i < 900; i++) {
    const l = 12 + r() * 14;
    g.fillStyle = `hsl(${25 + r() * 15}, ${25 + r() * 15}%, ${l}%)`;
    g.fillRect(T + r() * T, r() * T, 2 + r() * 4, 2 + r() * 4);
  }
  for (let i = 0; i < 30; i++) {
    g.fillStyle = `hsl(${30 + r() * 25}, ${40 + r() * 20}%, ${28 + r() * 18}%)`;
    g.beginPath();
    g.ellipse(T + r() * T, r() * T, 3 + r() * 3, 1.5 + r(), r() * Math.PI, 0, Math.PI * 2);
    g.fill();
  }
  // Stone: pale, finely speckled (tinted per part by vertex color).
  g.fillStyle = '#d8d4cc';
  g.fillRect(T * 2, 0, T, T);
  for (let i = 0; i < 1400; i++) {
    const l = 70 + r() * 25;
    g.fillStyle = `hsl(40, 8%, ${l}%)`;
    g.fillRect(T * 2 + r() * T, r() * T, 1.5, 1.5);
  }
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

/** Sets a part's texture coordinates to one atlas tile (0 grate, 1 soil, 2 stone) and its tint. */
function part(g: BufferGeometry, tile: number, tint: string): BufferGeometry {
  const ng = g.index ? g.toNonIndexed() : g;
  const uv = ng.getAttribute('uv');
  for (let i = 0; i < uv.count; i++) uv.setX(i, (tile + 0.02 + uv.getX(i) * 0.96) / 3);
  const c = new Color(tint);
  const colors = new Float32Array(uv.count * 3);
  for (let i = 0; i < uv.count; i++) colors.set([c.r, c.g, c.b], i * 3);
  ng.setAttribute('color', new Float32BufferAttribute(colors, 3));
  return ng;
}

/** A square frame of stone around a pit, `outer` and `inner` meters across, `h` tall above the ground. */
function frame(outer: number, inner: number, h: number, tint: string): BufferGeometry[] {
  const w = (outer - inner) / 2;
  const parts: BufferGeometry[] = [];
  for (const [x, z, sx, sz] of [
    [0, (inner + w) / 2, outer, w],
    [0, -(inner + w) / 2, outer, w],
    [(inner + w) / 2, 0, w, inner],
    [-(inner + w) / 2, 0, w, inner],
  ]) {
    const box = new BoxGeometry(sx, h + 0.2, sz).translate(x, (h - 0.2) / 2, z);
    box.deleteAttribute('normal');
    parts.push(part(box.toNonIndexed(), 2, tint));
  }
  return parts;
}

function flat(size: number, y: number, tile: number, tint: string): BufferGeometry {
  const g = new PlaneGeometry(size, size).rotateX(-Math.PI / 2).translate(0, y, 0);
  g.deleteAttribute('normal');
  return part(g, tile, tint);
}

export function bedGeometry(bed: TreeBed): BufferGeometry {
  let parts: BufferGeometry[];
  if (bed === 'grate') {
    parts = [...frame(1.62, 1.36, 0.04, '#9c9a94'), flat(1.36, 0.035, 0, '#ffffff')];
  } else if (bed === 'pit') {
    parts = [...frame(1.56, 1.28, 0.13, '#a9a59c'), flat(1.28, 0.05, 1, '#ffffff')];
  } else {
    // A round limestone planter, its rim a little wider than its wall.
    const wall = new CylinderGeometry(0.92, 0.95, 0.62, 20, 1, true).translate(0, 0.21, 0);
    const inner = new CylinderGeometry(0.8, 0.8, 0.5, 20, 1, true).translate(0, 0.27, 0).scale(-1, 1, 1); // facing in
    const rim = new RingGeometry(0.79, 0.97, 20, 1).rotateX(-Math.PI / 2).translate(0, 0.52, 0);
    const soil = new CylinderGeometry(0.8, 0.8, 0.01, 20, 1).translate(0, 0.44, 0);
    for (const g of [wall, inner, rim, soil]) g.deleteAttribute('normal');
    parts = [part(wall, 2, '#e0d6c0'), part(inner, 2, '#a89f8c'), part(rim, 2, '#ece4d0'), part(soil, 1, '#ffffff')];
  }
  const merged = mergeGeometries(parts.map((p) => (p.index ? p.toNonIndexed() : p)));
  if (!merged) throw new Error('Could not merge tree bed');
  merged.computeVertexNormals();
  return merged;
}

let material: MeshStandardMaterial | null = null;
export function bedMaterial(): MeshStandardMaterial {
  if (material) return material;
  material = new MeshStandardMaterial({ map: bedAtlas(), vertexColors: true, roughness: 0.88, metalness: 0, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 });
  addLampLight(material, { perVertex: true, strength: 0.8 });
  return material;
}
