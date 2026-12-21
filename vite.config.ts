import { resolve } from 'node:path';
import { defineConfig } from 'vite';

export default defineConfig({
  // Relative asset URLs, so the build works from a GitHub Pages subpath or a desktop wrapper.
  base: './',
  build: {
    // three.js alone is ~570 kB minified, so the default 500 kB warning would always fire.
    chunkSizeWarningLimit: 1000,
    rollupOptions: {
      input: {
        // The site: the intro's title card, which loads the city (src/intro/card.ts).
        main: resolve(import.meta.dirname, 'index.html'),
        // The intro's first address, /intro/, now just forwards to / (no script of its own).
        intro: resolve(import.meta.dirname, 'intro/index.html'),
      },
    },
  },
});
