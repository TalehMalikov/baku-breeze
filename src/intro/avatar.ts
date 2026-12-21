import { Color, InstancedBufferAttribute, InstancedMesh, Matrix4, Quaternion, Vector3 } from 'three';
import { packStyle, personGeometry, POSE, WEAR, type StyleField } from '../world/peopleBody';
import { peopleMaterial } from '../world/peopleShading';
import { BENCH } from './layout';

/*
 * The traveller: the owner's avatar, sitting on the bench and looking out of
 * the window, seen from behind. Built from the city's own people (the same
 * body, clothes and fabric shading as everyone in Baku), so it looks at home
 * in the city it is going to. A placeholder until the owner describes
 * themselves: restyle it with AVATAR below.
 */

/** How the traveller looks. Colors are sRGB hex. */
export const AVATAR = {
  female: false,
  /** Height in meters (the people are modeled about 1.75 m tall). */
  height: 1.76,
  skin: '#c9a184',
  hair: '#1c1512',
  /** 'short' (on the scalp), 'jaw', 'shoulders', 'long' (falling hair), 'ponytail' or 'bun'. */
  hairStyle: 'short' as 'short' | 'jaw' | 'shoulders' | 'long' | 'ponytail' | 'bun',
  /** 0 none, 1 stubble, 2 short beard, 3 moustache (seen from behind, it barely shows). */
  beard: 0,
  /** The top: a 'knit' hoodie, a 'down' jacket, a 'wool' coat or a 'leather' jacket. */
  top: { fabric: 'knit' as 'wool' | 'down' | 'leather' | 'knit', color: '#2d3846', hood: true },
  /** Trousers: 'trousers', 'jeans', 'skinny' jeans or 'leggings'. */
  legs: { kind: 'jeans' as 'trousers' | 'jeans' | 'skinny' | 'leggings', color: '#33425a' },
  shoes: { kind: 'sneakers' as 'leather' | 'sneakers' | 'boots' | 'suede', color: '#e2e0da' },
  scarf: { on: false, color: '#8a2a2e' },
  accent: '#9a7b58',
} as const;

/** Where the traveller sits on the bench (carriage space): the seat's surface under the hips. */
export const SEAT_SPOT = { x: -0.09, y: BENCH.seat - 0.005, z: -0.24 } as const;

const FABRIC = { wool: 0, down: 1, leather: 2, knit: 3 } as const;
const LEGS = { trousers: 0, jeans: 1, skinny: 2, leggings: 3 } as const;
const SHOES = { leather: 0, sneakers: 1, boots: 2, suede: 3 } as const;
const HAIR_LENGTH = { jaw: 0, shoulders: 1, long: 3 } as const;

const hex = (c: string) => new Color(c).getHex();

export class Avatar {
  readonly mesh: InstancedMesh;
  private readonly anim: InstancedBufferAttribute;
  private readonly seed: number;
  private readonly base = new Matrix4();
  private readonly m = new Matrix4();
  private readonly q = new Quaternion();
  private readonly s = new Vector3();
  private readonly p = new Vector3();

  constructor() {
    const a = AVATAR;
    let wear = 1 << WEAR.hair;
    const style: Partial<Record<StyleField, number>> = {
      female: a.female ? 1 : 0,
      beard: a.beard,
      hem: 0,
      fabric: FABRIC[a.top.fabric],
      legs: LEGS[a.legs.kind],
      shoes: SHOES[a.shoes.kind],
    };
    if (a.hairStyle === 'ponytail') wear |= 1 << WEAR.ponytail;
    else if (a.hairStyle === 'bun') wear |= 1 << WEAR.bun;
    else if (a.hairStyle !== 'short') {
      wear |= 1 << WEAR.curtain;
      style.hairLength = HAIR_LENGTH[a.hairStyle];
    }
    if (a.top.hood) wear |= 1 << WEAR.hoodDown;
    if (a.scarf.on) wear |= 1 << WEAR.scarf;
    if (a.shoes.kind === 'boots') wear |= 1 << WEAR.boots;

    const geometry = personGeometry('close');
    const colA = [hex(a.top.color), hex(a.legs.color), hex(a.hair), hex(a.scarf.on ? a.scarf.color : a.accent)];
    const colB = [hex(a.shoes.color), hex(a.skin), hex('#2f3843'), hex('#141416')];
    const body = [wear, packStyle(style), a.female ? 0.95 : 1.0, 0];
    geometry.setAttribute('iColA', new InstancedBufferAttribute(new Float32Array(colA), 4));
    geometry.setAttribute('iColB', new InstancedBufferAttribute(new Float32Array(colB), 4));
    geometry.setAttribute('iBody', new InstancedBufferAttribute(new Float32Array(body), 4));
    this.anim = new InstancedBufferAttribute(new Float32Array([0, POSE.sit, BENCH.seat, 0]), 4);
    geometry.setAttribute('iAnim', this.anim);
    // The shader's per-person seed (peopleShading.ts), so the head can be turned on purpose.
    const fract = (v: number) => v - Math.floor(v);
    this.seed = fract(colA[0] * 0.000731 + colB[1] * 0.000419 + body[0] * 0.00137);

    this.mesh = new InstancedMesh(geometry, peopleMaterial(), 1);
    this.mesh.name = 'intro-avatar';
    this.mesh.frustumCulled = false;
    // Facing the window (+X); the people are modeled facing -Z.
    const k = a.height / 1.75;
    this.base.compose(new Vector3(SEAT_SPOT.x, SEAT_SPOT.y, SEAT_SPOT.z), new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), -Math.PI / 2), new Vector3(k, k, k));
    this.update(0, 0);
  }

  /** Where the eyes are (carriage space). */
  eye(out: Vector3): Vector3 {
    const k = AVATAR.height / 1.75;
    return out.set(SEAT_SPOT.x + 0.02, SEAT_SPOT.y + 0.82 * k, SEAT_SPOT.z);
  }

  /**
   * Per frame: `time` in seconds; `look` turns the head (radians, + toward the front of the train),
   * breathing lifts the shoulders, and the body gives a little to the train's sway (`roll`, radians).
   */
  update(time: number, look: number, roll = 0): void {
    // The shader turns the head by 0.5 * sin(t * 0.23 + seed * 17): pick the clock that gives `look`.
    const g = Math.max(-0.95, Math.min(0.95, -look / 0.5));
    const t = (Math.asin(g) - this.seed * 17) / 0.23;
    this.anim.setW(0, t);
    this.anim.needsUpdate = true;
    const breath = Math.sin(time * ((Math.PI * 2) / 4.6));
    this.s.set(1, 1 + 0.005 * breath, 1 + 0.004 * breath);
    this.q.setFromAxisAngle(this.p.set(0, 0, 1), roll);
    this.m.compose(this.p.set(0, 0, 0), this.q, this.s);
    this.mesh.setMatrixAt(0, this.m.premultiply(this.base));
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    (this.mesh.material as { dispose(): void }).dispose();
  }
}
