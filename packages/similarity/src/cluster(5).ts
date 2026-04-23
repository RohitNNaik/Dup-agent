import type { DuplicatePair, DuplicateCluster, CodeChunk } from '@ai-dup-code-agent/types';

/**
 * Group duplicate pairs into clusters using Union-Find (disjoint set union).
 * Each cluster contains all chunks that are transitively similar to each other.
 */
export function clusterPairs(pairs: DuplicatePair[]): DuplicateCluster[] {
  if (pairs.length === 0) return [];

  // Build parent map
  const parent = new Map<string, string>();

  const find = (id: string): string => {
    if (!parent.has(id)) parent.set(id, id);
    if (parent.get(id) !== id) {
      parent.set(id, find(parent.get(id)!));
    }
    return parent.get(id)!;
  };

  const union = (a: string, b: string): void => {
    const rootA = find(a);
    const rootB = find(b);
    if (rootA !== rootB) parent.set(rootA, rootB);
  };

  // Collect all unique chunks
  const chunkMap = new Map<string, CodeChunk>();

  for (const { chunkA, chunkB } of pairs) {
    chunkMap.set(chunkA.id, chunkA);
    chunkMap.set(chunkB.id, chunkB);
    union(chunkA.id, chunkB.id);
  }

  // Group by root
  const groups = new Map<string, CodeChunk[]>();

  for (const [id, chunk] of chunkMap) {
    const root = find(id);
    if (!groups.has(root)) groups.set(root, []);
    groups.get(root)!.push(chunk);
  }

  // Calculate average similarity per group
  const pairSims = new Map<string, number[]>();

  for (const { chunkA, chunkB, similarity } of pairs) {
    const root = find(chunkA.id);
    if (!pairSims.has(root)) pairSims.set(root, []);
    pairSims.get(root)!.push(similarity);
  }

  const clusters: DuplicateCluster[] = [];
  let idx = 0;

  for (const [root, chunks] of groups) {
    const sims = pairSims.get(root) ?? [];
    const avgSimilarity =
      sims.length > 0 ? sims.reduce((a, b) => a + b, 0) / sims.length : 1;

    clusters.push({ id: idx++, chunks, avgSimilarity });
  }

  // Sort clusters by average similarity descending
  return clusters.sort((a, b) => b.avgSimilarity - a.avgSimilarity);
}
