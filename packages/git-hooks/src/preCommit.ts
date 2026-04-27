import path from 'node:path';
import { execSync } from 'node:child_process';
import { parseFile } from '@ai-dup-code-agent/parser';
import { embedChunks } from '@ai-dup-code-agent/embeddings';
import { findDuplicatePairs } from '@ai-dup-code-agent/similarity/threshold';
import type { CodeChunk, DuplicatePair, EmbeddingProvider } from '@ai-dup-code-agent/types';
import {
  getStagedFiles,
  getStagedFileContent,
  getPreviousFileContent,
  parseChangedLineRanges,
} from './gitDiff.js';
import type { StagedFile } from './gitDiff.js';
import { processSourceFile } from './testFileManager.js';
import type { TestFileResult } from './testFileManager.js';

/**
 * Options for the pre-commit hook execution.
 */
export interface PreCommitOptions {
  /** Working directory (defaults to process.cwd()) */
  cwd?: string;
  /** Similarity threshold for duplicate detection (0–1) */
  threshold?: number;
  /** Embedding provider to use */
  embeddingProvider?: EmbeddingProvider;
  /** File extensions to consider */
  extensions?: string[];
  /** Whether to auto-generate tests (default true) */
  generateTests?: boolean;
  /** Whether to auto-stage generated test files (default true) */
  autoStageTests?: boolean;
  /** Whether to block commit on duplicates (default false — advisory only) */
  blockOnDuplicates?: boolean;
}

/**
 * Result of the pre-commit hook execution.
 */
export interface PreCommitResult {
  /** Whether the hook passed (commit should proceed) */
  passed: boolean;
  /** Staged files that were analysed */
  stagedFiles: StagedFile[];
  /** Functions that were changed/added */
  changedFunctions: CodeChunk[];
  /** Duplicate pairs found in the changes */
  duplicates: DuplicatePair[];
  /** Test file results (created or updated) */
  testResults: TestFileResult[];
  /** Human-readable summary messages */
  messages: string[];
}

/**
 * Identify which functions in a file were affected by the staged changes.
 * Compares the staged version against HEAD to find new or modified functions.
 */
async function getChangedFunctions(
  stagedFile: StagedFile,
  cwd?: string
): Promise<CodeChunk[]> {
  const stagedContent = getStagedFileContent(stagedFile.filePath, cwd);
  const previousContent = getPreviousFileContent(stagedFile.filePath, cwd);

  // Parse functions from the staged version
  const stagedChunks = await parseFile(stagedFile.filePath);

  // If the file is new, all functions are "changed"
  if (previousContent === null || stagedFile.status === 'A') {
    return stagedChunks;
  }

  // Parse the changed line ranges from the diff
  const changedRanges = parseChangedLineRanges(stagedFile.diff);

  if (changedRanges.length === 0) {
    return stagedChunks; // If we can't parse ranges, consider all functions
  }

  // Find functions that overlap with changed line ranges
  return stagedChunks.filter((chunk) =>
    changedRanges.some(
      ([start, end]) =>
        // Function overlaps with a changed range
        (chunk.startLine <= end && chunk.endLine >= start)
    )
  );
}

/**
 * Run the pre-commit hook: analyse staged changes, detect duplicates,
 * and generate tests for new/modified functions.
 */
export async function runPreCommitHook(
  options: PreCommitOptions = {}
): Promise<PreCommitResult> {
  const {
    cwd,
    threshold = 0.72,
    embeddingProvider = 'local',
    extensions = ['.ts', '.tsx', '.js', '.jsx'],
    generateTests = true,
    autoStageTests = true,
    blockOnDuplicates = false,
  } = options;

  const messages: string[] = [];
  const allChangedFunctions: CodeChunk[] = [];
  const testResults: TestFileResult[] = [];

  // ── Step 1: Get staged files ──────────────────────────────────────────
  const stagedFiles = getStagedFiles(cwd, extensions);

  if (stagedFiles.length === 0) {
    messages.push('No staged source files to analyse.');
    return {
      passed: true,
      stagedFiles,
      changedFunctions: [],
      duplicates: [],
      testResults: [],
      messages,
    };
  }

  messages.push(`Analysing ${stagedFiles.length} staged file(s)...`);

  // ── Step 2: Extract changed functions from each staged file ───────────
  for (const stagedFile of stagedFiles) {
    try {
      const changedFns = await getChangedFunctions(stagedFile, cwd);
      allChangedFunctions.push(...changedFns);

      const relPath = path.relative(process.cwd(), stagedFile.filePath);
      if (changedFns.length > 0) {
        const fnNames = changedFns
          .map((f) => f.name)
          .filter((n) => n !== '<anonymous>' && n !== '<arrow>');
        messages.push(
          `  ${relPath}: ${changedFns.length} function(s) changed` +
          (fnNames.length > 0 ? ` [${fnNames.join(', ')}]` : '')
        );
      }
    } catch (err) {
      const relPath = path.relative(process.cwd(), stagedFile.filePath);
      messages.push(`  ${relPath}: skipped (parse error)`);
    }
  }

  if (allChangedFunctions.length === 0) {
    messages.push('No function-level changes detected.');
    return {
      passed: true,
      stagedFiles,
      changedFunctions: [],
      duplicates: [],
      testResults: [],
      messages,
    };
  }

  messages.push(`\nTotal: ${allChangedFunctions.length} changed function(s) found.`);

  // ── Step 3: Duplicate detection on changed functions ──────────────────
  let duplicates: DuplicatePair[] = [];

  try {
    const embedded = await embedChunks(allChangedFunctions, embeddingProvider);
    duplicates = findDuplicatePairs(embedded, threshold);

    if (duplicates.length > 0) {
      messages.push(`\n⚠️  ${duplicates.length} potential duplicate pair(s) detected:`);
      for (const pair of duplicates) {
        const fileA = path.relative(process.cwd(), pair.chunkA.filePath);
        const fileB = path.relative(process.cwd(), pair.chunkB.filePath);
        const sim = (pair.similarity * 100).toFixed(1);
        messages.push(
          `  • ${pair.chunkA.name} (${fileA}:${pair.chunkA.startLine}) ↔ ` +
          `${pair.chunkB.name} (${fileB}:${pair.chunkB.startLine}) [${sim}%]`
        );
      }
    } else {
      messages.push('\n✅ No duplicates found among changed functions.');
    }
  } catch (err) {
    messages.push('\n⚠️  Duplicate detection skipped due to an error.');
  }

  // ── Step 4: Generate tests for changed functions ──────────────────────
  if (generateTests) {
    messages.push('\n📝 Generating tests for changed functions...');

    // Group changed functions by file
    const byFile = new Map<string, CodeChunk[]>();
    for (const chunk of allChangedFunctions) {
      const existing = byFile.get(chunk.filePath) ?? [];
      existing.push(chunk);
      byFile.set(chunk.filePath, existing);
    }

    for (const [filePath, chunks] of byFile) {
      try {
        const result = processSourceFile(filePath, chunks);
        testResults.push(result);

        const relTestPath = path.relative(process.cwd(), result.testFilePath);
        if (result.testsAdded) {
          if (result.existed) {
            messages.push(
              `  ✏️  Updated: ${relTestPath} (+${result.testCaseCount} test(s) for ${result.functionNames.join(', ')})`
            );
          } else {
            messages.push(
              `  ✨ Created: ${relTestPath} (${result.testCaseCount} test(s) for ${result.functionNames.join(', ')})`
            );
          }

          // Auto-stage the generated test files
          if (autoStageTests) {
            try {
              execSync(`git add "${result.testFilePath}"`, {
                cwd: cwd ?? process.cwd(),
              });
              messages.push(`  📦 Auto-staged: ${relTestPath}`);
            } catch {
              messages.push(`  ⚠️  Could not auto-stage: ${relTestPath}`);
            }
          }
        } else {
          messages.push(`  ⏭️  ${relTestPath}: tests already exist, nothing to add.`);
        }
      } catch (err) {
        const relPath = path.relative(process.cwd(), filePath);
        messages.push(`  ⚠️  ${relPath}: test generation failed`);
      }
    }
  }

  // ── Step 5: Determine pass/fail ───────────────────────────────────────
  const passed = blockOnDuplicates ? duplicates.length === 0 : true;

  if (!passed) {
    messages.push(
      '\n❌ Commit blocked: duplicate code detected. Resolve duplicates before committing.'
    );
  } else {
    messages.push('\n✅ Pre-commit check passed.');
  }

  return {
    passed,
    stagedFiles,
    changedFunctions: allChangedFunctions,
    duplicates,
    testResults,
    messages,
  };
}
