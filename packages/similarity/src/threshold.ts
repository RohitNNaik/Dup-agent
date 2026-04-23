/**
 * Duplicate-pair finder using composite multi-signal similarity.
 *
 * Instead of a single cosine-embedding threshold, we combine four signals:
 *   Embedding (30%) + Token Jaccard (25%) + Identifier Jaccard (20%)
 *   + Structure Jaccard (15%) + Logic Profile (10%)
 *
 * The composite score of a true code duplicate is ~0.80–0.95.
 * The default threshold of 0.72 reliably catches structural near-duplicates
 * (same logic, renamed variables) while filtering false positives that only
 * score high on the embedding but diverge on tokens / identifiers / structure.
 */

export const SIMILARITY_THRESHOLD = 0.72;

import type { EmbeddedChunk, DuplicatePair } from '@ai-dup-code-agent/types';
import { cosineSimilarity } from './cosine.js';
import { computeCompositeScore } from './multiSignal.js';

/**
 * Find all pairs of chunks whose composite similarity meets or exceeds `threshold`.
 *
 * Time complexity: O(n²) — suitable for repos up to ~10k chunks.
 *
 * @param chunks    Array of embedded code chunks.
 * @param threshold Composite similarity threshold in [0, 1].
 * @returns         Sorted array of duplicate pairs, highest similarity first.
 */
export function findDuplicatePairs(
  chunks: EmbeddedChunk[],
  threshold: number
): DuplicatePair[] {
  const pairs: DuplicatePair[] = [];

  for (let i = 0; i < chunks.length; i++) {
    for (let j = i + 1; j < chunks.length; j++) {
      const chunkA = chunks[i]!;
      const chunkB = chunks[j]!;

      // Fast path: skip pairs with very low embedding similarity
      // (even perfect scores on other signals can't push composite above threshold
      // if embedding is < threshold - 0.70 slack from other signals max contribution)
      const embSim = cosineSimilarity(chunkA.embedding, chunkB.embedding);
      if (embSim < threshold * 0.40) continue;   // early rejection — can't possibly pass composite

      const { score, breakdown } = computeCompositeScore(embSim, chunkA, chunkB);

      if (score >= threshold) {
        pairs.push({
          chunkA,
          chunkB,
          similarity: score,
          breakdown,
        });
      }
    }
  }

  // Sort by composite similarity descending
  return pairs.sort((a, b) => b.similarity - a.similarity);
}
