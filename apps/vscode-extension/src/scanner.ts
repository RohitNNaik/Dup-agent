import type { ScanResult } from '@ai-dup-code-agent/types';
import { getScanOptions } from './settings';
import type { Logger } from './logger';

/**
 * Thin wrapper around the monorepo's scanner pipeline.
 *
 * Responsibilities:
 *  - Lazy-import the heavy pipeline (avoids loading cost at activation time)
 *  - Cancellation: if a new scan starts before the previous one finishes,
 *    the previous result is silently discarded (new call wins)
 *  - Structured logging of each pipeline stage via the Logger
 */
export class ScannerManager {
  private cancelled = false;

  constructor(private readonly log?: Logger) {}

  /**
   * Run a full duplicate-detection scan on the given workspace root.
   * Returns an empty ScanResult if the scan was cancelled before completion.
   */
  async runScan(workspaceRoot: string): Promise<ScanResult> {
    this.cancelled = false;

    // Lazy-import: esbuild inlines this at bundle time; the await is elided for CJS.
    const { scanRepo } = await import('@ai-dup-code-agent/scanner');
    const options = getScanOptions(workspaceRoot);

    this.log?.info(
      `Pipeline starting — ` +
      `threshold=${options.threshold}, provider=${options.embeddingProvider}, ` +
      `extensions=[${options.extensions.join(', ')}]`
    );

    const t0 = Date.now();
    const result = await scanRepo(options);
    const elapsed = ((Date.now() - t0) / 1000).toFixed(1);

    if (this.cancelled) {
      this.log?.info('Scan superseded — result discarded.');
      return emptyResult(workspaceRoot, options.threshold);
    }

    this.log?.info(
      `Pipeline complete in ${elapsed}s — ` +
      `files=${result.totalFiles}, chunks=${result.totalChunks}, ` +
      `pairs=${result.pairs.length}, clusters=${result.clusters.length}`
    );

    return result;
  }

  /** Mark the current in-flight scan as superseded. */
  cancel(): void {
    this.cancelled = true;
  }
}

function emptyResult(repoPath: string, threshold: number): ScanResult {
  return {
    scannedAt: new Date().toISOString(),
    repoPath,
    totalChunks: 0,
    totalFiles: 0,
    threshold,
    clusters: [],
    pairs: [],
  };
}
