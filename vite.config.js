import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
  publicDir: 'public',
  build: {
    outDir: 'web',
    emptyOutDir: true,
    target: 'es2022',
    chunkSizeWarningLimit: 1200
  }
});
