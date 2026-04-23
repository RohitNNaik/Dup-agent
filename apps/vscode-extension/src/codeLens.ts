import * as vscode from 'vscode';
import type { ScanResult, CodeChunk, DuplicatePair } from '@ai-dup-code-agent/types';

/** A single duplicate target shown in the CodeLens quick-pick menu. */
export interface DuplicateTarget {
  chunk: CodeChunk;
  similarity: number;
  breakdown?: DuplicatePair['breakdown'];
}

/**
 * Provides inline CodeLens annotations directly above every function that
 * has been identified as a duplicate.
 *
 * Example of what the developer sees:
 *
 *   ⚠ 2 duplicates detected (94% match) — click to navigate
 *   async function processOrder(order: Order) {
 *     ...
 *
 * Clicking the lens fires the `aiDupCode.showDuplicates` command which
 * opens a quick-pick listing every duplicate with its location.
 */
export class DupCodeLensProvider implements vscode.CodeLensProvider, vscode.Disposable {
  private pairs: DuplicatePair[] = [];
  private readonly _onDidChange = new vscode.EventEmitter<void>();

  /** VS Code calls this event to know when to refresh lenses. */
  readonly onDidChangeCodeLenses: vscode.Event<void> = this._onDidChange.event;

  /** Replace all lenses with the results of a new scan. */
  update(result: ScanResult): void {
    this.pairs = result.pairs;
    this._onDidChange.fire();
  }

  /** Remove all lenses (called on clear command). */
  clear(): void {
    this.pairs = [];
    this._onDidChange.fire();
  }

  // ── vscode.CodeLensProvider ───────────────────────────────────────────────

  provideCodeLenses(document: vscode.TextDocument): vscode.CodeLens[] {
    if (this.pairs.length === 0) return [];

    const filePath = document.fileName;
    const lenses: vscode.CodeLens[] = [];

    // Group all duplicates by the chunk that lives in this file
    const byChunkId = new Map<string, { mine: CodeChunk; targets: DuplicateTarget[] }>();

    for (const pair of this.pairs) {
      const aIsHere = pair.chunkA.filePath === filePath;
      const bIsHere = pair.chunkB.filePath === filePath;
      if (!aIsHere && !bIsHere) continue;

      const mine  = aIsHere ? pair.chunkA : pair.chunkB;
      const other = aIsHere ? pair.chunkB : pair.chunkA;

      if (!byChunkId.has(mine.id)) {
        byChunkId.set(mine.id, { mine, targets: [] });
      }
      byChunkId.get(mine.id)!.targets.push({
        chunk: other,
        similarity: pair.similarity,
        breakdown: pair.breakdown,
      });
    }

    for (const { mine, targets } of byChunkId.values()) {
      const line  = Math.max(0, mine.startLine - 1);
      const range = new vscode.Range(line, 0, line, 0);

      const count  = targets.length;
      const topSim = Math.max(...targets.map((t) => t.similarity));

      lenses.push(
        new vscode.CodeLens(range, {
          title: `⚠ ${count} duplicate${count > 1 ? 's' : ''} detected (${(topSim * 100).toFixed(0)}% match) — click to navigate`,
          command: 'aiDupCode.showDuplicates',
          arguments: [mine, targets],
          tooltip: 'Click to see every function that duplicates this one',
        })
      );
    }

    return lenses;
  }

  resolveCodeLens(lens: vscode.CodeLens): vscode.CodeLens {
    return lens;
  }

  dispose(): void {
    this._onDidChange.dispose();
  }
}
