import { defineConfig, type Connect, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'path';

/**
 * The app preview runs in a frame without an origin of its own, and may only load these files with
 * this header. Vercel sends it for every file.
 */
const previewRuntimeAccess = (): Plugin => {
  const allow = ({ middlewares }: { middlewares: Connect.Server }) => {
    middlewares.use('/preview-runtime', (_req, res, next) => {
      res.setHeader('Access-Control-Allow-Origin', '*');
      next();
    });
  };
  return { name: 'preview-runtime-access', configureServer: allow, configurePreviewServer: allow };
};

export default defineConfig({
  plugins: [react(), previewRuntimeAccess()],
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
        // Only name what every page needs. A named chunk also pulls in everything it depends on,
        // so naming the editor or diagram libraries here would put React inside them and make
        // every page download both. Left alone, they load with the screens that use them.
        manualChunks(id: string) {
          if (!id.includes('node_modules')) return;
          if (/node_modules\/(react|react-dom|scheduler|use-sync-external-store)\//.test(id)) return 'vendor-react';
          if (/node_modules\/(framer-motion|motion-dom|motion-utils)\//.test(id)) return 'vendor-motion';
          if (/node_modules\/(react-router|react-router-dom|@tanstack\/(react-query|query-core))\//.test(id)) return 'vendor-router-query';
        },
      },
    },
  },
});
