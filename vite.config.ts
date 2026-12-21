import { resolve } from 'node:path';
import { defineConfig } from 'vite';

export default defineConfig({
  // Relative asset URLs, so the build works from a GitHub Pages subpath or a desktop wrapper.
  base: './',
  build: {
    // three.js alone is ~570 kB minified, so the default 500 kB warning would always fire.
    chunkSizeWarningLimit: 1000,
    rollupOptions: {
      // Two pages: the city at / and the cinematic intro at /intro/.
      input: {
        main: resolve(import.meta.dirname, 'index.html'),
        intro: resolve(import.meta.dirname, 'intro/index.html'),
      },
    },
  },
});
