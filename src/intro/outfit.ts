import { BufferGeometry, CylinderGeometry, Float32BufferAttribute, MeshStandardMaterial, SphereGeometry, Vector3 } from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { HEAD, LIMB, REGION } from '../world/peopleBody';
import { PARS } from '../world/peopleShading';
import { patchMaterial } from '../render/patches';

/*
 * What the traveller wears beyond the people's own clothes: a white crew-neck
 * T-shirt showing at the neck and down the front of the open hoodie, the
 * hoodie's silver zip on both open edges, and a white wireless earbud in the
 * ear we see (the left). Posed with the body by the people's pose code.
 * Model space as in peopleBody.ts (facing -Z, +X the person's right).
 */

export interface OutfitLook {
  tee: string;
  zip: string;
  earbud: string;
}

/** Surfaces, per vertex: roughness, metalness, kind (0 cotton, 1 plastic, 2 zip teeth). */
const SURF = { cotton: [0.86, 0, 0], plastic: [0.28, 0, 1], zip: [0.32, 1, 2] } as const;

function finish(g: BufferGeometry, color: string, surf: readonly number[], limb: number): BufferGeometry {
  const n = g.index ? g.toNonIndexed() : g;
  for (const name of Object.keys(n.attributes)) if (name !== 'position' && name !== 'normal') n.deleteAttribute(name);
  const count = n.getAttribute('position').count;
  const c = new Float32Array(count * 3);
  const s = new Float32Array(count * 3);
  const p = new Float32Array(count * 3);
  // sRGB hex to linear (vertex colors are linear).
  const hex = parseInt(color.slice(1), 16);
  const lin = [(hex >> 16) & 255, (hex >> 8) & 255, hex & 255].map((v) => (v / 255) ** 2.2);
  for (let i = 0; i < count; i++) {
    c.set(lin, i * 3);
    s.set(surf, i * 3);
    // Region "phone" has no shaping of its own in the pose code: these move only with their limb.
    p.set([REGION.phone, limb, 0], i * 3);
  }
  n.setAttribute('color', new Float32BufferAttribute(c, 3));
  n.setAttribute('aSurf', new Float32BufferAttribute(s, 3));
  n.setAttribute('aPart', new Float32BufferAttribute(p, 3));
  return n;
}

/** A band lofted through rings round a center line, smooth normals (rings of [y, rx, zf, zb, cz], angle 0 at the front). */
function band(rings: [number, number, number, number, number][], sides: number, dip: (front: number) => number): BufferGeometry {
  const pos: number[] = [];
  for (const [y, rx, zf, zb, cz] of rings) {
    for (let k = 0; k <= sides; k++) {
      const a = (k / sides) * Math.PI * 2;
      const s = Math.sin(a);
      const c = Math.cos(a);
      const front = Math.max(c, 0);
      pos.push(rx * s, y - dip(front), cz - (c > 0 ? zf : zb) * c);
    }
  }
  const idx: number[] = [];
  const cols = sides + 1;
  for (let j = 0; j < rings.length - 1; j++) {
    for (let k = 0; k < sides; k++) {
      const a = j * cols + k;
      const b = a + 1;
      const c = a + cols;
      const d = c + 1;
      // Facing out.
      idx.push(a, c, b, b, c, d);
    }
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** The jacket's front surface (peopleBody.ts torso rings, puffed as the knit is), out by `off`. */
const TORSO: [number, number, number, number][] = [
  // y, rx, zf, squareness
  [0.95, 0.166, 0.1, 2],
  [1.04, 0.159, 0.098, 2],
  [1.13, 0.163, 0.104, 2],
  [1.22, 0.175, 0.114, 2.2],
  [1.3, 0.184, 0.117, 2.3],
  [1.37, 0.188, 0.11, 2.3],
  [1.415, 0.186, 0.1, 2.3],
  [1.455, 0.172, 0.087, 2.2],
  [1.485, 0.135, 0.074, 2],
  [1.505, 0.088, 0.062, 2],
];
function torsoFront(x: number, y: number, off: number): Vector3 {
  let i = 0;
  while (i < TORSO.length - 2 && TORSO[i + 1][0] < y) i++;
  const [y0, rx0, zf0, n0] = TORSO[i];
  const [y1, rx1, zf1, n1] = TORSO[i + 1];
  const t = Math.min(Math.max((y - y0) / (y1 - y0), 0), 1);
  const rx = rx0 + (rx1 - rx0) * t;
  const zf = zf0 + (zf1 - zf0) * t;
  const n = n0 + (n1 - n0) * t;
  const u = Math.min(Math.abs(x) / rx, 0.999);
  const z = -zf * Math.pow(1 - Math.pow(u, n), 1 / n);
  return new Vector3(x, y, z - off);
}

/** A strip on the jacket's front between two edges x0(y) .. x1(y), from y0 up to y1. */
function frontStrip(x0: (y: number) => number, x1: (y: number) => number, y0: number, y1: number, off: number, cols: number, rows: number): BufferGeometry {
  const pos: number[] = [];
  for (let j = 0; j <= rows; j++) {
    const y = y0 + ((y1 - y0) * j) / rows;
    for (let i = 0; i <= cols; i++) {
      const x = x0(y) + ((x1(y) - x0(y)) * i) / cols;
      const p = torsoFront(x, y, off);
      pos.push(p.x, p.y, p.z);
    }
  }
  const idx: number[] = [];
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      const a = j * (cols + 1) + i;
      const b = a + 1;
      const c = a + cols + 1;
      const d = c + 1;
      // Facing forward (-Z).
      idx.push(a, b, c, b, d, c);
    }
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  // Make sure the strip faces forward.
  const nz = g.getAttribute('normal').getZ(Math.floor(g.getAttribute('normal').count / 2));
  if (nz > 0) {
    for (let k = 0; k < idx.length; k += 3) [idx[k + 1], idx[k + 2]] = [idx[k + 2], idx[k + 1]];
    g.setIndex(idx);
    g.computeVertexNormals();
  }
  return g;
}

export function outfitGeometry(look: OutfitLook): BufferGeometry {
  const parts: BufferGeometry[] = [];
  // The T-shirt's crew neck, standing just above the hoodie's neckline, dipping at the front, wrapped round
  // the traveller's neck (face.ts) and turning in against it at the top, so no gap shows between them.
  parts.push(
    finish(
      band(
        [
          [1.5, 0.068, 0.064, 0.068, 0.012],
          [1.522, 0.0635, 0.057, 0.064, 0.013],
          [1.538, 0.0625, 0.054, 0.0635, 0.013],
          [1.546, 0.0625, 0.053, 0.0638, 0.013],
          [1.5475, 0.0595, 0.05, 0.061, 0.013],
          [1.543, 0.0578, 0.0485, 0.0594, 0.013],
        ],
        24,
        (front) => 0.028 * front * front,
      ),
      look.tee,
      SURF.cotton,
      LIMB.trunk,
    ),
  );
  // Down the front, between the hoodie's open edges.
  const edge = (y: number) => 0.045 + 0.028 * Math.min(1, (1.5 - y) / 0.35);
  parts.push(finish(frontStrip((y) => -edge(y), edge, 0.98, 1.495, 0.0068, 8, 18), look.tee, SURF.cotton, LIMB.trunk));
  // The zip's two halves on the open edges.
  for (const side of [-1, 1]) {
    const x0 = (y: number) => side * edge(y) - 0.0045;
    const x1 = (y: number) => side * edge(y) + 0.0045;
    parts.push(finish(frontStrip(x0, x1, 0.96, 1.47, 0.0095, 1, 18), look.zip, SURF.zip, LIMB.trunk));
  }
  // The earbud in the left ear: a rounded bud in the bowl of the ear and its stem down toward the jaw.
  const bud = new SphereGeometry(1, 12, 8).scale(0.0075, 0.0085, 0.0085).translate(-0.0835, HEAD.y - 0.009, -0.004);
  const stem = new CylinderGeometry(0.0029, 0.0032, 0.03, 8, 1).translate(0, -0.015, 0).rotateX(0.28).rotateZ(0.1).translate(-0.0855, HEAD.y - 0.012, -0.007);
  const tipCap = new SphereGeometry(0.0032, 8, 5).translate(0, -0.03, 0).rotateX(0.28).rotateZ(0.1).translate(-0.0855, HEAD.y - 0.012, -0.007);
  for (const g of [bud, stem, tipCap]) parts.push(finish(g, look.earbud, SURF.plastic, LIMB.head));
  const g = mergeGeometries(parts)!;
  g.computeBoundingSphere();
  return g;
}

/** The outfit's material: cotton, glossy plastic, and a metal zip with its teeth. */
export function outfitMaterial(): MeshStandardMaterial {
  const m = new MeshStandardMaterial({ color: '#ffffff', vertexColors: true, roughness: 0.8, envMapIntensity: 0.8 });
  patchMaterial(m, 'intro-outfit', (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${PARS}\nattribute vec3 aSurf;\nvarying vec3 vSurf;\nvarying float vObjY;`)
      .replace(
        '#include <beginnormal_vertex>',
        `#include <beginnormal_vertex>\nmat3 pR;\nvec3 pObj;\nvec3 pPosed = pPose( position, normal, pR, pObj );\nobjectNormal = pR * objectNormal;`,
      )
      .replace('#include <begin_vertex>', '#include <begin_vertex>\ntransformed = pPosed;\nvSurf = aSurf;\nvObjY = position.y;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vSurf;\nvarying float vObjY;')
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
// The zip's teeth, a fine ladder.
float teeth = vSurf.z > 1.5 ? step( 0.5, fract( vObjY * 420.0 ) ) : 1.0;
diffuseColor.rgb *= mix( 0.55, 1.0, teeth );`,
      )
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = vSurf.x;')
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nmetalnessFactor = vSurf.y;');
  });
  return m;
}
