import { addLandmarkLamps } from '../../render/lampLight';
import { RUNS, tarqovu } from './layout';

/**
 * Tarqovu after dark, on the facades (facades/material.ts): every shop window
 * along it lit bright and nearly white, as the fashion stores are, and every
 * old limestone front floodlit, a little stronger than elsewhere in the center.
 */

const v = (p: readonly [number, number]) => `vec2( ${p[0].toFixed(1)}, ${p[1].toFixed(1)} )`;
const segments: string[] = [];
for (const run of RUNS) for (let i = 0; i + 1 < run.length; i++) segments.push(`tqSeg( p, ${v(run[i])}, ${v(run[i + 1])} )`);
const xs = RUNS.flat().map((p) => p[0]);
const zs = RUNS.flat().map((p) => p[1]);
const PAD = 18;

/** GLSL: tarqovuFront(world xz) is 1 on the walls facing the street (within about 14 m of its middle), 0 elsewhere. */
export const TARQOVU_FRONT_GLSL = /* glsl */ `
float tqSeg( vec2 p, vec2 a, vec2 b ) {
	vec2 ab = b - a;
	float t = clamp( dot( p - a, ab ) / dot( ab, ab ), 0.0, 1.0 );
	return length( p - a - ab * t );
}
float tarqovuFront( vec2 p ) {
	if ( p.x < ${(Math.min(...xs) - PAD).toFixed(1)} || p.x > ${(Math.max(...xs) + PAD).toFixed(1)} || p.y < ${(Math.min(...zs) - PAD).toFixed(1)} || p.y > ${(Math.max(...zs) + PAD).toFixed(1)} ) return 0.0;
	float d = min( ${segments.reduce((a, b) => `min( ${a}, ${b} )`)}, length( p - vec2( 95.0, -697.0 ) ) - 8.0 );
	return 1.0 - smoothstep( 13.5, 15.5, d );
}`;

const SHOP_EVERY = 6; // meters between the pools of light from the shop windows
const SHOP_OUT = 1.2; // meters out from the facade

/**
 * The shop windows' light on the paving: a pool in front of every few meters of
 * shopfront, baked into the lamp map with the street lamps (render/lampLight.ts),
 * so the setts glow warm along both facades and dim toward the middle. Costs
 * nothing while drawing, so phones have it too.
 */
export function lightShopfronts(): void {
  const street = tarqovu();
  if (!street) return;
  const lamps: { x: number; z: number; kind: number; heading: number }[] = [];
  for (const run of street.runs) {
    const st = run.stations;
    const every = Math.round(SHOP_EVERY / (st.length > 1 ? st[1].s - st[0].s : 2));
    for (let i = 1; i + 1 < st.length; i += every) {
      const near = [st[i - 1], st[i], st[i + 1]];
      const c = st[i];
      if (near.every((n) => n.wallLeft)) lamps.push({ x: c.x + c.nx * (c.left - SHOP_OUT), z: c.z + c.nz * (c.left - SHOP_OUT), kind: 0, heading: 0 });
      if (near.every((n) => n.wallRight)) lamps.push({ x: c.x - c.nx * (c.right - SHOP_OUT), z: c.z - c.nz * (c.right - SHOP_OUT), kind: 0, heading: 0 });
    }
  }
  addLandmarkLamps(lamps);
}
