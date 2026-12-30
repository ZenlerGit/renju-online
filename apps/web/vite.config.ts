import { defineConfig } from 'vite';
import preact from '@preact/preset-vite';

const backend = process.env.BACKEND ?? 'http://127.0.0.1:8787';

export default defineConfig({
  plugins: [preact()],
  server: {
    host: true,
    port: 5173,
    headers: {
      'Cross-Origin-Opener-Policy': 'same-origin',
      'Cross-Origin-Embedder-Policy': 'require-corp',
    },
    proxy: {
      '/api': backend,
      '/avatars': backend,
      '/vcf': backend,
      '/sanshou': backend,
      '/opening-book': backend,
      '/learndata': backend,
      '/ws': { target: backend.replace(/^http/, 'ws'), ws: true },
    },
  },
});
