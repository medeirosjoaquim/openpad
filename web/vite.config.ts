import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      // y-monaco imports this deep path, which monaco-editor >= 0.55 no longer exposes via package exports.
      'monaco-editor/esm/vs/editor/editor.api.js': fileURLToPath(new URL('../node_modules/monaco-editor/esm/vs/editor/editor.api.js', import.meta.url)),
    },
  },
  server: {
    port: 5173,
    proxy: {
      '/api': { target: 'http://127.0.0.1:8080', ws: true },
    },
  },
  build: { chunkSizeWarningLimit: 6000, sourcemap: false },
});
