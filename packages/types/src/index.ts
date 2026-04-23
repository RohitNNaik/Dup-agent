// ─────────────────────────────────────────────
//  Shared Types — @ai-dup-code-agent/types
// ─────────────────────────────────────────────

/** Supported embedding providers */
export type EmbeddingProvider = 'openai' | 'local';

/** Supported reporter output formats */
export type ReporterFormat = 'console' | 'json' | 'html';

/** Options passed to the top-level scan command */
export interface ScanOptions {
  /** Absolute or relative path to the repository root */
  repoPath: string;
  /** Cosine similarity threshold (0–1); default 0.72 */
  threshold: number;
  /** File extensions to include, e.g. ['.ts', '.js'] */
  extensions: string[];
  /** Directory names to exclude, e.g. ['node_modules', 'dist'] */
  excludeDirs: string[];
  /** Which embedding backend to use */
  embeddingProvider: EmbeddingProvider;
}

/**
 * Logic-level profile extracted from a function's AST.
 * Used as one of four signals in composite similarity scoring.
 */
export interface LogicProfile {
  /** Number of if / else-if branches */
  ifCount: number;
  /** Number of loop constructs (for / while / do / for-of / for-in) */
  loopCount: number;
  /** Number of return statements */
  returnCount: number;
  /** Number of throw statements */
  throwCount: number;
  /** Number of try-catch blocks */
  tryCatchCount: number;
  /** Whether the function uses async/await */
  hasAsync: boolean;
  /** Unique binary/logical/assignment operators used (e.g. '+', '===', '&&') */
  operators: string[];
  /** Number of declared parameters */
  paramCount: number;
}

/** A single parseable unit extracted from source code */
export interface CodeChunk {
  /** Unique identifier (file path + function name + start line) */
  id: string;
  /** Absolute file path */
  filePath: string;
  /** Function / method / class name */
  name: string;
  /** Raw source code of the chunk */
  code: string;
  /** Start line number in the source file */
  startLine: number;
  /** End line number in the source file */
  endLine: number;
  /** Language detected (e.g. 'typescript', 'javascript') */
  language: string;

  // ── Multi-signal metadata (populated by the parser) ──────────────────────
  /**
   * Unique AST node type names present in this chunk
   * (e.g. ['IfStatement', 'BinaryExpression', 'ReturnStatement']).
   * Used for structural similarity scoring.
   */
  astNodeTypes?: string[];
  /**
   * Unique identifier names referenced inside the chunk
   * (variable names, parameter names, called functions).
   * Used for identifier-overlap scoring.
   */
  identifiers?: string[];
  /**
   * High-level logic profile derived from control-flow AST traversal.
   * Used for logic-pattern similarity scoring.
   */
  logicProfile?: LogicProfile;
}

/** A code chunk enriched with its vector embedding */
export interface EmbeddedChunk extends CodeChunk {
  /** Dense vector representation */
  embedding: number[];
}

/**
 * Per-signal breakdown of a composite duplicate score.
 * Each value is in [0, 1]; higher = more similar on that dimension.
 */
export interface SimilarityBreakdown {
  /** Cosine similarity of embedding vectors (semantic meaning) */
  embedding: number;
  /** Jaccard similarity of token sets (text-level overlap, variable names included) */
  tokens: number;
  /** Jaccard similarity of identifier sets (variable / param name overlap) */
  identifiers: number;
  /** Jaccard similarity of AST node type sets (structural pattern overlap) */
  structure: number;
  /** Normalised similarity of logic profile counts + operators */
  logic: number;
}

/** A pair of chunks identified as duplicates */
export interface DuplicatePair {
  chunkA: CodeChunk;
  chunkB: CodeChunk;
  /** Composite similarity score (0–1) — weighted combination of all signals */
  similarity: number;
  /** Per-signal breakdown for transparency and reporting */
  breakdown?: SimilarityBreakdown;
}

/** A group of mutually similar code chunks */
export interface DuplicateCluster {
  /** Cluster index */
  id: number;
  /** Member chunks */
  chunks: CodeChunk[];
  /** Average pairwise similarity within the cluster */
  avgSimilarity: number;
}

/** Final output from a complete scan */
export interface ScanResult {
  /** Scan timestamp (ISO 8601) */
  scannedAt: string;
  /** Path that was scanned */
  repoPath: string;
  /** Total number of chunks processed */
  totalChunks: number;
  /** Total number of files parsed */
  totalFiles: number;
  /** Similarity threshold used */
  threshold: number;
  /** All identified duplicate clusters */
  clusters: DuplicateCluster[];
  /** All duplicate pairs (flattened) */
  pairs: DuplicatePair[];
}
