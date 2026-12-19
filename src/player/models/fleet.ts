import { BoxGeometry, BufferGeometry, CircleGeometry, type Color, CylinderGeometry, ExtrudeGeometry, LatheGeometry, PlaneGeometry, RingGeometry, Shape, Vector2 } from 'three';
import {
  SEDAN,
  beltY,
  bow,
  bottomY,
  buildBody,
  capGeometry,
  halfWidth,
  sideX,
  stripGeometries,
  topY,
  withBody,
  type BodySpec,
  type ShellOptions,
} from './car';
import { paintColor, Parts, VM } from './vehicleParts';

/**
 * Baku's traffic, vehicle by vehicle: compact, mid-size and executive sedans,
 * an old boxy saloon, big body-on-frame SUVs (very common in Baku), crossovers,
 * hatchbacks, minivans, double-cab pickups, delivery vans, box trucks and the
 * aubergine London-style cabs. Generic shapes, after photos of Baku's streets:
 * no make's logo or exact model. Each is lofted from cross-sections (see
 * car.ts) and dressed with its own grille, lamps, mirrors, door lines, plates
 * and wheels, at four levels of detail: `near` (desktop, closer than ~115 m),
 * `lite` (the same on phones), `middle` (to ~300 m) and `far`.
 */

export type Detail = 'near' | 'lite' | 'middle' | 'far';
type WheelStyle = 'five' | 'split' | 'six' | 'multi' | 'steel' | 'cover';

/** Paint colors of Baku's streets (sRGB) and whether they're metallic. */
const COLORS = {
  white: ['#d9dad7', false],
  black: ['#0e0f11', false],
  blackMetal: ['#15171a', true],
  silver: ['#a2a6a9', true],
  grey: ['#5b5f64', true],
  graphite: ['#35383c', true],
  navy: ['#1a253b', true],
  red: ['#721216', false],
  cherry: ['#4a1019', true],
  beige: ['#b1a184', true],
  green: ['#24342a', true],
  brown: ['#4a3a2f', true],
  pale: ['#8ea2ae', false],
  aubergine: ['#3f2244', true],
} as const satisfies Record<string, readonly [string, boolean]>;
type ColorName = keyof typeof COLORS;

/** A palette color as an instance color (with its finish, see paintColor). */
export function paintOf(name: ColorName): Color {
  const [hex, metallic] = COLORS[name];
  return paintColor(hex, metallic);
}

/** How a type looks beyond its body: nose, tail and sides. Heights are meters above the ground. */
interface Look {
  grille: [w: number, h: number, y: number, bars: number, frame: 'chrome' | 'black'];
  vbars?: boolean; // upright grille bars
  intake: [w: number, h: number, y: number];
  lamp: [w: number, h: number, y: number, x: number]; // the inner part of each headlamp on the nose
  drl?: [w: number, y: number]; // a running-light line along it
  round?: boolean; // round headlamps
  fog?: [y: number, x: number];
  tail: [w: number, h: number, y: number, x: number]; // tail lamps on the tail face
  tailBar?: boolean; // a light bar across between them
  plate: [front: number, rear: number];
  rearBumper: [h: number, y: number];
  chromeBumpers?: [front: number, rear: number];
  handles: 'chrome' | 'paint' | 'black';
  mirror: 'paint' | 'black' | 'van';
  steps?: boolean; // running boards
  sunroof?: boolean;
  fin?: boolean; // shark-fin aerial
  sign?: boolean; // taxi roof sign
  rearDoors?: boolean; // a van's split rear doors
}

export interface VehicleType {
  name: string;
  /** Share of the cars (the buses come on top). */
  share: number;
  /** Meters bumper to bumper. */
  length: number;
  body: BodySpec;
  look: Look;
  wheel: WheelStyle;
  palette: [ColorName, number][];
  /** Extra parts (a truck's box). */
  extra?(p: Parts, d: Detail): void;
}

/** A body stretched or shrunk along its length. */
function scaled(b: BodySpec, k: number, over: Partial<BodySpec> = {}): BodySpec {
  const z = (v: number): number => v * k;
  return {
    ...b,
    zf: z(b.zf),
    zr: z(b.zr),
    wheelF: z(b.wheelF),
    wheelR: z(b.wheelR),
    roofline: b.roofline.map(([a, y]) => [z(a), y]),
    creases: b.creases.map(z),
    windshield: [z(b.windshield[0]), z(b.windshield[1])],
    backlight: [z(b.backlight[0]), z(b.backlight[1])],
    windows: b.windows.map(([a, c]) => [z(a), z(c)]),
    doorGaps: b.doorGaps.map(z),
    ...over,
  };
}

const MIDSIZE = scaled(SEDAN, 1.066, {
  w: 0.91,
  wheelRad: 0.335,
  wheelX: 0.8,
  roofline: [[-2.42, 0.73], [-2.3, 0.81], [-1.7, 0.9], [-1.0, 0.97], [-0.82, 1.0], [-0.12, 1.42], [0.22, 1.46], [0.64, 1.465], [1.02, 1.43], [1.64, 1.05], [1.86, 1.03], [2.3, 1.01], [2.42, 0.94]],
  head: [0.6, 0.71, 0.32, 0.47],
});

const TRUCK_CAB: BodySpec = {
  zf: -3.1,
  zr: -1.02,
  w: 1.0,
  endR: 0.06,
  wheelF: -2.2,
  wheelR: 2.05,
  wheelX: 0.86,
  wheelRad: 0.36,
  lift: 0.32,
  floor: 0.2,
  tumble: 0.035,
  taper: 0.04,
  bowK: 0.07,
  belt: 0.95,
  roofline: [[-3.1, 1.1], [-3.02, 1.24], [-2.75, 1.33], [-2.5, 1.38], [-2.4, 1.41], [-1.85, 2.24], [-1.6, 2.3], [-1.1, 2.3], [-1.02, 2.2]],
  creases: [-2.4, -1.85],
  windshield: [-2.38, -1.87],
  backlight: [-1.03, -1.03],
  windows: [[-2.25, -1.5]],
  doorGaps: [-2.32, -1.38],
  tailY: 1.0,
  glassTop: 2.12,
  head: [0.18, 0.3, 0.2, 0.62],
  tailLamp: [0, 0, 0],
  blackBelt: true,
};

export const FLEET: VehicleType[] = [
  {
    name: 'compact', // a small budget saloon
    share: 0.13,
    length: 4.4,
    body: {
      zf: -2.2, zr: 2.2, w: 0.85, endR: 0.07, wheelF: -1.32, wheelR: 1.3, wheelX: 0.74, wheelRad: 0.31, lift: 0, tumble: 0.24,
      roofline: [[-2.2, 0.7], [-2.08, 0.77], [-1.55, 0.84], [-0.95, 0.9], [-0.78, 0.94], [-0.15, 1.4], [0.15, 1.45], [0.55, 1.455], [0.85, 1.42], [1.45, 1.03], [1.65, 1.0], [2.08, 0.98], [2.2, 0.9]],
      creases: [-0.78, -0.15, 0.85, 1.45], windshield: [-0.76, -0.17], backlight: [0.87, 1.43],
      windows: [[-0.6, 0.22], [0.33, 1.12]], doorGaps: [-0.62, 0.28, 1.17], tailY: 0.82,
      head: [0.58, 0.68, 0.3, 0.5], blackBelt: true,
    },
    look: {
      grille: [0.56, 0.08, 0.57, 1, 'chrome'], intake: [0.88, 0.08, 0.36], lamp: [0.24, 0.07, 0.63, 0.53],
      tail: [0.3, 0.09, 0.79, 0.55], plate: [0.42, 0.6], rearBumper: [0.1, 0.38], handles: 'paint', mirror: 'paint',
    },
    wheel: 'cover',
    palette: [['white', 30], ['silver', 18], ['black', 10], ['grey', 10], ['navy', 8], ['red', 8], ['beige', 8], ['green', 3], ['cherry', 3]],
  },
  {
    name: 'midsize', // a family saloon: the city's most common car
    share: 0.17,
    length: 4.84,
    body: MIDSIZE,
    look: {
      grille: [0.7, 0.11, 0.56, 3, 'chrome'], intake: [1.02, 0.08, 0.36], lamp: [0.26, 0.05, 0.66, 0.6], drl: [0.24, 0.645],
      tail: [0.32, 0.07, 0.79, 0.58], tailBar: true, plate: [0.4, 0.6], rearBumper: [0.09, 0.37], handles: 'chrome', mirror: 'paint', fin: true,
    },
    wheel: 'five',
    palette: [['white', 30], ['black', 16], ['silver', 16], ['grey', 12], ['navy', 8], ['beige', 5], ['red', 3], ['blackMetal', 4]],
  },
  {
    name: 'executive', // a long, low luxury saloon
    share: 0.08,
    length: 5.1,
    body: {
      zf: -2.55, zr: 2.55, w: 0.95, endR: 0.07, wheelF: -1.56, wheelR: 1.52, wheelX: 0.83, wheelRad: 0.35, lift: 0.02, tumble: 0.24,
      roofline: [[-2.55, 0.7], [-2.42, 0.8], [-1.8, 0.88], [-1.0, 0.96], [-0.82, 1.0], [-0.12, 1.43], [0.2, 1.475], [0.75, 1.48], [1.1, 1.45], [1.7, 1.06], [1.95, 1.04], [2.42, 1.02], [2.55, 0.94]],
      creases: [-0.82, -0.12, 1.1, 1.7], windshield: [-0.8, -0.14], backlight: [1.12, 1.68],
      windows: [[-0.64, 0.3], [0.42, 1.3]], doorGaps: [-0.66, 0.36, 1.36], tailY: 0.86,
      head: [0.59, 0.69, 0.34, 0.5],
    },
    look: {
      grille: [0.5, 0.17, 0.555, 6, 'chrome'], vbars: true, intake: [1.12, 0.07, 0.35], lamp: [0.3, 0.05, 0.645, 0.64], drl: [0.28, 0.625], fog: [0.38, 0.66],
      tail: [0.38, 0.07, 0.83, 0.6], tailBar: true, plate: [0.42, 0.62], rearBumper: [0.09, 0.38], handles: 'chrome', mirror: 'paint', sunroof: true, fin: true,
    },
    wheel: 'multi',
    palette: [['black', 30], ['blackMetal', 8], ['silver', 14], ['white', 16], ['graphite', 14], ['navy', 10], ['beige', 4], ['brown', 4]],
  },
  {
    name: 'saloon', // an old boxy saloon of the 1980s
    share: 0.04,
    length: 4.14,
    body: {
      zf: -2.07, zr: 2.07, w: 0.81, endR: 0.035, wheelF: -1.24, wheelR: 1.2, wheelX: 0.68, wheelRad: 0.3, lift: 0.02, tumble: 0.17,
      taper: 0.03, bowK: 0.05, belt: 0.92,
      roofline: [[-2.07, 0.73], [-2.0, 0.8], [-1.2, 0.84], [-0.82, 0.88], [-0.72, 0.9], [-0.2, 1.38], [0.0, 1.42], [0.85, 1.42], [1.0, 1.39], [1.35, 0.98], [1.45, 0.96], [2.0, 0.94], [2.07, 0.87]],
      creases: [-0.72, -0.2, 1.0, 1.35], windshield: [-0.7, -0.22], backlight: [1.02, 1.33],
      windows: [[-0.6, 0.18], [0.28, 0.98]], doorGaps: [-0.64, 0.24, 1.02], tailY: 0.8,
      head: [0, 0, 0, 2], tailLamp: [0, 0, 2],
    },
    look: {
      grille: [0.66, 0.12, 0.6, 7, 'chrome'], vbars: true, intake: [0.2, 0.01, 0.35], lamp: [0.24, 0.12, 0.6, 0.57], round: false,
      tail: [0.34, 0.13, 0.78, 0.55], plate: [0.44, 0.62], rearBumper: [0.02, 0.42], chromeBumpers: [0.4, 0.44], handles: 'chrome', mirror: 'black',
    },
    wheel: 'steel',
    palette: [['white', 34], ['beige', 12], ['red', 10], ['cherry', 8], ['pale', 8], ['green', 8], ['silver', 10], ['black', 6], ['navy', 4]],
  },
  {
    name: 'suv', // a big body-on-frame SUV: tall, square-shouldered, upright tailgate
    share: 0.12,
    length: 4.96,
    body: {
      zf: -2.48, zr: 2.48, w: 0.98, endR: 0.05, wheelF: -1.47, wheelR: 1.38, wheelX: 0.85, wheelRad: 0.39, lift: 0.17, tumble: 0.1,
      taper: 0.03, bowK: 0.05, belt: 0.98,
      roofline: [[-2.48, 1.04], [-2.42, 1.13], [-2.2, 1.18], [-1.5, 1.22], [-0.96, 1.26], [-0.25, 1.8], [0.15, 1.88], [1.5, 1.88], [2.22, 1.85], [2.39, 1.36], [2.48, 1.12]],
      creases: [-0.96, -0.25, 2.22, 2.39], windshield: [-0.94, -0.27], backlight: [2.24, 2.38],
      windows: [[-0.86, 0.3], [0.42, 1.38], [1.48, 2.08]], doorGaps: [-0.88, 0.36, 1.42], tailY: 1.12,
      head: [0.6, 0.77, 0.3, 0.5], tailLamp: [0.14, 0.2, 0.45], cladding: 0.5, rails: true,
    },
    look: {
      grille: [0.92, 0.24, 0.82, 4, 'chrome'], intake: [1.3, 0.12, 0.58], lamp: [0.3, 0.13, 0.86, 0.69], drl: [0.28, 0.8], fog: [0.6, 0.72],
      tail: [0.24, 0.12, 1.06, 0.74], plate: [0.56, 0.84], rearBumper: [0.15, 0.6], handles: 'chrome', mirror: 'paint', steps: true,
    },
    wheel: 'six',
    palette: [['black', 30], ['blackMetal', 6], ['white', 30], ['silver', 12], ['graphite', 14], ['navy', 4], ['beige', 4]],
  },
  {
    name: 'crossover', // a compact crossover: high-riding, sloping tailgate, black cladding
    share: 0.12,
    length: 4.5,
    body: {
      zf: -2.25, zr: 2.25, w: 0.92, endR: 0.08, wheelF: -1.36, wheelR: 1.32, wheelX: 0.8, wheelRad: 0.355, lift: 0.1, tumble: 0.2,
      roofline: [[-2.25, 0.8], [-2.12, 0.93], [-1.6, 1.01], [-1.0, 1.08], [-0.85, 1.11], [-0.2, 1.6], [0.15, 1.655], [1.1, 1.645], [1.65, 1.56], [2.05, 1.22], [2.25, 1.0]],
      creases: [-0.85, -0.2, 1.65, 2.05], windshield: [-0.83, -0.22], backlight: [1.67, 2.03],
      windows: [[-0.72, 0.25], [0.36, 1.22], [1.3, 1.72]], doorGaps: [-0.74, 0.31, 1.28], tailY: 1.0,
      head: [0.58, 0.67, 0.36, 0.48], tailLamp: [0.05, 0.3, 0.4], cladding: 0.5, rails: true,
    },
    look: {
      grille: [0.76, 0.17, 0.6, 0, 'chrome'], intake: [1.1, 0.1, 0.42], lamp: [0.32, 0.06, 0.715, 0.62], drl: [0.3, 0.7], fog: [0.42, 0.68],
      tail: [0.34, 0.07, 0.97, 0.6], plate: [0.44, 0.7], rearBumper: [0.12, 0.47], handles: 'paint', mirror: 'paint', fin: true,
    },
    wheel: 'split',
    palette: [['white', 32], ['silver', 16], ['black', 12], ['grey', 12], ['navy', 8], ['red', 8], ['beige', 4], ['brown', 4], ['blackMetal', 4]],
  },
  {
    name: 'hatch', // a compact five-door hatchback
    share: 0.08,
    length: 4.04,
    body: {
      zf: -2.02, zr: 2.02, w: 0.86, endR: 0.07, wheelF: -1.24, wheelR: 1.26, wheelX: 0.76, wheelRad: 0.31, lift: 0.03, tumble: 0.22,
      roofline: [[-2.02, 0.69], [-1.9, 0.79], [-1.35, 0.87], [-0.85, 0.94], [-0.7, 0.98], [-0.05, 1.44], [0.3, 1.48], [1.15, 1.47], [1.62, 1.4], [1.92, 1.06], [2.02, 0.95]],
      creases: [-0.7, -0.05, 1.62, 1.92], windshield: [-0.68, -0.07], backlight: [1.64, 1.9],
      windows: [[-0.6, 0.3], [0.4, 1.25], [1.32, 1.58]], doorGaps: [-0.62, 0.35, 1.3], tailY: 0.94,
      tailLamp: [0.1, 0.18, 0.45],
    },
    look: {
      grille: [0.56, 0.08, 0.57, 1, 'black'], intake: [0.94, 0.09, 0.37], lamp: [0.26, 0.06, 0.63, 0.55],
      tail: [0.14, 0.17, 0.92, 0.7], plate: [0.42, 0.66], rearBumper: [0.1, 0.42], handles: 'paint', mirror: 'paint',
    },
    wheel: 'five',
    palette: [['white', 28], ['silver', 15], ['red', 12], ['grey', 10], ['navy', 10], ['black', 10], ['beige', 6], ['pale', 7], ['green', 2]],
  },
  {
    name: 'minivan', // a one-box people carrier with a sliding door
    share: 0.05,
    length: 4.9,
    body: {
      zf: -2.45, zr: 2.45, w: 0.95, endR: 0.08, wheelF: -1.62, wheelR: 1.45, wheelX: 0.82, wheelRad: 0.34, lift: 0.08, tumble: 0.08,
      taper: 0.06, bowK: 0.1, belt: 1.0,
      roofline: [[-2.45, 0.8], [-2.3, 0.94], [-1.85, 1.04], [-1.55, 1.1], [-1.42, 1.14], [-0.55, 1.86], [-0.2, 1.92], [2.0, 1.92], [2.3, 1.88], [2.42, 1.42], [2.45, 1.12]],
      creases: [-1.42, -0.55, 2.3, 2.42], windshield: [-1.4, -0.57], backlight: [2.31, 2.41],
      windows: [[-1.3, -0.52], [-0.4, 0.95], [1.05, 2.22]], doorGaps: [-1.34, -0.46, 1.0], tailY: 1.24,
      head: [0.6, 0.72, 0.34, 0.5], tailLamp: [0.2, 0.15, 0.45], blackBelt: true,
    },
    look: {
      grille: [0.8, 0.12, 0.66, 3, 'chrome'], intake: [1.22, 0.1, 0.44], lamp: [0.32, 0.1, 0.74, 0.62],
      tail: [0.12, 0.24, 1.2, 0.8], plate: [0.46, 0.76], rearBumper: [0.14, 0.46], handles: 'black', mirror: 'paint',
    },
    wheel: 'cover',
    palette: [['silver', 30], ['white', 28], ['black', 18], ['grey', 14], ['navy', 8], ['beige', 4]],
  },
  {
    name: 'pickup', // a double-cab pickup with an open bed
    share: 0.03,
    length: 5.3,
    body: {
      zf: -2.65, zr: 2.65, w: 0.93, endR: 0.07, wheelF: -1.62, wheelR: 1.5, wheelX: 0.8, wheelRad: 0.38, lift: 0.2, tumble: 0.12,
      taper: 0.05, bowK: 0.08, belt: 1.03,
      roofline: [[-2.65, 0.97], [-2.52, 1.08], [-1.9, 1.15], [-1.25, 1.21], [-1.1, 1.24], [-0.45, 1.79], [-0.2, 1.83], [0.85, 1.83], [1.0, 1.79], [1.08, 1.27], [2.6, 1.26], [2.65, 1.16]],
      creases: [-1.1, -0.45, 1.0, 1.08], windshield: [-1.08, -0.47], backlight: [1.0, 1.06],
      windows: [[-1.0, -0.05], [0.05, 0.88]], doorGaps: [-1.02, 0.0, 0.93], tailY: 1.04,
      head: [0.62, 0.75, 0.3, 0.52], tailLamp: [0.13, 0.1, 0.5], bed: [1.1, 2.6], blackBelt: true,
    },
    look: {
      grille: [0.95, 0.22, 0.86, 3, 'chrome'], intake: [1.2, 0.08, 0.5], lamp: [0.3, 0.12, 0.88, 0.66], fog: [0.56, 0.74],
      tail: [0.2, 0.01, 1.0, 0.8], plate: [0.6, 0.7], rearBumper: [0.14, 0.55], handles: 'black', mirror: 'black',
    },
    wheel: 'six',
    palette: [['white', 40], ['silver', 20], ['grey', 14], ['black', 14], ['navy', 6], ['red', 6]],
  },
  {
    name: 'van', // a high-roofed delivery van
    share: 0.04,
    length: 5.92,
    body: {
      zf: -2.96, zr: 2.96, w: 1.0, endR: 0.07, wheelF: -1.95, wheelR: 1.72, wheelX: 0.86, wheelRad: 0.36, lift: 0.15, tumble: 0.025,
      taper: 0.05, bowK: 0.07, belt: 1.1, floor: 0.2,
      roofline: [[-2.96, 1.0], [-2.88, 1.1], [-2.6, 1.2], [-2.3, 1.28], [-2.18, 1.31], [-1.38, 2.12], [-1.0, 2.4], [-0.55, 2.56], [2.88, 2.6], [2.95, 2.5], [2.96, 2.38]],
      creases: [-2.18, -1.38, 2.88], windshield: [-2.16, -1.4], backlight: [0, 0],
      windows: [[-2.0, -1.12]], doorGaps: [-2.08, -1.02, 0.45], tailY: 1.0, glassTop: 2.06,
      head: [0.66, 0.9, 0.22, 0.6], tailLamp: [0.28, 0.08, 0.72], blackBelt: true,
    },
    look: {
      grille: [0.92, 0.18, 0.84, 3, 'black'], intake: [1.4, 0.1, 0.52], lamp: [0.3, 0.18, 0.88, 0.7],
      tail: [0.14, 0.01, 1.0, 0.86], plate: [0.6, 0.55], rearBumper: [0.18, 0.5], handles: 'black', mirror: 'van', rearDoors: true,
    },
    wheel: 'steel',
    palette: [['white', 72], ['silver', 14], ['navy', 6], ['grey', 6], ['red', 2]],
  },
  {
    name: 'truck', // a light box truck: cab over a short hood, white box body, dual rear wheels
    share: 0.03,
    length: 6.2,
    body: TRUCK_CAB,
    look: {
      grille: [1.0, 0.2, 0.92, 3, 'black'], intake: [1.6, 0.1, 0.64], lamp: [0.3, 0.13, 0.78, 0.72],
      tail: [0, 0, 0, 0], plate: [0.62, 0.55], rearBumper: [0, 0], handles: 'black', mirror: 'van',
    },
    wheel: 'steel',
    palette: [['white', 56], ['navy', 14], ['grey', 14], ['silver', 10], ['red', 6]],
    extra: truckBody,
  },
  {
    name: 'cab', // the tall, upright London-style cab Baku runs as its taxi
    share: 0.08,
    length: 4.58,
    body: {
      zf: -2.29, zr: 2.29, w: 0.88, endR: 0.1, wheelF: -1.44, wheelR: 1.44, wheelX: 0.77, wheelRad: 0.33, lift: 0.07, tumble: 0.1,
      roofline: [[-2.29, 0.78], [-2.15, 0.92], [-1.6, 1.0], [-1.12, 1.06], [-0.98, 1.1], [-0.55, 1.76], [-0.3, 1.81], [1.6, 1.81], [2.02, 1.74], [2.22, 1.36], [2.29, 1.12]],
      creases: [-0.98, -0.55, 2.02, 2.22], windshield: [-0.96, -0.57], backlight: [2.04, 2.21],
      windows: [[-0.85, -0.05], [0.1, 1.15], [1.25, 1.9]], doorGaps: [-0.9, 0.0, 1.2], tailY: 0.98,
      head: [0, 0, 0, 2], tailLamp: [0.09, 0.14, 0.5],
    },
    look: {
      grille: [0.5, 0.2, 0.66, 5, 'chrome'], vbars: true, intake: [1.3, 0.06, 0.4], lamp: [0.15, 0.15, 0.7, 0.58], round: true,
      tail: [0.12, 0.2, 0.96, 0.68], plate: [0.46, 0.66], rearBumper: [0.1, 0.44], handles: 'chrome', mirror: 'paint', sign: true,
    },
    wheel: 'five',
    palette: [['aubergine', 1]],
  },
];

// ---------------------------------------------------------------------------
// Shared pieces, built in the frame of the body being built (see withBody).

let B: BodySpec = SEDAN;

const SHELL: Record<Exclude<Detail, 'far'>, ShellOptions> = {
  near: { keep: [0, 2, 4, 6, 8, 10, 12, 13, 15, 18, 20, 22, 25, 27], step: 0.3, archSteps: 4, ends: 2, gaps: false },
  lite: { keep: [0, 3, 6, 9, 12, 13, 16, 18, 21, 25, 27], step: 0.5, archSteps: 3, ends: 1, gaps: false },
  middle: { keep: [0, 4, 8, 12, 13, 18, 22, 27], step: 1.4, archSteps: 2, ends: 1, gaps: false },
};
const ZONE_SURFACE = [VM.PAINT, VM.GLASS, VM.TRIM, VM.LENS, VM.TAIL, VM.CHROME];

/** The lofted body, its surfaces split by zone, and its nose and tail faces. */
function shell(p: Parts, d: Exclude<Detail, 'far'>): void {
  const { body, front, rear } = buildBody(SHELL[d]);
  const index = body.getIndex()!;
  for (const g of body.groups) {
    if (!g.count) continue;
    const sub = new BufferGeometry();
    sub.setAttribute('position', body.getAttribute('position'));
    sub.setAttribute('normal', body.getAttribute('normal'));
    sub.setIndex(Array.from(index.array.slice(g.start, g.start + g.count)));
    p.add(ZONE_SURFACE[g.materialIndex ?? 0], sub);
  }
  p.add(VM.PAINT, [capGeometry(front, -1), capGeometry(rear, 1)]);
}

/** A strip on the nose (facing -1) or the tail, following its curve. */
function strip(p: Parts, id: number, facing: 1 | -1, w: number, h: number, y: number, x = 0, pieces = 1, depth = 0.025, color?: string): void {
  if (w <= 0 || h <= 0) return;
  p.add(id, stripGeometries(w, h, depth, y, facing, pieces, x), color);
}

/** A flat panel facing out of the nose or tail at z, centered at x, y (2 triangles). */
function face(p: Parts, id: number, facing: 1 | -1, w: number, h: number, x: number, y: number, z: number, color?: string): void {
  const g = new PlaneGeometry(w, h);
  if (facing < 0) g.rotateY(Math.PI);
  p.add(id, g.translate(x, y, z), color);
}

/** A flat panel on a side of the body (sx = -1 left, 1 right), facing out. */
function side(p: Parts, id: number, sx: number, zc: number, w: number, y: number, h: number, x: number, color?: string): void {
  p.add(id, new PlaneGeometry(w, h).rotateY((sx * Math.PI) / 2).translate(sx * x, y, zc), color);
}

/** The body's side surface (half width) at height y, a station z. */
const skin = (z: number, y: number): number => sideX(y, halfWidth(z));

/** An Azerbaijani number plate: white, with the flag on the left and the registration in black. */
function plate(p: Parts, d: Detail, facing: 1 | -1, y: number): void {
  strip(p, VM.PLATE, facing, 0.52, 0.112, y, 0, 1, 0.012);
  if (d !== 'near') return;
  const z = (facing < 0 ? B.zf : B.zr) + facing * 0.0068;
  // The viewer's left: +x seen from the front, -x from behind.
  const left = -facing;
  ['#0092bc', '#e4002b', '#00af66'].forEach((c, i) => face(p, VM.PLATE, facing, 0.046, 0.016, left * 0.218, y + 0.03 - i * 0.017, z, c));
  face(p, VM.PLATE, facing, 0.36, 0.06, -left * 0.035, y, z, '#1d1e20');
}

/** Headlamps, grille and bumper on the nose. */
function nose(p: Parts, d: Detail, L: Look): void {
  const [gw, gh, gy, bars, frame] = L.grille;
  const k = B.w / 0.9;
  const pieces = d === 'middle' ? 1 : 3;
  strip(p, VM.TRIM, -1, gw, gh, gy, 0, pieces, 0.026, '#0d0e0f');
  if (d !== 'middle') {
    const fc = frame === 'chrome' ? VM.CHROME : VM.TRIM;
    strip(p, fc, -1, gw + 0.03, 0.02, gy + gh / 2, 0, pieces, 0.034);
    strip(p, fc, -1, gw + 0.03, 0.02, gy - gh / 2, 0, pieces, 0.034);
    for (const sx of [-1, 1]) strip(p, fc, -1, 0.02, gh + 0.03, gy, (sx * (gw + 0.01)) / 2, 1, 0.034);
    for (let i = 0; i < bars; i++) {
      const t = (i + 1) / (bars + 1);
      if (L.vbars) strip(p, VM.CHROME, -1, 0.014, gh - 0.01, gy, gw * (t - 0.5), 1, 0.03);
      else strip(p, fc, -1, gw - 0.02, 0.014, gy - gh / 2 + gh * t, 0, pieces, 0.03);
    }
  }
  const [iw, ih, iy] = L.intake;
  strip(p, VM.TRIM, -1, iw * k, ih, iy, 0, pieces, 0.024);
  const [lw, lh, ly, lx] = L.lamp;
  for (const sx of [-1, 1]) {
    const x = sx * lx * k;
    if (L.round) {
      if (d === 'middle') strip(p, VM.LENS, -1, lw, lh, ly, x, 1, 0.03);
      else {
        const z = B.zf + bow(x);
        p.add(VM.CHROME, new CylinderGeometry(lw / 2 + 0.018, lw / 2 + 0.018, 0.05, 14).rotateX(Math.PI / 2).translate(x, ly, z - 0.01));
        // The lens sits just in front of the chrome bezel's face, which shows as a ring around it.
        p.add(VM.LENS, new CircleGeometry(lw / 2, 14).rotateY(Math.PI).translate(x, ly, z - 0.037));
        p.add(VM.LAMP, new CircleGeometry(lw / 7, 8).rotateY(Math.PI).translate(x, ly, z - 0.038));
        p.add(VM.AMBER, new BoxGeometry(0.07, 0.05, 0.03).translate(x * 1.16, ly - 0.17, B.zf + bow(x * 1.16) - 0.01));
      }
    } else {
      strip(p, VM.LENS, -1, lw, lh, ly, x, 1, 0.026);
      if (d !== 'middle') {
        // Projector lenses in the lamp, and an indicator at its outer end.
        for (const t of [-0.22, 0.12]) {
          const px = x + sx * t * lw;
          const r = Math.min(lh * 0.32, 0.03);
          p.add(VM.CHROME, new CylinderGeometry(r, r, 0.012, 10).rotateX(Math.PI / 2).translate(px, ly, B.zf + bow(px) - 0.022));
        }
        strip(p, VM.AMBER, -1, 0.06, lh * 0.7, ly, x + sx * (lw / 2 + 0.025), 1, 0.024);
      }
    }
    if (L.drl) strip(p, VM.LAMP, -1, L.drl[0], 0.014, L.drl[1], x, 1, 0.032);
    if (L.fog && d !== 'middle') {
      const fx = sx * L.fog[1] * k;
      p.add(VM.LENS, new CircleGeometry(0.04, 10).rotateY(Math.PI).translate(fx, L.fog[0], B.zf + bow(fx) - 0.026));
    }
  }
  if (L.chromeBumpers) strip(p, VM.CHROME, -1, 2 * B.w * 0.98, 0.075, L.chromeBumpers[0], 0, pieces, 0.06);
  plate(p, d, -1, L.plate[0]);
}

/** Tail lamps, bumper and plate on the tail. */
function tail(p: Parts, d: Detail, L: Look): void {
  const k = B.w / 0.9;
  const pieces = d === 'middle' ? 1 : 3;
  const [tw, th, ty, tx] = L.tail;
  for (const sx of [-1, 1]) {
    const x = sx * tx * k;
    strip(p, VM.TAIL, 1, tw, th, ty, x, 1, 0.025);
    if (d !== 'middle' && th > 0.05) {
      // Indicator and reversing lamp in each cluster.
      strip(p, VM.AMBER, 1, tw * 0.3, th * 0.32, ty - th * 0.22, x - sx * tw * 0.22, 1, 0.028);
      strip(p, VM.CHROME, 1, tw * 0.3, th * 0.32, ty - th * 0.22, x + sx * tw * 0.08, 1, 0.028, '#d8dcdf');
    }
  }
  if (L.tailBar) strip(p, VM.TAIL, 1, (tx * 2 - tw) * k, 0.028, ty + 0.01, 0, pieces, 0.02);
  if (L.rearBumper[0] > 0.02) strip(p, VM.TRIM, 1, 2 * B.w * 0.92, L.rearBumper[0], L.rearBumper[1], 0, pieces, 0.03);
  if (L.chromeBumpers) strip(p, VM.CHROME, 1, 2 * B.w * 0.98, 0.075, L.chromeBumpers[1], 0, pieces, 0.06);
  if (d !== 'middle') for (const sx of [-1, 1]) strip(p, VM.TAIL, 1, 0.08, 0.025, L.rearBumper[1], sx * 0.75 * k, 1, 0.034); // reflectors
  if (L.rearDoors && d !== 'middle') {
    const z = B.zr + 0.004;
    face(p, VM.TRIM, 1, 0.012, 1.9, 0, 1.6, z, '#0a0a0b');
    for (const sx of [-1, 1]) face(p, VM.TRIM, 1, 0.03, 0.14, sx * 0.08, 1.35, z + 0.002);
  }
  plate(p, d, 1, L.plate[1]);
}

/** Mirrors, door lines and handles, sills, roof rails, sunroof, aerial, taxi sign. */
function sides(p: Parts, d: Detail, L: Look): void {
  const zm = B.windows[0][0] + (L.mirror === 'van' ? 0.0 : 0.08);
  const ym = beltY(zm) + (L.mirror === 'van' ? 0.25 : 0.07);
  const xm = skin(zm, beltY(zm)) * 0.97;
  for (const sx of [-1, 1]) {
    if (d === 'middle') {
      p.add(L.mirror === 'paint' ? VM.PAINT : VM.TRIM, new BoxGeometry(0.16, 0.1, 0.08).translate(sx * (xm + 0.1), ym, zm));
      continue;
    }
    if (L.mirror === 'van') {
      // A tall mirror on an arm.
      p.add(VM.TRIM, new BoxGeometry(0.06, 0.3, 0.1).translate(sx * (xm + 0.2), ym, zm - 0.05));
      p.add(VM.MIRROR, new PlaneGeometry(0.05, 0.26).translate(sx * (xm + 0.2), ym, zm + 0.001));
      p.add(VM.TRIM, new BoxGeometry(0.2, 0.03, 0.03).translate(sx * (xm + 0.1), ym - 0.1, zm - 0.05));
    } else {
      const housing = new CylinderGeometry(0.055, 0.05, 0.19, 8).rotateZ(Math.PI / 2).scale(1, 1.05, 1.35);
      p.add(L.mirror === 'paint' ? VM.PAINT : VM.TRIM, housing.translate(sx * (xm + 0.11), ym, zm));
      p.add(VM.MIRROR, new PlaneGeometry(0.15, 0.085).translate(sx * (xm + 0.115), ym, zm + 0.068));
      p.add(VM.TRIM, new BoxGeometry(0.08, 0.05, 0.07).translate(sx * (xm + 0.02), ym - 0.02, zm + 0.01));
    }
    if (d !== 'near') continue;
    // Door lines and handles.
    B.doorGaps.forEach((g, i) => {
      const y0 = bottomY(g) + 0.04;
      const y1 = beltY(g) - 0.01;
      for (let s = 0; s < 3; s++) {
        const ya = y0 + ((y1 - y0) * s) / 3;
        const yb = y0 + ((y1 - y0) * (s + 1)) / 3;
        side(p, VM.TRIM, sx, g, 0.008, (ya + yb) / 2, yb - ya + 0.004, skin(g, (ya + yb) / 2) + 0.0025, '#060607');
      }
      if (i === 0) return;
      const zh = g - 0.17;
      const yh = beltY(zh) - 0.09;
      const id = L.handles === 'chrome' ? VM.CHROME : L.handles === 'paint' ? VM.PAINT : VM.TRIM;
      p.add(id, new BoxGeometry(0.022, 0.026, 0.12).translate(sx * (skin(zh, yh) + 0.008), yh, zh));
    });
    if (L.steps) p.add(VM.TRIM, new BoxGeometry(0.16, 0.04, B.wheelR - B.wheelF - 2 * B.wheelRad - 0.3).translate(sx * (B.w * 0.98), bottomY(0) - 0.02, (B.wheelF + B.wheelR) / 2));
    if (L.rearDoors) {
      side(p, VM.TRIM, sx, (B.doorGaps[2] + 1.75) / 2, 1.75 - B.doorGaps[2], 1.2, 0.035, skin(1, 1.2) + 0.004, '#111213');
      side(p, VM.TRIM, sx, (B.wheelF + B.wheelR) / 2 + 0.1, B.wheelR - B.wheelF - 2 * B.wheelRad - 0.4, 0.62, 0.09, skin(0, 0.62) + 0.004, '#1a1b1d');
    }
    // An indicator repeater on the front wing.
    const zr = B.wheelF + B.wheelRad + 0.2;
    const yr = beltY(zr) - 0.14;
    p.add(VM.AMBER, new BoxGeometry(0.012, 0.025, 0.06).translate(sx * (skin(zr, yr) + 0.004), yr, zr));
  }
  if (B.rails) {
    const [z0, z1] = [B.windows[0][0] + 0.7, B.windows[B.windows.length - 1][1] - 0.1];
    for (const sx of [-1, 1]) p.add(VM.SATIN, new BoxGeometry(0.035, 0.045, z1 - z0).translate(sx * 0.62 * B.w, topY((z0 + z1) / 2) + 0.035, (z0 + z1) / 2), '#2a2c2f');
  }
  if (d === 'middle') return;
  if (L.sunroof) {
    const zc = (B.windshield[1] + B.backlight[0]) / 2 - 0.15;
    p.add(VM.GLASS, new BoxGeometry(0.8, 0.012, 0.75).translate(0, topY(zc) + 0.012, zc));
  }
  if (L.fin) {
    const zf = B.backlight[0] - 0.12;
    p.add(VM.PAINT, new BoxGeometry(0.045, 0.06, 0.16).translate(0, topY(zf) + 0.035, zf));
  }
  if (L.sign) {
    const roof = topY(-0.25);
    p.add(VM.SIGN, new BoxGeometry(0.42, 0.1, 0.13).translate(0, roof + 0.065, -0.25)); // lit after dark
    p.add(VM.TRIM, new BoxGeometry(0.48, 0.025, 0.17).translate(0, roof + 0.012, -0.25));
  }
}

// ---------------------------------------------------------------------------
// Wheels: tyres with a rounded sidewall, rims in each type's style.

/** Adds one wheel, built with its outer face toward +x and moved to its place (sx: side). */
function wheel(p: Parts, d: Detail, style: WheelStyle, R: number, W: number, x: number, z: number, sx: number, inner = false): void {
  const place = (g: BufferGeometry): BufferGeometry => {
    if (sx < 0) g.rotateY(Math.PI);
    return g.translate(sx * x, R, z);
  };
  const rimR = R * (style === 'steel' ? 0.56 : 0.64);
  const out = W / 2;
  if (d === 'middle') {
    p.add(VM.RUBBER, place(new CylinderGeometry(R, R, W, 8, 1, true).rotateZ(Math.PI / 2)));
    if (!inner) p.add(style === 'steel' || style === 'cover' ? VM.SATIN : VM.ALLOY, place(new CircleGeometry(rimR, 8).rotateY(Math.PI / 2).translate(out - 0.01, 0, 0)), style === 'steel' ? '#6d7074' : style === 'cover' ? '#9a9ea2' : undefined);
    return;
  }
  const segs = d === 'near' ? 18 : 10;
  const prof: [number, number][] =
    d === 'near'
      ? [[rimR * 0.98, -out + 0.012], [R * 0.9, -out], [R, -out + 0.045], [R, out - 0.05], [R * 0.975, out - 0.015], [R * 0.9, out], [rimR * 1.02, out - 0.006]]
      : [[R * 0.88, -out], [R, -out + 0.04], [R, out - 0.04], [R * 0.9, out], [rimR, out - 0.006]];
  p.add(VM.RUBBER, place(new LatheGeometry(prof.map(([r, y]) => new Vector2(r, y)), segs).rotateZ(-Math.PI / 2)));
  if (inner) return;
  const disc = (r: number, at: number, id: number, color?: string, n = segs): void => {
    p.add(id, place(new CircleGeometry(r, n).rotateY(Math.PI / 2).translate(at, 0, 0)), color);
  };
  const ring = (r0: number, r1: number, at: number, id: number, color?: string): void => {
    p.add(id, place(new RingGeometry(r0, r1, segs).rotateY(Math.PI / 2).translate(at, 0, 0)), color);
  };
  const spokes = (n: number, width: number, depth: number, at: number, id: number, from: number, color?: string, twin = 0): void => {
    for (let k = 0; k < n; k++) {
      for (const off of twin ? [-twin, twin] : [0]) {
        const a = (k / n) * Math.PI * 2 + off;
        const len = rimR * 0.9 - from;
        p.add(id, place(new BoxGeometry(depth, len, width).translate(0, from + len / 2, 0).rotateX(a).translate(at, 0, 0)), color);
      }
    }
  };
  if (style === 'steel' || style === 'cover') {
    // Painted steel, or a silver plastic cover with slots.
    const steel = style === 'steel';
    // Both satin: a plastic cover is painted silver, not polished metal, and goes mid-grey in the shade.
    disc(rimR, out - 0.03, VM.SATIN, steel ? '#5d6064' : '#8c9094');
    ring(rimR * 0.82, rimR, out - 0.012, VM.SATIN, steel ? '#76797d' : '#a6aaae');
    if (d === 'near') {
      for (let k = 0; k < 6; k++) {
        const a = (k / 6) * Math.PI * 2;
        const r = rimR * 0.6;
        p.add(VM.TRIM, place(new PlaneGeometry(0.035, steel ? 0.035 : 0.07).rotateX(a).rotateY(Math.PI / 2).translate(out - 0.028, Math.cos(a) * r, Math.sin(a) * r)), '#101112');
      }
    }
    p.add(VM.CHROME, place(new CylinderGeometry(rimR * 0.3, rimR * 0.34, 0.03, 10).rotateZ(Math.PI / 2).translate(out - 0.02, 0, 0)));
    return;
  }
  // Alloys: a dark dish, the rim's lip, spokes and the centre cap.
  disc(rimR, out - 0.06, VM.TRIM, '#18191b');
  ring(rimR * 0.86, rimR, out - 0.008, VM.ALLOY);
  if (d === 'near') p.add(VM.SATIN, place(new CylinderGeometry(rimR * 0.62, rimR * 0.62, 0.02, 12).rotateZ(Math.PI / 2).translate(out - 0.07, 0, 0)), '#55585c'); // brake disc
  const hub = rimR * 0.2;
  if (style === 'five') spokes(5, 0.06, 0.03, out - 0.022, VM.ALLOY, hub);
  else if (style === 'split') spokes(5, 0.028, 0.03, out - 0.022, VM.ALLOY, hub, undefined, 0.12);
  else if (style === 'six') spokes(6, 0.05, 0.035, out - 0.024, VM.ALLOY, hub, '#9a9ea3');
  else spokes(d === 'near' ? 10 : 6, 0.022, 0.03, out - 0.022, VM.ALLOY, hub);
  p.add(VM.ALLOY, place(new CylinderGeometry(hub, hub * 1.1, 0.04, 10).rotateZ(Math.PI / 2).translate(out - 0.02, 0, 0)), '#c9ccd0');
}

/** The four wheels of a car (a truck's rear ones come in pairs). */
function wheels(p: Parts, d: Detail, style: WheelStyle, dualRear = false): void {
  const R = B.wheelRad;
  const W = R > 0.37 ? 0.26 : R > 0.33 ? 0.235 : 0.205;
  for (const sx of [-1, 1]) {
    wheel(p, d, style, R, W, B.wheelX, B.wheelF, sx);
    if (dualRear) {
      wheel(p, d, style, R, 0.2, B.wheelX, B.wheelR, sx);
      wheel(p, d, style, R, 0.2, B.wheelX - 0.24, B.wheelR, sx, true);
    } else wheel(p, d, style, R, W, B.wheelX, B.wheelR, sx);
  }
}

// ---------------------------------------------------------------------------
// The box truck's body: box, chassis, rear lamps.

const BOX = { z0: -0.92, z1: 3.1, w: 1.06, y0: 1.02, y1: 3.0 };

function truckBody(p: Parts, d: Detail): void {
  const { z0, z1, w, y0, y1 } = BOX;
  const zc = (z0 + z1) / 2;
  const len = z1 - z0;
  p.add(VM.FIXED, new BoxGeometry(2 * w, y1 - y0, len).translate(0, (y0 + y1) / 2, zc), '#e4e5e2');
  // The box's subframe and the chassis rails under it, the bumper and the lamps at the back.
  p.add(VM.SATIN, new BoxGeometry(2 * w - 0.04, 0.12, len - 0.04).translate(0, y0 - 0.06, zc), '#2b2d30');
  p.add(VM.SATIN, new BoxGeometry(0.9, 0.2, z1 - 0.1 - (B.zr - 0.6)).translate(0, 0.62, (z1 - 0.1 + B.zr - 0.6) / 2), '#1d1e20');
  p.add(VM.SATIN, new BoxGeometry(1.9, 0.12, 0.1).translate(0, 0.52, z1 - 0.08), '#2b2d30');
  p.add(VM.TRIM, new BoxGeometry(2.04, 0.26, 0.16).translate(0, 0.56, B.zf + 0.06)); // front bumper
  for (const sx of [-1, 1]) {
    p.add(VM.TAIL, new BoxGeometry(0.22, 0.1, 0.04).translate(sx * 0.72, 0.52, z1 - 0.02));
    // Mudguards over the rear wheels and a side guard between the axles.
    p.add(VM.TRIM, new BoxGeometry(0.5, 0.04, 0.95).translate(sx * (B.wheelX - 0.12), 0.92, B.wheelR));
    if (d !== 'middle') {
      p.add(VM.SATIN, new BoxGeometry(0.03, 0.08, B.wheelR - B.wheelF - 2.0).translate(sx * 0.98, 0.62, (B.wheelF + B.wheelR) / 2 + 0.2), '#3b3d40');
      p.add(VM.SATIN, new BoxGeometry(0.2, 0.32, 0.55).translate(sx * 0.62, 0.62, -0.2), '#2b2d30'); // tank, battery box
      p.add(VM.AMBER, new BoxGeometry(0.08, 0.1, 0.045).translate(sx * 0.5, 0.52, z1 - 0.02));
    }
  }
  if (d === 'middle') return;
  // Rear doors: the seam, hinges and locking bars, and the corner posts.
  const z = z1 + 0.003;
  face(p, VM.TRIM, 1, 0.012, y1 - y0 - 0.1, 0, (y0 + y1) / 2, z, '#2a2b2d');
  for (const sx of [-1, 1]) {
    p.add(VM.SATIN, new BoxGeometry(0.03, y1 - y0 - 0.2, 0.03).translate(sx * 0.32, (y0 + y1) / 2, z + 0.015), '#8d9195');
    for (const yy of [y0 + 0.35, y1 - 0.35]) p.add(VM.SATIN, new BoxGeometry(0.1, 0.06, 0.02).translate(sx * (w - 0.08), yy, z + 0.01), '#6f7377');
  }
  for (const [sx, sz] of [[-1, z1], [1, z1], [-1, z0], [1, z0]]) p.add(VM.SATIN, new BoxGeometry(0.05, y1 - y0, 0.05).translate(sx * (w - 0.02), (y0 + y1) / 2, sz), '#c9cccf');
  for (const sx of [-1, 1]) p.add(VM.SATIN, new BoxGeometry(0.04, 0.05, len).translate(sx * (w - 0.015), y1 - 0.02, zc), '#c9cccf');
  plate(p, d, 1, 0.75);
}

// ---------------------------------------------------------------------------
// Far away: a few prisms per type, about 100 triangles.

/** A side profile (z, y) pushed out across the width, centered on x = 0. */
function prism(profile: [number, number][], width: number): BufferGeometry {
  const shape = new Shape(profile.map(([z, y]) => new Vector2(z, y)));
  return new ExtrudeGeometry(shape, { depth: width, bevelEnabled: false, curveSegments: 1 }).rotateY(-Math.PI / 2).translate(width / 2, 0, 0);
}

function farShape(p: Parts, type: VehicleType): void {
  const b = B;
  const truck = type.name === 'truck';
  const ws = b.windshield;
  const glassEnd = b.backlight[1] > b.backlight[0] ? b.backlight[1] : b.windows[b.windows.length - 1][1];
  const roofEnd = b.backlight[1] > b.backlight[0] ? b.backlight[0] : glassEnd;
  const all = [...new Set([...b.roofline.map(([z]) => z), ws[0], ws[1], roofEnd, glassEnd])].sort((a, c) => a - c);
  // Points closer than 15 cm don't show from 300 m away: keep the ends and where the glass starts and stops.
  const keys = new Set([all[0], all[all.length - 1], ws[0], ws[1], roofEnd, glassEnd]);
  const zs: number[] = [];
  for (const z of all) {
    const last = zs[zs.length - 1];
    if (last === undefined || z - last >= 0.15) zs.push(z);
    else if (keys.has(z)) {
      if (keys.has(last)) zs.push(z);
      else zs[zs.length - 1] = z;
    }
  }
  const floor = (b.floor ?? 0.22) + b.lift + 0.1;
  const body: [number, number][] = zs.map((z) => [z, z > ws[0] + 0.01 && z < glassEnd - 0.01 ? beltY(z) : topY(z)]);
  p.add(VM.PAINT, prism([...body, [b.zr, floor], [b.zf, floor]], b.w * 1.94));
  const top = zs.filter((z) => z >= ws[0] && z <= glassEnd);
  const glass: [number, number][] = [...top.map((z): [number, number] => [z, topY(z) - 0.01]), ...top.slice().reverse().map((z): [number, number] => [z, beltY(z) - 0.02])];
  p.add(VM.GLASS, prism(glass, b.w * 1.7));
  const roof = zs.filter((z) => z >= ws[1] && z <= roofEnd);
  if (roof.length > 1) p.add(VM.PAINT, prism([...roof.map((z): [number, number] => [z, topY(z) + 0.012]), ...roof.slice().reverse().map((z): [number, number] => [z, topY(z) - 0.03])], b.w * 1.72));
  for (const sx of [-1, 1]) {
    for (const z of [b.wheelF, b.wheelR]) p.add(VM.RUBBER, new PlaneGeometry(b.wheelRad * 1.9, b.wheelRad * 1.9).rotateY((sx * Math.PI) / 2).translate(sx * (b.wheelX + 0.11), b.wheelRad, z));
    // Oversized, so they still read as points of light from far away at night.
    p.add(VM.LAMP, new PlaneGeometry(0.36, 0.15).rotateY(Math.PI).translate(sx * 0.6 * b.w, type.look.lamp[2], b.zf - 0.02));
    if (!truck) p.add(VM.TAIL, new PlaneGeometry(0.36, 0.15).translate(sx * 0.6 * b.w, b.tailY, b.zr + 0.02));
  }
  if (truck) {
    const { z0, z1, w, y0, y1 } = BOX;
    p.add(VM.FIXED, new BoxGeometry(2 * w, y1 - y0 + 0.4, z1 - z0).translate(0, (y0 - 0.4 + y1) / 2, (z0 + z1) / 2), '#e4e5e2');
    for (const sx of [-1, 1]) p.add(VM.TAIL, new PlaneGeometry(0.3, 0.14).translate(sx * 0.72, 0.55, z1 + 0.02));
  }
}

// ---------------------------------------------------------------------------

/** One traffic vehicle type at one level of detail, as one geometry (surfaces in its vmat attribute). */
export function createVehicleGeometry(type: VehicleType, d: Detail): BufferGeometry {
  return withBody(type.body, () => {
    B = type.body;
    const p = new Parts();
    try {
      if (d === 'far') {
        farShape(p, type);
        return p.build();
      }
      shell(p, d);
      nose(p, d, type.look);
      if (type.name !== 'truck') tail(p, d, type.look);
      sides(p, d, type.look);
      wheels(p, d, type.wheel, type.name === 'truck');
      type.extra?.(p, d);
      // Underbody between the wheels, so the arches don't show daylight.
      p.add(VM.TRIM, new BoxGeometry(B.wheelX * 1.6, 0.05, Math.min(B.wheelR, B.zr) - B.wheelF).translate(0, (B.floor ?? 0.22) + B.lift + 0.03, (B.wheelF + Math.min(B.wheelR, B.zr)) / 2), '#101112');
      return p.build();
    } finally {
      B = SEDAN;
    }
  });
}
