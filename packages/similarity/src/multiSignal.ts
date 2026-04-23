/**
 * Multi-signal similarity engine.
 *
 * Produces a composite duplicate score from four independent signals:
 *
 *   Signal             Weight  What it catches
 *   ─────────────────  ──────  ──────────────────────────────────────────────
 *   Embedding (cosine)   30%   Semantic intent — overall "what it does"
 *   Token Jaccard        25%   Text-level overlap including variable names
 *   Identifier Jaccard   20%   Shared variable / param name vocabulary
 *   Structure Jaccard    15%   Same AST constructs (if/for/try/return shapes)
 *   Logic Profile        10%   Same control-flow counts + operator patterns
 *
 * Weights sum to 1.0.  Threshold 0.72 on the composite score reliably
 * distinguishes true code duplicates from superficially similar code.
 */

import type { CodeChunk, LogicProfile, SimilarityBreakdown } from '@ai-dup-code-agent/types';

// ─── Signal weights ───────────────────────────────────────────────────────────
const W_EMBEDDING   = 0.30;
const W_TOKENS      = 0.25;
const W_IDENTIFIERS = 0.20;
const W_STRUCTURE   = 0.15;
const W_LOGIC       = 0.10;

// ─── Helpers ─────────────────────────────────────────────────────────────────

/**
 * Jaccard similarity between two arrays treated as multisets-collapsed-to-sets.
 * Returns 1 when both are empty (identical emptiness), 0 when one is empty.
 */
export function jaccardSimilarity(a: string[], b: string[]): number {
  if (a.length === 0 && b.length === 0) return 1;
  if (a.length === 0 || b.length === 0) return 0;

  const setA = new Set(a);
  const setB = new Set(b);
  let intersection = 0;
  for (const item of setA) {
    if (setB.has(item)) intersection++;
  }
  const union = setA.size + setB.size - intersection;
  return union === 0 ? 1 : intersection / union;
}

/**
 * Code-aware tokenizer for the token-Jaccard signal.
 * Preserves identifier names and operators; strips string/number literals.
 * Returns the *unique* token set so Jaccard measures vocabulary overlap, not frequency.
 */
function codeTokenSet(code: string): string[] {
  const normalised = code
    .replace(/\/\/[^\n]*/g,           ' ')   // strip line comments
    .replace(/\/\*[\s\S]*?\*\//g,     ' ')   // strip block comments
    .replace(/`[^`]*`/g,              'TMPL')// collapse template literals
    .replace(/"(?:[^"\\]|\\.)*"/g,    'STR') // collapse double-quoted strings
    .replace(/'(?:[^'\\]|\\.)*'/g,    'STR') // collapse single-quoted strings
    .replace(/\b\d+\.?\d*\b/g,        'NUM') // collapse numeric literals
    .toLowerCase();

  const tokens = normalised.match(
    /[a-z_$][a-z0-9_$]*|[+\-*/=<>!&|?:]+|[{}()[\];,.]/g
  ) ?? [];

  // Return deduplicated list
  return [...new Set(tokens)];
}

/**
 * Normalised count similarity: 1 when equal, decays toward 0 as counts diverge.
 * Uses 1 − |a−b| / max(a,b,1) so that small deltas on small counts aren't penalised too harshly.
 */
function countSim(a: number, b: number): number {
  return 1 - Math.abs(a - b) / Math.max(a, b, 1);
}

/**
 * Similarity between two LogicProfile objects.
 * Averages normalised count comparisons, a boolean async match, and operator Jaccard.
 */
export function logicProfileSimilarity(a: LogicProfile, b: LogicProfile): number {
  const ifSim    = countSim(a.ifCount,       b.ifCount);
  const loopSim  = countSim(a.loopCount,     b.loopCount);
  const retSim   = countSim(a.returnCount,   b.returnCount);
  const throwSim = countSim(a.throwCount,    b.throwCount);
  const trySim   = countSim(a.tryCatchCount, b.tryCatchCount);
  const paramSim = countSim(a.paramCount,    b.paramCount);
  const asyncSim = a.hasAsync === b.hasAsync ? 1 : 0;
  const opSim    = jaccardSimilarity(a.operators, b.operators);

  return (ifSim + loopSim + retSim + throwSim + trySim + paramSim + asyncSim + opSim) / 8;
}

// ─── Public API ───────────────────────────────────────────────────────────────

/**
 * Compute a composite similarity score for two code chunks given their
 * pre-computed cosine embedding similarity.
 *
 * @param embeddingSim  Cosine similarity of the embedding vectors (0–1).
 * @param a             First code chunk (with optional AST metadata).
 * @param b             Second code chunk (with optional AST metadata).
 * @returns             Composite score in [0, 1] and a per-signal breakdown.
 */
export function computeCompositeScore(
  embeddingSim: number,
  a: CodeChunk,
  b: CodeChunk
): { score: number; breakdown: SimilarityBreakdown } {
  // Signal 1: token-level Jaccard (text + variable names)
  const tokens = jaccardSimilarity(codeTokenSet(a.code), codeTokenSet(b.code));

  // Signal 2: identifier-level Jaccard (variable / param name vocabulary)
  const identifiers = jaccardSimilarity(a.identifiers ?? [], b.identifiers ?? []);

  // Signal 3: structural Jaccard (AST node type overlap)
  const structure = jaccardSimilarity(a.astNodeTypes ?? [], b.astNodeTypes ?? []);

  // Signal 4: logic profile similarity (control-flow counts + operators)
  let logic: number;
  if (a.logicProfile && b.logicProfile) {
    logic = logicProfileSimilarity(a.logicProfile, b.logicProfile);
  } else {
    // No profile available — treat as neutral (won't penalise or reward)
    logic = 0.5;
  }

  const score =
    W_EMBEDDING   * embeddingSim +
    W_TOKENS      * tokens       +
    W_IDENTIFIERS * identifiers  +
    W_STRUCTURE   * structure    +
    W_LOGIC       * logic;

  return {
    score: Math.min(1, Math.max(0, score)),
    breakdown: {
      embedding:   embeddingSim,
      tokens,
      identifiers,
      structure,
      logic,
    },
  };
}
