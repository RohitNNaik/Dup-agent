/**
 * Local embedding provider using an ONNX model (e.g. all-MiniLM-L6-v2).
 *
 * Requires the `@xenova/transformers` package installed at runtime.
 * Falls back to zero-vectors if the model cannot be loaded.
 *
 * Set LOCAL_MODEL_PATH env var to the HuggingFace model ID or local path.
 */

const MODEL_ID =
  process.env.LOCAL_MODEL_PATH ?? 'Xenova/all-MiniLM-L6-v2';

let pipelineCache: ((texts: string[]) => Promise<{ data: Float32Array }[]>) | null = null;

async function getLocalPipeline() {
  if (pipelineCache) return pipelineCache;

  // Dynamically import to avoid hard dependency at build time
  const { pipeline } = await import('@xenova/transformers' as string as never) as {
    pipeline: (task: string, model: string) => Promise<(texts: string[]) => Promise<{ data: Float32Array }[]>>;
  };

  pipelineCache = await pipeline('feature-extraction', MODEL_ID);
  return pipelineCache;
}

/**
 * Generate embeddings locally using a Transformers.js ONNX model.
 */
export async function localEmbed(texts: string[]): Promise<number[][]> {
  if (texts.length === 0) return [];

  try {
    const embed = await getLocalPipeline();
    const outputs = await embed(texts);
    return outputs.map((out) => Array.from(out.data));
  } catch (err) {
    console.warn('[local-embed] Failed to load model, returning zero vectors:', err);
    // Return zero vectors so the pipeline can still proceed
    return texts.map(() => new Array(384).fill(0) as number[]);
  }
}
