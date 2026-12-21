import { Mesh, MeshStandardMaterial, PlaneGeometry } from 'three';

const GROUND_SIZE = 40000; // meters; its edge stays deep in the haze even from the farthest camera position
// Split into 625 m tiles: depth interpolated across two 40 km triangles is too coarse to keep the
// sea 5 cm above the ground, and the near sea vanished into flat ground when looking out level.
const GROUND_SEGMENTS = 64;

/** Flat ground at sea level for the world beyond the terrain (deep in the haze). */
export function createGround(): Mesh {
  const geometry = new PlaneGeometry(GROUND_SIZE, GROUND_SIZE, GROUND_SEGMENTS, GROUND_SEGMENTS);
  geometry.rotateX(-Math.PI / 2);

  const material = new MeshStandardMaterial({
    color: 0xa29e94,
    roughness: 0.95,
    metalness: 0,
    // Push the ground back in depth so lines drawn on it don't z-fight at grazing angles.
    polygonOffset: true,
    polygonOffsetFactor: 1,
    polygonOffsetUnits: 4,
  });

  const ground = new Mesh(geometry, material);
  ground.name = 'ground';
  ground.receiveShadow = true;
  return ground;
}
