import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Represents a staged file change detected by git.
 */
export interface StagedFile {
  /** Absolute file path */
  filePath: string;
  /** Git status: A (added), M (modified), D (deleted), R (renamed) */
  status: 'A' | 'M' | 'D' | 'R';
  /** The diff content for this file (added/modified lines) */
  diff: string;
}

/**
 * Represents a changed function extracted from a staged file.
 */
export interface ChangedFunction {
  /** Name of the function */
  name: string;
  /** Full source code of the function */
  code: string;
  /** File path where the function is defined */
  filePath: string;
  /** Start line in the file */
  startLine: number;
  /** End line in the file */
  endLine: number;
  /** Language of the source file */
  language: string;
  /** Whether this is a new function (not present before the change) */
  isNew: boolean;
}

/**
 * Get the repository root directory from a given path.
 */
export function getRepoRoot(cwd?: string): string {
  try {
    const root = execSync('git rev-parse --show-toplevel', {
      cwd: cwd ?? process.cwd(),
      encoding: 'utf-8',
    }).trim();
    return root;
  } catch {
    throw new Error('Not inside a git repository');
  }
}

/**
 * Get the list of staged files (files in the git index ready to be committed).
 * Only includes files with supported extensions.
 */
export function getStagedFiles(
  cwd?: string,
  supportedExtensions: string[] = ['.ts', '.tsx', '.js', '.jsx']
): StagedFile[] {
  const repoRoot = getRepoRoot(cwd);

  let output: string;
  try {
    output = execSync('git diff --cached --name-status', {
      cwd: repoRoot,
      encoding: 'utf-8',
    }).trim();
  } catch {
    return [];
  }

  if (!output) return [];

  const files: StagedFile[] = [];

  for (const line of output.split('\n')) {
    if (!line.trim()) continue;

    const parts = line.split('\t');
    const statusChar = parts[0]?.charAt(0) as StagedFile['status'];
    const relPath = parts[parts.length === 3 ? 2 : 1]; // Handle renames (R\told\tnew)

    if (!relPath) continue;

    const ext = path.extname(relPath).toLowerCase();
    if (!supportedExtensions.includes(ext)) continue;

    // Skip test files — we generate tests, not test tests
    if (/\.(test|spec)\.(ts|tsx|js|jsx)$/.test(relPath)) continue;

    // Skip deleted files
    if (statusChar === 'D') continue;

    const absolutePath = path.resolve(repoRoot, relPath);

    // Get the diff content for this specific file
    let diff = '';
    try {
      diff = execSync(`git diff --cached -- "${relPath}"`, {
        cwd: repoRoot,
        encoding: 'utf-8',
      }).trim();
    } catch {
      // If diff fails, continue without diff content
    }

    files.push({
      filePath: absolutePath,
      status: statusChar,
      diff,
    });
  }

  return files;
}

/**
 * Get the staged version of a file's content (what will be committed).
 * Falls back to reading the file from disk if git show fails.
 */
export function getStagedFileContent(filePath: string, cwd?: string): string {
  const repoRoot = getRepoRoot(cwd);
  const relPath = path.relative(repoRoot, filePath);

  try {
    return execSync(`git show ":${relPath}"`, {
      cwd: repoRoot,
      encoding: 'utf-8',
    });
  } catch {
    // Fallback: read from disk (file might be newly added and not yet in index)
    return fs.readFileSync(filePath, 'utf-8');
  }
}

/**
 * Get the previous version of a file (before staged changes).
 * Returns null if the file is newly added.
 */
export function getPreviousFileContent(filePath: string, cwd?: string): string | null {
  const repoRoot = getRepoRoot(cwd);
  const relPath = path.relative(repoRoot, filePath);

  try {
    return execSync(`git show "HEAD:${relPath}"`, {
      cwd: repoRoot,
      encoding: 'utf-8',
    });
  } catch {
    // File doesn't exist in HEAD (newly added)
    return null;
  }
}

/**
 * Parse added lines from a unified diff to identify line ranges that changed.
 * Returns an array of [startLine, endLine] tuples in the new file.
 */
export function parseChangedLineRanges(diff: string): Array<[number, number]> {
  const ranges: Array<[number, number]> = [];
  const lines = diff.split('\n');

  let currentNewLine = 0;
  let rangeStart = -1;

  for (const line of lines) {
    // Parse hunk headers: @@ -oldStart,oldCount +newStart,newCount @@
    const hunkMatch = line.match(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/);
    if (hunkMatch) {
      // Close any open range
      if (rangeStart !== -1) {
        ranges.push([rangeStart, currentNewLine - 1]);
        rangeStart = -1;
      }
      currentNewLine = parseInt(hunkMatch[1]!, 10);
      continue;
    }

    if (line.startsWith('+++') || line.startsWith('---') || line.startsWith('diff')) {
      continue;
    }

    if (line.startsWith('+')) {
      // Added line
      if (rangeStart === -1) rangeStart = currentNewLine;
      currentNewLine++;
    } else if (line.startsWith('-')) {
      // Removed line — close any open range
      if (rangeStart !== -1) {
        ranges.push([rangeStart, currentNewLine - 1]);
        rangeStart = -1;
      }
      // Removed lines don't advance the new-file line counter
    } else if (line.startsWith(' ') || line === '') {
      // Context line
      if (rangeStart !== -1) {
        ranges.push([rangeStart, currentNewLine - 1]);
        rangeStart = -1;
      }
      currentNewLine++;
    }
  }

  // Close any trailing open range
  if (rangeStart !== -1) {
    ranges.push([rangeStart, currentNewLine - 1]);
  }

  return ranges;
}
