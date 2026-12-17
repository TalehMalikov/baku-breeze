import { BoxGeometry, BufferGeometry, CylinderGeometry, ExtrudeGeometry, Shape, Vector2 } from 'three';
import { mergeTrafficSlots, TRAFFIC_SLOTS } from './car';

/**
 * A BakuBus city bus for traffic: a 12 m low-floor single-decker in the shape of the
 * fleet's Iveco Urbanways (after Wikimedia Commons photos "BakuBus. Şərifzadə küçəsi.jpg"
 * and "Электробусы BYD Октябрь 2024.jpg"): a slab body with a deep tinted window band
 * all round, a one-piece windscreen under the route sign, three doors on the right,
 * the gas tanks' long pod and an air-conditioning unit on the roof, rabbit-ear mirrors
 * and hubs in the body color. The body takes the instance color, so the same geometry
 * runs as the red buses and the green electric ones; the windows (the cabin slot) light
 * up from inside after dark. Nose toward -z, like the cars.
 */

const PAINT = 0, GLASS = 1, TRIM = 2, HEAD = 3, TAIL = 4, CHROME = 5, PLATE = 6, LAMP = 7, CABIN = 8;

export const BUS_LENGTH = 12;
const HW = 1.275; // half width
export const BUS_WIDTH = HW * 2;
const ZF = -BUS_LENGTH / 2;
const ZR = BUS_LENGTH / 2;
const FLOOR = 0.32; // underside of the body
const ROOF = 3.0;
const AXLES = [-3.3, 2.6];
/** Meters from the bus's middle forward to its front axle, and back to its rear axle. */
export const BUS_AXLES: readonly [number, number] = [-AXLES[0], AXLES[1]];
const WHEEL = 0.5;
const ARCH = 0.62;
const BAND: [number, number] = [1.08, 2.72]; // the window band's bottom and top
const DOORS: [number, number][] = [[-5.85, -4.65], [-0.65, 0.65], [3.6, 4.8]]; // on the right (+x)
/** Meters from the bus's middle forward to its front door: it pulls up at a stop with that door at the pole. */
export const BUS_FRONT_DOOR = -(DOORS[0][0] + DOORS[0][1]) / 2;

/** The side silhouette (z, y), with wheel arches, pushed out across the full width. */
function bodyShell(archSteps: number): BufferGeometry {
  const pts: [number, number][] = [[ZF, FLOOR]];
  for (const zc of AXLES) {
    pts.push([zc - ARCH, FLOOR]);
    for (let k = 0; k <= archSteps; k++) {
      const a = Math.PI * (1 - k / archSteps);
      pts.push([zc + ARCH * Math.cos(a), WHEEL + ARCH * Math.sin(a)]);
    }
    pts.push([zc + ARCH, FLOOR]);
  }
  pts.push([ZR, FLOOR], [ZR, ROOF - 0.1], [ZR - 0.07, ROOF], [ZF + 0.1, ROOF], [ZF + 0.02, ROOF - 0.08], [ZF, ROOF - 0.2]);
  const shape = new Shape(pts.map(([z, y]) => new Vector2(z, y)));
  return new ExtrudeGeometry(shape, { depth: HW * 2, bevelEnabled: false, curveSegments: 1 })
    .rotateY(-Math.PI / 2)
    .translate(HW, 0, 0);
}

/** `doorsOpen`: at a stop, the doors swung open (the near model only). */
export function createTrafficBusGeometry(detail: 'mid' | 'low' | 'far', doorsOpen = false): BufferGeometry {
  const lists: BufferGeometry[][] = TRAFFIC_SLOTS.map(() => []);
  const box = (slot: number, w: number, h: number, d: number, x: number, y: number, z: number): void => {
    lists[slot].push(new BoxGeometry(w, h, d).translate(x, y, z));
  };
  /** A panel lying on the side of the body (sx = -1 left, 1 right), from z0 to z1 and y0 to y1. */
  const side = (slot: number, sx: number, z0: number, z1: number, y0: number, y1: number, out = 0.006): void => {
    box(slot, 0.01, y1 - y0, z1 - z0, sx * (HW + out), (y0 + y1) / 2, (z0 + z1) / 2);
  };
  /** A panel on the nose (facing -1) or the tail (facing 1). */
  const end = (slot: number, facing: 1 | -1, w: number, y0: number, y1: number, x = 0, out = 0.006): void => {
    box(slot, w, y1 - y0, 0.01, x, (y0 + y1) / 2, facing * (ZR + out));
  };

  if (detail === 'far') {
    box(PAINT, HW * 2, ROOF - FLOOR, BUS_LENGTH, 0, (ROOF + FLOOR) / 2, 0);
    for (const sx of [-1, 1]) side(CABIN, sx, ZF + 0.3, ZR - 0.3, BAND[0], BAND[1], 0.01);
    end(GLASS, -1, 2.3, 0.98, BAND[1], 0, 0.01);
    box(PAINT, 2.1, 0.32, 6, 0, ROOF + 0.16, 0.4);
    for (const sx of [-1, 1]) {
      for (const z of AXLES) box(TRIM, 0.3, WHEEL * 1.8, WHEEL * 1.8, sx * 1.1, WHEEL * 0.9, z);
      // Oversized, so they still read as points of light at night.
      box(LAMP, 0.4, 0.16, 0.06, sx * 0.95, 0.72, ZF - 0.02);
      box(TAIL, 0.3, 0.5, 0.06, sx * 1.1, 0.95, ZR + 0.02);
    }
    return mergeTrafficSlots(lists);
  }

  const mid = detail === 'mid';
  lists[PAINT].push(bodyShell(mid ? 8 : 3));
  // Dark housings in the arches, so you don't see through under the floor.
  for (const zc of AXLES) box(TRIM, 1.84, WHEEL + ARCH - FLOOR, ARCH * 2, 0, (FLOOR + WHEEL + ARCH) / 2, zc);

  // The window band: all along the left, around the doors on the right.
  side(CABIN, -1, ZF + 0.25, ZR - 0.3, BAND[0], BAND[1]);
  let z = ZF + 0.25;
  for (const [d0, d1] of DOORS) {
    if (d0 > z) side(CABIN, 1, z, d0 - 0.06, BAND[0], BAND[1]);
    if (doorsOpen && detail === 'mid') {
      // The dark doorway, and the two leaves pushed out and slid aside, glass in a black frame.
      side(TRIM, 1, d0, d1, FLOOR + 0.04, BAND[1], 0.004);
      const w = (d1 - d0) / 2;
      for (const zc of [Math.max(d0 - w / 2 + 0.08, ZF + 0.1 + w / 2), d1 + w / 2 - 0.08]) {
        lists[CABIN].push(new BoxGeometry(0.03, BAND[1] - FLOOR - 0.12, w - 0.08).translate(HW + 0.13, (FLOOR + 0.12 + BAND[1]) / 2, zc));
        lists[TRIM].push(new BoxGeometry(0.035, BAND[1] - FLOOR - 0.1, w).translate(HW + 0.125, (FLOOR + 0.12 + BAND[1]) / 2, zc));
      }
    } else side(CABIN, 1, d0, d1, FLOOR + 0.12, BAND[1]); // door glass down to the step
    z = d1 + 0.06;
  }
  side(CABIN, 1, z, ZR - 0.3, BAND[0], BAND[1]);
  if (mid) {
    // Pillars between the panes, door frames and the doors' middle seams.
    for (const sx of [-1, 1]) {
      for (let pz = ZF + 1.6; pz < ZR - 0.6; pz += 1.45) {
        if (sx > 0 && DOORS.some(([d0, d1]) => pz > d0 - 0.15 && pz < d1 + 0.15)) continue;
        side(TRIM, sx, pz - 0.035, pz + 0.035, BAND[0], BAND[1], 0.012);
      }
    }
    for (const [d0, d1] of DOORS) {
      const dm = (d0 + d1) / 2;
      side(TRIM, 1, dm - 0.02, dm + 0.02, FLOOR + 0.12, BAND[1], 0.012);
      side(TRIM, 1, d0 - 0.06, d0, FLOOR + 0.05, BAND[1] + 0.05, 0.01);
      side(TRIM, 1, d1, d1 + 0.06, FLOOR + 0.05, BAND[1] + 0.05, 0.01);
      side(TRIM, 1, d0 - 0.06, d1 + 0.06, BAND[1], BAND[1] + 0.05, 0.01);
    }
    for (const sx of [-1, 1]) {
      // A white line over the windows and the swoosh over the front wheel.
      side(PLATE, sx, ZF + 0.3, ZR - 0.3, BAND[1] + 0.07, BAND[1] + 0.1, 0.008);
      // (Ahead of the front arch on the left; on the right, where the front door is, behind it.)
      const z0 = sx < 0 ? ZF + 0.3 : AXLES[0] + ARCH + 0.1;
      for (const [dy, len] of [[0, 1.7], [0.08, 1.2]]) {
        lists[PLATE].push(new BoxGeometry(0.01, 0.04, len).rotateX(-0.06).translate(sx * (HW + 0.008), 0.88 + dy, z0 + len / 2));
      }
    }
  }

  // Nose: windscreen under the route sign, headlamps, bumper, plate.
  end(GLASS, -1, 2.34, 0.98, BAND[1]);
  end(TRIM, -1, 2.1, BAND[1] + 0.02, ROOF - 0.06, 0, 0.008);
  end(LAMP, -1, 1.3, 2.8, 2.86, 0, 0.012);
  end(TRIM, -1, HW * 2 + 0.02, FLOOR, 0.56, 0, 0.03);
  end(PLATE, -1, 0.52, 0.4, 0.512, 0, 0.04);
  for (const sx of [-1, 1]) {
    end(HEAD, -1, 0.34, 0.62, 0.78, sx * 0.95, 0.01);
    end(LAMP, -1, 0.2, 0.67, 0.73, sx * 0.95, 0.014);
  }
  // Tail: rear window, engine grille, lamps, bumper, plate.
  end(CABIN, 1, 2.0, 1.95, BAND[1]);
  end(TRIM, 1, 1.6, 0.6, 1.4);
  end(TRIM, 1, HW * 2 + 0.02, FLOOR, 0.56, 0, 0.03);
  end(PLATE, 1, 0.52, 1.48, 1.592);
  for (const sx of [-1, 1]) end(TAIL, 1, 0.2, 0.58, 1.32, sx * 1.1, 0.01);

  // Roof: the air conditioner up front and the long pod over the gas tanks.
  box(PAINT, 1.7, 0.22, 1.6, 0, ROOF + 0.11, -4.2);
  box(PAINT, 2.1, 0.34, 6, 0, ROOF + 0.17, 0.4);
  if (mid) box(TRIM, 2.12, 0.03, 6.02, 0, ROOF + 0.015, 0.4);

  // Wheels, with hubs in the body color.
  const sides = mid ? 16 : 6;
  for (const sx of [-1, 1]) {
    for (const zc of AXLES) {
      lists[TRIM].push(new CylinderGeometry(WHEEL, WHEEL, 0.3, sides).rotateZ(Math.PI / 2).translate(sx * 1.08, WHEEL, zc));
      if (mid) {
        lists[PAINT].push(new CylinderGeometry(0.3, 0.3, 0.02, 12).rotateZ(Math.PI / 2).translate(sx * 1.235, WHEEL, zc));
        lists[CHROME].push(new CylinderGeometry(0.08, 0.08, 0.02, 8).rotateZ(Math.PI / 2).translate(sx * 1.25, WHEEL, zc));
      }
    }
    if (mid) {
      // Rabbit-ear mirrors reaching forward from the top corners.
      box(TRIM, 0.04, 0.04, 0.42, sx * 1.3, 2.84, ZF - 0.2);
      box(TRIM, 0.04, 0.3, 0.04, sx * 1.3, 2.7, ZF - 0.4);
      box(TRIM, 0.1, 0.36, 0.2, sx * 1.32, 2.38, ZF - 0.42);
    }
  }
  return mergeTrafficSlots(lists);
}
