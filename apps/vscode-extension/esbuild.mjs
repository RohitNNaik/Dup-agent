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
  // vscode            — injected by the extension host at runtime
  // @xenova/transformers — optional heavy dep, caught by local.ts fallback
  external: ['vscode', '@xenova/transformers'],
  // Resolve @babel/* and other deps from the pnpm virtual store since the
  // extension is excluded from the pnpm workspace and has no own node_modules.
  nodePaths: [
    resolve(root, 'node_modules/.pnpm/@babel+traverse@7.29.0/node_modules'),
    resolve(root, 'node_modules/.pnpm/@babel+parser@7.29.2/node_modules'),
    resolve(root, 'node_modules'),
  ],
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
  // Map monorepo workspace packages → their compiled dist files.
  // Subpath exports MUST come before base package aliases because esbuild
  // alias matching is prefix-based — without explicit subpath entries,
  // e.g. "@ai-dup-code-agent/parser/extractFunctions" would map to
  // "parse.js/extractFunctions" (invalid).
  alias: {
    // ── parser subpaths ───────────────────────────────────────────────
    '@ai-dup-code-agent/parser/extractFunctions': resolve(root, 'packages/parser/dist/extractFunctions.js'),
    '@ai-dup-code-agent/parser/normalize':        resolve(root, 'packages/parser/dist/normalize.js'),
    '@ai-dup-code-agent/parser':                  resolve(root, 'packages/parser/dist/parse.js'),

    // ── similarity subpaths ───────────────────────────────────────────
    '@ai-dup-code-agent/similarity/threshold':    resolve(root, 'packages/similarity/dist/threshold.js'),
    '@ai-dup-code-agent/similarity/cluster':      resolve(root, 'packages/similarity/dist/cluster.js'),
    '@ai-dup-code-agent/similarity/multiSignal':  resolve(root, 'packages/similarity/dist/multiSignal.js'),
    '@ai-dup-code-agent/similarity':              resolve(root, 'packages/similarity/dist/cosine.js'),

    // ── flat packages ─────────────────────────────────────────────────
    '@ai-dup-code-agent/embeddings': resolve(root, 'packages/embeddings/dist/embed.js'),
    '@ai-dup-code-agent/scanner':    resolve(root, 'packages/scanner/dist/scanRepo.js'),
    '@ai-dup-code-agent/types':      resolve(root, 'packages/types/dist/index.js'),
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
