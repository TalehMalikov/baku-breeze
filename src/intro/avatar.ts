import { Color, Group, InstancedBufferAttribute, InstancedMesh, Matrix4, Quaternion, Vector3, type BufferGeometry, type Material } from 'three';
import { LIMB, packStyle, personGeometry, POSE, REGION, WEAR, type StyleField } from '../world/peopleBody';
import { peopleMaterial } from '../world/peopleShading';
import { QUALITY } from '../render/quality';
import { faceGeometry, faceMaterial, type FaceLight } from './face';
import { hairGeometry, hairMaterial, type HairLight, type HairLook } from './hair';
import { BENCH, LAMP, ROOM, SCONCE, SEAT, WINDOW } from './layout';
import { outfitGeometry, outfitMaterial } from './outfit';

/*
 * The traveller: the owner, sitting on the bench and looking out of the
 * window, seen from behind and a little to the side. The body is the city's
 * own people (the same body and fabrics as everyone in Baku), so it looks at
 * home in the city it is going to; on it, built for the owner alone: their
 * own head, face and neck (face.ts), a full head of thick, wavy black hair
 * (hair.ts), the white T-shirt
 * under an open black zip hoodie, the hood lying on the back, and a white
 * earbud in the ear we see (outfit.ts). Restyle it with AVATAR below.
 */

/** How the traveller looks. Colors are sRGB hex. */
export const AVATAR = {
  female: false,
  /** Height in meters (the people are modeled about 1.75 m tall). */
  height: 1.78,
  /** Build: the body's width (1 average; the owner is slim). */
  girth: 0.93,
  /** Light olive. */
  skin: '#c49e7e',
  /** 0 none, 1 stubble, 2 short beard, 3 moustache. */
  beard: 1,
  /** How dark the stubble on the traveller's own face is (0 none .. 1 a full shadow). */
  stubble: 0.78,
  /** Near-black hair (also the brows and the stubble). */
  hair: {
    color: '#14100e',
    locks: 380,
    sides: 6,
    step: 0.009,
    volume: { top: 0.036, side: 0.028 },
    ends: { fringe: 1.688, ear: 1.648, jaw: 1.59, nape: 1.565 },
    part: -0.012,
    wave: 0.0045,
    waveLength: 0.05,
    curl: 0.011,
    seed: 20261220,
  } satisfies HairLook,
  /** How strongly the skin's warm rim answers each light (the profile against the dark compartment). */
  skinRim: { sconce: 0.5, window: 0.12, lamp: 0.8 },
  /** How strongly the hair's strand highlights and outline rims answer each light. */
  hairLight: { sconce: { spec: 0.04, rim: 0.38 }, window: { spec: 0.012, rim: 0.1 }, lamp: { spec: 0.03, rim: 0.7 } },
  /** The top: a black knit zip hoodie, open, with the hood down on the back. */
  top: { fabric: 'knit' as 'wool' | 'down' | 'leather' | 'knit', color: '#19191c', hood: true },
  /** Under it, a white crew-neck T-shirt; the hoodie's zip; the earbud. */
  outfit: { tee: '#ecebe6', zip: '#c8cace', earbud: '#f4f4f1' },
  /** Trousers: 'trousers', 'jeans', 'skinny' jeans or 'leggings'. */
  legs: { kind: 'jeans' as 'trousers' | 'jeans' | 'skinny' | 'leggings', color: '#24262c' },
  shoes: { kind: 'sneakers' as 'leather' | 'sneakers' | 'boots' | 'suede', color: '#e2e0da' },
} as const;

const FABRIC = { wool: 0, down: 1, leather: 2, knit: 3 } as const;
const LEGS = { trousers: 0, jeans: 1, skinny: 2, leggings: 3 } as const;
const SHOES = { leather: 0, sneakers: 1, boots: 2, suede: 3 } as const;

const hex = (c: string) => new Color(c).getHex();

/** The people's body without its head, ears, nose and neck: the traveller has their own (face.ts). */
function bodyWithoutHead(): BufferGeometry {
  const g = personGeometry('close');
  const part = g.getAttribute('aPart');
  const own = (v: number) => Math.round(part.getX(v)) === REGION.skin && (Math.round(part.getY(v)) === LIMB.head || Math.round(part.getY(v)) === LIMB.neck);
  const src = g.index!.array;
  const keep: number[] = [];
  for (let t = 0; t < src.length; t += 3) if (!own(src[t]) && !own(src[t + 1]) && !own(src[t + 2])) keep.push(src[t], src[t + 1], src[t + 2]);
  g.setIndex(keep);
  return g;
}

export class Avatar {
  /** Everything of the traveller (moves with the compartment). */
  readonly root = new Group();
  private readonly meshes: InstancedMesh[] = [];
  private readonly anim: InstancedBufferAttribute;
  private readonly seed: number;
  private readonly base = new Matrix4();
  private readonly m = new Matrix4();
  private readonly q = new Quaternion();
  private readonly s = new Vector3();
  private readonly p = new Vector3();

  constructor() {
    const a = AVATAR;
    // Short hair painted on the scalp too: under the locks, any gap between them reads as hair.
    let wear = 1 << WEAR.hair;
    if (a.top.hood) wear |= 1 << WEAR.hoodDown;
    if (a.shoes.kind === 'boots') wear |= 1 << WEAR.boots;
    const style: Partial<Record<StyleField, number>> = {
      female: a.female ? 1 : 0,
      beard: a.beard,
      hem: 0,
      fabric: FABRIC[a.top.fabric],
      legs: LEGS[a.legs.kind],
      shoes: SHOES[a.shoes.kind],
    };
    // Per person (peopleShading.ts): top, bottom, hair, accent; shoes, skin, bag, legwear; wear, style, girth, child.
    const colA = [hex(a.top.color), hex(a.legs.color), hex(a.hair.color), hex(a.top.color)];
    const colB = [hex(a.shoes.color), hex(a.skin), hex('#2f3843'), hex('#141416')];
    const body = [wear, packStyle(style), a.girth, 0];
    const shared = {
      iColA: new InstancedBufferAttribute(new Float32Array(colA), 4),
      iColB: new InstancedBufferAttribute(new Float32Array(colB), 4),
      iBody: new InstancedBufferAttribute(new Float32Array(body), 4),
      iAnim: (this.anim = new InstancedBufferAttribute(new Float32Array([0, POSE.sit, BENCH.seat, 0]), 4)),
    };
    // The shader's per-person seed (peopleShading.ts), so the head can be turned on purpose.
    const fract = (v: number) => v - Math.floor(v);
    this.seed = fract(colA[0] * 0.000731 + colB[1] * 0.000419 + body[0] * 0.00137);

    // A little lighter on phones (the hair and the head together no heavier than the people's head and the hair were).
    const look: typeof a.hair = QUALITY.low ? { ...a.hair, locks: Math.round(a.hair.locks * 0.6), sides: 5, step: 0.011 } : a.hair;
    // What the hair's highlights and rims answer to: the sconce, the night at the window, the table lamp.
    const lights: HairLight[] = [
      { at: new Vector3(SCONCE.x - 0.12, SCONCE.y + 0.05, SCONCE.z), color: new Color('#ffb36b'), ...a.hairLight.sconce },
      { at: new Vector3(ROOM.halfX + 0.8, WINDOW.y + 0.3, WINDOW.z - 0.1), color: new Color('#7d9ad6'), ...a.hairLight.window },
      { at: new Vector3(LAMP.x, LAMP.y + 0.08, LAMP.z), color: new Color('#ffb064'), ...a.hairLight.lamp },
    ];
    const add = (name: string, geometry: BufferGeometry, material: (mesh: InstancedMesh) => Material) => {
      for (const [k, attr] of Object.entries(shared)) geometry.setAttribute(k, attr);
      const mesh = new InstancedMesh(geometry, undefined, 1);
      mesh.material = material(mesh);
      mesh.name = name;
      mesh.frustumCulled = false;
      // One pose for all: the body's.
      if (this.meshes.length) mesh.instanceMatrix = this.meshes[0].instanceMatrix;
      this.meshes.push(mesh);
      this.root.add(mesh);
    };
    add('intro-avatar', bodyWithoutHead(), () => peopleMaterial());
    add('intro-avatar-outfit', outfitGeometry(a.outfit), () => outfitMaterial());
    const skinLights: FaceLight[] = [
      { at: lights[0].at, color: lights[0].color, rim: a.skinRim.sconce },
      { at: lights[1].at, color: lights[1].color, rim: a.skinRim.window },
      { at: lights[2].at, color: lights[2].color, rim: a.skinRim.lamp },
    ];
    add('intro-avatar-face', faceGeometry(QUALITY.low), (mesh) => faceMaterial({ skin: a.skin, hair: a.hair.color, stubble: a.stubble }, skinLights, mesh));
    // The head's middle (seated: the pose is the shader's), for the hair to know when the camera comes close.
    const head = this.eye(new Vector3()).add(new Vector3(-0.06, 0.02, 0));
    add('intro-avatar-hair', hairGeometry(look), (mesh) => hairMaterial(look, lights, mesh, head));
    this.root.name = 'intro-traveller';

    // Facing the window (+X); the people are modeled facing -Z.
    const k = a.height / 1.75;
    this.base.compose(new Vector3(SEAT.x, SEAT.y, SEAT.z), new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), -Math.PI / 2), new Vector3(k, k, k));
    this.update(0, 0);
  }

  /** Where the eyes are (carriage space). */
  eye(out: Vector3): Vector3 {
    const k = AVATAR.height / 1.75;
    return out.set(SEAT.x + 0.02, SEAT.y + 0.82 * k, SEAT.z);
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
    const body = this.meshes[0];
    body.setMatrixAt(0, this.m.premultiply(this.base));
    body.instanceMatrix.needsUpdate = true;
  }

  dispose(): void {
    for (const mesh of this.meshes) {
      mesh.geometry.dispose();
      (mesh.material as Material).dispose();
    }
  }
}
