import { LOD, Object3D, type Mesh } from 'three';
import { QUALITY } from '../../render/quality';

/**
 * Like landmarks' nearOnly, for a mesh whose geometry is local to its
 * position (the trees, whose shading reads heights from their foot): drawn
 * within `desktop` meters of its outline, or `phone` on phones, which also
 * leave its shadow out.
 */
export function nearAround(mesh: Mesh, desktop: number, phone: number): LOD {
  mesh.geometry.computeBoundingSphere();
  const sphere = mesh.geometry.boundingSphere!;
  const lod = new LOD();
  lod.name = `${mesh.name}-near`;
  lod.position.copy(mesh.position).add(sphere.center);
  mesh.position.copy(sphere.center).negate();
  lod.addLevel(mesh, 0);
  lod.addLevel(new Object3D(), sphere.radius + (QUALITY.low ? phone : desktop));
  if (QUALITY.low) mesh.castShadow = false;
  return lod;
}
