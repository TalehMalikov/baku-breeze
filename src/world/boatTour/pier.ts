import { CanvasTexture, Group, Mesh, MeshStandardMaterial, PlaneGeometry, SRGBColorSpace, type BufferGeometry } from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { QUALITY } from '../../render/quality';
import { DRAPE_LIFT } from '../surfaces';
import type { Terrain } from '../terrain';
import { CYCLE, PIER, PONTOON } from './route';
import { ShipBuilder, type Finish, type P3 } from './shipBuilder';

/*
 * The landing at the pier in front of the Sea Terminal: a steel pontoon moored
 * along the pier's outer arm for the boat to lie against, with fenders, bollards
 * and lamps; stainless rails along the pier; the aluminium gangway that swings
 * down onto the boat's gate; and on the quay at the pier's root, the ticket
 * kiosk (KASSA) with the trip's price board and a lane of queue posts.
 */

const STEEL_DARK: Finish = { color: 0x3a3d40, rough: 0.6, metal: 0.3 };
const STEEL: Finish = { color: 0xb9bdc1, rough: 0.28, metal: 0.85 };
const ALU: Finish = { color: 0xc7cacc, rough: 0.35, metal: 0.8 };
const DECK: Finish = { color: 0x6b6c69, rough: 0.9 };
const YELLOW: Finish = { color: 0xd4a91a, rough: 0.6 };
const RUBBER: Finish = { color: 0x141414, rough: 0.85 };
const WHITE: Finish = { color: 0xeeeae2, rough: 0.45 };
const BLUE: Finish = { color: 0x0f4f97, rough: 0.4 };
const GLASS: Finish = { color: 0x1a2228, rough: 0.08, emit: 0xffd9a0, night: 1.2 };
const DARK: Finish = { color: 0x24262a, rough: 0.55 };
const LANTERN: Finish = { color: 0xf4f1ea, rough: 0.3, emit: 0xfff0d8, night: 5 };

/** Kiosk and board positions on the quay (world), for the people and the ticket prompt. */
export const KIOSK = { x: 1688.2, z: -744.6, yaw: -1.0 };
export const BOARD = { x: 1691.4, z: -746.6, yaw: 0.35 };

export interface Landing {
  group: Group;
  /** The gangway, hinged on the pontoon: rotation.z tilts it (0 level, negative raises its far end), scale.x sizes it. */
  gangway: Mesh;
  /** Its hinge (world) and the pontoon's deck height. */
  hinge: P3;
  deckY: number;
  /** The board's and kiosk sign's material, lit after dark (set emissiveIntensity). */
  signs: MeshStandardMaterial;
}

/** Turns a local (x, z) in a frame at (cx, cz) turned `yaw` into world. */
function frame(cx: number, cz: number, yaw: number) {
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  return (x: number, y: number, z: number): P3 => [cx + x * c + z * s, y, cz - x * s + z * c];
}

/** The price board and kiosk sign, painted once into a canvas. */
function paintSigns(): CanvasTexture {
  const W = 1024;
  const H = 1024;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const g = canvas.getContext('2d')!;
  // Board (top half): Boulevard blue with white lettering.
  g.fillStyle = '#0d4c92';
  g.fillRect(0, 0, W, 760);
  g.fillStyle = '#ffffff';
  g.textAlign = 'center';
  g.font = 'bold 64px Arial, Helvetica, sans-serif';
  g.fillText('DƏNİZ GƏZİNTİSİ', W / 2, 92);
  g.font = '38px Arial, Helvetica, sans-serif';
  g.fillText('BOAT TRIP  ·  МОРСКАЯ ПРОГУЛКА', W / 2, 146);
  g.fillRect(70, 176, W - 140, 4);
  g.font = 'italic bold 92px Georgia, "Times New Roman", serif';
  g.fillText('Mirvari', W / 2, 282);
  g.textAlign = 'left';
  g.font = '44px Arial, Helvetica, sans-serif';
  const rows: [string, string][] = [
    ['Bilet  /  Ticket', '5 AZN'],
    ['VIP, 3-cü mərtəbə  /  top deck', '10 AZN'],
    ['6 yaşadək uşaqlar  /  under 6', 'pulsuz'],
  ];
  rows.forEach(([a, b], i) => {
    const y = 380 + i * 78;
    g.fillText(a, 70, y);
    g.textAlign = 'right';
    g.font = 'bold 48px Arial, Helvetica, sans-serif';
    g.fillText(b, W - 70, y);
    g.textAlign = 'left';
    g.font = '44px Arial, Helvetica, sans-serif';
  });
  g.fillRect(70, 600, W - 140, 3);
  g.textAlign = 'center';
  g.font = '40px Arial, Helvetica, sans-serif';
  g.fillText(`Hər ${CYCLE / 60} dəqiqədən bir  ·  every ${CYCLE / 60} min`, W / 2, 668);
  g.fillText('10:00 – 23:00', W / 2, 726);
  // Kiosk sign (bottom strip): white band with blue letters.
  g.fillStyle = '#f2f0ea';
  g.fillRect(0, 780, W, 200);
  g.fillStyle = '#0d4c92';
  g.font = 'bold 120px Arial, Helvetica, sans-serif';
  g.fillText('KASSA', W / 2, 922);
  const tex = new CanvasTexture(canvas);
  tex.colorSpace = SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

export function createLanding(terrain: Terrain, shipMaterial: MeshStandardMaterial): Landing {
  const group = new Group();
  group.name = 'boat-landing';
  const b = new ShipBuilder();
  const top = (x: number, z: number) => terrain.heightAt(x, z) + DRAPE_LIFT;

  // The pontoon, its deck level with the pier beside it.
  const P = frame(PONTOON.x, PONTOON.z, PONTOON.yaw);
  const hl = PONTOON.length / 2;
  const hw = PONTOON.width / 2;
  const deckY = top(PONTOON.x + 2.5, PONTOON.z);
  const low = -0.4;
  const [pc, ps] = [Math.cos(PONTOON.yaw), Math.sin(PONTOON.yaw)];
  b.use(STEEL_DARK);
  b.quad(P(-hw, low, -hl), P(-hw, low, hl), P(-hw, deckY, hl), P(-hw, deckY, -hl), [-pc, 0, ps]);
  b.quad(P(hw, low, -hl), P(hw, low, hl), P(hw, deckY, hl), P(hw, deckY, -hl), [pc, 0, -ps]);
  b.quad(P(-hw, low, -hl), P(hw, low, -hl), P(hw, deckY, -hl), P(-hw, deckY, -hl), [-ps, 0, -pc]);
  b.quad(P(-hw, low, hl), P(hw, low, hl), P(hw, deckY, hl), P(-hw, deckY, hl), [ps, 0, pc]);
  b.use(DECK);
  b.quad(P(-hw, deckY, -hl), P(hw, deckY, -hl), P(hw, deckY, hl), P(-hw, deckY, hl), [0, 1, 0]);
  b.use(YELLOW);
  for (const x of [-hw + 0.04, hw - 0.16]) b.quad(P(x, deckY + 0.005, -hl), P(x + 0.12, deckY + 0.005, -hl), P(x + 0.12, deckY + 0.005, hl), P(x, deckY + 0.005, hl), [0, 1, 0]);
  // A rubber fender band and hanging cylinder fenders on the boat's side.
  b.use(RUBBER);
  b.box(P(-hw - 0.08, deckY - 0.25, 0), [0.16, 0.3, PONTOON.length], PONTOON.yaw);
  for (let z = -hl + 1.5; z <= hl - 1.4; z += 3.2) b.tube(P(-hw - 0.24, deckY - 0.3, z), P(-hw - 0.24, deckY - 1.5, z), 0.2, 0.2, 8, true);
  // Bollards along the edge, rails at the ends, two lamps on the pier side.
  b.use(DARK);
  for (const z of [-hl + 0.8, -4, 6, hl - 0.8]) {
    b.tube(P(-hw + 0.35, deckY, z), P(-hw + 0.35, deckY + 0.45, z), 0.13, 0.12, 8);
    b.tube(P(-hw + 0.35, deckY + 0.45, z), P(-hw + 0.35, deckY + 0.52, z), 0.19, 0.19, 8, true);
  }
  b.use(STEEL);
  for (const z of [-hl + 0.05, hl - 0.05]) {
    for (const k of [1.05, 0.55]) b.bar(P(-hw + 0.3, deckY + k, z), P(hw - 0.05, deckY + k, z), k > 1 ? 0.05 : 0.03);
    for (let x = -hw + 0.3; x <= hw; x += 1.2) b.bar(P(x, deckY, z), P(x, deckY + 1.05, z), 0.045);
  }
  for (const z of [-hl + 3, hl - 3]) {
    b.use(DARK);
    b.tube(P(hw - 0.3, deckY, z), P(hw - 0.3, deckY + 4.2, z), 0.07, 0.05, 6);
    b.use(LANTERN);
    b.box(P(hw - 0.3, deckY + 4.25, z), [0.3, 0.32, 0.3], PONTOON.yaw);
    b.use(DARK);
    b.box(P(hw - 0.3, deckY + 4.45, z), [0.42, 0.06, 0.42], PONTOON.yaw);
  }

  // Rails along both edges of the pier (not where the pontoon lies against it), posts every 1.5 m.
  const pierHalf = 1.25;
  b.use(STEEL);
  for (let i = 0; i + 1 < PIER.length; i++) {
    const [ax, az] = PIER[i];
    const [bx, bz] = PIER[i + 1];
    const len = Math.hypot(bx - ax, bz - az);
    const ux = (bx - ax) / len;
    const uz = (bz - az) / len;
    for (const side of [1, -1]) {
      // side 1: right going out (west on the last arm, where the pontoon lies: no rail there).
      if (i === 1 && side === 1) continue;
      const ox = -uz * side * (pierHalf - 0.06);
      const oz = ux * side * (pierHalf - 0.06);
      const start = i === 0 ? 4.5 : 0;
      const n = Math.max(1, Math.round((len - start) / 1.5));
      for (let k = 0; k <= n; k++) {
        const t = start + ((len - start) * k) / n;
        const x = ax + ux * t + ox;
        const z = az + uz * t + oz;
        const y = top(x, z);
        b.bar([x, y, z], [x, y + 1.05, z], 0.045);
        if (k < n) {
          const t2 = start + ((len - start) * (k + 1)) / n;
          const x2 = ax + ux * t2 + ox;
          const z2 = az + uz * t2 + oz;
          const y2 = top(x2, z2);
          b.bar([x, y + 1.05, z], [x2, y2 + 1.05, z2], 0.05);
          b.bar([x, y + 0.55, z], [x2, y2 + 0.55, z2], 0.03);
        }
      }
    }
  }
  // Low bollard lights along the pier.
  for (let i = 0; i + 1 < PIER.length; i++) {
    const [ax, az] = PIER[i];
    const [bx, bz] = PIER[i + 1];
    const len = Math.hypot(bx - ax, bz - az);
    for (let t = i === 0 ? 8 : 4; t < len; t += 9) {
      const x = ax + ((bx - ax) * t) / len + ((bz - az) / len) * 1.0;
      const z = az + ((bz - az) * t) / len - ((bx - ax) / len) * 1.0;
      const y = top(x, z);
      b.use(DARK);
      b.tube([x, y, z], [x, y + 0.75, z], 0.08, 0.08, 6);
      b.use(LANTERN);
      b.tube([x, y + 0.6, z], [x, y + 0.72, z], 0.085, 0.085, 6);
    }
  }

  // The ticket kiosk: a white booth with a blue base, a glazed counter facing the pier's root, flat roof.
  const K = frame(KIOSK.x, KIOSK.z, KIOSK.yaw);
  const ky = top(KIOSK.x, KIOSK.z);
  const [kw, kd, kh] = [1.25, 0.95, 2.6];
  b.use(BLUE);
  b.box(K(0, ky + 0.35, 0), [kw * 2, 0.7, kd * 2], KIOSK.yaw);
  b.use(WHITE);
  b.box(K(0, ky + 0.7 + (kh - 0.7) / 2, 0.25), [kw * 2, kh - 0.7, kd * 2 - 0.5], KIOSK.yaw);
  // Front (local -z): counter, window, frame posts.
  b.use(WHITE);
  b.box(K(0, ky + 1.0, -kd + 0.18), [kw * 2, 0.06, 0.5], KIOSK.yaw);
  b.use(GLASS);
  b.quad(K(-kw + 0.1, ky + 1.05, -kd + 0.25), K(kw - 0.1, ky + 1.05, -kd + 0.25), K(kw - 0.1, ky + 2.2, -kd + 0.25), K(-kw + 0.1, ky + 2.2, -kd + 0.25), [-Math.sin(KIOSK.yaw), 0, -Math.cos(KIOSK.yaw)]);
  b.use(WHITE);
  for (const x of [-kw + 0.05, 0, kw - 0.05]) b.box(K(x, ky + 1.62, -kd + 0.24), [0.08, 1.15, 0.06], KIOSK.yaw);
  b.box(K(0, ky + 2.4, -kd + 0.25), [kw * 2, 0.4, 0.04], KIOSK.yaw);
  // Roof with an overhang over the counter.
  b.use(DARK);
  b.box(K(0, ky + kh + 0.08, -0.15), [kw * 2 + 0.4, 0.16, kd * 2 + 0.5], KIOSK.yaw);
  b.use(LANTERN);
  b.box(K(0, ky + kh - 0.005, -kd - 0.25), [kw * 2 - 0.2, 0.01, 0.08], KIOSK.yaw);

  // The price board on two legs beside the pier's root.
  const B = frame(BOARD.x, BOARD.z, BOARD.yaw);
  const by = top(BOARD.x, BOARD.z);
  b.use(DARK);
  for (const x of [-0.55, 0.55]) b.box(B(x, by + 0.9, 0), [0.07, 1.8, 0.07], BOARD.yaw);
  b.use(BLUE);
  b.box(B(0, by + 1.55, 0.04), [1.3, 1.1, 0.06], BOARD.yaw);

  // Queue posts: a lane leading onto the pier from the kiosk.
  const lane: [number, number][] = [];
  for (let t = 0; t <= 4; t++) lane.push([1690.4 + t * 1.05, -746.4 - t * 0.35]);
  b.use(STEEL);
  for (const [x, z] of lane) {
    for (const off of [-0.55, 0.55]) {
      const px = x + off * 0.32;
      const pz = z + off * 0.95;
      const y = top(px, pz);
      b.tube([px, y, pz], [px, y + 0.95, pz], 0.03, 0.03, 5);
      b.tube([px, y, pz], [px, y + 0.03, pz], 0.16, 0.16, 8, true);
    }
  }
  b.use(BLUE);
  for (let i = 0; i + 1 < lane.length; i++) {
    for (const off of [-0.55, 0.55]) {
      const [x0, z0] = lane[i];
      const [x1, z1] = lane[i + 1];
      const a: P3 = [x0 + off * 0.32, top(x0, z0) + 0.88, z0 + off * 0.95];
      const c: P3 = [x1 + off * 0.32, top(x1, z1) + 0.88, z1 + off * 0.95];
      b.bar(a, c, 0.05);
    }
  }

  const mesh = new Mesh(b.build(), shipMaterial);
  mesh.name = 'boat-landing';
  mesh.castShadow = !QUALITY.low; // phones: not worth a shadow pass
  mesh.receiveShadow = true;
  group.add(mesh);

  // Signs: the board's face (both sides blank but the front) and the kiosk's fascia.
  const tex = paintSigns();
  const signs = new MeshStandardMaterial({ map: tex, emissiveMap: tex, emissive: 0xffffff, emissiveIntensity: 0, roughness: 0.5, metalness: 0 });
  const boardFace = new PlaneGeometry(1.2, 1.0);
  setUv(boardFace, 0, 1, 1, 1 - 760 / 1024);
  const board = new Mesh(boardFace, signs);
  const bp = B(0, by + 1.55, -0.0);
  board.position.set(bp[0], bp[1], bp[2]);
  board.rotation.y = BOARD.yaw + Math.PI;
  board.translateZ(0.004);
  const fascia = new PlaneGeometry(kw * 2 - 0.1, 0.36);
  setUv(fascia, 0, 1, 1 - 780 / 1024, 1 - 980 / 1024);
  const sign = new Mesh(fascia, signs);
  const sp = K(0, ky + 2.4, -kd + 0.225);
  sign.position.set(sp[0], sp[1], sp[2]);
  sign.rotation.y = KIOSK.yaw + Math.PI;
  // One mesh for both (one draw).
  board.updateMatrix();
  sign.updateMatrix();
  const faces = mergeGeometries([boardFace.applyMatrix4(board.matrix), fascia.applyMatrix4(sign.matrix)])!;
  const signMesh = new Mesh(faces, signs);
  signMesh.name = 'boat-signs';
  group.add(signMesh);

  // The gangway: 1 m wide, 2.7 m long aluminium ramp with handrails, built along local -X from its hinge.
  const g = new ShipBuilder();
  const len = 2.75;
  g.use(ALU);
  g.box([-len / 2, 0.04, 0], [len, 0.08, 1.0]);
  g.use(DECK);
  g.quad([-len, 0.085, -0.45], [0, 0.085, -0.45], [0, 0.085, 0.45], [-len, 0.085, 0.45], [0, 1, 0]);
  g.use(STEEL);
  for (const z of [-0.5, 0.5]) {
    g.bar([0, 1.0, z], [-len, 1.0, z], 0.045);
    g.bar([0, 0.5, z], [-len, 0.5, z], 0.03);
    for (const x of [0, -len / 2, -len]) g.bar([x, 0.05, z], [x, 1.0, z], 0.04);
  }
  const gangway = new Mesh(g.build() as BufferGeometry, shipMaterial);
  gangway.name = 'boat-gangway';
  gangway.castShadow = !QUALITY.low;
  gangway.receiveShadow = true;
  // Hinged on the pontoon's middle, so it climbs gently across the gap to the gate.
  const hinge = P(0, deckY, 24.75 - 20.5);
  gangway.position.set(hinge[0], hinge[1], hinge[2]);
  gangway.rotation.order = 'YZX';
  gangway.rotation.y = PONTOON.yaw;
  group.add(gangway);

  return { group, gangway, hinge, deckY, signs };
}

/** Points a plane's UVs at a rectangle of the sign canvas (v measured from the bottom). */
function setUv(geo: PlaneGeometry, u0: number, u1: number, vTop: number, vBottom: number): void {
  const uv = geo.getAttribute('uv');
  for (let i = 0; i < uv.count; i++) {
    uv.setXY(i, uv.getX(i) < 0.5 ? u0 : u1, uv.getY(i) > 0.5 ? vTop : vBottom);
  }
  uv.needsUpdate = true;
}
