import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5174,
    proxy: {
      // Zone 5 Admin UI ONLY talks to the isolated :9443 admin listener
      '/admin': {
        target: 'http://127.0.0.1:9443',
        changeOrigin: true,
      },
      '/api/v1/admin': {
        target: 'http://127.0.0.1:9443',
        changeOrigin: true,
      },
    },
  },
});
