import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { runPreCommitHook } from '../src/preCommit.js';
import type { PreCommitResult } from '../src/preCommit.js';

// ─── Pre-commit hook tests ──────────────────────────────────────────────────

describe('runPreCommitHook', () => {
  it('should be importable and callable', () => {
    assert.strictEqual(typeof runPreCommitHook, 'function');
  });

  it('should return a PreCommitResult with expected shape', async () => {
    const result: PreCommitResult = await runPreCommitHook({
      generateTests: false,
    });

    assert.ok('passed' in result);
    assert.ok('stagedFiles' in result);
    assert.ok('changedFunctions' in result);
    assert.ok('duplicates' in result);
    assert.ok('testResults' in result);
    assert.ok('messages' in result);
    assert.strictEqual(typeof result.passed, 'boolean');
    assert.ok(Array.isArray(result.stagedFiles));
    assert.ok(Array.isArray(result.changedFunctions));
    assert.ok(Array.isArray(result.duplicates));
    assert.ok(Array.isArray(result.testResults));
    assert.ok(Array.isArray(result.messages));
  });

  it('should pass when there are no staged files', async () => {
    const result = await runPreCommitHook({
      generateTests: false,
    });

    assert.strictEqual(result.passed, true);
    assert.ok(result.messages.some((m) => m.includes('No staged source files')));
  });

  it('should respect the generateTests=false option', async () => {
    const result = await runPreCommitHook({
      generateTests: false,
    });

    assert.strictEqual(result.testResults.length, 0);
  });

  it('should accept custom threshold option', async () => {
    const result = await runPreCommitHook({
      threshold: 0.95,
      generateTests: false,
    });

    assert.strictEqual(result.passed, true);
  });

  it('should accept custom extensions option', async () => {
    const result = await runPreCommitHook({
      extensions: ['.ts', '.js'],
      generateTests: false,
    });

    assert.strictEqual(result.passed, true);
  });

  it('should accept custom embeddingProvider option', async () => {
    const result = await runPreCommitHook({
      embeddingProvider: 'local',
      generateTests: false,
    });

    assert.strictEqual(result.passed, true);
  });
});

// ─── PreCommitOptions defaults ──────────────────────────────────────────────

describe('PreCommitOptions defaults', () => {
  it('should default to passing with no staged files', async () => {
    const result = await runPreCommitHook({
      generateTests: false,
    });
    assert.strictEqual(result.passed, true);
  });

  it('should default to generating tests (no error without staged files)', async () => {
    const result = await runPreCommitHook();
    assert.strictEqual(result.passed, true);
  });
});
