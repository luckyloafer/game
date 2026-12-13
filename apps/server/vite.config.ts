import { defineConfig } from 'vite';

/**
 * Bundles the server into one ESM file for Node. The shared package is TypeScript source, so
 * it is compiled in; npm dependencies stay external and are installed in production.
 */
export default defineConfig({
  build: {
    ssr: 'src/main.ts',
    outDir: 'dist',
    emptyOutDir: true,
    target: 'node22',
    sourcemap: true,
    minify: false,
    rolldownOptions: {
      output: { format: 'esm', entryFileNames: 'main.js' },
    },
  },
  ssr: {
    noExternal: ['@lifesim/shared'],
  },
});
