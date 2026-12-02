import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'path';

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      '@': path.resolve(import.meta.dirname, './src'),
    },
  },
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: 'http://localhost:3001',
        changeOrigin: true,
        secure: false,
        timeout: 0,        // disable proxy timeout — Nemotron can take 2-5 minutes
        proxyTimeout: 0,   // disable upstream read timeout for SSE streams
      },
      '/health': {
        target: 'http://localhost:3001',
        changeOrigin: true,
      },
    },
  },
  build: {
    outDir: 'dist',
    sourcemap: false,
    rolldownOptions: {
      output: {
        manualChunks(id: string) {
          if (!id.includes('node_modules')) return;
          if (id.includes('@lezer') || id.includes('@codemirror/lang-') || id.includes('@codemirror/language')) return 'vendor-codemirror-lang';
          if (id.includes('@codemirror') || id.includes('@uiw/react-codemirror')) return 'vendor-codemirror-core';
          if (id.includes('@xyflow')) return 'vendor-xyflow';
          if (id.includes('framer-motion') || id.includes('motion-dom') || id.includes('motion-utils')) return 'vendor-motion';
          if (id.includes('lucide-react')) return 'vendor-icons';
          if (id.includes('react-router') || id.includes('@tanstack/react-query')) return 'vendor-router-query';
        },
      },
    },
  },
});
