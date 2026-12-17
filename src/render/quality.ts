/**
 * How much the device is asked to draw. Phones and tablets (a touch screen as
 * the main pointer) get a lighter city: fewer pixels, smaller shadow maps, and
 * fewer cars and people. `?quality=low` or `?quality=high` in the address
 * overrides the guess.
 */
const param = new URLSearchParams(location.search).get('quality');

/** True when a finger is the main way to point: phones and tablets. */
export const TOUCH_FIRST = matchMedia('(pointer: coarse)').matches;

const low = param === 'low' || (param !== 'high' && TOUCH_FIRST);

export const QUALITY = {
  low,
  /** Highest device pixel ratio the canvas is drawn at. */
  pixelRatio: low ? 1.5 : 2,
  /** Texels across the sharp sun shadow map near the camera. */
  shadowMap: low ? 1024 : 2048,
  /** Texels across the far-city shadow map. */
  farShadowMap: low ? 2048 : 3072,
  cars: low ? 220 : 600,
  people: low ? 220 : 600,
} as const;
