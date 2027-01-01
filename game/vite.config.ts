import { defineConfig } from 'vite';
import path from 'node:path';

// Test benches for the engine, without the Next.js site: http://localhost:<port>/dev/?m=<bench>
// Every git worktree gets its own cache dir so parallel servers never share one.
export default defineConfig({
  root: path.resolve(__dirname),
  publicDir: path.resolve(__dirname, '../public'),
  cacheDir: path.resolve(__dirname, '../.vite-cache'),
  resolve: { alias: { '@game': path.resolve(__dirname, 'src') } },
  server: { host: '127.0.0.1', port: Number(process.env.PORT) || 5190, strictPort: true, hmr: false },
  optimizeDeps: {
    exclude: ['@dimforge/rapier3d-simd-compat'],
    // Scan every bench up front: a dependency found mid-load re-bundles three and the page gets two copies of it.
    entries: ['dev/index.html', 'dev/benches/*.ts'],
  },
  build: { target: 'es2022' },
});
