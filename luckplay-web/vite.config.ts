import { fileURLToPath, URL } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const renderKitSrc = (sub: string) =>
  fileURLToPath(new URL(`../luckplay-ops/shared/render-kit/src/${sub}`, import.meta.url));

export default defineConfig({
  plugins: [react()],
  resolve: {
    dedupe: ['react', 'react-dom'],
    alias: [
      { find: '@luckplay/render-kit/styles/slab.css', replacement: renderKitSrc('slab/slab.css') },
      { find: '@luckplay/render-kit/styles/pack.css', replacement: renderKitSrc('pack/pack.css') },
      { find: '@luckplay/render-kit/slab', replacement: renderKitSrc('slab/index.ts') },
      { find: '@luckplay/render-kit/pack', replacement: renderKitSrc('pack/index.ts') },
      { find: '@luckplay/render-kit/containers', replacement: renderKitSrc('containers/index.ts') },
      { find: '@luckplay/render-kit', replacement: renderKitSrc('index.ts') },
    ],
  },
  server: {
    port: 5173,
    fs: {
      allow: ['..'],
    },
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:9999',
        changeOrigin: true,
      },
      '/healthz': {
        target: 'http://127.0.0.1:9999',
        changeOrigin: true,
      },
    },
  },
});
