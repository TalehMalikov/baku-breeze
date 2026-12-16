import { defineConfig } from 'vite';

export default defineConfig({
  // Relative asset URLs, so the build works from a GitHub Pages subpath or a desktop wrapper.
  base: './',
  build: {
    // three.js alone is ~570 kB minified, so the default 500 kB warning would always fire.
    chunkSizeWarningLimit: 1000,
  },
});
