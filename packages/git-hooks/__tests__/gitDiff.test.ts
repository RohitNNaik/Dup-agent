import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { parseChangedLineRanges, getRepoRoot, getStagedFiles, getStagedFileContent, getPreviousFileContent } from '../src/gitDiff.js';

// ─── Unit tests for gitDiff module ──────────────────────────────────────────

describe('parseChangedLineRanges', () => {
  it('should parse a simple single-hunk diff with added lines', () => {
    const diff = [
      'diff --git a/src/utils.ts b/src/utils.ts',
      '--- a/src/utils.ts',
      '+++ b/src/utils.ts',
      '@@ -1,3 +1,5 @@',
      ' const a = 1;',
      '+const b = 2;',
      '+const c = 3;',
      ' const d = 4;',
      ' const e = 5;',
    ].join('\n');

    const ranges = parseChangedLineRanges(diff);
    assert.deepStrictEqual(ranges, [[2, 3]]);
  });

  it('should parse a diff with multiple hunks', () => {
    const diff = [
      'diff --git a/src/index.ts b/src/index.ts',
      '--- a/src/index.ts',
      '+++ b/src/index.ts',
      '@@ -1,3 +1,4 @@',
      ' line1',
      '+added1',
      ' line2',
      ' line3',
      '@@ -10,3 +11,5 @@',
      ' line10',
      '+added2',
      '+added3',
      ' line12',
    ].join('\n');

    const ranges = parseChangedLineRanges(diff);
    assert.strictEqual(ranges.length, 2);
    assert.deepStrictEqual(ranges[0], [2, 2]);
    assert.deepStrictEqual(ranges[1], [12, 13]);
  });

  it('should handle a diff with only removed lines (no added ranges)', () => {
    const diff = [
      'diff --git a/src/utils.ts b/src/utils.ts',
      '--- a/src/utils.ts',
      '+++ b/src/utils.ts',
      '@@ -1,5 +1,3 @@',
      ' const a = 1;',
      '-const b = 2;',
      '-const c = 3;',
      ' const d = 4;',
      ' const e = 5;',
    ].join('\n');

    const ranges = parseChangedLineRanges(diff);
    assert.deepStrictEqual(ranges, []);
  });

  it('should handle an empty diff', () => {
    const ranges = parseChangedLineRanges('');
    assert.deepStrictEqual(ranges, []);
  });

  it('should handle interleaved additions and deletions', () => {
    const diff = [
      'diff --git a/src/calc.ts b/src/calc.ts',
      '--- a/src/calc.ts',
      '+++ b/src/calc.ts',
      '@@ -1,5 +1,5 @@',
      ' function calc() {',
      '-  return a + b;',
      '+  return x + y;',
      ' }',
      ' ',
      '-const old = 1;',
      '+const updated = 2;',
    ].join('\n');

    const ranges = parseChangedLineRanges(diff);
    assert.strictEqual(ranges.length, 2);
    assert.deepStrictEqual(ranges[0], [2, 2]);
    assert.deepStrictEqual(ranges[1], [5, 5]);
  });

  it('should handle a new file (all lines are additions)', () => {
    const diff = [
      'diff --git a/src/newFile.ts b/src/newFile.ts',
      '--- /dev/null',
      '+++ b/src/newFile.ts',
      '@@ -0,0 +1,4 @@',
      '+export function hello() {',
      '+  return "world";',
      '+}',
      '+',
    ].join('\n');

    const ranges = parseChangedLineRanges(diff);
    assert.deepStrictEqual(ranges, [[1, 4]]);
  });

  it('should handle consecutive added lines forming a single range', () => {
    const diff = [
      'diff --git a/src/file.ts b/src/file.ts',
      '--- a/src/file.ts',
      '+++ b/src/file.ts',
      '@@ -5,2 +5,7 @@',
      ' existingLine;',
      '+newLine1;',
      '+newLine2;',
      '+newLine3;',
      '+newLine4;',
      '+newLine5;',
      ' anotherExisting;',
    ].join('\n');

    const ranges = parseChangedLineRanges(diff);
    assert.deepStrictEqual(ranges, [[6, 10]]);
  });
});

describe('getRepoRoot', () => {
  it('should return a non-empty string inside a git repo', () => {
    const root = getRepoRoot();
    assert.strictEqual(typeof root, 'string');
    assert.ok(root.length > 0);
  });
});

describe('module exports', () => {
  it('getStagedFiles should be a function', () => {
    assert.strictEqual(typeof getStagedFiles, 'function');
  });

  it('getStagedFileContent should be a function', () => {
    assert.strictEqual(typeof getStagedFileContent, 'function');
  });

  it('getPreviousFileContent should be a function', () => {
    assert.strictEqual(typeof getPreviousFileContent, 'function');
  });
});
