import { defineConfig } from 'vite';

// base './' keeps every asset path relative, so the build works from a
// sub-folder (GitHub Pages project sites) as well as from the domain root
// (Cloudflare Pages / Workers).
export default defineConfig({
  base: './',
  server: {
    host: '0.0.0.0',
    port: 3000,
  },
  build: {
    target: 'es2020',
    outDir: 'dist',
    assetsDir: 'assets',
    sourcemap: false,
    chunkSizeWarningLimit: 1800,
  },
});
