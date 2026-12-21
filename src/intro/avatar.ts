import { Bone, Color, DoubleSide, FrontSide, Group, LessEqualDepth, MathUtils, Matrix4, Mesh, MeshBasicMaterial, MeshStandardMaterial, Quaternion, SkinnedMesh as SkinnedMeshCtor, SRGBColorSpace, Vector3, type BufferGeometry, type Camera, type Material, type Object3D, type SkinnedMesh, type Texture } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { patchMaterial } from '../render/patches';
import { QUALITY } from '../render/quality';
import { LAMP, ROOM, SCONCE, SEAT, WINDOW } from './layout';

/*
 * The traveller: the owner, sitting on the bench and looking out of the
 * window, seen from behind and a little to the side. A real human model made
 * with MakeHuman (MPFB in Blender, tools/avatar/): the owner's build, face and
 * thick wavy black hair, a white T-shirt under an open black zip hoodie, dark
 * jeans, white sneakers and a white earbud, posed seated in Blender. Here the head turns
 * toward what's coming, the chest breathes and the body gives to the train's
 * sway, all through the model's own bones. Phones load a lighter copy.
 */

/** The model (public/intro/), and how its pieces are dressed here. Colors are sRGB hex. */
export const AVATAR = {
  file: QUALITY.low ? 'intro/traveller-low.glb' : 'intro/traveller.glb',
  /** Multiplies MakeHuman's light skin toward the owner's light olive. */
  skinTint: '#e4c8ad',
  /** Near-black hair (also the brows and lashes). */
  hair: '#17120f',
  /** The white earbud in the left ear. */
  earbud: '#f2f2ee',
  /** How dark the stubble makes the skin where it's thickest (a multiplier), and how rough. */
  stubble: { color: '#4f4a47', amount: 0.72, roughness: 0.84 },
  /**
   * What the hair's strand highlights answer to (carriage space), and how strongly:
   * the sconce, the night at the window, the table lamp.
   */
  hairLights: [
    { at: new Vector3(SCONCE.x - 0.12, SCONCE.y + 0.05, SCONCE.z), color: '#ffb36b', k: 0.032 },
    { at: new Vector3(ROOM.halfX + 0.8, WINDOW.y + 0.3, WINDOW.z - 0.1), color: '#7d9ad6', k: 0.006 },
    { at: new Vector3(LAMP.x, LAMP.y + 0.08, LAMP.z), color: '#ffb064', k: 0.026 },
  ],
} as const;

/** Where the eyes are (carriage space) until the model has loaded. */
const EYE_GUESS = new Vector3(SEAT.x + 0.02, SEAT.y + 0.84, SEAT.z);

let loader: GLTFLoader | null = null;
/** Starts the model's download (the title card calls it early, so it loads with the city's code). */
export function preloadAvatar(): Promise<unknown> {
  loader ??= new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  preloading ??= loader.loadAsync(new URL(AVATAR.file, document.baseURI).href);
  return preloading;
}
let preloading: Promise<unknown> | null = null;

const UP = new Vector3(0, 1, 0);
const HEAD = new Vector3();

/** The model's per-vertex looks (the stubble on the skin, the strands' direction in the hair), under their own name. */
function looks(geometry: BufferGeometry): void {
  const c = geometry.getAttribute('color');
  if (!c) return;
  geometry.setAttribute('look', c);
  geometry.deleteAttribute('color');
}

/** A material whose roughness is set per vertex (the model's `look` red), for pieces joined into one. */
function roughPerVertex(m: MeshStandardMaterial): MeshStandardMaterial {
  patchMaterial(m, 'traveller-rough', (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 look;\nvarying float vRough;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvRough = look.r;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vRough;')
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = vRough;');
  });
  return m;
}

/** Skin: the owner's stubble (dark and matte along the jaw, the chin and over the lip), fine at close range. */
function skinMaterial(m: MeshStandardMaterial): MeshStandardMaterial {
  const s = AVATAR.stubble;
  const c = new Color(s.color);
  patchMaterial(m, 'traveller-skin', (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 look;\nvarying float vStubble;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvStubble = look.r;');
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
varying float vStubble;
float sHash( vec2 p ) { return fract( sin( dot( p, vec2( 127.1, 311.7 ) ) ) * 43758.5453 ); }`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
float stubble = vStubble;
{
	// The hairs as fine dark dots, which blur into an even shadow further off (no shimmer).
	vec2 cell = vMapUv * 1600.0;
	float fine = 1.0 - smoothstep( 0.4, 1.0, length( fwidth( cell ) ) );
	float dots = mix( 0.75, 0.45 + 0.6 * sHash( floor( cell ) ), fine );
	diffuseColor.rgb = mix( diffuseColor.rgb, diffuseColor.rgb * vec3( ${c.r.toFixed(4)}, ${c.g.toFixed(4)}, ${c.b.toFixed(4)} ), clamp( stubble * ${s.amount.toFixed(3)} * dots / 0.75, 0.0, 1.0 ) );
}`,
      )
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>\nroughnessFactor = mix( roughnessFactor, ${s.roughness.toFixed(3)}, stubble );`);
  });
  return m;
}

/**
 * Hair: strand highlights along the locks for each of the compartment's lights (Kajiya-Kay: a sharp
 * one and a broader warm one shifted down the strand), shaded as one mass (the normals point out from
 * the head, whichever side of a lock we see), darker near the roots. The plain highlights of the cards'
 * surfaces would read as plastic: mostly gone.
 */
function hairMaterial(m: MeshStandardMaterial, uniforms: Record<string, { value: unknown }>): MeshStandardMaterial {
  const n = AVATAR.hairLights.length;
  patchMaterial(m, 'traveller-hair', (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 look;\nvarying vec3 vHairT;\nvarying float vHairS;')
      .replace(
        '#include <skinnormal_vertex>',
        `#include <skinnormal_vertex>
{
	// The strand's direction (stored as 0.5 + 0.5 * the unit vector), posed with the head and into view space.
	vec3 hairT = look.xyz * 2.0 - 1.0;
	#ifdef USE_SKINNING
		hairT = ( skinMatrix * vec4( hairT, 0.0 ) ).xyz;
	#endif
	vHairT = mat3( modelViewMatrix ) * hairT;
	vHairS = look.w;
}`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
varying vec3 vHairT;
varying float vHairS;
uniform vec3 uHairLightPos[ ${n} ];
uniform vec3 uHairLightColor[ ${n} ];
uniform float uHairNear;
float hHash( float x ) { return fract( sin( x * 12.9898 ) * 43758.5453 ); }
float hStrand( vec3 T, vec3 H, float e ) { float th = dot( T, H ); return pow( sqrt( max( 1.0 - th * th, 0.0 ) ), e ); }`,
      )
      .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb *= mix( 0.5, 1.0, smoothstep( 0.0, 0.3, vHairS ) );')
      .replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\nnormal = normalize( vNormal );')
      .replace(
        '#include <lights_fragment_end>',
        `#include <lights_fragment_end>
{
	vec3 V = normalize( vViewPosition );
	vec3 N = normal;
	vec3 T = vHairT / max( length( vHairT ), 1e-5 );
	// Each strand's highlight a little up or down the lock from its neighbours'.
	float jitter = hHash( floor( vMapUv.x * 128.0 ) ) - 0.5;
	vec3 T1 = normalize( T + N * ( 0.1 + 0.24 * jitter ) + 1e-6 );
	vec3 T2 = normalize( T + N * ( - 0.12 + 0.24 * jitter ) + 1e-6 );
	vec3 sum = vec3( 0.0 );
	for ( int i = 0; i < ${n}; i ++ ) {
		vec3 L = normalize( uHairLightPos[ i ] + vViewPosition );
		vec3 H = normalize( L + V );
		float lit = smoothstep( - 0.15, 0.5, dot( N, L ) );
		sum += uHairLightColor[ i ] * lit * ( vec3( hStrand( T1, H, 110.0 ) ) + 0.3 * hStrand( T2, H, 22.0 ) * vec3( 0.7, 0.45, 0.3 ) );
	}
	float body = smoothstep( 0.0, 0.35, vHairS );
	reflectedLight.directSpecular = reflectedLight.directSpecular * 0.12 + sum * body * uHairNear;
	reflectedLight.indirectSpecular *= 0.35;
}`,
      );
  });
  return m;
}

/** A bone turned about a fixed axis (given in the model's space) from its rest pose. */
class Joint {
  private readonly rest: Quaternion;
  private readonly axis = new Vector3();
  private readonly q = new Quaternion();
  constructor(readonly bone: Bone, model: Object3D, modelAxis: Vector3) {
    this.rest = bone.quaternion.clone();
    // The parent's orientation in the model (rest pose), to bring the axis into the parent's space.
    const parent = new Quaternion();
    for (let o = bone.parent; o && o !== model; o = o.parent) parent.premultiply(o.quaternion);
    this.axis.copy(modelAxis).applyQuaternion(parent.invert()).normalize();
  }
  /** Sets the bone to its rest pose turned by `angle` (radians). */
  set(angle: number): void {
    this.bone.quaternion.copy(this.q.setFromAxisAngle(this.axis, angle)).multiply(this.rest);
  }
}

export class Avatar {
  /** Everything of the traveller (moves with the compartment). */
  readonly root = new Group();
  /** Resolves when the model is loaded and dressed (Begin waits for it). */
  readonly ready: Promise<void>;
  private readonly materials: Material[] = [];
  private readonly textures: Texture[] = [];
  private readonly eyeAt = EYE_GUESS.clone();
  private readonly hairUniforms = {
    uHairLightPos: { value: AVATAR.hairLights.map(() => new Vector3()) },
    uHairLightColor: { value: AVATAR.hairLights.map((l) => new Color(l.color).multiplyScalar(l.k)) },
    uHairNear: { value: 1 },
  };
  private joints: { neck: Joint; head: Joint; chest: Joint; chestTwist: Joint; spine: Joint; clavicleL: Joint; clavicleR: Joint } | null = null;

  constructor() {
    this.root.name = 'intro-traveller';
    // The model faces +Z: turn it to the window (+X), on the bench.
    this.root.position.set(SEAT.x, SEAT.y, SEAT.z);
    this.root.rotation.y = Math.PI / 2;
    this.ready = preloadAvatar().then((gltf) => this.dress(gltf as { scene: Group }));
  }

  private dress(gltf: { scene: Group }): void {
    const model = gltf.scene;
    const tint = new Color(AVATAR.skinTint);
    const hair = new Color(AVATAR.hair);
    const own = (m: Material) => {
      this.materials.push(m);
      return m;
    };
    const extra: [SkinnedMesh, SkinnedMesh][] = [];
    model.traverse((o) => {
      const mesh = o as SkinnedMesh;
      if (!mesh.isMesh) return;
      mesh.frustumCulled = false;
      const src = mesh.material as MeshStandardMaterial;
      if (src.map) this.textures.push(src.map);
      if (src.normalMap) this.textures.push(src.normalMap);
      const role = src.name;
      const base = { map: src.map, normalMap: src.normalMap } as const;
      if (base.map) base.map.colorSpace = SRGBColorSpace;
      let mat: MeshStandardMaterial;
      switch (role) {
        case 'skin':
          looks(mesh.geometry);
          mat = skinMaterial(new MeshStandardMaterial({ ...base, color: tint, roughness: 0.62, metalness: 0 }));
          break;
        case 'eyes':
          // (The eyeballs' clear corneas are cut out: blended, they hid the eyeballs behind them.)
          mat = new MeshStandardMaterial({ ...base, roughness: 0.16, metalness: 0, alphaTest: 0.5 });
          break;
        case 'brows':
        case 'lashes':
          mat = new MeshStandardMaterial({ ...base, color: hair, roughness: 0.7, transparent: true, depthWrite: false, side: DoubleSide, alphaTest: 0.02 });
          mesh.renderOrder = 1;
          break;
        case 'hair': {
          // Three passes: the clumps' solid middles first into depth only (a plain shader), then shaded
          // where they are the nearest (so each pixel is lit once, not once per layer of locks), then
          // their soft strand edges blended over. Phones draw the shaded middles alone, writing their own depth.
          looks(mesh.geometry);
          const strands = (cut: boolean) =>
            hairMaterial(
              new MeshStandardMaterial({
                map: base.map,
                color: hair,
                roughness: 0.5,
                metalness: 0,
                side: DoubleSide,
                alphaTest: cut ? 0.5 : 0.03,
                transparent: !cut,
                depthWrite: cut && QUALITY.low,
                depthFunc: LessEqualDepth,
              }),
              this.hairUniforms,
            );
          mat = strands(true);
          mesh.onBeforeRender = (_r, _s, camera) => this.lightHair(camera);
          const pass = (m: Material, name: string, order: number) => {
            m.name = name;
            const p = new SkinnedMeshCtor(mesh.geometry, own(m));
            p.name = name;
            p.bind(mesh.skeleton, mesh.bindMatrix);
            p.frustumCulled = false;
            p.renderOrder = order;
            extra.push([mesh, p]);
          };
          // (Pushed back a hair's breadth, so the shaded pass's own fragments always pass the depth test.)
          if (!QUALITY.low) {
            pass(new MeshBasicMaterial({ map: base.map, alphaTest: 0.5, side: DoubleSide, colorWrite: false, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 2 }), 'traveller-hair-depth', -1);
            pass(strands(false), 'traveller-hair-soft', 2);
          }
          break;
        }
        case 'hairbase':
          mat = new MeshStandardMaterial({ color: hair, roughness: 0.85 });
          break;
        case 'earbud':
          mat = new MeshStandardMaterial({ color: AVATAR.earbud, roughness: 0.32 });
          break;
        case 'hoodie':
          mat = new MeshStandardMaterial({ ...base, roughness: 0.92, side: DoubleSide });
          break;
        case 'suit':
          mat = new MeshStandardMaterial({ ...base, roughness: 0.9, side: FrontSide });
          break;
        case 'clothes':
          // (Phones: the clothes, eyes, the shell under the hair and the earbud in one, on one texture.)
          looks(mesh.geometry);
          mat = roughPerVertex(new MeshStandardMaterial({ ...base, side: DoubleSide, alphaTest: 0.5 }));
          break;
        default:
          mat = new MeshStandardMaterial({ ...base, roughness: 0.75 });
      }
      mat.name = `traveller-${role}`;
      mesh.material = own(mat);
      src.dispose();
      mesh.name = `traveller-${role}`;
    });
    for (const [mesh, edges] of extra) mesh.parent!.add(edges);
    this.root.add(model);
    // Where the eyes are, in carriage space (the root's parent): the model's note of the middle of the
    // eyeballs, in the head bone's space.
    this.root.updateMatrixWorld(true);
    const head = model.getObjectByName('head');
    const eye = model.userData.eyeInHead as [number, number, number] | undefined;
    if (head && eye) this.eyeAt.fromArray(eye).applyMatrix4(head.matrixWorld).applyMatrix4(new Matrix4().copy(this.root.matrixWorld).invert()).applyMatrix4(this.root.matrix);

    const bone = (name: string) => {
      const b = model.getObjectByName(name);
      if (!(b as Bone)?.isBone) throw new Error(`traveller: no bone ${name}`);
      return b as Bone;
    };
    // Model space: Y up, the figure facing +Z, its left at +X.
    const fwd = new Vector3(0, 0, 1);
    const side = new Vector3(1, 0, 0);
    const joint = (name: string, axis: Vector3) => new Joint(bone(name), model, axis);
    this.joints = {
      neck: joint('neck_01', UP),
      head: joint('head', UP),
      chest: joint('spine_03', side),
      chestTwist: joint('spine_02', UP),
      spine: joint('spine_01', fwd),
      clavicleL: joint('clavicle_l', fwd),
      clavicleR: joint('clavicle_r', fwd),
    };
  }

  /** The hair's lights in view space for this camera, and how near it is (up close, the highlights fade). */
  private lightHair(camera: Camera): void {
    const carriage = this.root.parent;
    if (!carriage) return;
    const u = this.hairUniforms;
    AVATAR.hairLights.forEach((l, i) => u.uHairLightPos.value[i].copy(l.at).applyMatrix4(carriage.matrixWorld).applyMatrix4(camera.matrixWorldInverse));
    const head = HEAD.copy(this.eyeAt).applyMatrix4(carriage.matrixWorld).applyMatrix4(camera.matrixWorldInverse);
    u.uHairNear.value = MathUtils.smoothstep(head.length(), 0.25, 0.7);
  }

  /** Every material the traveller draws with (for compiling before Begin). */
  get all(): readonly Material[] {
    return this.materials;
  }

  /** Where the eyes are (carriage space). */
  eye(out: Vector3): Vector3 {
    return out.copy(this.eyeAt);
  }

  /**
   * Per frame: `time` in seconds; `look` turns the head (radians, + toward the front of the train),
   * breathing lifts the chest and shoulders, and the body gives a little to the train's sway (`roll`, radians).
   */
  update(time: number, look: number, roll = 0): void {
    const j = this.joints;
    if (!j) return;
    const yaw = MathUtils.clamp(-look, -0.9, 0.9);
    j.neck.set(yaw * 0.4);
    j.head.set(yaw * 0.6);
    j.chestTwist.set(yaw * 0.08);
    const breath = Math.sin(time * ((Math.PI * 2) / 4.6));
    j.chest.set(-0.012 * breath);
    j.clavicleL.set(0.01 * breath);
    j.clavicleR.set(-0.01 * breath);
    j.spine.set(roll);
  }

  dispose(): void {
    this.root.traverse((o) => (o as Mesh).geometry?.dispose());
    for (const m of this.materials) m.dispose();
    for (const t of this.textures) t.dispose();
  }
}
