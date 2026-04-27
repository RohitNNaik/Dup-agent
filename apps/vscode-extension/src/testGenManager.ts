import * as vscode from 'vscode';
import { execSync } from 'node:child_process';
import path from 'node:path';
import fs from 'node:fs';
import type { Logger } from './logger';
import type { CodeChunk, DuplicatePair, EmbeddingProvider } from '@ai-dup-code-agent/types';

// ── Types ────────────────────────────────────────────────────────────────────

export interface StagedFile {
  filePath: string;
  status: 'A' | 'M' | 'D' | 'R';
  diff: string;
}

export interface TestFileResult {
  testFilePath: string;
  existed: boolean;
  testsAdded: boolean;
  testCaseCount: number;
  functionNames: string[];
}

export interface TestGenOptions {
  /** Working directory (workspace root) */
  cwd: string;
  /** Similarity threshold */
  threshold?: number;
  /** Embedding provider */
  embeddingProvider?: EmbeddingProvider;
  /** File extensions to consider */
  extensions?: string[];
  /** Whether to auto-stage generated tests */
  autoStageTests?: boolean;
  /** Whether to detect duplicates alongside test gen */
  detectDuplicates?: boolean;
  /** Test framework: 'vitest' | 'jest' | 'node' */
  testFramework?: 'vitest' | 'jest' | 'node';
}

export interface TestGenResult {
  stagedFiles: StagedFile[];
  changedFunctions: CodeChunk[];
  duplicates: DuplicatePair[];
  testResults: TestFileResult[];
  messages: string[];
}

// ── Git helpers (inline — avoid importing git-hooks package at module level) ─

function getRepoRoot(cwd: string): string {
  try {
    return execSync('git rev-parse --show-toplevel', {
      cwd,
      encoding: 'utf-8',
    }).trim();
  } catch {
    throw new Error('Not inside a git repository');
  }
}

function getStagedFiles(
  cwd: string,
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
    const relPath = parts[parts.length === 3 ? 2 : 1]; // Handle renames

    if (!relPath) continue;

    const ext = path.extname(relPath).toLowerCase();
    if (!supportedExtensions.includes(ext)) continue;

    // Skip test files
    if (/\.(test|spec)\.(ts|tsx|js|jsx)$/.test(relPath)) continue;
    // Skip deleted files
    if (statusChar === 'D') continue;

    const absolutePath = path.resolve(repoRoot, relPath);

    let diff = '';
    try {
      diff = execSync(`git diff --cached -- "${relPath}"`, {
        cwd: repoRoot,
        encoding: 'utf-8',
      }).trim();
    } catch {
      // If diff fails, continue without diff content
    }

    files.push({ filePath: absolutePath, status: statusChar, diff });
  }

  return files;
}

function getChangedFilesFromLastCommit(
  cwd: string,
  supportedExtensions: string[] = ['.ts', '.tsx', '.js', '.jsx']
): StagedFile[] {
  const repoRoot = getRepoRoot(cwd);

  let output: string;
  try {
    output = execSync('git diff --name-status HEAD~1 HEAD', {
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
    const relPath = parts[parts.length === 3 ? 2 : 1];

    if (!relPath) continue;

    const ext = path.extname(relPath).toLowerCase();
    if (!supportedExtensions.includes(ext)) continue;

    if (/\.(test|spec)\.(ts|tsx|js|jsx)$/.test(relPath)) continue;
    if (statusChar === 'D') continue;

    const absolutePath = path.resolve(repoRoot, relPath);

    let diff = '';
    try {
      diff = execSync(`git diff HEAD~1 HEAD -- "${relPath}"`, {
        cwd: repoRoot,
        encoding: 'utf-8',
      }).trim();
    } catch {
      // continue without diff content
    }

    files.push({ filePath: absolutePath, status: statusChar, diff });
  }

  return files;
}

function parseChangedLineRanges(diff: string): Array<[number, number]> {
  const ranges: Array<[number, number]> = [];
  const lines = diff.split('\n');

  let currentNewLine = 0;
  let rangeStart = -1;

  for (const line of lines) {
    const hunkMatch = line.match(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/);
    if (hunkMatch) {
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
      if (rangeStart === -1) rangeStart = currentNewLine;
      currentNewLine++;
    } else if (line.startsWith('-')) {
      if (rangeStart !== -1) {
        ranges.push([rangeStart, currentNewLine - 1]);
        rangeStart = -1;
      }
    } else if (line.startsWith(' ') || line === '') {
      if (rangeStart !== -1) {
        ranges.push([rangeStart, currentNewLine - 1]);
        rangeStart = -1;
      }
      currentNewLine++;
    }
  }

  if (rangeStart !== -1) {
    ranges.push([rangeStart, currentNewLine - 1]);
  }

  return ranges;
}

// ── Test file management (inline — adapted from testFileManager.ts) ──────────

function findExistingTestFile(sourceFilePath: string): string | null {
  const dir = path.dirname(sourceFilePath);
  const ext = path.extname(sourceFilePath);
  const baseName = path.basename(sourceFilePath, ext);
  const testExt = ext === '.tsx' || ext === '.jsx' ? ext : '.ts';

  const candidates = [
    path.join(dir, `${baseName}.test${testExt}`),
    path.join(dir, `${baseName}.spec${testExt}`),
    path.join(dir, `${baseName}.test${ext}`),
    path.join(dir, `${baseName}.spec${ext}`),
    path.join(dir, '__tests__', `${baseName}.test${testExt}`),
    path.join(dir, '__tests__', `${baseName}.spec${testExt}`),
    path.join(dir, '__tests__', `${baseName}.test${ext}`),
    path.join(dir, '__tests__', `${baseName}.spec${ext}`),
    path.join(dir, 'test', `${baseName}.test${testExt}`),
    path.join(dir, 'tests', `${baseName}.test${testExt}`),
    path.join(dir, 'test', `${baseName}.spec${testExt}`),
    path.join(dir, 'tests', `${baseName}.spec${testExt}`),
  ];

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }

  return null;
}

function getNewTestFilePath(sourceFilePath: string): string {
  const dir = path.dirname(sourceFilePath);
  const ext = path.extname(sourceFilePath);
  const baseName = path.basename(sourceFilePath, ext);
  const testExt = ext === '.tsx' || ext === '.jsx' ? ext : '.ts';
  return path.join(dir, '__tests__', `${baseName}.test${testExt}`);
}

function computeImportPath(testFilePath: string, sourceFilePath: string): string {
  const relPath = path.relative(path.dirname(testFilePath), sourceFilePath);
  const ext = path.extname(relPath);
  const withoutExt = relPath.slice(0, -ext.length);
  return withoutExt.startsWith('.') ? withoutExt : `./${withoutExt}`;
}

// ── Test code generation (inline — adapted from testGenerator.ts) ────────────

interface GeneratedTestCase {
  testName: string;
  testCode: string;
  functionName: string;
  importPath: string;
}

interface GeneratedTestSuite {
  sourceFilePath: string;
  imports: string[];
  testCases: GeneratedTestCase[];
  content: string;
}

function analyzeParameters(code: string): Array<{ name: string; type: string; defaultValue: string }> {
  const params: Array<{ name: string; type: string; defaultValue: string }> = [];
  const funcMatch = code.match(/(?:function\s+\w+|(?:const|let|var)\s+\w+\s*=\s*(?:async\s+)?)\s*(?:<[^>]*>)?\s*\(([^)]*)\)/);
  if (!funcMatch?.[1]) return params;

  const paramStr = funcMatch[1].trim();
  if (!paramStr) return params;

  let depth = 0;
  let current = '';
  const paramParts: string[] = [];

  for (const char of paramStr) {
    if (char === '<' || char === '(' || char === '{' || char === '[') depth++;
    if (char === '>' || char === ')' || char === '}' || char === ']') depth--;
    if (char === ',' && depth === 0) {
      paramParts.push(current.trim());
      current = '';
    } else {
      current += char;
    }
  }
  if (current.trim()) paramParts.push(current.trim());

  for (const part of paramParts) {
    if (part.startsWith('{') || part.startsWith('[')) {
      params.push({ name: 'options', type: 'object', defaultValue: '{}' });
      continue;
    }
    const paramMatch = part.match(/^(\w+)\s*(?:\?\s*)?(?::\s*([^=]+))?\s*(?:=\s*(.+))?$/);
    if (!paramMatch) continue;

    const name = paramMatch[1]!;
    const typeAnnotation = paramMatch[2]?.trim() ?? '';
    const defaultVal = paramMatch[3]?.trim();

    const { type, defaultValue } = inferTypeAndDefault(typeAnnotation, defaultVal);
    params.push({ name, type, defaultValue });
  }

  return params;
}

function inferTypeAndDefault(
  typeAnnotation: string,
  explicitDefault?: string
): { type: string; defaultValue: string } {
  if (explicitDefault) {
    return { type: inferTypeFromValue(explicitDefault), defaultValue: explicitDefault };
  }
  const normalized = typeAnnotation.toLowerCase().replace(/\s/g, '');
  if (normalized.includes('[]') || normalized.includes('array')) return { type: 'array', defaultValue: '[]' };
  if (normalized.includes('string')) return { type: 'string', defaultValue: "'test-value'" };
  if (normalized.includes('number')) return { type: 'number', defaultValue: '42' };
  if (normalized.includes('boolean')) return { type: 'boolean', defaultValue: 'true' };
  if (normalized.includes('record') || normalized.includes('map')) return { type: 'object', defaultValue: '{}' };
  if (normalized.includes('promise')) return { type: 'promise', defaultValue: "'test-value'" };
  if (normalized === '') return { type: 'unknown', defaultValue: 'undefined' };
  return { type: 'object', defaultValue: '{}' };
}

function inferTypeFromValue(value: string): string {
  if (value.startsWith("'") || value.startsWith('"') || value.startsWith('`')) return 'string';
  if (value === 'true' || value === 'false') return 'boolean';
  if (/^\d+/.test(value)) return 'number';
  if (value.startsWith('[')) return 'array';
  if (value.startsWith('{')) return 'object';
  return 'unknown';
}

function isAsyncFunction(code: string): boolean {
  return /\basync\b/.test(code.split('\n')[0] ?? '');
}

function detectReturnType(code: string): 'void' | 'value' | 'boolean' | 'array' | 'object' | 'promise' {
  const returnMatch = code.match(/\)\s*:\s*([^{=]+?)(?:\s*\{|\s*=>)/);
  if (returnMatch) {
    const returnType = returnMatch[1]!.trim().toLowerCase();
    if (returnType === 'void' || returnType === 'undefined') return 'void';
    if (returnType.includes('promise')) return 'promise';
    if (returnType === 'boolean') return 'boolean';
    if (returnType.includes('[]') || returnType.includes('array')) return 'array';
    if (returnType.includes('record') || returnType.includes('object')) return 'object';
  }
  const hasReturn = /\breturn\s+[^;]/.test(code);
  if (!hasReturn) return 'void';
  if (isAsyncFunction(code)) return 'promise';
  return 'value';
}

function hasErrorHandling(code: string): boolean {
  return /\btry\s*\{/.test(code) || /\bthrow\s+/.test(code);
}

function getTestImport(framework: 'vitest' | 'jest' | 'node'): string {
  switch (framework) {
    case 'vitest':
      return `import { describe, it, expect } from 'vitest';`;
    case 'jest':
      return `// Jest globals — no import needed`;
    case 'node':
      return `import { describe, it } from 'node:test';\nimport { strict as assert } from 'node:assert';`;
  }
}

function getExpectCall(framework: 'vitest' | 'jest' | 'node', expr: string, matcher: string): string {
  if (framework === 'node') {
    // Map common jest/vitest matchers to node:assert equivalents
    if (matcher === 'toBeDefined()') return `assert.notStrictEqual(${expr}, undefined);`;
    if (matcher === 'not.toBeNull()') return `assert.notStrictEqual(${expr}, null);`;
    if (matcher === 'not.toThrow()') return `assert.doesNotThrow(${expr});`;
    if (matcher.startsWith("toBe(")) {
      const value = matcher.slice(5, -1);
      return `assert.strictEqual(${expr}, ${value});`;
    }
    return `assert.ok(${expr});`;
  }
  return `expect(${expr}).${matcher};`;
}

function generateTestCasesForFunction(
  chunk: CodeChunk,
  importPath: string,
  framework: 'vitest' | 'jest' | 'node'
): GeneratedTestCase[] {
  const testCases: GeneratedTestCase[] = [];
  const { name, code } = chunk;
  const isAsync = isAsyncFunction(code);
  const returnType = detectReturnType(code);
  const params = analyzeParameters(code);
  const hasErrors = hasErrorHandling(code);
  const asyncPrefix = isAsync ? 'async ' : '';
  const awaitPrefix = isAsync ? 'await ' : '';

  if (name === '<anonymous>' || name === '<arrow>') return testCases;

  const paramValues = params.map((p) => p.defaultValue).join(', ');

  // ── Smoke test ──────────────────────────────────────────────────────────
  if (returnType === 'void') {
    const expectLine = getExpectCall(framework, `${asyncPrefix}() => ${awaitPrefix}${name}(${paramValues})`, 'not.toThrow()');
    testCases.push({
      testName: `should execute ${name} without throwing`,
      testCode: `    ${asyncPrefix}() => {\n      ${expectLine}\n    }`,
      functionName: name,
      importPath,
    });
  } else {
    const expectLine = getExpectCall(framework, 'result', 'toBeDefined()');
    testCases.push({
      testName: `should return a result when called with valid arguments`,
      testCode: `    ${asyncPrefix}() => {\n      const result = ${awaitPrefix}${name}(${paramValues});\n      ${expectLine}\n    }`,
      functionName: name,
      importPath,
    });
  }

  // ── Return type assertion ───────────────────────────────────────────────
  if (returnType === 'boolean') {
    const expectLine = getExpectCall(framework, "typeof result", "toBe('boolean')");
    testCases.push({
      testName: `should return a boolean value`,
      testCode: `    ${asyncPrefix}() => {\n      const result = ${awaitPrefix}${name}(${paramValues});\n      ${expectLine}\n    }`,
      functionName: name,
      importPath,
    });
  } else if (returnType === 'array') {
    const expectLine = getExpectCall(framework, 'Array.isArray(result)', 'toBe(true)');
    testCases.push({
      testName: `should return an array`,
      testCode: `    ${asyncPrefix}() => {\n      const result = ${awaitPrefix}${name}(${paramValues});\n      ${expectLine}\n    }`,
      functionName: name,
      importPath,
    });
  } else if (returnType === 'object') {
    const expectLine1 = getExpectCall(framework, "typeof result", "toBe('object')");
    const expectLine2 = getExpectCall(framework, 'result', 'not.toBeNull()');
    testCases.push({
      testName: `should return an object`,
      testCode: `    ${asyncPrefix}() => {\n      const result = ${awaitPrefix}${name}(${paramValues});\n      ${expectLine1}\n      ${expectLine2}\n    }`,
      functionName: name,
      importPath,
    });
  }

  // ── Edge-case inputs ───────────────────────────────────────────────────
  if (params.length > 0) {
    const emptyValues = params.map((p) => {
      switch (p.type) {
        case 'string': return "''";
        case 'number': return '0';
        case 'boolean': return 'false';
        case 'array': return '[]';
        case 'object': return '{}';
        default: return 'undefined';
      }
    }).join(', ');

    const expectLine = getExpectCall(framework, 'act', 'toBeDefined()');
    testCases.push({
      testName: `should handle edge-case inputs gracefully`,
      testCode: `    ${asyncPrefix}() => {\n      // Edge case: empty / zero / falsy values\n      const act = ${asyncPrefix}() => ${awaitPrefix}${name}(${emptyValues});\n      ${expectLine}\n    }`,
      functionName: name,
      importPath,
    });
  }

  // ── Error handling ─────────────────────────────────────────────────────
  if (hasErrors) {
    const expectLine = getExpectCall(framework, 'error', 'toBeDefined()');
    testCases.push({
      testName: `should handle errors appropriately`,
      testCode: `    ${asyncPrefix}() => {\n      try {\n        ${awaitPrefix}${name}(${paramValues});\n      } catch (error) {\n        ${expectLine}\n      }\n    }`,
      functionName: name,
      importPath,
    });
  }

  return testCases;
}

function generateTestSuite(
  chunks: CodeChunk[],
  sourceFilePath: string,
  importPath: string,
  framework: 'vitest' | 'jest' | 'node'
): GeneratedTestSuite {
  const allTestCases: GeneratedTestCase[] = [];
  const exportedNames: string[] = [];

  for (const chunk of chunks) {
    const cases = generateTestCasesForFunction(chunk, importPath, framework);
    if (cases.length > 0) {
      allTestCases.push(...cases);
      if (!exportedNames.includes(chunk.name)) {
        exportedNames.push(chunk.name);
      }
    }
  }

  const imports = [getTestImport(framework)];
  if (exportedNames.length > 0) {
    imports.push(`import { ${exportedNames.join(', ')} } from '${importPath}';`);
  }

  const testBlocks: string[] = [];
  const groupedByFunction = new Map<string, GeneratedTestCase[]>();

  for (const tc of allTestCases) {
    const existing = groupedByFunction.get(tc.functionName) ?? [];
    existing.push(tc);
    groupedByFunction.set(tc.functionName, existing);
  }

  for (const [funcName, cases] of groupedByFunction) {
    const itBlocks = cases
      .map((tc) => `  it('${tc.testName}', ${tc.testCode});`)
      .join('\n\n');
    testBlocks.push(`describe('${funcName}', () => {\n${itBlocks}\n});`);
  }

  const content = [...imports, '', ...testBlocks, ''].join('\n');

  return { sourceFilePath, imports, testCases: allTestCases, content };
}

function generateAppendableTests(
  chunks: CodeChunk[],
  sourceFilePath: string,
  importPath: string,
  existingTestContent: string,
  framework: 'vitest' | 'jest' | 'node'
): { newImports: string[]; newTestBlocks: string } {
  const allTestCases: GeneratedTestCase[] = [];
  const newFunctionNames: string[] = [];

  for (const chunk of chunks) {
    if (existingTestContent.includes(`describe('${chunk.name}'`)) continue;
    if (existingTestContent.includes(`describe("${chunk.name}"`)) continue;

    const cases = generateTestCasesForFunction(chunk, importPath, framework);
    if (cases.length > 0) {
      allTestCases.push(...cases);
      if (!newFunctionNames.includes(chunk.name)) {
        newFunctionNames.push(chunk.name);
      }
    }
  }

  if (allTestCases.length === 0) {
    return { newImports: [], newTestBlocks: '' };
  }

  const newImports: string[] = [];
  for (const name of newFunctionNames) {
    if (!existingTestContent.includes(name)) {
      newImports.push(name);
    }
  }

  const groupedByFunction = new Map<string, GeneratedTestCase[]>();
  for (const tc of allTestCases) {
    const existing = groupedByFunction.get(tc.functionName) ?? [];
    existing.push(tc);
    groupedByFunction.set(tc.functionName, existing);
  }

  const testBlocks: string[] = [];
  for (const [funcName, cases] of groupedByFunction) {
    const itBlocks = cases
      .map((tc) => `  it('${tc.testName}', ${tc.testCode});`)
      .join('\n\n');
    testBlocks.push(`describe('${funcName}', () => {\n${itBlocks}\n});`);
  }

  return { newImports, newTestBlocks: '\n' + testBlocks.join('\n\n') + '\n' };
}

function escapeRegex(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function mergeImports(existingContent: string, newNames: string[], importPath: string): string {
  if (newNames.length === 0) return existingContent;

  const importRegex = new RegExp(
    `(import\\s*\\{[^}]*\\}\\s*from\\s*['"]${escapeRegex(importPath)}['"];?)`,
    'g'
  );
  const match = importRegex.exec(existingContent);

  if (match) {
    const existingImport = match[1]!;
    const namesMatch = existingImport.match(/\{([^}]*)\}/);
    if (namesMatch) {
      const existingNames = namesMatch[1]!.split(',').map((n) => n.trim()).filter(Boolean);
      const allNames = [...new Set([...existingNames, ...newNames])];
      const newImport = existingImport.replace(/\{[^}]*\}/, `{ ${allNames.join(', ')} }`);
      return existingContent.replace(existingImport, newImport);
    }
  }

  const lastImportIndex = existingContent.lastIndexOf('import ');
  if (lastImportIndex !== -1) {
    const lineEnd = existingContent.indexOf('\n', lastImportIndex);
    const insertPos = lineEnd === -1 ? existingContent.length : lineEnd + 1;
    const newImportLine = `import { ${newNames.join(', ')} } from '${importPath}';\n`;
    return existingContent.slice(0, insertPos) + newImportLine + existingContent.slice(insertPos);
  }

  const newImportLine = `import { ${newNames.join(', ')} } from '${importPath}';\n`;
  return newImportLine + existingContent;
}

// ── File processing ──────────────────────────────────────────────────────────

function addTestsToExistingFile(
  testFilePath: string,
  chunks: CodeChunk[],
  sourceFilePath: string,
  framework: 'vitest' | 'jest' | 'node'
): TestFileResult {
  const existingContent = fs.readFileSync(testFilePath, 'utf-8');
  const importPath = computeImportPath(testFilePath, sourceFilePath);

  const { newImports, newTestBlocks } = generateAppendableTests(
    chunks, sourceFilePath, importPath, existingContent, framework
  );

  if (!newTestBlocks) {
    return { testFilePath, existed: true, testsAdded: false, testCaseCount: 0, functionNames: [] };
  }

  let updatedContent = mergeImports(existingContent, newImports, importPath);
  updatedContent = updatedContent.trimEnd() + '\n' + newTestBlocks;

  fs.writeFileSync(testFilePath, updatedContent, 'utf-8');

  const functionNames = chunks
    .filter((c) => c.name !== '<anonymous>' && c.name !== '<arrow>')
    .map((c) => c.name);

  return {
    testFilePath,
    existed: true,
    testsAdded: true,
    testCaseCount: newTestBlocks.split(/\bit\s*\(/).length - 1,
    functionNames,
  };
}

function createNewTestFile(
  sourceFilePath: string,
  chunks: CodeChunk[],
  framework: 'vitest' | 'jest' | 'node'
): TestFileResult {
  const testFilePath = getNewTestFilePath(sourceFilePath);
  const importPath = computeImportPath(testFilePath, sourceFilePath);

  const suite = generateTestSuite(chunks, sourceFilePath, importPath, framework);

  if (suite.testCases.length === 0) {
    return { testFilePath, existed: false, testsAdded: false, testCaseCount: 0, functionNames: [] };
  }

  const dir = path.dirname(testFilePath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }

  fs.writeFileSync(testFilePath, suite.content, 'utf-8');

  const functionNames = chunks
    .filter((c) => c.name !== '<anonymous>' && c.name !== '<arrow>')
    .map((c) => c.name);

  return {
    testFilePath,
    existed: false,
    testsAdded: true,
    testCaseCount: suite.testCases.length,
    functionNames,
  };
}

function processSourceFile(
  sourceFilePath: string,
  changedChunks: CodeChunk[],
  framework: 'vitest' | 'jest' | 'node'
): TestFileResult {
  const testableChunks = changedChunks.filter(
    (c) => c.name !== '<anonymous>' && c.name !== '<arrow>'
  );

  if (testableChunks.length === 0) {
    return {
      testFilePath: getNewTestFilePath(sourceFilePath),
      existed: false,
      testsAdded: false,
      testCaseCount: 0,
      functionNames: [],
    };
  }

  const existingTestFile = findExistingTestFile(sourceFilePath);

  if (existingTestFile) {
    return addTestsToExistingFile(existingTestFile, testableChunks, sourceFilePath, framework);
  }

  return createNewTestFile(sourceFilePath, testableChunks, framework);
}

// ── Auto-detect test framework from project ──────────────────────────────────

function detectTestFramework(cwd: string): 'vitest' | 'jest' | 'node' {
  try {
    const pkgPath = path.join(cwd, 'package.json');
    if (fs.existsSync(pkgPath)) {
      const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf-8'));
      const allDeps = {
        ...(pkg.dependencies ?? {}),
        ...(pkg.devDependencies ?? {}),
      };
      if (allDeps['vitest']) return 'vitest';
      if (allDeps['jest'] || allDeps['@jest/core'] || allDeps['ts-jest']) return 'jest';
    }
  } catch {
    // ignore parse errors
  }

  // Check for config files
  if (fs.existsSync(path.join(cwd, 'vitest.config.ts')) ||
      fs.existsSync(path.join(cwd, 'vitest.config.js'))) return 'vitest';
  if (fs.existsSync(path.join(cwd, 'jest.config.ts')) ||
      fs.existsSync(path.join(cwd, 'jest.config.js')) ||
      fs.existsSync(path.join(cwd, 'jest.config.json'))) return 'jest';

  return 'vitest'; // default
}

// ── Public API: TestGenManager ───────────────────────────────────────────────

export class TestGenManager {
  private cancelled = false;

  constructor(private readonly log?: Logger) {}

  cancel(): void {
    this.cancelled = true;
  }

  /**
   * Generate tests for staged (uncommitted but git-added) files.
   */
  async generateTestsForStagedChanges(options: TestGenOptions): Promise<TestGenResult> {
    this.cancelled = false;
    const {
      cwd,
      threshold = 0.72,
      embeddingProvider = 'local',
      extensions = ['.ts', '.tsx', '.js', '.jsx'],
      autoStageTests = true,
      detectDuplicates = true,
      testFramework,
    } = options;

    const framework = testFramework ?? detectTestFramework(cwd);
    const messages: string[] = [];
    const allChangedFunctions: CodeChunk[] = [];
    const testResults: TestFileResult[] = [];

    // Step 1: Get staged files
    const stagedFiles = getStagedFiles(cwd, extensions);

    if (stagedFiles.length === 0) {
      messages.push('No staged source files found. Stage files with `git add` first.');
      return { stagedFiles, changedFunctions: [], duplicates: [], testResults: [], messages };
    }

    messages.push(`Found ${stagedFiles.length} staged file(s).`);

    // Step 2: Parse changed functions
    const { parseFile } = await import('@ai-dup-code-agent/parser');

    for (const stagedFile of stagedFiles) {
      if (this.cancelled) break;

      try {
        const allChunks = await parseFile(stagedFile.filePath);

        let changedChunks: CodeChunk[];
        if (stagedFile.status === 'A') {
          changedChunks = allChunks;
        } else {
          const changedRanges = parseChangedLineRanges(stagedFile.diff);
          if (changedRanges.length === 0) {
            changedChunks = allChunks;
          } else {
            changedChunks = allChunks.filter((chunk) =>
              changedRanges.some(([start, end]) =>
                chunk.startLine <= end && chunk.endLine >= start
              )
            );
          }
        }

        allChangedFunctions.push(...changedChunks);
        const relPath = path.relative(cwd, stagedFile.filePath);
        const fnNames = changedChunks
          .map((f) => f.name)
          .filter((n) => n !== '<anonymous>' && n !== '<arrow>');
        if (fnNames.length > 0) {
          messages.push(`  ${relPath}: ${changedChunks.length} function(s) [${fnNames.join(', ')}]`);
        }
      } catch {
        const relPath = path.relative(cwd, stagedFile.filePath);
        messages.push(`  ${relPath}: skipped (parse error)`);
      }
    }

    if (allChangedFunctions.length === 0) {
      messages.push('No function-level changes detected.');
      return { stagedFiles, changedFunctions: [], duplicates: [], testResults: [], messages };
    }

    messages.push(`\nTotal: ${allChangedFunctions.length} changed function(s).`);

    // Step 3: Duplicate detection (optional)
    let duplicates: DuplicatePair[] = [];
    if (detectDuplicates) {
      try {
        const { embedChunks } = await import('@ai-dup-code-agent/embeddings');
        const { findDuplicatePairs } = await import('@ai-dup-code-agent/similarity/threshold');

        const embedded = await embedChunks(allChangedFunctions, embeddingProvider);
        duplicates = findDuplicatePairs(embedded, threshold);

        if (duplicates.length > 0) {
          messages.push(`\n\u26a0\ufe0f  ${duplicates.length} duplicate pair(s) detected:`);
          for (const pair of duplicates) {
            const fileA = path.relative(cwd, pair.chunkA.filePath);
            const fileB = path.relative(cwd, pair.chunkB.filePath);
            const sim = (pair.similarity * 100).toFixed(1);
            messages.push(
              `  \u2022 ${pair.chunkA.name} (${fileA}:${pair.chunkA.startLine}) \u2194 ` +
              `${pair.chunkB.name} (${fileB}:${pair.chunkB.startLine}) [${sim}%]`
            );
          }
        } else {
          messages.push('\n\u2705 No duplicates among changed functions.');
        }
      } catch {
        messages.push('\n\u26a0\ufe0f  Duplicate detection skipped (error).');
      }
    }

    // Step 4: Generate tests
    messages.push(`\nGenerating tests (framework: ${framework})...`);

    const byFile = new Map<string, CodeChunk[]>();
    for (const chunk of allChangedFunctions) {
      const existing = byFile.get(chunk.filePath) ?? [];
      existing.push(chunk);
      byFile.set(chunk.filePath, existing);
    }

    for (const [filePath, chunks] of byFile) {
      if (this.cancelled) break;

      try {
        const result = processSourceFile(filePath, chunks, framework);
        testResults.push(result);

        const relTestPath = path.relative(cwd, result.testFilePath);
        if (result.testsAdded) {
          if (result.existed) {
            messages.push(`  \u270f\ufe0f  Updated: ${relTestPath} (+${result.testCaseCount} test(s) for ${result.functionNames.join(', ')})`);
          } else {
            messages.push(`  \u2728 Created: ${relTestPath} (${result.testCaseCount} test(s) for ${result.functionNames.join(', ')})`);
          }

          if (autoStageTests) {
            try {
              execSync(`git add "${result.testFilePath}"`, { cwd });
              messages.push(`  \ud83d\udce6 Auto-staged: ${relTestPath}`);
            } catch {
              messages.push(`  \u26a0\ufe0f  Could not auto-stage: ${relTestPath}`);
            }
          }
        } else {
          messages.push(`  \u23ed\ufe0f  ${relTestPath}: tests already exist.`);
        }
      } catch {
        const relPath = path.relative(cwd, filePath);
        messages.push(`  \u26a0\ufe0f  ${relPath}: test generation failed`);
      }
    }

    const totalTests = testResults.reduce((sum, r) => sum + r.testCaseCount, 0);
    messages.push(`\nDone! Generated ${totalTests} test(s) across ${testResults.filter((r) => r.testsAdded).length} file(s).`);

    return { stagedFiles, changedFunctions: allChangedFunctions, duplicates, testResults, messages };
  }

  /**
   * Generate tests for the last committed changes (HEAD~1..HEAD).
   */
  async generateTestsForLastCommit(options: TestGenOptions): Promise<TestGenResult> {
    this.cancelled = false;
    const {
      cwd,
      threshold = 0.72,
      embeddingProvider = 'local',
      extensions = ['.ts', '.tsx', '.js', '.jsx'],
      detectDuplicates = true,
      testFramework,
    } = options;

    const framework = testFramework ?? detectTestFramework(cwd);
    const messages: string[] = [];
    const allChangedFunctions: CodeChunk[] = [];
    const testResults: TestFileResult[] = [];

    const changedFiles = getChangedFilesFromLastCommit(cwd, extensions);

    if (changedFiles.length === 0) {
      messages.push('No source files changed in last commit.');
      return { stagedFiles: changedFiles, changedFunctions: [], duplicates: [], testResults: [], messages };
    }

    messages.push(`Found ${changedFiles.length} changed file(s) in last commit.`);

    const { parseFile } = await import('@ai-dup-code-agent/parser');

    for (const file of changedFiles) {
      if (this.cancelled) break;

      try {
        const allChunks = await parseFile(file.filePath);

        let changedChunks: CodeChunk[];
        if (file.status === 'A') {
          changedChunks = allChunks;
        } else {
          const changedRanges = parseChangedLineRanges(file.diff);
          changedChunks = changedRanges.length === 0
            ? allChunks
            : allChunks.filter((chunk) =>
                changedRanges.some(([start, end]) =>
                  chunk.startLine <= end && chunk.endLine >= start
                )
              );
        }

        allChangedFunctions.push(...changedChunks);
        const relPath = path.relative(cwd, file.filePath);
        const fnNames = changedChunks
          .map((f) => f.name)
          .filter((n) => n !== '<anonymous>' && n !== '<arrow>');
        if (fnNames.length > 0) {
          messages.push(`  ${relPath}: ${changedChunks.length} function(s) [${fnNames.join(', ')}]`);
        }
      } catch {
        const relPath = path.relative(cwd, file.filePath);
        messages.push(`  ${relPath}: skipped (parse error)`);
      }
    }

    if (allChangedFunctions.length === 0) {
      messages.push('No function-level changes detected.');
      return { stagedFiles: changedFiles, changedFunctions: [], duplicates: [], testResults: [], messages };
    }

    messages.push(`\nTotal: ${allChangedFunctions.length} changed function(s).`);

    // Duplicate detection
    let duplicates: DuplicatePair[] = [];
    if (detectDuplicates) {
      try {
        const { embedChunks } = await import('@ai-dup-code-agent/embeddings');
        const { findDuplicatePairs } = await import('@ai-dup-code-agent/similarity/threshold');

        const embedded = await embedChunks(allChangedFunctions, embeddingProvider);
        duplicates = findDuplicatePairs(embedded, threshold);

        if (duplicates.length > 0) {
          messages.push(`\n\u26a0\ufe0f  ${duplicates.length} duplicate pair(s) detected.`);
        } else {
          messages.push('\n\u2705 No duplicates among changed functions.');
        }
      } catch {
        messages.push('\n\u26a0\ufe0f  Duplicate detection skipped (error).');
      }
    }

    // Generate tests
    messages.push(`\nGenerating tests (framework: ${framework})...`);

    const byFile = new Map<string, CodeChunk[]>();
    for (const chunk of allChangedFunctions) {
      const existing = byFile.get(chunk.filePath) ?? [];
      existing.push(chunk);
      byFile.set(chunk.filePath, existing);
    }

    for (const [filePath, chunks] of byFile) {
      if (this.cancelled) break;

      try {
        const result = processSourceFile(filePath, chunks, framework);
        testResults.push(result);

        const relTestPath = path.relative(cwd, result.testFilePath);
        if (result.testsAdded) {
          messages.push(result.existed
            ? `  \u270f\ufe0f  Updated: ${relTestPath} (+${result.testCaseCount} test(s))`
            : `  \u2728 Created: ${relTestPath} (${result.testCaseCount} test(s))`
          );
        } else {
          messages.push(`  \u23ed\ufe0f  ${relTestPath}: tests already exist.`);
        }
      } catch {
        const relPath = path.relative(cwd, filePath);
        messages.push(`  \u26a0\ufe0f  ${relPath}: test generation failed`);
      }
    }

    const totalTests = testResults.reduce((sum, r) => sum + r.testCaseCount, 0);
    messages.push(`\nDone! Generated ${totalTests} test(s) across ${testResults.filter((r) => r.testsAdded).length} file(s).`);

    return { stagedFiles: changedFiles, changedFunctions: allChangedFunctions, duplicates, testResults, messages };
  }

  /**
   * Generate tests for a single file (all exported functions).
   */
  async generateTestsForFile(filePath: string, cwd: string, testFramework?: 'vitest' | 'jest' | 'node'): Promise<TestGenResult> {
    this.cancelled = false;
    const framework = testFramework ?? detectTestFramework(cwd);
    const messages: string[] = [];

    const relPath = path.relative(cwd, filePath);
    messages.push(`Generating tests for: ${relPath}`);

    const { parseFile } = await import('@ai-dup-code-agent/parser');

    let chunks: CodeChunk[];
    try {
      chunks = await parseFile(filePath);
    } catch {
      messages.push(`Failed to parse ${relPath}.`);
      return { stagedFiles: [], changedFunctions: [], duplicates: [], testResults: [], messages };
    }

    if (chunks.length === 0) {
      messages.push('No functions found in file.');
      return { stagedFiles: [], changedFunctions: chunks, duplicates: [], testResults: [], messages };
    }

    const fnNames = chunks
      .map((f) => f.name)
      .filter((n) => n !== '<anonymous>' && n !== '<arrow>');
    messages.push(`Found ${chunks.length} function(s): ${fnNames.join(', ')}`);

    messages.push(`\nGenerating tests (framework: ${framework})...`);

    try {
      const result = processSourceFile(filePath, chunks, framework);
      const relTestPath = path.relative(cwd, result.testFilePath);

      if (result.testsAdded) {
        messages.push(result.existed
          ? `\u270f\ufe0f  Updated: ${relTestPath} (+${result.testCaseCount} test(s) for ${result.functionNames.join(', ')})`
          : `\u2728 Created: ${relTestPath} (${result.testCaseCount} test(s) for ${result.functionNames.join(', ')})`
        );
      } else {
        messages.push(`\u23ed\ufe0f  ${relTestPath}: tests already exist for all functions.`);
      }

      messages.push(`\nDone!`);
      return { stagedFiles: [], changedFunctions: chunks, duplicates: [], testResults: [result], messages };
    } catch {
      messages.push(`\u26a0\ufe0f  Test generation failed for ${relPath}`);
      return { stagedFiles: [], changedFunctions: chunks, duplicates: [], testResults: [], messages };
    }
  }
}
