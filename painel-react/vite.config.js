import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
// Gera um único script (window.PainelReact) e um CSS em web/painel-react/, carregados pelo painel HTML.
export default defineConfig({
  plugins: [react()],
  define: { 'process.env.NODE_ENV': '"production"' },
  build: {
    outDir: '../web/painel-react', emptyOutDir: true, chunkSizeWarningLimit: 1500,
    lib: { entry: 'src/main.jsx', name: 'PainelReact', formats: ['iife'], fileName: () => 'painel.js', cssFileName: 'painel' }
  }
});
