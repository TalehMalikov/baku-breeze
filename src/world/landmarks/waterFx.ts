import { BufferAttribute, BufferGeometry, DoubleSide, Float32BufferAttribute, Mesh, MeshStandardMaterial, ShaderMaterial, type Color } from 'three';
import { cityLightUniforms, patchMaterial } from '../../render/patches';
import type { V2, V3 } from './meshBuilder';

/**
 * Moving water for the fountains: jets, veils falling off bowls and dishes, the
 * dome of jets over a fountain's top. Translucent sheets whose streaks run along
 * the flow; by day they are white water in the sun, after dark they glow in the
 * color of the lamps under them (each piece carries its own tint).
 */
export const waterUniforms = { waterTime: { value: 0 } };

export class FxBuilder {
  readonly pos: number[] = [];
  /** Meters across, meters along the flow, 0..1 along it, and how much it fades in and out. */
  readonly fx: number[] = [];
  readonly tint: number[] = [];
  color: [number, number, number, number] = [0.6, 0.8, 1, 1];

  /** The night color of what follows, and how opaque it is (1 = full jets, less for thin sheets). */
  setTint(c: Color, alpha = 1): void {
    this.color = [c.r, c.g, c.b, alpha];
  }

  private vertex(p: V3, u: number, v: number, t: number, fade: number): void {
    this.pos.push(p[0], p[1], p[2]);
    this.fx.push(u, v, t, fade);
    this.tint.push(this.color[0], this.color[1], this.color[2], this.color[3]);
  }

  /** A quad a-b-c-d with flow coordinates (u across, v along, t 0..1 along) at its corners. */
  quad(a: V3, b: V3, c: V3, d: V3, ua: V3, ub: V3, uc: V3, ud: V3, fade = 1): void {
    const tri = (p: V3[], q: V3[]) => {
      for (let i = 0; i < 3; i++) this.vertex(p[i], q[i][0], q[i][1], q[i][2], fade);
    };
    tri([a, b, c], [ua, ub, uc]);
    tri([a, c, d], [ua, uc, ud]);
  }

  /** A thin tube of `sides` faces along a polyline (the water flows from its first point). */
  tube(pts: V3[], r: number, sides = 3, fade = 1): void {
    const len: number[] = [0];
    for (let i = 1; i < pts.length; i++) len.push(len[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1], pts[i][2] - pts[i - 1][2]));
    const total = len[len.length - 1] || 1;
    // A frame along the line: tangent, and two normals from a fixed up (or side) vector.
    const ring = (i: number): V3[] => {
      const a = pts[Math.max(i - 1, 0)];
      const b = pts[Math.min(i + 1, pts.length - 1)];
      let t: V3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
      const tl = Math.hypot(t[0], t[1], t[2]) || 1;
      t = [t[0] / tl, t[1] / tl, t[2] / tl];
      let ref: V3 = Math.abs(t[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0];
      let n1: V3 = [t[1] * ref[2] - t[2] * ref[1], t[2] * ref[0] - t[0] * ref[2], t[0] * ref[1] - t[1] * ref[0]];
      const nl = Math.hypot(n1[0], n1[1], n1[2]) || 1;
      n1 = [n1[0] / nl, n1[1] / nl, n1[2] / nl];
      ref = n1;
      const n2: V3 = [t[1] * ref[2] - t[2] * ref[1], t[2] * ref[0] - t[0] * ref[2], t[0] * ref[1] - t[1] * ref[0]];
      const out: V3[] = [];
      for (let s = 0; s < sides; s++) {
        const ang = (s / sides) * Math.PI * 2;
        const c = Math.cos(ang) * r;
        const d = Math.sin(ang) * r;
        out.push([pts[i][0] + n1[0] * c + n2[0] * d, pts[i][1] + n1[1] * c + n2[1] * d, pts[i][2] + n1[2] * c + n2[2] * d]);
      }
      return out;
    };
    let prev = ring(0);
    for (let i = 1; i < pts.length; i++) {
      const cur = ring(i);
      for (let s = 0; s < sides; s++) {
        const s1 = (s + 1) % sides;
        const u0 = (s / sides) * Math.PI * 2 * r;
        const u1 = ((s + 1) / sides) * Math.PI * 2 * r;
        this.quad(prev[s], prev[s1], cur[s1], cur[s], [u0, len[i - 1], len[i - 1] / total], [u1, len[i - 1], len[i - 1] / total], [u1, len[i], len[i] / total], [u0, len[i], len[i] / total], fade);
      }
      prev = cur;
    }
  }

  /** A sheet revolved round a vertical axis (a veil falling off a rim): the profile runs with the flow. */
  veil(cx: number, cz: number, profile: V2[], segments: number, fade = 1, a0 = 0, a1 = Math.PI * 2): void {
    const len: number[] = [0];
    for (let i = 1; i < profile.length; i++) len.push(len[i - 1] + Math.hypot(profile[i][0] - profile[i - 1][0], profile[i][1] - profile[i - 1][1]));
    const total = len[len.length - 1] || 1;
    for (let s = 0; s < segments; s++) {
      const t0 = a0 + ((a1 - a0) * s) / segments;
      const t1 = a0 + ((a1 - a0) * (s + 1)) / segments;
      for (let i = 0; i + 1 < profile.length; i++) {
        const P = (k: number, t: number): V3 => [cx + profile[k][0] * Math.cos(t), profile[k][1], cz + profile[k][0] * Math.sin(t)];
        const U = (k: number, t: number): V3 => [profile[k][0] * t, len[k], len[k] / total];
        this.quad(P(i, t0), P(i, t1), P(i + 1, t1), P(i + 1, t0), U(i, t0), U(i, t1), U(i + 1, t1), U(i + 1, t0), fade);
      }
    }
  }

  /** A jet's arc: a parabola from `from` to `to` bulging `peak` meters over the straight line, as a tube. */
  arc(from: V3, to: V3, peak: number, r: number, steps = 10, sides = 3, fade = 1): void {
    const pts: V3[] = [];
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      pts.push([from[0] + (to[0] - from[0]) * t, from[1] + (to[1] - from[1]) * t + 4 * peak * t * (1 - t), from[2] + (to[2] - from[2]) * t]);
    }
    this.tube(pts, r, sides, fade);
  }

  build(): BufferGeometry {
    const g = new BufferGeometry();
    g.setAttribute('position', new Float32BufferAttribute(this.pos, 3));
    g.setAttribute('fx', new Float32BufferAttribute(this.fx, 4));
    // Night tint and opacity in bytes.
    g.setAttribute('tint', new BufferAttribute(Uint8Array.from(this.tint, (v) => Math.round(Math.min(Math.max(v, 0), 1) * 255)), 4, true));
    g.computeBoundingSphere();
    return g;
  }
}

/** The moving water's material (one for every fountain). */
export function waterFxMaterial(): ShaderMaterial {
  return new ShaderMaterial({
    uniforms: { time: waterUniforms.waterTime, cityLights: cityLightUniforms.cityLights },
    vertexShader: /* glsl */ `
attribute vec4 fx;
attribute vec4 tint;
varying vec4 vFx;
varying vec4 vTint;
void main() {
	vFx = fx;
	vTint = tint;
	gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );
}`,
    fragmentShader: /* glsl */ `
uniform float time;
uniform float cityLights;
varying vec4 vFx;
varying vec4 vTint;
void main() {
	float u = vFx.x;
	float v = vFx.y;
	float t = clamp( vFx.z, 0.0, 1.0 );
	// Streaks running along the flow, broken up across it.
	float s1 = sin( u * 37.0 + sin( u * 9.0 ) * 2.0 );
	float s2 = sin( v * 7.0 - time * 9.0 + u * 23.0 );
	float s3 = sin( v * 2.3 - time * 4.0 + u * 5.0 );
	float streak = 0.5 + 0.3 * s1 * s2 + 0.2 * s3;
	float ends = smoothstep( 0.0, 0.06, t ) * ( 1.0 - smoothstep( 0.82, 1.0, t ) * vFx.w );
	float alpha = clamp( streak, 0.0, 1.0 ) * ends * 0.62 * vTint.a;
	float night = clamp( cityLights / 0.7, 0.0, 1.0 );
	vec3 day = vec3( 0.86, 0.91, 0.96 ) * ( 0.85 + 0.25 * streak );
	vec3 lit = vTint.rgb * ( 1.1 + 0.6 * streak );
	gl_FragColor = vec4( mix( day, lit, night ), alpha );
	#include <tonemapping_fragment>
	#include <colorspace_fragment>
}`,
    transparent: true,
    depthWrite: false,
    side: DoubleSide,
  });
}

/** Still water in the basins: dark and glassy, lit from below at night. */
export function poolMaterial(): MeshStandardMaterial {
  const material = new MeshStandardMaterial({ color: '#1b3a44', roughness: 0.05, metalness: 0.25 });
  patchMaterial(material, 'fountain-pool', (shader) => {
    shader.uniforms.cityLights = cityLightUniforms.cityLights;
    shader.uniforms.time = waterUniforms.waterTime;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vPoolW;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvPoolW = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float cityLights;\nuniform float time;\nvarying vec3 vPoolW;')
      .replace(
        '#include <normal_fragment_maps>',
        /* glsl */ `#include <normal_fragment_maps>
{
	// Ripples spreading from the jets: a few crossing wave trains.
	vec2 pw = vPoolW.xz;
	vec2 g = vec2( 0.0 );
	g += vec2( 0.8, 0.6 ) * cos( dot( pw, vec2( 0.8, 0.6 ) ) * 6.0 - time * 3.1 );
	g += vec2( -0.5, 0.86 ) * cos( dot( pw, vec2( -0.5, 0.86 ) ) * 8.5 - time * 3.7 );
	g += vec2( 0.95, -0.3 ) * cos( dot( pw, vec2( 0.95, -0.3 ) ) * 11.0 - time * 4.3 );
	vec3 wn = normalize( vec3( - g.x * 0.05, 1.0, - g.y * 0.05 ) );
	normal = normalize( ( viewMatrix * vec4( wn, 0.0 ) ).xyz );
}`,
      )
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += vec3( 0.25, 0.5, 0.7 ) * 0.22 * cityLights;');
  });
  return material;
}

export function waterFxMesh(builder: FxBuilder, name: string): Mesh {
  const mesh = new Mesh(builder.build(), waterFxMaterial());
  mesh.name = name;
  mesh.renderOrder = 4;
  return mesh;
}
