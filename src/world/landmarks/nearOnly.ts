import { LOD, Object3D, type InstancedMesh, type Mesh } from 'three';
import { QUALITY } from '../../render/quality';

/**
 * Small detail (balusters, lamps, rails, steel ribs, the funicular's cars)
 * drawn only near the camera: within `desktop` meters of the mesh's outline,
 * or `phone` on phones, which also leave its shadow out. The mesh's geometry
 * is in world space; the LOD sits at its middle.
 */
export function nearOnly(mesh: Mesh | InstancedMesh, desktop: number, phone: number): LOD {
  const instanced = (mesh as InstancedMesh).isInstancedMesh === true;
  if (instanced) (mesh as InstancedMesh).computeBoundingSphere();
  else mesh.geometry.computeBoundingSphere();
  const sphere = instanced ? (mesh as InstancedMesh).boundingSphere! : mesh.geometry.boundingSphere!;
  const lod = new LOD();
  lod.name = `${mesh.name}-near`;
  lod.position.copy(sphere.center);
  mesh.position.sub(sphere.center);
  lod.addLevel(mesh, 0);
  lod.addLevel(new Object3D(), sphere.radius + (QUALITY.low ? phone : desktop));
  if (QUALITY.low) mesh.castShadow = false;
  return lod;
}
