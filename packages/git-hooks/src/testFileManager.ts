import fs from 'node:fs';
import path from 'node:path';
import type { CodeChunk } from '@ai-dup-code-agent/types';
import { generateTestSuite, generateAppendableTests } from './testGenerator.js';

/**
 * Result of finding or creating a test file.
 */
export interface TestFileResult {
  /** Path to the test file */
  testFilePath: string;
  /** Whether the test file already existed */
  existed: boolean;
  /** Whether new tests were added */
  testsAdded: boolean;
  /** Number of new test cases added */
  testCaseCount: number;
  /** Names of functions for which tests were generated */
  functionNames: string[];
}

/**
 * Common test file naming patterns to search for an existing test file.
 * Given a source file `foo.ts`, we look for:
 *   - foo.test.ts     (co-located)
 *   - foo.spec.ts     (co-located)
 *   - __tests__/foo.test.ts
 *   - __tests__/foo.spec.ts
 *   - test/foo.test.ts
 *   - tests/foo.test.ts
 */
export function findExistingTestFile(sourceFilePath: string): string | null {
  const dir = path.dirname(sourceFilePath);
  const ext = path.extname(sourceFilePath);
  const baseName = path.basename(sourceFilePath, ext);

  // Determine test extension (preserve .tsx for React components)
  const testExt = ext === '.tsx' || ext === '.jsx' ? ext : '.ts';

  const candidates = [
    // Co-located patterns
    path.join(dir, `${baseName}.test${testExt}`),
    path.join(dir, `${baseName}.spec${testExt}`),
    path.join(dir, `${baseName}.test${ext}`),
    path.join(dir, `${baseName}.spec${ext}`),
    // __tests__ directory
    path.join(dir, '__tests__', `${baseName}.test${testExt}`),
    path.join(dir, '__tests__', `${baseName}.spec${testExt}`),
    path.join(dir, '__tests__', `${baseName}.test${ext}`),
    path.join(dir, '__tests__', `${baseName}.spec${ext}`),
    // test/ directory
    path.join(dir, 'test', `${baseName}.test${testExt}`),
    path.join(dir, 'tests', `${baseName}.test${testExt}`),
    path.join(dir, 'test', `${baseName}.spec${testExt}`),
    path.join(dir, 'tests', `${baseName}.spec${testExt}`),
  ];

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }

  return null;
}

/**
 * Determine the path for a new test file.
 * Uses __tests__/ directory pattern co-located with the source.
 */
export function getNewTestFilePath(sourceFilePath: string): string {
  const dir = path.dirname(sourceFilePath);
  const ext = path.extname(sourceFilePath);
  const baseName = path.basename(sourceFilePath, ext);

  // Use .test.ts as the standard extension
  const testExt = ext === '.tsx' || ext === '.jsx' ? ext : '.ts';

  // Prefer __tests__ directory pattern
  const testsDir = path.join(dir, '__tests__');
  return path.join(testsDir, `${baseName}.test${testExt}`);
}

/**
 * Compute a relative import path from a test file to its source file.
 * Strips the extension for TypeScript module resolution.
 */
export function computeImportPath(testFilePath: string, sourceFilePath: string): string {
  const relPath = path.relative(path.dirname(testFilePath), sourceFilePath);
  // Remove extension for imports
  const ext = path.extname(relPath);
  const withoutExt = relPath.slice(0, -ext.length);
  // Ensure relative path prefix
  return withoutExt.startsWith('.') ? withoutExt : `./${withoutExt}`;
}

/**
 * Add new imports to an existing test file's import block.
 * Inserts new function names into existing import statements or adds a new import.
 */
function mergeImports(existingContent: string, newNames: string[], importPath: string): string {
  if (newNames.length === 0) return existingContent;

  // Try to find an existing import from the same path
  const importRegex = new RegExp(
    `(import\\s*\\{[^}]*\\}\\s*from\\s*['"]${escapeRegex(importPath)}['"];?)`,
    'g'
  );
  const match = importRegex.exec(existingContent);

  if (match) {
    // Extract existing names and merge
    const existingImport = match[1]!;
    const namesMatch = existingImport.match(/\{([^}]*)\}/);
    if (namesMatch) {
      const existingNames = namesMatch[1]!.split(',').map((n) => n.trim()).filter(Boolean);
      const allNames = [...new Set([...existingNames, ...newNames])];
      const newImport = existingImport.replace(
        /\{[^}]*\}/,
        `{ ${allNames.join(', ')} }`
      );
      return existingContent.replace(existingImport, newImport);
    }
  }

  // No existing import found — add a new one after the last import
  const lastImportIndex = existingContent.lastIndexOf('import ');
  if (lastImportIndex !== -1) {
    const lineEnd = existingContent.indexOf('\n', lastImportIndex);
    const insertPos = lineEnd === -1 ? existingContent.length : lineEnd + 1;
    const newImportLine = `import { ${newNames.join(', ')} } from '${importPath}';\n`;
    return existingContent.slice(0, insertPos) + newImportLine + existingContent.slice(insertPos);
  }

  // No imports at all — prepend
  const newImportLine = `import { ${newNames.join(', ')} } from '${importPath}';\n`;
  return newImportLine + existingContent;
}

function escapeRegex(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Add tests to an existing test file for new/changed functions.
 */
export function addTestsToExistingFile(
  testFilePath: string,
  chunks: CodeChunk[],
  sourceFilePath: string
): TestFileResult {
  const existingContent = fs.readFileSync(testFilePath, 'utf-8');
  const importPath = computeImportPath(testFilePath, sourceFilePath);

  const { newImports, newTestBlocks } = generateAppendableTests(
    chunks,
    sourceFilePath,
    importPath,
    existingContent
  );

  if (!newTestBlocks) {
    return {
      testFilePath,
      existed: true,
      testsAdded: false,
      testCaseCount: 0,
      functionNames: [],
    };
  }

  // Merge new imports
  let updatedContent = mergeImports(existingContent, newImports, importPath);

  // Append new test blocks at the end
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

/**
 * Create a new test file with generated tests for the given functions.
 */
export function createNewTestFile(
  sourceFilePath: string,
  chunks: CodeChunk[]
): TestFileResult {
  const testFilePath = getNewTestFilePath(sourceFilePath);
  const importPath = computeImportPath(testFilePath, sourceFilePath);

  const suite = generateTestSuite(chunks, sourceFilePath, importPath);

  if (suite.testCases.length === 0) {
    return {
      testFilePath,
      existed: false,
      testsAdded: false,
      testCaseCount: 0,
      functionNames: [],
    };
  }

  // Ensure the directory exists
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

/**
 * Process a source file: find or create a test file and add tests for changed functions.
 */
export function processSourceFile(
  sourceFilePath: string,
  changedChunks: CodeChunk[]
): TestFileResult {
  // Filter out anonymous/arrow functions with no meaningful name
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
    return addTestsToExistingFile(existingTestFile, testableChunks, sourceFilePath);
  }

  return createNewTestFile(sourceFilePath, testableChunks);
}
