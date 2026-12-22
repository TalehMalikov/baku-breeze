import { BackSide, BufferAttribute, BufferGeometry, Color, DynamicDrawUsage, Group, InstancedBufferAttribute, InstancedMesh, Matrix4, MeshStandardMaterial, Vector3, type Material, type Mesh, type Object3D, type WebGLProgramParametersWithUniforms } from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { VehicleModel } from '../../player/models/kit';
import { addLampLight } from '../../render/lampLight';
import { addSkyReflection, patchMaterial } from '../../render/patches';
import { addDamage, damageDepthMaterial, kindOf, type DamageKind, type DamageOptions } from './damage';

/** Several wrecks of one shape drawn together: a mesh per material, instanced, each instance with its row of the damage texture. */
export class WreckLayer {
  readonly group = new Group();
  private readonly meshes: InstancedMesh[] = [];
  private readonly rows: InstancedBufferAttribute;
  private count = 0;

  constructor(
    parts: { geometry: BufferGeometry; material: Material; shadow: boolean; order?: number }[],
    options: DamageOptions,
    readonly capacity: number,
    painted: boolean,
    name: string,
  ) {
    this.rows = new InstancedBufferAttribute(new Float32Array(capacity), 1).setUsage(DynamicDrawUsage);
    const depth = damageDepthMaterial(options);
    for (const part of parts) {
      // Its own geometry object (for the extra attribute), sharing the vertex buffers.
      const g = new BufferGeometry();
      for (const [key, a] of Object.entries(part.geometry.attributes)) g.setAttribute(key, a);
      g.setIndex(part.geometry.index);
      g.setAttribute('iWreck', this.rows);
      g.boundingSphere = part.geometry.boundingSphere;
      const mesh = new InstancedMesh(g, part.material, capacity);
      mesh.instanceMatrix.setUsage(DynamicDrawUsage);
      if (painted) mesh.instanceColor = new InstancedBufferAttribute(new Float32Array(capacity * 3).fill(1), 3).setUsage(DynamicDrawUsage);
      mesh.frustumCulled = false;
      mesh.castShadow = part.shadow;
      mesh.receiveShadow = true;
      mesh.customDepthMaterial = depth;
      mesh.name = name;
      mesh.renderOrder = part.order ?? 0;
      // Shown but empty until the first frame, so the warm-up compiles it, shadows too.
      mesh.count = 0;
      this.meshes.push(mesh);
      this.group.add(mesh);
    }
    this.group.name = name;
  }

  begin(): void {
    this.count = 0;
  }

  add(matrix: Matrix4, row: number, color: Color | null): void {
    if (this.count >= this.capacity) return;
    const k = this.count++;
    this.rows.setX(k, row);
    for (const m of this.meshes) {
      m.setMatrixAt(k, matrix);
      if (color && m.instanceColor) m.instanceColor.setXYZ(k, color.r, color.g, color.b);
    }
  }

  finish(): void {
    const n = this.count;
    this.group.visible = n > 0;
    for (const m of this.meshes) {
      m.count = n;
      if (!n) continue;
      m.instanceMatrix.needsUpdate = true;
      if (m.instanceColor) m.instanceColor.needsUpdate = true;
    }
    if (n) this.rows.needsUpdate = true;
  }
}

/** The attribute as plain floats, transformed for positions and normals. */
function floats(g: BufferGeometry, name: string, size: number, m: Matrix4 | null, normal = false): BufferAttribute {
  const a = g.getAttribute(name);
  const out = new Float32Array(a.count * size);
  const v = new Vector3();
  for (let i = 0; i < a.count; i++) {
    if (size === 3) {
      v.set(a.getX(i), a.getY(i), a.getZ(i));
      if (m) {
        if (normal) v.transformDirection(m);
        else v.applyMatrix4(m);
      }
      v.toArray(out, i * 3);
    } else {
      out[i * 2] = a.getX(i);
      out[i * 2 + 1] = a.getY(i);
    }
  }
  return new BufferAttribute(out, size);
}

/** A material of the player's car for its wrecks: the same looks and patches, with a wreck's damage in place of the live car's. */
function wreckMaterial(source: Material, kind: DamageKind): Material {
  const patches = (source.userData.patches ?? []) as { key: string; apply: (s: WebGLProgramParametersWithUniforms) => void }[];
  const { snow } = source.userData;
  const m = source.clone();
  m.userData = snow === undefined ? {} : { snow };
  let damaged = false;
  for (const p of patches) {
    if (p.key.startsWith('damage-')) {
      addDamage(m, { mode: 'wreck', kind });
      damaged = true;
    } else patchMaterial(m, p.key, p.apply);
  }
  if (!damaged && (m as MeshStandardMaterial).isMeshStandardMaterial) addDamage(m, { mode: 'wreck', kind });
  // An engine that has stopped: what glowed keeps only a glimmer.
  const std = m as MeshStandardMaterial;
  if (std.emissive) std.emissiveIntensity *= 0.5;
  return m;
}

/**
 * The player's car as its wrecks are drawn: every visible mesh of the model, laid out at rest in the
 * car's own frame and joined by material, so each wreck is an instance and all of them cost one
 * draw per material.
 */
export function bakeWreck(model: VehicleModel, capacity: number, name = 'wreck-player'): WreckLayer {
  const root = model.root;
  root.updateWorldMatrix(true, true);
  const toCar = root.matrixWorld.clone().invert();
  const local = new Matrix4();
  const groups = new Map<Material, { kind: DamageKind; shadow: boolean; order: number; list: BufferGeometry[] }>();
  const rest = new MeshStandardMaterial({ color: '#ffffff', vertexColors: true, roughness: 0.6, metalness: 0.05 });
  const bare = new MeshStandardMaterial({ color: '#ffffff', vertexColors: true, roughness: 0.3, metalness: 1 });
  addSkyReflection(bare, 0.5);
  for (const m of [rest, bare]) {
    addLampLight(m, { perVertex: true, height: '0.8' });
    m.userData.snow = 0;
  }
  const visit = (o: Object3D): void => {
    if (!o.visible && o !== root) return;
    const mesh = o as Mesh;
    if (mesh.isMesh) {
      const g = mesh.geometry;
      local.multiplyMatrices(toCar, mesh.matrixWorld);
      const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      const total = g.index ? g.index.count : g.getAttribute('position').count;
      const parts = Array.isArray(mesh.material) && g.groups.length ? g.groups : [{ start: 0, count: total, materialIndex: 0 }];
      const position = floats(g, 'position', 3, local);
      if (!g.getAttribute('normal')) g.computeVertexNormals();
      const normal = floats(g, 'normal', 3, local, true);
      const flip = local.determinant() < 0;
      for (const p of parts) {
        const material = materials[p.materialIndex ?? 0];
        // (A shell drawn from inside is only there for the first-person view.)
        if (!material?.visible || material.side === BackSide || !p.count) continue;
        const part = new BufferGeometry();
        part.setAttribute('position', position);
        part.setAttribute('normal', normal);
        if (g.getAttribute('color')) part.setAttribute('color', floats(g, 'color', 3, null));
        if (g.getAttribute('uv')) part.setAttribute('uv', floats(g, 'uv', 2, null));
        const index = new Uint32Array(Math.min(p.count, total - p.start));
        for (let i = 0; i < index.length; i++) {
          // (A mirrored part's triangles turn over.)
          const at = p.start + (flip ? i - (i % 3) + (2 - (i % 3)) : i);
          index[i] = g.index ? g.index.getX(at) : at;
        }
        part.setIndex(new BufferAttribute(index, 1));
        // Only the vertices it uses, if it's a part of the mesh.
        const own = parts.length > 1 ? part.toNonIndexed() : part;
        if (!own.index) own.setIndex(Array.from({ length: own.getAttribute('position').count }, (_, i) => i));
        const std = material as MeshStandardMaterial;
        let key = material;
        const kind = kindOf(mesh, material);
        if (kind === 'other' && !std.map && !std.transparent && std.isMeshStandardMaterial) {
          // Trim, tires, the seats: one draw together, each in its color.
          key = std.metalness > 0.6 ? bare : rest;
          const n = own.getAttribute('position').count;
          const c = new Float32Array(n * 3);
          const tint = std.vertexColors ? own.getAttribute('color') : null;
          for (let i = 0; i < n; i++) {
            c[i * 3] = std.color.r * (tint?.getX(i) ?? 1);
            c[i * 3 + 1] = std.color.g * (tint?.getY(i) ?? 1);
            c[i * 3 + 2] = std.color.b * (tint?.getZ(i) ?? 1);
          }
          own.setAttribute('color', new BufferAttribute(c, 3));
          own.deleteAttribute('uv');
        }
        let entry = groups.get(key);
        if (!entry) groups.set(key, (entry = { kind, shadow: false, order: mesh.renderOrder, list: [] }));
        entry.shadow ||= mesh.castShadow;
        entry.list.push(own);
      }
    }
    for (const c of o.children) visit(c);
  };
  visit(root);
  const parts = [...groups].map(([material, { kind, shadow, order, list }]) => {
    const uv = list.every((g) => g.getAttribute('uv'));
    if (!uv) for (const g of list) g.deleteAttribute('uv');
    const geometry = mergeGeometries(list, false)!;
    geometry.computeBoundingSphere();
    return { geometry, material: wreckMaterial(material, kind), shadow, order };
  });
  return new WreckLayer(parts, { mode: 'wreck' }, capacity, false, name);
}
