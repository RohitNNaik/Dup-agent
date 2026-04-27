import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  analyzeParameters,
  isAsyncFunction,
  detectReturnType,
  hasErrorHandling,
  generateTestCasesForFunction,
  generateTestSuite,
  generateAppendableTests,
} from '../src/testGenerator.js';
import type { CodeChunk } from '@ai-dup-code-agent/types';

// ─── Helper: create a mock CodeChunk ────────────────────────────────────────

function mockChunk(overrides: Partial<CodeChunk> = {}): CodeChunk {
  return {
    id: 'test-file.ts::testFn::1',
    filePath: '/src/test-file.ts',
    name: 'testFn',
    code: 'function testFn(a: string, b: number): boolean {\n  return a.length > b;\n}',
    startLine: 1,
    endLine: 3,
    language: 'typescript',
    ...overrides,
  };
}

// ─── analyzeParameters ──────────────────────────────────────────────────────

describe('analyzeParameters', () => {
  it('should extract typed parameters from a function declaration', () => {
    const code = 'function add(a: number, b: number): number { return a + b; }';
    const params = analyzeParameters(code);
    assert.strictEqual(params.length, 2);
    assert.deepStrictEqual(params[0], { name: 'a', type: 'number', defaultValue: '42' });
    assert.deepStrictEqual(params[1], { name: 'b', type: 'number', defaultValue: '42' });
  });

  it('should extract string parameters', () => {
    const code = 'function greet(name: string) { return name; }';
    const params = analyzeParameters(code);
    assert.strictEqual(params.length, 1);
    assert.strictEqual(params[0]!.type, 'string');
    assert.strictEqual(params[0]!.defaultValue, "'test-value'");
  });

  it('should handle parameters with defaults', () => {
    const code = 'function process(count: number = 10) { return count; }';
    const params = analyzeParameters(code);
    assert.strictEqual(params.length, 1);
    assert.strictEqual(params[0]!.defaultValue, '10');
  });

  it('should handle boolean parameters', () => {
    const code = 'function toggle(enabled: boolean) { return !enabled; }';
    const params = analyzeParameters(code);
    assert.strictEqual(params.length, 1);
    assert.strictEqual(params[0]!.type, 'boolean');
  });

  it('should handle arrow function parameters', () => {
    const code = 'const calc = (x: number, y: number) => x + y;';
    const params = analyzeParameters(code);
    assert.strictEqual(params.length, 2);
  });

  it('should return empty for no parameters', () => {
    const code = 'function noArgs() { return 42; }';
    const params = analyzeParameters(code);
    assert.strictEqual(params.length, 0);
  });

  it('should handle array parameter types', () => {
    const code = 'function sum(values: number[]) { return values.reduce((a,b)=>a+b,0); }';
    const params = analyzeParameters(code);
    assert.strictEqual(params.length, 1);
    assert.strictEqual(params[0]!.type, 'array');
    assert.strictEqual(params[0]!.defaultValue, '[]');
  });

  it('should handle destructured parameters', () => {
    const code = 'function create({ name, age }: UserInput) { }';
    const params = analyzeParameters(code);
    assert.strictEqual(params.length, 1);
    assert.strictEqual(params[0]!.type, 'object');
  });
});

// ─── isAsyncFunction ────────────────────────────────────────────────────────

describe('isAsyncFunction', () => {
  it('should detect async function declarations', () => {
    assert.strictEqual(isAsyncFunction('async function fetchData() { }'), true);
  });

  it('should detect async arrow functions', () => {
    assert.strictEqual(isAsyncFunction('const fetch = async () => { }'), true);
  });

  it('should return false for non-async functions', () => {
    assert.strictEqual(isAsyncFunction('function compute() { return 42; }'), false);
  });

  it('should return false for empty string', () => {
    assert.strictEqual(isAsyncFunction(''), false);
  });
});

// ─── detectReturnType ───────────────────────────────────────────────────────

describe('detectReturnType', () => {
  it('should detect void return type', () => {
    const code = 'function log(msg: string): void {\n  console.log(msg);\n}';
    assert.strictEqual(detectReturnType(code), 'void');
  });

  it('should detect boolean return type', () => {
    const code = 'function isValid(x: number): boolean {\n  return x > 0;\n}';
    assert.strictEqual(detectReturnType(code), 'boolean');
  });

  it('should detect array return type', () => {
    const code = 'function getItems(): string[] {\n  return ["a"];\n}';
    assert.strictEqual(detectReturnType(code), 'array');
  });

  it('should detect promise return type for async functions', () => {
    const code = 'async function fetchData(): Promise<string> {\n  return await fetch();\n}';
    assert.strictEqual(detectReturnType(code), 'promise');
  });

  it('should detect value return type when return exists but no annotation', () => {
    const code = 'function calc(a, b) {\n  return a + b;\n}';
    assert.strictEqual(detectReturnType(code), 'value');
  });

  it('should detect void when no return statement exists', () => {
    const code = 'function sideEffect() {\n  console.log("done");\n}';
    assert.strictEqual(detectReturnType(code), 'void');
  });
});

// ─── hasErrorHandling ───────────────────────────────────────────────────────

describe('hasErrorHandling', () => {
  it('should detect try-catch blocks', () => {
    const code = 'function safe() {\n  try { parse(); } catch(e) { }\n}';
    assert.strictEqual(hasErrorHandling(code), true);
  });

  it('should detect throw statements', () => {
    const code = 'function validate(x) {\n  if (!x) throw new Error("invalid");\n}';
    assert.strictEqual(hasErrorHandling(code), true);
  });

  it('should return false when no error handling present', () => {
    const code = 'function add(a, b) {\n  return a + b;\n}';
    assert.strictEqual(hasErrorHandling(code), false);
  });
});

// ─── generateTestCasesForFunction ───────────────────────────────────────────

describe('generateTestCasesForFunction', () => {
  it('should generate test cases for a simple function', () => {
    const chunk = mockChunk();
    const cases = generateTestCasesForFunction(chunk, './test-file');
    assert.ok(cases.length > 0);
    assert.strictEqual(cases[0]!.functionName, 'testFn');
  });

  it('should generate a return-value test for non-void functions', () => {
    const chunk = mockChunk({
      code: 'function add(a: number, b: number): number {\n  return a + b;\n}',
      name: 'add',
    });
    const cases = generateTestCasesForFunction(chunk, './math');
    const returnTest = cases.find((c) => c.testName.includes('return'));
    assert.ok(returnTest, 'should have a return-value test');
    assert.ok(returnTest.testCode.includes('toBeDefined'));
  });

  it('should generate an error-handling test for functions with try/catch', () => {
    const chunk = mockChunk({
      code: 'function safeParse(json: string) {\n  try { return JSON.parse(json); } catch(e) { return null; }\n}',
      name: 'safeParse',
    });
    const cases = generateTestCasesForFunction(chunk, './parser');
    const errorTest = cases.find((c) => c.testName.includes('error'));
    assert.ok(errorTest, 'should have an error-handling test');
  });

  it('should generate async tests for async functions', () => {
    const chunk = mockChunk({
      code: 'async function fetchUser(id: string): Promise<User> {\n  return await db.find(id);\n}',
      name: 'fetchUser',
    });
    const cases = generateTestCasesForFunction(chunk, './user');
    assert.ok(cases.length > 0);
    assert.ok(cases[0]!.testCode.includes('async'));
  });

  it('should skip anonymous functions', () => {
    const chunk = mockChunk({ name: '<anonymous>' });
    const cases = generateTestCasesForFunction(chunk, './file');
    assert.strictEqual(cases.length, 0);
  });

  it('should skip arrow functions with no meaningful name', () => {
    const chunk = mockChunk({ name: '<arrow>' });
    const cases = generateTestCasesForFunction(chunk, './file');
    assert.strictEqual(cases.length, 0);
  });

  it('should generate edge-case test for functions with parameters', () => {
    const chunk = mockChunk({
      code: 'function validate(input: string, max: number): boolean {\n  return input.length <= max;\n}',
      name: 'validate',
    });
    const cases = generateTestCasesForFunction(chunk, './validate');
    const edgeTest = cases.find((c) => c.testName.includes('edge'));
    assert.ok(edgeTest, 'should have an edge-case test');
  });

  it('should generate boolean assertion for boolean return types', () => {
    const chunk = mockChunk({
      code: 'function isValid(x: number): boolean {\n  return x > 0;\n}',
      name: 'isValid',
    });
    const cases = generateTestCasesForFunction(chunk, './check');
    const boolTest = cases.find((c) => c.testName.includes('boolean'));
    assert.ok(boolTest, 'should have a boolean test');
    assert.ok(boolTest.testCode.includes("'boolean'"));
  });

  it('should generate array assertion for array return types', () => {
    const chunk = mockChunk({
      code: 'function getNames(): string[] {\n  return ["alice"];\n}',
      name: 'getNames',
    });
    const cases = generateTestCasesForFunction(chunk, './names');
    const arrTest = cases.find((c) => c.testName.includes('array'));
    assert.ok(arrTest, 'should have an array test');
    assert.ok(arrTest.testCode.includes('Array.isArray'));
  });
});

// ─── generateTestSuite ──────────────────────────────────────────────────────

describe('generateTestSuite', () => {
  it('should generate a complete test suite with imports and describe blocks', () => {
    const chunks: CodeChunk[] = [
      mockChunk({ name: 'add', code: 'function add(a: number, b: number): number { return a + b; }' }),
      mockChunk({ name: 'subtract', code: 'function subtract(a: number, b: number): number { return a - b; }' }),
    ];

    const suite = generateTestSuite(chunks, '/src/math.ts', './math');

    assert.ok(suite.content.includes("import { describe, it, expect } from 'vitest'"));
    assert.ok(suite.content.includes("import { add, subtract } from './math'"));
    assert.ok(suite.content.includes("describe('add'"));
    assert.ok(suite.content.includes("describe('subtract'"));
    assert.ok(suite.testCases.length > 0);
  });

  it('should return empty suite for only anonymous functions', () => {
    const chunks: CodeChunk[] = [mockChunk({ name: '<anonymous>' })];
    const suite = generateTestSuite(chunks, '/src/file.ts', './file');
    assert.strictEqual(suite.testCases.length, 0);
  });
});

// ─── generateAppendableTests ────────────────────────────────────────────────

describe('generateAppendableTests', () => {
  it('should skip functions that already have tests', () => {
    const chunks: CodeChunk[] = [
      mockChunk({ name: 'existingFn', code: 'function existingFn(): void {}' }),
    ];
    const existingContent = "describe('existingFn', () => { it('should work', () => {}); });";

    const { newTestBlocks } = generateAppendableTests(chunks, '/src/file.ts', './file', existingContent);
    assert.strictEqual(newTestBlocks, '');
  });

  it('should generate tests for new functions not in existing file', () => {
    const chunks: CodeChunk[] = [
      mockChunk({ name: 'newFunction', code: 'function newFunction(x: number): number { return x * 2; }' }),
    ];
    const existingContent = "describe('oldFunction', () => { it('should work', () => {}); });";

    const { newTestBlocks, newImports } = generateAppendableTests(chunks, '/src/file.ts', './file', existingContent);
    assert.ok(newTestBlocks.includes("describe('newFunction'"));
    assert.ok(newImports.includes('newFunction'));
  });

  it('should not add imports for names already present', () => {
    const chunks: CodeChunk[] = [
      mockChunk({ name: 'helperFn', code: 'function helperFn(): string { return ""; }' }),
    ];
    const existingContent = "import { helperFn } from './file';\ndescribe('otherFn', () => {});";

    const { newImports } = generateAppendableTests(chunks, '/src/file.ts', './file', existingContent);
    assert.ok(!newImports.includes('helperFn'));
  });
});
