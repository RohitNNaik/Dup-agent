import OpenAI from 'openai';

const MODEL = 'text-embedding-3-small';

// Lazy client — created only when openAIEmbed is first called so that
// importing this module never throws if OPENAI_API_KEY is not set.
let client: OpenAI | null = null;

function getClient(): OpenAI {
  if (!client) {
    client = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });
  }
  return client;
}

/**
 * Generate embeddings using OpenAI's text-embedding-3-small model.
 * Returns a parallel array of float32 vectors.
 */
export async function openAIEmbed(texts: string[]): Promise<number[][]> {
  if (texts.length === 0) return [];

  const response = await getClient().embeddings.create({
    model: MODEL,
    input: texts,
    encoding_format: 'float',
  });

  // Sort by index to guarantee order matches input
  return response.data
    .sort((a: { index: number }, b: { index: number }) => a.index - b.index)
    .map((item: { embedding: number[] }) => item.embedding);
}
