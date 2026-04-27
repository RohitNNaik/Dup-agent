import * as vscode from 'vscode';
import type { ScanOptions } from '@ai-dup-code-agent/types';

const SECTION = 'aiDupCode';

/**
 * Read VS Code settings and return a fully-populated ScanOptions object.
 *
 * API key resolution order (most-to-least secure):
 *   1. process.env.OPENAI_API_KEY — set by extension.ts after reading SecretStorage
 *   2. aiDupCode.openaiApiKey     — legacy plaintext setting (migration target)
 *   3. OPENAI_API_KEY env var     — set externally (CI, terminal, .env loader)
 *
 * The caller (extension.ts) is responsible for injecting the SecretStorage key
 * into process.env before calling this function.
 */
export function getScanOptions(workspaceRoot: string): ScanOptions {
  const cfg = vscode.workspace.getConfiguration(SECTION);

  // Fallback chain for API key (SecretStorage key already in process.env by now)
  const legacyConfigKey = cfg.get<string>('openaiApiKey', '').trim();
  const apiKey = process.env['OPENAI_API_KEY'] || legacyConfigKey;
  if (legacyConfigKey && !process.env['OPENAI_API_KEY']) {
    // Legacy key in settings — inject it so the embeddings package picks it up
    process.env['OPENAI_API_KEY'] = legacyConfigKey;
  }

  const requestedProvider = cfg.get<'openai' | 'local'>('embeddingProvider', 'local');

  // Auto-fallback: if openai is requested but no key is available, use local so
  // scans always work out of the box without user intervention.
  const embeddingProvider: 'openai' | 'local' =
    requestedProvider === 'openai' && !apiKey ? 'local' : requestedProvider;

  return {
    repoPath: workspaceRoot,
    threshold: cfg.get<number>('threshold', 0.72),          // composite threshold (not raw cosine)
    extensions: cfg.get<string[]>('extensions', ['.ts', '.tsx', '.js', '.jsx']),
    excludeDirs: cfg.get<string[]>('excludeDirs', [
      'node_modules', 'dist', 'build', '.git', '.next', 'coverage', 'out',
    ]),
    embeddingProvider,
  };
}

/** Whether auto-scan on file-save is enabled. */
export function isAutoScanEnabled(): boolean {
  return vscode.workspace.getConfiguration(SECTION).get<boolean>('autoScan', true);
}

/** Debounce delay in milliseconds before triggering an auto-scan after save. */
export function getScanDelay(): number {
  return vscode.workspace.getConfiguration(SECTION).get<number>('scanDelay', 3000);
}

/** File extensions that should trigger an auto-scan when saved. */
export function getWatchedExtensions(): string[] {
  return vscode.workspace.getConfiguration(SECTION).get<string[]>(
    'extensions',
    ['.ts', '.tsx', '.js', '.jsx']
  );
}

// ── Test generation settings ────────────────────────────────────────────────

/** Whether auto-stage of generated test files is enabled. */
export function isAutoStageTestsEnabled(): boolean {
  return vscode.workspace.getConfiguration(SECTION).get<boolean>('autoStageTests', true);
}

/** Whether duplicate detection should run alongside test generation. */
export function isDetectDuplicatesEnabled(): boolean {
  return vscode.workspace.getConfiguration(SECTION).get<boolean>('detectDuplicates', true);
}

/** Get the configured test framework, or undefined to auto-detect. */
export function getTestFramework(): 'vitest' | 'jest' | 'node' | undefined {
  const value = vscode.workspace.getConfiguration(SECTION).get<string>('testFramework', 'auto');
  if (value === 'vitest' || value === 'jest' || value === 'node') return value;
  return undefined; // 'auto' → let TestGenManager detect
}

/** Whether auto-generate tests on commit is enabled. */
export function isAutoTestOnCommitEnabled(): boolean {
  return vscode.workspace.getConfiguration(SECTION).get<boolean>('autoTestOnCommit', true);
}

/** Whether auto-generate tests on file save is enabled. */
export function isAutoTestOnSaveEnabled(): boolean {
  return vscode.workspace.getConfiguration(SECTION).get<boolean>('autoTestOnSave', false);
}

/**
 * Build a TestGenOptions object from VS Code settings for the given workspace.
 */
export function getTestGenOptions(workspaceRoot: string): import('./testGenManager').TestGenOptions {
  const cfg = vscode.workspace.getConfiguration(SECTION);
  const requestedProvider = cfg.get<'openai' | 'local'>('embeddingProvider', 'local');
  const apiKey = process.env['OPENAI_API_KEY'] || cfg.get<string>('openaiApiKey', '').trim();
  const embeddingProvider: 'openai' | 'local' =
    requestedProvider === 'openai' && !apiKey ? 'local' : requestedProvider;

  return {
    cwd: workspaceRoot,
    threshold: cfg.get<number>('threshold', 0.72),
    extensions: cfg.get<string[]>('extensions', ['.ts', '.tsx', '.js', '.jsx']),
    embeddingProvider,
    autoStageTests: isAutoStageTestsEnabled(),
    detectDuplicates: isDetectDuplicatesEnabled(),
    testFramework: getTestFramework(),
  };
}
