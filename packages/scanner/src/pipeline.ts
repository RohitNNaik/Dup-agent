import type { ScanOptions, ScanResult } from '@ai-dup-code-agent/types';
import { collectChunks } from './chunker.js';
import { embedChunks } from '@ai-dup-code-agent/embeddings';
import { findDuplicatePairs } from '@ai-dup-code-agent/similarity/threshold';
import { clusterPairs } from '@ai-dup-code-agent/similarity/cluster';

/**
 * Builds the complete scan pipeline and returns a runner.
 *
 * Pipeline stages:
 *  1. Chunk   — walk repo, parse files, extract function-level chunks
 *  2. Embed   — generate vector embeddings for each chunk
 *  3. Compare — compute pairwise cosine similarity
 *  4. Cluster — group duplicate pairs via Union-Find
 *  5. Report  — assemble ScanResult
 */
export function buildPipeline(options: ScanOptions) {
  return {
    async run(): Promise<ScanResult> {
      const startedAt = new Date();

      // ── Stage 1: Chunk ───────────────────────────────────────────────
      const { chunks, totalFiles } = await collectChunks(options);

      // ── Stage 2: Embed ───────────────────────────────────────────────
      const embedded = await embedChunks(chunks, options.embeddingProvider);

      // ── Stage 3: Compare ─────────────────────────────────────────────
      const pairs = findDuplicatePairs(embedded, options.threshold);

      // ── Stage 4: Cluster ─────────────────────────────────────────────
      const clusters = clusterPairs(pairs);

      // ── Stage 5: Assemble ────────────────────────────────────────────
      return {
        scannedAt: startedAt.toISOString(),
        repoPath: options.repoPath,
        totalChunks: chunks.length,
        totalFiles,
        threshold: options.threshold,
        clusters,
        pairs,
      };
    },
  };
}
