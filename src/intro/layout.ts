/*
 * The compartment's measurements, shared by its builders and the journey.
 * Carriage space: meters, floor at y = 0, the window wall at +X, the train
 * running toward +Z.
 */

export const ROOM = { halfX: 1.05, halfZ: 1.15, height: 2.3, crown: 0.18 } as const;
/** The window in the +X wall: center (z, y), size and corner radius. */
export const WINDOW = { z: 0.05, y: 1.4, w: 1.34, h: 0.98, r: 0.17 } as const;
export const TABLE = { top: 0.74, x0: 0.62, z: 0.05, halfZ: 0.52 } as const;
/** The bench facing the window. */
export const BENCH = { seat: 0.46, x0: -0.3, x1: 0.3, z0: -0.95, z1: 0.8 } as const;
/** Where the traveller sits (carriage space): the seat's surface under the hips. */
export const SEAT = { x: -0.09, y: BENCH.seat - 0.005, z: -0.24 } as const;
/** The table lamp: where the light is (inside the shade). */
export const LAMP = { x: 0.9, y: 1.07, z: 0.46 } as const;
/** The table lamp's strength: a spot onto the table, and a faint spill round the room (a fraction of it). */
export const LAMP_POWER = 2.6;
export const SPILL = 0.07;
/** A brass wall sconce on the panel left of the window. */
export const SCONCE = { x: 1.05, y: 1.66, z: -0.915 } as const;
/** Where the tea glass stands (on the table top). */
export const TEA = { x: 0.8, y: TABLE.top, z: -0.17 } as const;

/** Palette (the wood texture is near white; these give the species). */
export const PALETTE = {
  mahogany: '#3f170d',
  mahoganyDark: '#2a0f08',
  frame: '#5a2712',
  inlay: '#8f6232',
  floor: '#2a170e',
  ceiling: '#9c8766',
  ceilingRib: '#9c7e52',
  brass: '#e0b46a',
  curtain: '#1a3324',
  seatWood: '#36140b',
} as const;
