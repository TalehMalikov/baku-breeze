import {
  AdditiveBlending,
  BufferGeometry,
  Color,
  Float32BufferAttribute,
  Group,
  Matrix4,
  Mesh,
  Points,
  ShaderMaterial,
  SphereGeometry,
  Vector3,
} from 'three';

const STAR_COUNT = 2600;
const STAR_RADIUS = 4000; // meters; inside the sky box and the camera's far plane
const MOON_DISTANCE = 3800;
const MOON_RADIUS = 24; // a little larger than the real 0.52 degrees, so it reads on screen
const DEG = Math.PI / 180;

/** Fades anything below the horizon (stars must not shine through the sea). */
const HORIZON_FADE = /* glsl */ `smoothstep( -0.01, 0.06, vDir.y )`;

/**
 * Random stars (not a real catalog) fixed to the celestial sphere, turning
 * with the sky, and the moon with its real phase.
 */
export class NightSky {
  readonly group = new Group();
  private readonly stars: Points<BufferGeometry, ShaderMaterial>;
  private readonly moon: Mesh<SphereGeometry, ShaderMaterial>;
  private readonly celestial = new Matrix4();
  private readonly moonDir = new Vector3();

  constructor() {
    // Stars: uniform over the sphere, brightness from a steep power law (few bright, many faint).
    let seed = 12345;
    const rand = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
    const positions: number[] = [];
    const colors: number[] = [];
    const tint = new Color();
    for (let i = 0; i < STAR_COUNT; i++) {
      const z = rand() * 2 - 1;
      const a = rand() * Math.PI * 2;
      const r = Math.sqrt(1 - z * z);
      positions.push(Math.cos(a) * r * STAR_RADIUS, Math.sin(a) * r * STAR_RADIUS, z * STAR_RADIUS);
      const brightness = 0.04 + 0.9 * rand() ** 6;
      tint.setHSL(rand() < 0.5 ? 0.6 : 0.1, rand() * 0.4, 0.5).multiplyScalar(brightness * 2);
      colors.push(tint.r, tint.g, tint.b);
    }
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
    geometry.setAttribute('color', new Float32BufferAttribute(colors, 3));
    this.stars = new Points(
      geometry,
      new ShaderMaterial({
        uniforms: { opacity: { value: 0 }, pixelSize: { value: 2 } },
        vertexShader: /* glsl */ `
          uniform float pixelSize;
          attribute vec3 color;
          varying vec3 vColor;
          varying vec3 vDir;
          void main() {
            vColor = color;
            vDir = normalize( mat3( modelMatrix ) * position );
            gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );
            gl_PointSize = pixelSize;
          }`,
        fragmentShader: /* glsl */ `
          uniform float opacity;
          varying vec3 vColor;
          varying vec3 vDir;
          void main() {
            vec2 p = gl_PointCoord * 2.0 - 1.0;
            float disc = max( 1.0 - dot( p, p ), 0.0 );
            gl_FragColor = vec4( vColor * disc * opacity * ${HORIZON_FADE}, 1.0 );
          }`,
        blending: AdditiveBlending,
        transparent: true,
        depthWrite: false,
      }),
    );
    this.stars.frustumCulled = false;
    this.stars.matrixAutoUpdate = false;
    this.stars.renderOrder = -1;

    // The moon: a sphere lit from the sun's direction shows the right phase from any viewpoint.
    this.moon = new Mesh(
      new SphereGeometry(MOON_RADIUS, 32, 16),
      new ShaderMaterial({
        uniforms: { sunDir: { value: new Vector3(0, 1, 0) }, brightness: { value: 1.5 } },
        vertexShader: /* glsl */ `
          varying vec3 vNormal;
          varying vec3 vDir;
          void main() {
            vNormal = normalize( mat3( modelMatrix ) * normal );
            vec4 world = modelMatrix * vec4( position, 1.0 );
            vDir = normalize( world.xyz - cameraPosition );
            gl_Position = projectionMatrix * viewMatrix * world;
          }`,
        fragmentShader: /* glsl */ `
          uniform vec3 sunDir;
          uniform float brightness;
          varying vec3 vNormal;
          varying vec3 vDir;
          void main() {
            float lit = smoothstep( -0.05, 0.15, dot( normalize( vNormal ), sunDir ) );
            vec3 c = vec3( 1.0, 0.97, 0.92 ) * brightness * ( lit + 0.01 ); // faint earthshine on the dark side
            gl_FragColor = vec4( c * ${HORIZON_FADE}, 1.0 );
          }`,
        blending: AdditiveBlending,
        transparent: true,
        depthWrite: false,
      }),
    );
    this.moon.frustumCulled = false;
    this.moon.renderOrder = -1;
    this.group.add(this.stars, this.moon);
  }

  /**
   * Turns the star sphere for the local sidereal time (degrees) at a latitude,
   * and places the moon. Directions are unit vectors toward each body.
   */
  update(siderealDeg: number, latitudeDeg: number, sunDir: Vector3, moonDir: Vector3, starOpacity: number): void {
    // Celestial axes in world space: the pole sits latitude degrees above due north.
    const phi = latitudeDeg * DEG;
    const lst = siderealDeg * DEG;
    const pole = new Vector3(0, Math.sin(phi), -Math.cos(phi));
    const south = new Vector3(0, Math.cos(phi), Math.sin(phi)); // equator on the meridian
    const west = new Vector3(-1, 0, 0);
    const a = south.clone().multiplyScalar(Math.cos(lst)).addScaledVector(west, Math.sin(lst));
    const b = south.clone().multiplyScalar(Math.sin(lst)).addScaledVector(west, -Math.cos(lst));
    this.celestial.makeBasis(a, b, pole);
    this.stars.material.uniforms.opacity.value = starOpacity;
    this.stars.visible = starOpacity > 0.001;
    this.moon.material.uniforms.sunDir.value.copy(sunDir);
    this.moonDir.copy(moonDir);
  }

  /** Winter's overcast hides the moon (the stars fade with it in lighting.ts). */
  setOvercast(amount: number): void {
    this.moon.visible = amount < 0.5;
  }

  /** Keeps the sky objects centered on the camera. */
  follow(camera: Vector3): void {
    this.stars.matrix.copy(this.celestial).setPosition(camera);
    this.stars.matrixWorldNeedsUpdate = true;
    this.moon.position.copy(camera).addScaledVector(this.moonDir, MOON_DISTANCE);
  }

  /** Star size in pixels, so stars stay crisp on high-density screens. */
  setPixelRatio(ratio: number): void {
    this.stars.material.uniforms.pixelSize.value = 2 * ratio;
  }
}
