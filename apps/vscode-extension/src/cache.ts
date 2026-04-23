import type * as vscode from 'vscode';
import type { ScanResult } from '@ai-dup-code-agent/types';

/** Results older than this are considered stale and won't be restored. */
const MAX_AGE_MS = 60 * 60 * 1000; // 1 hour

const STATE_KEY = 'lastScanResult';

/**
 * Two-layer scan result cache:
 *
 *  Layer 1 — in-memory: fast access within the current VS Code session.
 *  Layer 2 — globalState: persists across editor reloads / restarts.
 *
 * The cache is invalidated after MAX_AGE_MS (1 hour) so stale results
 * don't shadow fresh scans after significant code changes.
 */
export class ScanCache {
  private result: ScanResult | null = null;
  private cachedAt = 0;

  // ── Write ─────────────────────────────────────────────────────────────────

  /** Store a fresh scan result in memory and persist it to globalState. */
  set(result: ScanResult, state: vscode.ExtensionContext['globalState']): void {
    this.result = result;
    this.cachedAt = Date.now();
    // Persist stripped result (no embeddings — pairs/clusters are plain CodeChunk references)
    state.update(STATE_KEY, result);
  }

  // ── Read ──────────────────────────────────────────────────────────────────

  /**
   * Return the in-memory result if it is still fresh, otherwise null.
   * Does not touch globalState — call restore() for that.
   */
  get(): ScanResult | null {
    if (!this.result || Date.now() - this.cachedAt > MAX_AGE_MS) {
      this.result = null;
      return null;
    }
    return this.result;
  }

  /**
   * Attempt to restore a persisted result from globalState.
   * Returns the result if it exists and is under MAX_AGE_MS old, else null.
   * On success, also primes the in-memory layer.
   */
  restore(state: vscode.ExtensionContext['globalState']): ScanResult | null {
    const stored = state.get<ScanResult>(STATE_KEY);
    if (!stored) return null;

    const age = Date.now() - new Date(stored.scannedAt).getTime();
    if (age > MAX_AGE_MS) {
      state.update(STATE_KEY, undefined); // evict stale entry
      return null;
    }

    this.result = stored;
    this.cachedAt = Date.now() - age;
    return stored;
  }

  // ── Invalidate ────────────────────────────────────────────────────────────

  /** Clear both in-memory and persisted cache. */
  clear(state: vscode.ExtensionContext['globalState']): void {
    this.result = null;
    this.cachedAt = 0;
    state.update(STATE_KEY, undefined);
  }
}
