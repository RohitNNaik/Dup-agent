import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {
  findExistingTestFile,
  getNewTestFilePath,
  computeImportPath,
  createNewTestFile,
  addTestsToExistingFile,
  processSourceFile,
} from '../src/testFileManager.js';
import type { CodeChunk } from '@ai-dup-code-agent/types';

// ─── Helper: temp directories ───────────────────────────────────────────────

let tmpDir: string;

function mockChunk(overrides: Partial<CodeChunk> = {}): CodeChunk {
  return {
    id: 'file.ts::fn::1',
    filePath: path.join(tmpDir, 'src', 'utils.ts'),
    name: 'processData',
    code: 'function processData(input: string): string {\n  return input.trim();\n}',
    startLine: 1,
    endLine: 3,
    language: 'typescript',
    ...overrides,
  };
}

before(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'git-hooks-test-'));
  fs.mkdirSync(path.join(tmpDir, 'src'), { recursive: true });
});

after(() => {
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

// ─── findExistingTestFile ───────────────────────────────────────────────────

describe('findExistingTestFile', () => {
  it('should find a co-located .test.ts file', () => {
    const srcFile = path.join(tmpDir, 'src', 'utils.ts');
    const testFile = path.join(tmpDir, 'src', 'utils.test.ts');
    fs.writeFileSync(srcFile, 'export function util() {}');
    fs.writeFileSync(testFile, 'test("works", () => {})');

    const found = findExistingTestFile(srcFile);
    assert.strictEqual(found, testFile);

    // Cleanup
    fs.unlinkSync(testFile);
  });

  it('should find a co-located .spec.ts file', () => {
    const srcFile = path.join(tmpDir, 'src', 'utils.ts');
    const specFile = path.join(tmpDir, 'src', 'utils.spec.ts');
    fs.writeFileSync(srcFile, 'export function util() {}');
    fs.writeFileSync(specFile, 'test("works", () => {})');

    const found = findExistingTestFile(srcFile);
    assert.strictEqual(found, specFile);

    fs.unlinkSync(specFile);
  });

  it('should find a test file in __tests__ directory', () => {
    const srcFile = path.join(tmpDir, 'src', 'utils.ts');
    const testsDir = path.join(tmpDir, 'src', '__tests__');
    fs.mkdirSync(testsDir, { recursive: true });
    const testFile = path.join(testsDir, 'utils.test.ts');
    fs.writeFileSync(srcFile, 'export function util() {}');
    fs.writeFileSync(testFile, 'test("works", () => {})');

    const found = findExistingTestFile(srcFile);
    assert.strictEqual(found, testFile);

    fs.unlinkSync(testFile);
    fs.rmdirSync(testsDir);
  });

  it('should return null when no test file exists', () => {
    const srcFile = path.join(tmpDir, 'src', 'notest.ts');
    fs.writeFileSync(srcFile, 'export function notest() {}');

    const found = findExistingTestFile(srcFile);
    assert.strictEqual(found, null);

    fs.unlinkSync(srcFile);
  });
});

// ─── getNewTestFilePath ─────────────────────────────────────────────────────

describe('getNewTestFilePath', () => {
  it('should create path in __tests__ directory with .test.ts extension', () => {
    const srcFile = path.join(tmpDir, 'src', 'utils.ts');
    const result = getNewTestFilePath(srcFile);
    assert.strictEqual(result, path.join(tmpDir, 'src', '__tests__', 'utils.test.ts'));
  });

  it('should preserve .tsx extension for React components', () => {
    const srcFile = path.join(tmpDir, 'src', 'Button.tsx');
    const result = getNewTestFilePath(srcFile);
    assert.strictEqual(result, path.join(tmpDir, 'src', '__tests__', 'Button.test.tsx'));
  });

  it('should handle .js files', () => {
    const srcFile = path.join(tmpDir, 'src', 'helpers.js');
    const result = getNewTestFilePath(srcFile);
    assert.strictEqual(result, path.join(tmpDir, 'src', '__tests__', 'helpers.test.ts'));
  });
});

// ─── computeImportPath ──────────────────────────────────────────────────────

describe('computeImportPath', () => {
  it('should compute relative import from __tests__ to sibling src', () => {
    const testFile = path.join(tmpDir, 'src', '__tests__', 'utils.test.ts');
    const srcFile = path.join(tmpDir, 'src', 'utils.ts');
    const result = computeImportPath(testFile, srcFile);
    assert.strictEqual(result, '../utils');
  });

  it('should compute relative import for co-located files', () => {
    const testFile = path.join(tmpDir, 'src', 'utils.test.ts');
    const srcFile = path.join(tmpDir, 'src', 'utils.ts');
    const result = computeImportPath(testFile, srcFile);
    assert.strictEqual(result, './utils');
  });
});

// ─── createNewTestFile ──────────────────────────────────────────────────────

describe('createNewTestFile', () => {
  it('should create a new test file with generated test cases', () => {
    const srcFile = path.join(tmpDir, 'src', 'math.ts');
    fs.writeFileSync(srcFile, 'export function add(a: number, b: number) { return a + b; }');

    const chunk = mockChunk({
      filePath: srcFile,
      name: 'add',
      code: 'function add(a: number, b: number): number {\n  return a + b;\n}',
    });

    const result = createNewTestFile(srcFile, [chunk]);

    assert.strictEqual(result.testsAdded, true);
    assert.strictEqual(result.existed, false);
    assert.ok(result.testCaseCount > 0);
    assert.ok(fs.existsSync(result.testFilePath));

    const content = fs.readFileSync(result.testFilePath, 'utf-8');
    assert.ok(content.includes("describe('add'"));

    // Cleanup
    fs.rmSync(path.dirname(result.testFilePath), { recursive: true, force: true });
  });

  it('should return no tests added for only anonymous chunks', () => {
    const srcFile = path.join(tmpDir, 'src', 'anon.ts');
    fs.writeFileSync(srcFile, '');

    const chunk = mockChunk({ filePath: srcFile, name: '<anonymous>' });
    const result = createNewTestFile(srcFile, [chunk]);
    assert.strictEqual(result.testsAdded, false);
  });
});

// ─── addTestsToExistingFile ─────────────────────────────────────────────────

describe('addTestsToExistingFile', () => {
  it('should add new test cases to an existing test file', () => {
    const srcFile = path.join(tmpDir, 'src', 'svc.ts');
    const testFile = path.join(tmpDir, 'src', 'svc.test.ts');

    fs.writeFileSync(srcFile, 'export function existing() {} export function newFn() {}');
    fs.writeFileSync(testFile, [
      "import { describe, it, expect } from 'vitest';",
      "import { existing } from './svc';",
      '',
      "describe('existing', () => {",
      "  it('should work', () => { expect(true).toBe(true); });",
      '});',
    ].join('\n'));

    const chunk = mockChunk({
      filePath: srcFile,
      name: 'newFn',
      code: 'function newFn(x: number): number {\n  return x + 1;\n}',
    });

    const result = addTestsToExistingFile(testFile, [chunk], srcFile);

    assert.strictEqual(result.testsAdded, true);
    assert.strictEqual(result.existed, true);

    const content = fs.readFileSync(testFile, 'utf-8');
    assert.ok(content.includes("describe('newFn'"));
    assert.ok(content.includes("describe('existing'")); // Original tests preserved

    // Cleanup
    fs.unlinkSync(testFile);
  });

  it('should not duplicate tests for functions that already have tests', () => {
    const srcFile = path.join(tmpDir, 'src', 'dup.ts');
    const testFile = path.join(tmpDir, 'src', 'dup.test.ts');

    fs.writeFileSync(srcFile, '');
    fs.writeFileSync(testFile, [
      "import { describe, it, expect } from 'vitest';",
      "import { myFn } from './dup';",
      '',
      "describe('myFn', () => {",
      "  it('already tested', () => {});",
      '});',
    ].join('\n'));

    const chunk = mockChunk({ filePath: srcFile, name: 'myFn', code: 'function myFn() {}' });

    const result = addTestsToExistingFile(testFile, [chunk], srcFile);
    assert.strictEqual(result.testsAdded, false);
    assert.strictEqual(result.testCaseCount, 0);

    fs.unlinkSync(testFile);
  });
});

// ─── processSourceFile ──────────────────────────────────────────────────────

describe('processSourceFile', () => {
  it('should create a new test file when no existing test is found', () => {
    const srcFile = path.join(tmpDir, 'src', 'brand-new.ts');
    fs.writeFileSync(srcFile, 'export function compute() {}');

    const chunk = mockChunk({
      filePath: srcFile,
      name: 'compute',
      code: 'function compute(val: number): number {\n  return val * 2;\n}',
    });

    const result = processSourceFile(srcFile, [chunk]);
    assert.strictEqual(result.testsAdded, true);
    assert.strictEqual(result.existed, false);
    assert.ok(fs.existsSync(result.testFilePath));

    fs.rmSync(path.dirname(result.testFilePath), { recursive: true, force: true });
  });

  it('should return no tests for only anonymous functions', () => {
    const srcFile = path.join(tmpDir, 'src', 'anon2.ts');
    fs.writeFileSync(srcFile, '');

    const chunk = mockChunk({ filePath: srcFile, name: '<arrow>' });
    const result = processSourceFile(srcFile, [chunk]);
    assert.strictEqual(result.testsAdded, false);
  });
});
