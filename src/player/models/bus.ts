import { BoxGeometry, BufferGeometry, CircleGeometry, CylinderGeometry, ExtrudeGeometry, LatheGeometry, PlaneGeometry, RingGeometry, Shape, Vector2 } from 'three';
import type { Detail } from './fleet';
import { Parts, VM } from './vehicleParts';

/**
 * A BakuBus city bus for traffic: a 12 m low-floor single-decker in the shape of the
 * fleet's Iveco Urbanways and Crealis (after Wikimedia Commons photos "BakuBus.
 * Şərifzadə küçəsi.jpg", "Irisbus Crealis Neo 12, Baku (P1090202).jpg", "Baku bus.jpg"
 * and "Электробусы BYD Октябрь 2024.jpg"): a slab body with rounded edges, a deep
 * black window band all round under a silver line, a one-piece windscreen under the
 * amber destination display, three glazed double doors on the right, the gas tanks'
 * long pod and an air-conditioning unit on the roof, rabbit-ear mirrors, black arch
 * trims and hubs in the body color. The body takes the instance color, so the same
 * geometry runs as the crimson buses and the green electric ones; the windows (the
 * cabin surface) light up from inside after dark. Nose toward -z, like the cars.
 */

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
const SILVER = '#c2c6c9';

/** The side silhouette (z, y), with wheel arches, pushed out across the full width with rounded edges. */
function bodyShell(archSteps: number, round: number): BufferGeometry {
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
  if (!round) {
    return new ExtrudeGeometry(shape, { depth: HW * 2, bevelEnabled: false, curveSegments: 1 }).rotateY(-Math.PI / 2).translate(HW, 0, 0);
  }
  // The bevel rounds the edges where the sides meet the ends and the roof (and the arches' lips).
  const r = 0.09;
  return new ExtrudeGeometry(shape, { depth: HW * 2 - 2 * r, bevelEnabled: true, bevelThickness: r, bevelSize: r, bevelOffset: -r, bevelSegments: round, curveSegments: 1 })
    .rotateY(-Math.PI / 2)
    .translate(HW - r, 0, 0);
}

/** `doorsOpen`: at a stop, the doors swung open (the near models only). */
export function createTrafficBusGeometry(detail: Detail, doorsOpen = false): BufferGeometry {
  const p = new Parts();
  const box = (id: number, w: number, h: number, d: number, x: number, y: number, z: number, color?: string): void => {
    p.add(id, new BoxGeometry(w, h, d).translate(x, y, z), color);
  };
  /** A flat panel on a side of the body (sx = -1 left, 1 right), from z0 to z1 and y0 to y1. */
  const side = (id: number, sx: number, z0: number, z1: number, y0: number, y1: number, out = 0.006, color?: string): void => {
    p.add(id, new PlaneGeometry(z1 - z0, y1 - y0).rotateY((sx * Math.PI) / 2).translate(sx * (HW + out), (y0 + y1) / 2, (z0 + z1) / 2), color);
  };
  /** A flat panel on the nose (facing -1) or the tail (facing 1). */
  const end = (id: number, facing: 1 | -1, w: number, y0: number, y1: number, x = 0, out = 0.006, color?: string): void => {
    const g = new PlaneGeometry(w, y1 - y0);
    if (facing < 0) g.rotateY(Math.PI);
    p.add(id, g.translate(x, (y0 + y1) / 2, facing * (ZR + out)), color);
  };

  if (detail === 'far') {
    box(VM.PAINT, HW * 2, ROOF - FLOOR, BUS_LENGTH, 0, (ROOF + FLOOR) / 2, 0);
    for (const sx of [-1, 1]) side(VM.CABIN, sx, ZF + 0.3, ZR - 0.3, BAND[0], BAND[1], 0.01);
    end(VM.GLASS, -1, 2.3, 0.98, BAND[1], 0, 0.01);
    box(VM.PAINT, 2.1, 0.32, 6, 0, ROOF + 0.16, 0.4);
    for (const sx of [-1, 1]) {
      for (const z of AXLES) side(VM.RUBBER, sx, z - WHEEL, z + WHEEL, 0, WHEEL * 2, 0.02);
      // Oversized, so they still read as points of light at night.
      end(VM.LAMP, -1, 0.4, 0.64, 0.8, sx * 0.95, 0.02);
      end(VM.TAIL, 1, 0.3, 0.7, 1.2, sx * 1.1, 0.02);
    }
    return p.build();
  }

  const near = detail === 'near';
  const fine = detail !== 'middle';
  p.add(VM.PAINT, bodyShell(near ? 8 : fine ? 5 : 3, near ? 2 : fine ? 1 : 0));
  // Dark housings in the arches, so you don't see through under the floor.
  for (const zc of AXLES) box(VM.TRIM, 1.84, WHEEL + ARCH - FLOOR, ARCH * 2, 0, (FLOOR + WHEEL + ARCH) / 2, zc, '#0d0e0f');

  // The window band: all along the left, around the doors on the right.
  side(VM.CABIN, -1, ZF + 0.25, ZR - 0.3, BAND[0], BAND[1]);
  let z = ZF + 0.25;
  for (const [d0, d1] of DOORS) {
    if (d0 > z) side(VM.CABIN, 1, z, d0 - 0.06, BAND[0], BAND[1]);
    if (doorsOpen && fine) {
      // The dark doorway, and the two leaves pushed out and slid aside, glass in a black frame.
      side(VM.TRIM, 1, d0, d1, FLOOR + 0.04, BAND[1], 0.004, '#08090a');
      const w = (d1 - d0) / 2;
      for (const zc of [Math.max(d0 - w / 2 + 0.08, ZF + 0.1 + w / 2), d1 + w / 2 - 0.08]) {
        box(VM.CABIN, 0.03, BAND[1] - FLOOR - 0.12, w - 0.08, HW + 0.13, (FLOOR + 0.12 + BAND[1]) / 2, zc);
        box(VM.TRIM, 0.035, BAND[1] - FLOOR - 0.1, w, HW + 0.125, (FLOOR + 0.12 + BAND[1]) / 2, zc);
      }
    } else side(VM.CABIN, 1, d0, d1, FLOOR + 0.12, BAND[1]); // door glass down to the step
    z = d1 + 0.06;
  }
  side(VM.CABIN, 1, z, ZR - 0.3, BAND[0], BAND[1]);
  for (const sx of [-1, 1]) {
    // The silver line over the windows and the black skirt along the bottom.
    side(VM.FIXED, sx, ZF + 0.3, ZR - 0.3, BAND[1] + 0.07, BAND[1] + 0.11, 0.008, SILVER);
    if (fine) side(VM.TRIM, sx, ZF + 0.15, ZR - 0.15, FLOOR + 0.02, FLOOR + 0.13, 0.01, '#1a1b1d');
  }
  if (fine) {
    // Pillars between the panes, door frames and the doors' middle seams.
    for (const sx of [-1, 1]) {
      for (let pz = ZF + 1.6; pz < ZR - 0.6; pz += 1.45) {
        if (sx > 0 && DOORS.some(([d0, d1]) => pz > d0 - 0.15 && pz < d1 + 0.15)) continue;
        side(VM.TRIM, sx, pz - 0.035, pz + 0.035, BAND[0], BAND[1], 0.012);
      }
      // The sliding windows' frames along the top of the band.
      if (near) side(VM.TRIM, sx, ZF + 0.4, ZR - 0.4, BAND[1] - 0.42, BAND[1] - 0.4, 0.012, '#26282a');
    }
    for (const [d0, d1] of DOORS) {
      const dm = (d0 + d1) / 2;
      if (!doorsOpen) {
        side(VM.TRIM, 1, dm - 0.02, dm + 0.02, FLOOR + 0.12, BAND[1], 0.012);
        if (near) for (const zz of [d0 + 0.05, d1 - 0.05]) side(VM.TRIM, 1, zz - 0.02, zz + 0.02, FLOOR + 0.12, BAND[1], 0.012); // leaf frames
        if (near) for (const yy of [0.9, 1.55]) side(VM.TRIM, 1, d0 + 0.04, d1 - 0.04, yy - 0.015, yy + 0.015, 0.013, '#1d1f21'); // rails across the glass
      }
      side(VM.TRIM, 1, d0 - 0.06, d0, FLOOR + 0.05, BAND[1] + 0.05, 0.01);
      side(VM.TRIM, 1, d1, d1 + 0.06, FLOOR + 0.05, BAND[1] + 0.05, 0.01);
      side(VM.TRIM, 1, d0 - 0.06, d1 + 0.06, BAND[1], BAND[1] + 0.05, 0.01);
    }
    for (const sx of [-1, 1]) {
      // The silver swoosh over the front wheel.
      // (Ahead of the front arch on the left; on the right, where the front door is, behind it.)
      const z0 = sx < 0 ? ZF + 0.3 : AXLES[0] + ARCH + 0.1;
      for (const [dy, len] of [[0, 1.7], [0.08, 1.2], [0.16, 0.7]]) {
        p.add(VM.FIXED, new PlaneGeometry(len, 0.04).rotateX(-0.06).rotateY((sx * Math.PI) / 2).translate(sx * (HW + 0.008), 0.88 + dy, z0 + len / 2), SILVER);
      }
      // Black trims around the wheel arches.
      for (const zc of AXLES) {
        p.add(VM.TRIM, new RingGeometry(ARCH - 0.005, ARCH + 0.05, near ? 12 : 6, 1, 0, Math.PI).rotateY((sx * Math.PI) / 2).translate(sx * (HW + 0.009), WHEEL, zc), '#141517');
      }
    }
    // The route display by the front door, over the windows.
    side(VM.TRIM, 1, DOORS[0][1] + 0.25, DOORS[0][1] + 1.45, BAND[1] - 0.34, BAND[1] - 0.04, 0.014, '#0b0b0c');
    side(VM.LED, 1, DOORS[0][1] + 0.3, DOORS[0][1] + 1.4, BAND[1] - 0.28, BAND[1] - 0.1, 0.016);
  }

  // Nose: windscreen under the destination display, wipers, headlamps, grille, bumper, plate.
  end(VM.GLASS, -1, 2.34, 0.98, 2.56);
  end(VM.TRIM, -1, 2.36, 2.56, ROOF - 0.06, 0, 0.008, '#0a0a0b');
  end(VM.LED, -1, 1.7, 2.63, 2.84, 0, 0.012);
  end(VM.TRIM, -1, HW * 2 + 0.02, FLOOR, 0.56, 0, 0.03, '#2a2b2d');
  end(VM.PLATE, -1, 0.52, 0.4, 0.512, 0, 0.04);
  if (fine) {
    end(VM.TRIM, -1, 1.3, 0.62, 0.76, 0, 0.012, '#121314'); // grille band
    end(VM.FIXED, -1, 2.3, 0.86, 0.9, 0, 0.012, SILVER);
    for (const sx of [-1, 1]) {
      const wiper = new PlaneGeometry(0.9, 0.025).rotateZ(sx * 0.22).rotateY(Math.PI);
      p.add(VM.TRIM, wiper.translate(sx * 0.5, 1.12, ZF - 0.014));
    }
  }
  for (const sx of [-1, 1]) {
    end(VM.LENS, -1, 0.36, 0.6, 0.8, sx * 0.95, 0.01);
    end(VM.LAMP, -1, 0.3, 0.64, 0.665, sx * 0.95, 0.014);
    if (fine) end(VM.AMBER, -1, 0.1, 0.62, 0.78, sx * 1.18, 0.012);
  }
  // Tail: rear window with the route number, engine louvers, lamps, bumper, plate.
  end(VM.CABIN, 1, 2.0, 1.95, BAND[1]);
  end(VM.LED, 1, 0.5, 2.5, 2.66, 0, 0.012);
  end(VM.TRIM, 1, 1.6, 0.6, 1.4, 0, 0.006, '#151617');
  end(VM.TRIM, 1, HW * 2 + 0.02, FLOOR, 0.56, 0, 0.03, '#2a2b2d');
  end(VM.PLATE, 1, 0.52, 1.48, 1.592);
  if (fine) for (let k = 0; k < 5; k++) end(VM.SATIN, 1, 1.5, 0.7 + k * 0.15, 0.73 + k * 0.15, 0, 0.01, '#4a4d50');
  for (const sx of [-1, 1]) {
    end(VM.TAIL, 1, 0.2, 0.9, 1.32, sx * 1.1, 0.01);
    if (fine) {
      end(VM.AMBER, 1, 0.2, 0.76, 0.88, sx * 1.1, 0.01);
      end(VM.CHROME, 1, 0.2, 0.62, 0.74, sx * 1.1, 0.01, '#d8dcdf');
    }
  }

  // Roof: the air conditioner up front and the long, rounded pod over the gas tanks.
  box(VM.PAINT, 1.7, 0.22, 1.6, 0, ROOF + 0.11, -4.2);
  if (fine) box(VM.TRIM, 1.2, 0.01, 1.0, 0, ROOF + 0.225, -4.2, '#2a2b2d');
  const pod = new Shape();
  const pr = 0.13;
  const [pw, ph] = [1.05, 0.36];
  pod.moveTo(-pw, 0);
  pod.lineTo(pw, 0);
  pod.lineTo(pw, ph - pr);
  pod.quadraticCurveTo(pw, ph, pw - pr, ph);
  pod.lineTo(-pw + pr, ph);
  pod.quadraticCurveTo(-pw, ph, -pw, ph - pr);
  p.add(VM.PAINT, new ExtrudeGeometry(pod, { depth: 6, bevelEnabled: false, curveSegments: fine ? 3 : 1 }).translate(0, ROOF, -2.6));
  if (fine) box(VM.TRIM, 2.12, 0.03, 6.02, 0, ROOF + 0.015, 0.4);

  // Wheels: tyres with hubs in the body color, the nuts' ring and a centre cap.
  const segs = near ? 18 : fine ? 10 : 8;
  for (const sx of [-1, 1]) {
    for (const zc of AXLES) {
      const W = zc > 0 ? 0.36 : 0.3;
      const place = (g: BufferGeometry, x: number): BufferGeometry => g.translate(sx * x, WHEEL, zc);
      if (fine) {
        const prof = [[0.31, -W / 2], [0.45, -W / 2], [WHEEL, -W / 2 + 0.05], [WHEEL, W / 2 - 0.05], [0.47, W / 2 - 0.01], [0.33, W / 2]].map(([r, y]) => new Vector2(r, y));
        p.add(VM.RUBBER, place(new LatheGeometry(prof, segs).rotateZ((-sx * Math.PI) / 2), 1.08));
        const face = 1.08 + W / 2;
        p.add(VM.PAINT, place(new CircleGeometry(0.31, segs).rotateY((sx * Math.PI) / 2), face - 0.03));
        p.add(VM.CHROME, place(new RingGeometry(0.11, 0.135, segs).rotateY((sx * Math.PI) / 2), face - 0.025));
        p.add(VM.SATIN, place(new CylinderGeometry(0.08, 0.09, 0.05, 10).rotateZ(Math.PI / 2), face - 0.03), '#2d2f31');
      } else {
        p.add(VM.RUBBER, place(new CylinderGeometry(WHEEL, WHEEL, 0.3, 8, 1, true).rotateZ(Math.PI / 2), 1.08));
        p.add(VM.PAINT, place(new CircleGeometry(0.3, 8).rotateY((sx * Math.PI) / 2), 1.235));
      }
    }
    if (fine) {
      // Rabbit-ear mirrors reaching forward from the top corners.
      box(VM.TRIM, 0.04, 0.04, 0.42, sx * 1.3, 2.84, ZF - 0.2);
      box(VM.TRIM, 0.04, 0.3, 0.04, sx * 1.3, 2.7, ZF - 0.4);
      box(VM.TRIM, 0.1, 0.36, 0.2, sx * 1.32, 2.38, ZF - 0.42);
      p.add(VM.MIRROR, new PlaneGeometry(0.08, 0.32).translate(sx * 1.32, 2.38, ZF - 0.319));
    }
  }
  return p.build();
}
