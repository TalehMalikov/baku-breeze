import { defineConfig } from 'vite';

export default defineConfig(({ command }) => ({
  // Relative asset URLs, so the build works from a GitHub Pages subpath or a desktop wrapper.
  base: './',
  // The cinematic intro at /intro/: served by the dev server, built on its own by vite.intro.config.ts
  // (so this build of the city, at /, is exactly as without it).
  define: { __INTRO__: JSON.stringify(command === 'serve') },
  build: {
    // three.js alone is ~570 kB minified, so the default 500 kB warning would always fire.
    chunkSizeWarningLimit: 1000,
  },
}));
