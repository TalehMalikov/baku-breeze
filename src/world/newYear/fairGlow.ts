import { AdditiveBlending, BufferGeometry, Float32BufferAttribute, MeshBasicMaterial } from 'three';
import { cityLightUniforms, patchMaterial } from '../../render/patches';
import type { FairLayout } from './fairLayout';

/**
 * The warm light the fair's thousands of bulbs throw on the paving after dark:
 * a pool down each walk under its canopy and round the tree, strongest along
 * the middle and fading out under the stalls' counters. One additive layer
 * laid on the ground, drawn only at night (cityLights), so the walks glow as
 * in the photos instead of lying dark between lit houses.
 */

/** The glow's layer over the walks (u: -1..1 across, v: strength) and round the tree. */
export function glowGeometry(layout: FairLayout, ground: (x: number, z: number) => number): BufferGeometry | null {
  const pos: number[] = [];
  const att: number[] = [];
  const idx: number[] = [];
  const HALF = 3.6;
  for (const walk of layout.walks) {
    const p = walk.pts;
    // Points every meter along the center line, with the direction across.
    const line: [number, number, number, number][] = [];
    for (let i = 0; i + 3 < p.length; i += 2) {
      const len = Math.hypot(p[i + 2] - p[i], p[i + 3] - p[i + 1]);
      const dx = (p[i + 2] - p[i]) / len;
      const dz = (p[i + 3] - p[i + 1]) / len;
      const n = Math.max(1, Math.round(len));
      for (let k = i === 0 ? 0 : 1; k <= n; k++) line.push([p[i] + dx * (len * k) / n, p[i + 1] + dz * (len * k) / n, -dz, dx]);
    }
    const base = pos.length / 3;
    line.forEach(([x, z, nx, nz], k) => {
      const fade = Math.min(1, k / 3, (line.length - 1 - k) / 3);
      for (const u of [-1, -0.5, 0, 0.5, 1]) {
        const px = x + nx * u * HALF;
        const pz = z + nz * u * HALF;
        pos.push(px, ground(px, pz) + 0.035, pz);
        att.push(u, fade);
      }
    });
    for (let k = 0; k + 1 < line.length; k++) {
      for (let j = 0; j < 4; j++) {
        const a = base + k * 5 + j;
        idx.push(a, a + 5, a + 1, a + 1, a + 5, a + 6);
      }
    }
  }
  // Round the tree: a disc, brightest at its foot.
  const t = layout.tree;
  const R = 16;
  const rings = 10;
  const segs = 48;
  const base = pos.length / 3;
  for (let i = 0; i <= rings; i++) {
    const r = (R * i) / rings;
    for (let k = 0; k < segs; k++) {
      const a = (k / segs) * Math.PI * 2;
      const x = t.x + Math.cos(a) * r;
      const z = t.z + Math.sin(a) * r;
      pos.push(x, ground(x, z) + 0.035, z);
      att.push(r / R, -1);
    }
  }
  for (let i = 0; i < rings; i++) {
    for (let k = 0; k < segs; k++) {
      const a = base + i * segs + k;
      const b = base + i * segs + ((k + 1) % segs);
      idx.push(a, a + segs, b, b, a + segs, b + segs);
    }
  }
  if (!pos.length) return null;
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(pos, 3));
  g.setAttribute('glow', new Float32BufferAttribute(att, 2));
  g.setIndex(idx);
  g.computeBoundingSphere();
  return g;
}

export function glowMaterial(): MeshBasicMaterial {
  const m = new MeshBasicMaterial({ color: 0xffffff, transparent: true, depthWrite: false, blending: AdditiveBlending, fog: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 });
  patchMaterial(m, 'ny-fair-glow', (shader) => {
    shader.uniforms.cityLights = cityLightUniforms.cityLights;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec2 glow;\nvarying vec2 vGlow;\nvarying vec2 vGlowAt;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvGlow = glow;\nvGlowAt = position.xz;');
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', '#include <common>\nuniform float cityLights;\nvarying vec2 vGlow;\nvarying vec2 vGlowAt;').replace(
      '#include <opaque_fragment>',
      /* glsl */ `{
	float night = clamp( cityLights / 0.7, 0.0, 1.0 );
	float k;
	if ( vGlow.y < 0.0 ) {
		// Round the tree.
		float r = vGlow.x;
		k = 0.7 * exp( - r * r * 5.0 ) + 0.3 * ( 1.0 - smoothstep( 0.4, 1.0, r ) );
	} else {
		float u = abs( vGlow.x );
		k = ( 1.0 - smoothstep( 0.35, 1.0, u ) ) * clamp( vGlow.y, 0.0, 1.0 );
	}
	// Brighter under each cross cord's bulbs, a little patchy.
	float mottle = 0.85 + 0.15 * sin( vGlowAt.x * 1.7 + vGlowAt.y * 0.9 ) * sin( vGlowAt.y * 1.3 - vGlowAt.x * 0.6 );
	outgoingLight = vec3( 1.0, 0.68, 0.38 ) * ( 0.055 * k * mottle * night );
}
#include <opaque_fragment>`,
    );
  });
  return m;
}
