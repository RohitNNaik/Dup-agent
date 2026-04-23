import * as esbuild from 'esbuild';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = resolve(__dirname, '../..');

const production = process.argv.includes('--production');
const watch = process.argv.includes('--watch');

/** @type {import('esbuild').BuildOptions} */
const buildOptions = {
  entryPoints: ['src/extension.ts'],
  bundle: true,
  outfile: 'dist/extension.js',
  // vscode          — injected by the extension host at runtime
  // @xenova/transformers — optional heavy dep, caught by local.ts fallback
  // @babel/parser + @babel/traverse — large CJS packages with circular deps
  //   that break when bundled; loaded from node_modules symlinks at runtime
  external: ['vscode', '@xenova/transformers', '@babel/parser', '@babel/traverse'],
  format: 'cjs',
  platform: 'node',
  target: 'node18',
  sourcemap: !production,
  minify: production,
  logLevel: 'info',
  // Suppress "use of eval" warnings from @babel/traverse internal helpers
  banner: {
    js: `"use strict";`,
  },
  // Use CJS-first conditions so packages like @babel/traverse resolve their
  // CommonJS build — avoids ESM↔CJS interop issues in the bundled output.
  conditions: ['require', 'node', 'default'],
  // Map monorepo workspace packages → their compiled dist files
  // (pnpm symlinks aren't created when network is blocked)
  alias: {
    '@ai-dup-code-agent/scanner': resolve(root, 'packages/scanner/dist/scanRepo.js'),
    '@ai-dup-code-agent/types':   resolve(root, 'packages/types/dist/index.js'),
  },
};

if (watch) {
  const ctx = await esbuild.context({
    ...buildOptions,
    plugins: [
      {
        name: 'watch-logger',
        setup(build) {
          build.onEnd((result) => {
            const errorCount = result.errors.length;
            if (errorCount > 0) {
              console.error(`[esbuild] Build failed with ${errorCount} error(s)`);
            } else {
              console.log(`[esbuild] Build complete — ${new Date().toLocaleTimeString()}`);
            }
          });
        },
      },
    ],
  });
  await ctx.watch();
  console.log('[esbuild] Watching for changes… (Ctrl+C to stop)');
} else {
  await esbuild.build(buildOptions);
}
