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
  /** Cosine similarity threshold (0–1); default 0.90 */
  threshold: number;
  /** File extensions to include, e.g. ['.ts', '.js'] */
  extensions: string[];
  /** Directory names to exclude, e.g. ['node_modules', 'dist'] */
  excludeDirs: string[];
  /** Which embedding backend to use */
  embeddingProvider: EmbeddingProvider;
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
}

/** A code chunk enriched with its vector embedding */
export interface EmbeddedChunk extends CodeChunk {
  /** Dense vector representation */
  embedding: number[];
}

/** A pair of chunks identified as duplicates */
export interface DuplicatePair {
  chunkA: CodeChunk;
  chunkB: CodeChunk;
  /** Cosine similarity score (0–1) */
  similarity: number;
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
