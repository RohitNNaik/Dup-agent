/**
 * Local embedding provider using token n-gram feature hashing.
 *
 * Produces 256-dimensional L2-normalised vectors from code text using:
 *   - FNV-1a hash trick (same as scikit-learn HashingVectorizer)
 *   - Unigram + bigram token TF weighting
 *   - Code-aware tokenization (strips comments, normalises literals)
 *
 * Fully offline — no model downloads, no external dependencies.
 * Cosine similarity of ~0.90+ reliably indicates near-duplicate functions.
 */

const VECTOR_DIM = 256;

/** Code-aware tokenizer: normalises literals and strips noise. */
function tokenize(code: string): string[] {
  const normalised = code
    .replace(/\/\/[^\n]*/g, ' ')         // strip line comments
    .replace(/\/\*[\s\S]*?\*\//g, ' ')   // strip block comments
    .replace(/`[^`]*`/g, 'TMPL')         // collapse template literals
    .replace(/"(?:[^"\\]|\\.)*"/g, 'STR')// collapse double-quoted strings
    .replace(/'(?:[^'\\]|\\.)*'/g, 'STR')// collapse single-quoted strings
    .replace(/\b\d+\.?\d*\b/g, 'NUM')    // collapse numeric literals
    .toLowerCase();

  return normalised.match(
    /[a-z_$][a-z0-9_$]*|[+\-*/=<>!&|?:]+|[{}()[\];,.]/g
  ) ?? [];
}

/** FNV-1a 32-bit hash → bucket index in [0, VECTOR_DIM). */
function hashBucket(s: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h % VECTOR_DIM;
}

function embedOne(text: string): number[] {
  const vec = new Float64Array(VECTOR_DIM);
  const tokens = tokenize(text);

  if (tokens.length === 0) return Array.from(vec);

  // Unigram term frequency
  for (const tok of tokens) {
    vec[hashBucket(tok)] += 1;
  }

  // Bigram term frequency (half weight — captures structural patterns)
  for (let i = 0; i < tokens.length - 1; i++) {
    vec[hashBucket(`${tokens[i]}_${tokens[i + 1]}`)] += 0.5;
  }

  // L2-normalise so cosine similarity == dot product
  let norm = 0;
  for (let i = 0; i < VECTOR_DIM; i++) norm += vec[i]! * vec[i]!;
  norm = Math.sqrt(norm);
  if (norm > 0) {
    for (let i = 0; i < VECTOR_DIM; i++) vec[i] = vec[i]! / norm;
  }

  return Array.from(vec);
}

/**
 * Generate embeddings locally for an array of code strings.
 * Async signature kept for provider API compatibility.
 */
export async function localEmbed(texts: string[]): Promise<number[][]> {
  return texts.map(embedOne);
}
