import type { CodeChunk, EmbeddedChunk, EmbeddingProvider } from '@ai-dup-code-agent/types';
import { openAIEmbed } from './providers/openai.js';
import { localEmbed } from './providers/local.js';

/**
 * Generate embeddings for an array of code chunks.
 * Dispatches to the configured provider.
 */
export async function embedChunks(
  chunks: CodeChunk[],
  provider: EmbeddingProvider = 'openai'
): Promise<EmbeddedChunk[]> {
  if (chunks.length === 0) return [];

  const embedFn = provider === 'local' ? localEmbed : openAIEmbed;

  // Process in batches of 100 to respect API rate limits
  const BATCH_SIZE = 100;
  const results: EmbeddedChunk[] = [];

  for (let i = 0; i < chunks.length; i += BATCH_SIZE) {
    const batch = chunks.slice(i, i + BATCH_SIZE);
    const embeddings = await embedFn(batch.map((c) => c.code));

    for (let j = 0; j < batch.length; j++) {
      results.push({ ...batch[j]!, embedding: embeddings[j]! });
    }
  }

  return results;
}

export async function getEmbedding(text: string): Promise<number[]> {
  // Simple mock embedding (replace with OpenAI later)
  const vector = Array.from(text).map((c) => c.charCodeAt(0) % 10);
  return vector.slice(0, 50); // fixed size
}
