import { resolve } from 'node:path';
import { defineConfig } from 'vite';

/*
 * The cinematic intro at /intro/, built after the city (npm run build runs both): its own page and
 * bundle in dist/intro/, reading the city's data from dist/data/. The city's build (vite.config.ts)
 * leaves the intro out entirely, so / loads exactly what it did without it.
 */
export default defineConfig({
  base: './',
  // The public folder (data, icons) is copied by the city's build.
  publicDir: false,
  define: { __INTRO__: 'true' },
  build: {
    outDir: 'dist',
    emptyOutDir: false,
    assetsDir: 'intro/assets',
    chunkSizeWarningLimit: 1000,
    rollupOptions: { input: resolve(import.meta.dirname, 'intro/index.html') },
  },
});
