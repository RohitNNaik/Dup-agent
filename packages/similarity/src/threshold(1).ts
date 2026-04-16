export const SIMILARITY_THRESHOLD = 0.85;

import type { EmbeddedChunk, DuplicatePair } from '@ai-dup-code-agent/types';
import { cosineSimilarity } from './cosine.js';

/**
 * Find all pairs of chunks whose cosine similarity meets or exceeds `threshold`.
 * Time complexity: O(n²) — suitable for repos up to ~10k chunks.
 */
export function findDuplicatePairs(
  chunks: EmbeddedChunk[],
  threshold: number
): DuplicatePair[] {
  const pairs: DuplicatePair[] = [];

  for (let i = 0; i < chunks.length; i++) {
    for (let j = i + 1; j < chunks.length; j++) {
      const sim = cosineSimilarity(chunks[i]!.embedding, chunks[j]!.embedding);
      if (sim >= threshold) {
        pairs.push({
          chunkA: chunks[i]!,
          chunkB: chunks[j]!,
          similarity: sim,
        });
      }
    }
  }

  // Sort by similarity descending
  return pairs.sort((a, b) => b.similarity - a.similarity);
}
