/**
 * The flag of Azerbaijan as its dyed satin polyester photographs over Baku (the owner's
 * close-ups and the flags in Victory Park): a vivid azure, a deep red and an emerald green, each
 * a shade bluer than the printed swatches (#00B5E2, #EF3340, #509E2F). Linear albedo, chosen so
 * that sunlit cloth comes out on screen as the photos show it, about (70, 165, 220),
 * (205, 25, 40) and (30, 145, 90): bright colors lose saturation in the tone curve, so the dyes
 * are deeper than the swatches.
 */
export const FLAG_BLUE: readonly [number, number, number] = [0.0, 0.19, 0.55];
export const FLAG_RED: readonly [number, number, number] = [0.3, 0.0, 0.008];
export const FLAG_GREEN: readonly [number, number, number] = [0.0, 0.15, 0.058];
/** The crescent and the star. */
export const FLAG_WHITE = 0.76;

/** A color as a GLSL vec3 literal. */
export function glslRgb(c: readonly [number, number, number]): string {
  return `vec3( ${c.map((v) => v.toFixed(4)).join(', ')} )`;
}
