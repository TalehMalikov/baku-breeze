import { BufferAttribute, BufferGeometry, Color } from 'three';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';

/**
 * Traffic vehicles are drawn with one material (see world/trafficMaterial.ts):
 * every vertex carries its surface in a `vmat` attribute, the base color in
 * rgb (sRGB) and which kind of surface it is in alpha. So a car's paint,
 * glass, tyres, chrome, lamps and plates all go out in one draw call per
 * vehicle type, and adding a surface costs nothing per frame.
 */
export const VM = {
  PAINT: 0, // body paint: takes the instance color and finish
  GLASS: 1, // tinted glass
  TRIM: 2, // black plastic: bumpers, grilles, pillars, cladding
  LENS: 3, // headlamp: chrome reflector behind clear glass, lit after dark
  TAIL: 4, // tail lamp: red lens, glowing a little by day and more at night
  CHROME: 5,
  PLATE: 6, // white number plates and decals
  LAMP: 7, // daytime running light: always lit
  CABIN: 8, // a bus's windows: dark glass lit from inside after dark
  RUBBER: 9, // tyres
  ALLOY: 10, // alloy rims
  SATIN: 11, // painted steel wheels, chassis, satin grey plastic
  AMBER: 12, // indicator lenses
  LED: 13, // a bus's destination display: amber LEDs
  MIRROR: 14, // mirror glass
  FIXED: 15, // paint in a fixed color (a truck's box, a bus's stripes)
  SIGN: 16, // a cab's roof sign: lit softly after dark
} as const;

/**
 * Per surface: roughness, metalness, clearcoat, sky reflection gain; emissive
 * color (linear); emissive strength by day and at night.
 */
export const VM_SURFACES: { surf: [number, number, number, number]; emit: string; day: number; night: number; color: string }[] = [
  { surf: [0.4, 0.06, 1, 0.7], emit: '#000000', day: 0, night: 0, color: '#ffffff' }, // PAINT
  { surf: [0.06, 0, 1, 0.5], emit: '#000000', day: 0, night: 0, color: '#0a0e12' }, // GLASS
  { surf: [0.62, 0, 0, 0], emit: '#000000', day: 0, night: 0, color: '#161718' }, // TRIM
  { surf: [0.12, 0.75, 0.6, 0.8], emit: '#fff1d6', day: 0, night: 2.2, color: '#8c9298' }, // LENS
  { surf: [0.15, 0, 0.6, 0.5], emit: '#b00804', day: 0.3, night: 1.4, color: '#5e0a0a' }, // TAIL
  { surf: [0.2, 1, 0, 0.75], emit: '#000000', day: 0, night: 0, color: '#c4c8cc' }, // CHROME
  { surf: [0.5, 0, 0, 0], emit: '#000000', day: 0, night: 0, color: '#e6e6e0' }, // PLATE
  { surf: [0.2, 0, 0, 0], emit: '#fff6e6', day: 1.6, night: 4, color: '#ffffff' }, // LAMP
  { surf: [0.06, 0, 1, 0.5], emit: '#dfe8ff', day: 0, night: 0.015, color: '#0a0e12' }, // CABIN
  { surf: [0.9, 0, 0, 0], emit: '#000000', day: 0, night: 0, color: '#19191b' }, // RUBBER
  { surf: [0.3, 0.85, 0, 0.75], emit: '#000000', day: 0, night: 0, color: '#b0b4b8' }, // ALLOY
  { surf: [0.5, 0.35, 0, 0.3], emit: '#000000', day: 0, night: 0, color: '#3b3d40' }, // SATIN
  { surf: [0.2, 0, 0.6, 0.5], emit: '#000000', day: 0, night: 0, color: '#c4700e' }, // AMBER
  { surf: [0.3, 0, 0.5, 0.4], emit: '#ff9b20', day: 0.9, night: 1.6, color: '#140d06' }, // LED
  { surf: [0.04, 1, 0, 0.9], emit: '#000000', day: 0, night: 0, color: '#a7afb8' }, // MIRROR
  { surf: [0.38, 0.06, 1, 0.7], emit: '#000000', day: 0, night: 0, color: '#e2e3e0' }, // FIXED
  { surf: [0.3, 0, 0.6, 0.4], emit: '#ffd27a', day: 0, night: 0.45, color: '#e9dfb4' }, // SIGN
];

/**
 * A paint color with its finish, for the instance color: metallic paints have
 * 2 added to their red channel, which the material takes off again (one
 * attribute carries both, so nothing extra is uploaded per frame).
 */
export function paintColor(hex: string, metallic: boolean): Color {
  const c = new Color(hex);
  if (metallic) c.r += 2;
  return c;
}

const scratch = new Color();

/** Parts of one vehicle, each a geometry with a surface and an optional color, merged into one geometry at the end. */
export class Parts {
  private readonly list: { geo: BufferGeometry; id: number; rgb: [number, number, number] }[] = [];

  add(id: number, geo: BufferGeometry | BufferGeometry[], color?: string): this {
    scratch.set(color ?? VM_SURFACES[id].color);
    // sRGB bytes: the shader decodes them (8-bit linear bands in dark colors).
    const hex = scratch.getHex();
    const rgb: [number, number, number] = [(hex >> 16) & 255, (hex >> 8) & 255, hex & 255];
    for (const g of Array.isArray(geo) ? geo : [geo]) this.list.push({ geo: g, id, rgb });
    return this;
  }

  get triangles(): number {
    return this.list.reduce((t, p) => t + (p.geo.index ? p.geo.index.count : p.geo.getAttribute('position').count) / 3, 0);
  }

  /**
   * One indexed geometry with position, normal and vmat, packed small: positions
   * as 16-bit fractions of VEHICLE_UNIT (a quarter of a millimeter apart) and
   * normals as bytes, 13 bytes a vertex instead of 28.
   */
  build(): BufferGeometry {
    const parts = this.list.map(({ geo, id, rgb }) => {
      const g = geo.index ? geo.toNonIndexed() : geo.clone();
      for (const name of Object.keys(g.attributes)) if (name !== 'position' && name !== 'normal') g.deleteAttribute(name);
      if (!g.getAttribute('normal')) g.computeVertexNormals();
      const n = g.getAttribute('position').count;
      const vm = new Uint8Array(n * 4);
      for (let k = 0; k < n; k++) vm.set([rgb[0], rgb[1], rgb[2], id], k * 4);
      g.setAttribute('vmat', new BufferAttribute(vm, 4, true));
      return g;
    });
    const geo = mergeVertices(mergeGeometries(parts, false)!);
    geo.setAttribute('position', pack(geo.getAttribute('position').array, Int16Array, 32767 / VEHICLE_UNIT));
    geo.setAttribute('normal', pack(geo.getAttribute('normal').array, Int8Array, 127));
    geo.computeBoundingSphere();
    return geo;
  }
}

/**
 * Vehicle geometry is stored in units of this many meters (every point lies
 * within it of the vehicle's middle): whoever places a vehicle scales its
 * matrix by it.
 */
export const VEHICLE_UNIT = 8;

function pack(src: ArrayLike<number>, Type: Int16ArrayConstructor | Int8ArrayConstructor, scale: number): BufferAttribute {
  const out = new Type(src.length);
  const max = Type === Int16Array ? 32767 : 127;
  let clipped = 0;
  for (let i = 0; i < src.length; i++) {
    const v = Math.round(src[i] * scale);
    if (Math.abs(v) > max) clipped++;
    out[i] = Math.max(-max, Math.min(max, v));
  }
  if (clipped && import.meta.env.DEV) console.warn(`vehicle geometry: ${clipped} values out of range`);
  return new BufferAttribute(out, 3, true);
}
