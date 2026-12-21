import { BufferGeometry, CylinderGeometry, SphereGeometry } from 'three';
import { BENCH, LAMP, PALETTE, ROOM, SCONCE, TABLE, TEA } from './layout';
import type { Kit } from './kit';

/*
 * What's in the compartment: on the table, a pear-shaped armudu glass of
 * strong red tea on its saucer with two sugar cubes, a pomegranate and the
 * brass table lamp with its pleated shade; above the window, the brass luggage
 * rack with an old leather suitcase; on the bench, the traveller's backpack.
 */

/** The armudu glass's outside, from the foot up (radius, height in meters): a round belly, a narrow waist, a flared lip. */
const ARMUDU: [number, number][] = [
  [0.0, 0.0],
  [0.021, 0.0],
  [0.025, 0.004],
  [0.028, 0.013],
  [0.0305, 0.027],
  [0.029, 0.041],
  [0.0235, 0.056],
  [0.0205, 0.066],
  [0.0215, 0.076],
  [0.025, 0.09],
  [0.0285, 0.103],
  [0.029, 0.106],
];
/** The tea inside, a little short of the lip. */
const TEA_PROFILE: [number, number][] = [
  [0.0, 0.005],
  [0.023, 0.006],
  [0.0265, 0.014],
  [0.029, 0.027],
  [0.0275, 0.041],
  [0.0222, 0.056],
  [0.0193, 0.066],
  [0.0203, 0.076],
  [0.0232, 0.087],
  [0.0, 0.087],
];

/** A pleated lamp shade: an open cone whose rim waves in and out. */
function pleatedShade(rBottom: number, rTop: number, h: number, pleats: number): BufferGeometry {
  const g = new CylinderGeometry(rTop, rBottom, h, pleats * 4, 3, true);
  const p = g.getAttribute('position');
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i);
    const z = p.getZ(i);
    const a = Math.atan2(z, x);
    const k = 1 + 0.045 * Math.abs(Math.sin(a * pleats));
    p.setX(i, x * k);
    p.setZ(i, z * k);
  }
  g.computeVertexNormals();
  return g;
}

export function addProps(kit: Kit): void {
  const P = PALETTE;

  // --- Tea: the glass on its saucer, two sugar cubes, a teaspoon.
  kit.lathe('misc', [[0, 0], [0.045, 0], [0.058, 0.006], [0.066, 0.013], [0.064, 0.016], [0.052, 0.011], [0.03, 0.009], [0, 0.009]], '#ece6dc', { at: [TEA.x, TEA.y, TEA.z] }, 36);
  kit.lathe('brass', [[0.0645, 0.0135], [0.0662, 0.0145], [0.0645, 0.0158]], P.brass, { at: [TEA.x, TEA.y, TEA.z] }, 36);
  kit.lathe('glass', ARMUDU, '#ffffff', { at: [TEA.x, TEA.y + 0.009, TEA.z] }, 28);
  kit.lathe('tea', TEA_PROFILE, '#5e1606', { at: [TEA.x, TEA.y + 0.009, TEA.z] }, 28);
  kit.box('misc', 0.014, 0.012, 0.014, '#f4f0e8', { at: [TEA.x - 0.032, TEA.y + 0.016, TEA.z + 0.036], rot: [0, 0.4, 0] });
  kit.box('misc', 0.014, 0.012, 0.014, '#efeae0', { at: [TEA.x - 0.044, TEA.y + 0.016, TEA.z + 0.02], rot: [0, 1.1, 0] });
  kit.box('brass', 0.004, 0.003, 0.085, '#d8d4cc', { at: [TEA.x + 0.035, TEA.y + 0.017, TEA.z - 0.01], rot: [0, 0.5, 0.08] });

  // --- A pomegranate beside it: a slightly flattened ball with its crown.
  const pom = { x: 0.9, z: 0.07, r: 0.04 };
  kit.add('misc', new SphereGeometry(pom.r, 24, 16), '#7a1016', { at: [pom.x, TABLE.top + pom.r * 0.88, pom.z], scale: [1, 0.88, 1], rot: [0.2, 0, 0.15] });
  kit.cylinder('misc', 0.009, 0.013, 0.018, '#4a1210', { at: [pom.x + 0.006, TABLE.top + pom.r * 1.72, pom.z - 0.004], rot: [0.2, 0, 0.15] }, 6);

  // --- The table lamp: brass foot and stem, a pleated silk shade glowing warm.
  const base = TABLE.top;
  kit.lathe('brass', [[0, 0], [0.056, 0], [0.059, 0.007], [0.052, 0.015], [0.026, 0.028], [0.014, 0.046], [0.011, 0.05], [0, 0.05]], P.brass, { at: [LAMP.x, base, LAMP.z] }, 32);
  kit.cylinder('brass', 0.0075, 0.0075, 0.22, P.brass, { at: [LAMP.x, base + 0.16, LAMP.z] }, 10);
  kit.lathe('brass', [[0, 0], [0.016, 0], [0.018, 0.012], [0.008, 0.02], [0, 0.02]], P.brass, { at: [LAMP.x, base + 0.26, LAMP.z] }, 16);
  const shade = pleatedShade(0.108, 0.066, 0.165, 12);
  kit.add('glow', shade, '#c27a3a', { at: [LAMP.x, LAMP.y + 0.035, LAMP.z] });
  kit.lathe('brass', [[0.108, 0], [0.112, 0.004], [0.108, 0.008]], P.brass, { at: [LAMP.x, LAMP.y + 0.035 - 0.0825 - 0.004, LAMP.z] }, 32);

  // --- A brass sconce on the panel left of the window: a round plate, a curled arm, a tulip of amber glass.
  const sc = SCONCE;
  kit.lathe('brass', [[0, 0], [0.042, 0], [0.047, 0.007], [0.032, 0.017], [0, 0.019]], P.brass, { at: [sc.x, sc.y, sc.z], rot: [0, 0, Math.PI / 2] }, 24);
  kit.rod('brass', [sc.x - 0.015, sc.y, sc.z], [sc.x - 0.09, sc.y + 0.012, sc.z], 0.006, P.brass);
  kit.rod('brass', [sc.x - 0.09, sc.y + 0.012, sc.z], [sc.x - 0.125, sc.y + 0.06, sc.z], 0.006, P.brass);
  kit.lathe('brass', [[0, 0], [0.012, 0], [0.02, 0.012], [0.018, 0.016], [0, 0.016]], P.brass, { at: [sc.x - 0.125, sc.y + 0.058, sc.z] }, 16);
  kit.lathe('glow', [[0, 0], [0.018, 0.002], [0.036, 0.03], [0.046, 0.066], [0.05, 0.098], [0.047, 0.104]], '#b06a32', { at: [sc.x - 0.125, sc.y + 0.07, sc.z] }, 24);

  // --- The luggage rack above the window: two brass rails on brackets, slats between, an old suitcase.
  const hx = ROOM.halfX;
  const rackY = 2.04;
  const rack = { x0: hx - 0.34, z0: -ROOM.halfZ + 0.12, z1: ROOM.halfZ - 0.12 };
  kit.rod('brass', [rack.x0, rackY, rack.z0], [rack.x0, rackY, rack.z1], 0.011, P.brass);
  kit.rod('brass', [rack.x0 + 0.14, rackY - 0.005, rack.z0], [rack.x0 + 0.14, rackY - 0.005, rack.z1], 0.008, P.brass);
  for (let z = rack.z0 + 0.05; z <= rack.z1; z += 0.55) {
    kit.rod('brass', [hx - 0.01, rackY - 0.16, z], [rack.x0 + 0.02, rackY, z], 0.009, P.brass);
    kit.rod('brass', [hx - 0.01, rackY + 0.01, z], [rack.x0, rackY, z], 0.008, P.brass);
  }
  for (let z = rack.z0 + 0.06; z < rack.z1; z += 0.09) kit.rod('brass', [rack.x0, rackY - 0.004, z], [hx - 0.02, rackY - 0.004, z], 0.0035, P.brass, 6);
  const case_ = { x: hx - 0.2, y: rackY + 0.1, z: -0.32, w: 0.34, h: 0.18, l: 0.62 };
  kit.box('leather', case_.w, case_.h, case_.l, '#6e3b1d', { at: [case_.x, case_.y, case_.z] }, [2, 2, 3]);
  kit.box('leather', case_.w + 0.006, 0.02, case_.l + 0.006, '#4a2512', { at: [case_.x, case_.y, case_.z] });
  for (const dz of [-0.17, 0.17]) kit.box('leather', case_.w + 0.012, case_.h + 0.012, 0.035, '#3a1c0d', { at: [case_.x, case_.y, case_.z + dz] });
  for (const dx of [-1, 1]) for (const dy of [-1, 1]) for (const dz of [-1, 1]) {
    kit.box('brass', 0.03, 0.03, 0.03, P.brass, { at: [case_.x + dx * (case_.w / 2 - 0.01), case_.y + dy * (case_.h / 2 - 0.01), case_.z + dz * (case_.l / 2 - 0.01)] });
  }
  kit.box('leather', 0.03, 0.03, 0.14, '#3a1c0d', { at: [case_.x - case_.w / 2 - 0.012, case_.y + 0.02, case_.z] });
  // A rolled scarf on the rack beside it, in kalaghayi colours.
  kit.add('velvet', new CylinderGeometry(0.06, 0.06, 0.28, 16), '#8a2a2e', { at: [hx - 0.2, rackY + 0.065, 0.25], rot: [Math.PI / 2, 0, 0] });

  // --- The backpack on the bench beside the traveller, leaning on the back.
  const bp = { x: BENCH.x0 + 0.2, y: BENCH.seat + 0.17, z: 0.38 };
  kit.box('misc', 0.15, 0.34, 0.27, '#2f3843', { at: [bp.x, bp.y, bp.z], rot: [0, 0.25, 0.2] }, [1, 2, 2]);
  kit.box('misc', 0.06, 0.15, 0.2, '#28303a', { at: [bp.x + 0.08, bp.y - 0.06, bp.z + 0.015], rot: [0, 0.25, 0.2] });
  kit.box('misc', 0.16, 0.05, 0.24, '#262d36', { at: [bp.x - 0.035, bp.y + 0.175, bp.z], rot: [0, 0.25, 0.2] });
  kit.box('misc', 0.01, 0.012, 0.2, '#b48a46', { at: [bp.x + 0.112, bp.y + 0.01, bp.z + 0.015], rot: [0, 0.25, 0.2] });
}
