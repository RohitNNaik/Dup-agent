import OpenAI from 'openai';

const client = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });

const MODEL = 'text-embedding-3-small';

/**
 * Generate embeddings using OpenAI's text-embedding-3-small model.
 * Returns a parallel array of float32 vectors.
 */
export async function openAIEmbed(texts: string[]): Promise<number[][]> {
  if (texts.length === 0) return [];

  const response = await client.embeddings.create({
    model: MODEL,
    input: texts,
    encoding_format: 'float',
  });

  // Sort by index to guarantee order matches input
  return response.data
    .sort((a: { index: number }, b: { index: number }) => a.index - b.index)
    .map((item: { embedding: number[] }) => item.embedding);
}
