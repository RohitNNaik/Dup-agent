import * as vscode from 'vscode';
import type { ScanResult, CodeChunk, SimilarityBreakdown } from '@ai-dup-code-agent/types';

const SOURCE = 'AI Dup Code';
const COLLECTION_ID = 'aiDupCode';

/**
 * Manages the VS Code DiagnosticCollection for duplicate code warnings.
 * Diagnostics appear as yellow squiggles in the editor and entries in the
 * Problems panel (⇧⌘M). Each warning includes a per-signal breakdown so
 * developers understand WHY the code was flagged as a duplicate.
 */
export class DupCodeDiagnostics implements vscode.Disposable {
  private readonly collection: vscode.DiagnosticCollection;

  constructor() {
    this.collection = vscode.languages.createDiagnosticCollection(COLLECTION_ID);
  }

  /**
   * Replace all current diagnostics with the results of a new scan.
   * One warning is created on each side of every duplicate pair so both
   * files show the issue.
   */
  publish(result: ScanResult): void {
    this.collection.clear();

    // Map<absoluteFilePath, Diagnostic[]>
    const diagMap = new Map<string, vscode.Diagnostic[]>();

    for (const pair of result.pairs) {
      const pct = (pair.similarity * 100).toFixed(1);
      addDiagnostic(diagMap, pair.chunkA, pair.chunkB, pct, pair.breakdown);
      addDiagnostic(diagMap, pair.chunkB, pair.chunkA, pct, pair.breakdown);
    }

    for (const [filePath, diags] of diagMap) {
      this.collection.set(vscode.Uri.file(filePath), diags);
    }
  }

  /** Remove all diagnostics (e.g. on user request or deactivation). */
  clear(): void {
    this.collection.clear();
  }

  dispose(): void {
    this.collection.dispose();
  }
}

// ─── helpers ────────────────────────────────────────────────────────────────

/**
 * Build a human-readable breakdown suffix for the diagnostic message.
 * Example: "  [embed:94% tok:88% id:76% struct:82% logic:91%]"
 */
function formatBreakdown(bd: SimilarityBreakdown): string {
  const p = (v: number) => `${(v * 100).toFixed(0)}%`;
  return (
    `  [embed:${p(bd.embedding)} ` +
    `tok:${p(bd.tokens)} ` +
    `id:${p(bd.identifiers)} ` +
    `struct:${p(bd.structure)} ` +
    `logic:${p(bd.logic)}]`
  );
}

function addDiagnostic(
  map: Map<string, vscode.Diagnostic[]>,
  source: CodeChunk,
  target: CodeChunk,
  similarityPct: string,
  breakdown?: SimilarityBreakdown
): void {
  // VS Code lines are 0-based; CodeChunk lines are 1-based.
  const startLine = Math.max(0, source.startLine - 1);
  const endLine = Math.max(startLine, source.endLine - 1);

  const range = new vscode.Range(
    startLine, 0,
    endLine, Number.MAX_SAFE_INTEGER
  );

  const relTarget = vscode.workspace.asRelativePath(target.filePath);

  // Main message — concise, shown in Problems panel
  const msg =
    `[DupCode] "${source.name}" is ${similarityPct}% similar to ` +
    `"${target.name}" in ${relTarget}:${target.startLine}` +
    (breakdown ? formatBreakdown(breakdown) : '');

  const diag = new vscode.Diagnostic(range, msg, vscode.DiagnosticSeverity.Warning);
  diag.source = SOURCE;
  diag.code = {
    value: `${similarityPct}%`,
    target: vscode.Uri.file(target.filePath),
  };

  // Related info links directly to the duplicate location
  diag.relatedInformation = [
    new vscode.DiagnosticRelatedInformation(
      new vscode.Location(
        vscode.Uri.file(target.filePath),
        new vscode.Range(
          Math.max(0, target.startLine - 1), 0,
          Math.max(0, target.endLine - 1), Number.MAX_SAFE_INTEGER
        )
      ),
      breakdown
        ? `Duplicate: "${target.name}" — ` +
          `embed:${(breakdown.embedding * 100).toFixed(0)}% ` +
          `tokens:${(breakdown.tokens * 100).toFixed(0)}% ` +
          `identifiers:${(breakdown.identifiers * 100).toFixed(0)}% ` +
          `structure:${(breakdown.structure * 100).toFixed(0)}% ` +
          `logic:${(breakdown.logic * 100).toFixed(0)}%`
        : `Duplicate: "${target.name}" (${similarityPct}% match)`
    ),
  ];

  const list = map.get(source.filePath) ?? [];
  list.push(diag);
  map.set(source.filePath, list);
}
