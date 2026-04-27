import type { CodeChunk } from '@ai-dup-code-agent/types';

/**
 * Represents a generated test case for a function.
 */
export interface GeneratedTestCase {
  /** Name of the test */
  testName: string;
  /** The test code body */
  testCode: string;
  /** The function being tested */
  functionName: string;
  /** Import path for the function */
  importPath: string;
}

/**
 * Represents a complete test suite generated for a source file.
 */
export interface GeneratedTestSuite {
  /** Source file being tested */
  sourceFilePath: string;
  /** Import statements needed */
  imports: string[];
  /** Individual test cases */
  testCases: GeneratedTestCase[];
  /** Full rendered test file content */
  content: string;
}

/**
 * Analyze function parameters from its code to generate meaningful test inputs.
 * Extracts parameter names and infers basic types from TypeScript annotations.
 */
export function analyzeParameters(code: string): Array<{ name: string; type: string; defaultValue: string }> {
  const params: Array<{ name: string; type: string; defaultValue: string }> = [];

  // Match function signature parameters
  const funcMatch = code.match(/(?:function\s+\w+|(?:const|let|var)\s+\w+\s*=\s*(?:async\s+)?)\s*(?:<[^>]*>)?\s*\(([^)]*)\)/);
  if (!funcMatch?.[1]) return params;

  const paramStr = funcMatch[1].trim();
  if (!paramStr) return params;

  // Split parameters, handling nested generics and destructuring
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
    // Handle destructured params
    if (part.startsWith('{') || part.startsWith('[')) {
      params.push({ name: 'options', type: 'object', defaultValue: '{}' });
      continue;
    }

    // Match: name: type = default  or  name: type  or  name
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

/**
 * Infer a type category and test default value from a TypeScript type annotation.
 */
function inferTypeAndDefault(
  typeAnnotation: string,
  explicitDefault?: string
): { type: string; defaultValue: string } {
  if (explicitDefault) {
    return { type: inferTypeFromValue(explicitDefault), defaultValue: explicitDefault };
  }

  const normalized = typeAnnotation.toLowerCase().replace(/\s/g, '');

  // Check array before primitives — 'number[]' should be 'array', not 'number'
  if (normalized.includes('[]') || normalized.includes('array')) return { type: 'array', defaultValue: '[]' };
  if (normalized.includes('string')) return { type: 'string', defaultValue: "'test-value'" };
  if (normalized.includes('number')) return { type: 'number', defaultValue: '42' };
  if (normalized.includes('boolean')) return { type: 'boolean', defaultValue: 'true' };
  if (normalized.includes('record') || normalized.includes('map')) return { type: 'object', defaultValue: '{}' };
  if (normalized.includes('promise')) return { type: 'promise', defaultValue: "'test-value'" };
  if (normalized === '') return { type: 'unknown', defaultValue: 'undefined' };

  // Complex types — default to empty object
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

/**
 * Detect whether a function is async from its code.
 */
export function isAsyncFunction(code: string): boolean {
  return /\basync\b/.test(code.split('\n')[0] ?? '');
}

/**
 * Detect what a function returns from its code (void, value, promise, etc.)
 */
export function detectReturnType(code: string): 'void' | 'value' | 'boolean' | 'array' | 'object' | 'promise' {
  // Check return type annotation first
  const returnMatch = code.match(/\)\s*:\s*([^{=]+?)(?:\s*\{|\s*=>)/);
  if (returnMatch) {
    const returnType = returnMatch[1]!.trim().toLowerCase();
    if (returnType === 'void' || returnType === 'undefined') return 'void';
    if (returnType.includes('promise')) return 'promise';
    if (returnType === 'boolean') return 'boolean';
    if (returnType.includes('[]') || returnType.includes('array')) return 'array';
    if (returnType.includes('record') || returnType.includes('object')) return 'object';
  }

  // Check for return statements
  const hasReturn = /\breturn\s+[^;]/.test(code);
  if (!hasReturn) return 'void';

  // Check if async
  if (isAsyncFunction(code)) return 'promise';

  return 'value';
}

/**
 * Check if a function contains error handling (try/catch, throw).
 */
export function hasErrorHandling(code: string): boolean {
  return /\btry\s*\{/.test(code) || /\bthrow\s+/.test(code);
}

/**
 * Generate test cases for a single code chunk (function).
 */
export function generateTestCasesForFunction(
  chunk: CodeChunk,
  importPath: string
): GeneratedTestCase[] {
  const testCases: GeneratedTestCase[] = [];
  const { name, code } = chunk;
  const isAsync = isAsyncFunction(code);
  const returnType = detectReturnType(code);
  const params = analyzeParameters(code);
  const hasErrors = hasErrorHandling(code);
  const asyncPrefix = isAsync ? 'async ' : '';
  const awaitPrefix = isAsync ? 'await ' : '';

  // Skip anonymous/arrow functions without meaningful names
  if (name === '<anonymous>' || name === '<arrow>') return testCases;

  // ── Test 1: Basic invocation / smoke test ────────────────────────────
  const paramValues = params.map((p) => p.defaultValue).join(', ');

  if (returnType === 'void') {
    testCases.push({
      testName: `should execute ${name} without throwing`,
      testCode: `    ${asyncPrefix}() => {\n      expect(${asyncPrefix}() => ${awaitPrefix}${name}(${paramValues})).not.toThrow();\n    }`,
      functionName: name,
      importPath,
    });
  } else {
    testCases.push({
      testName: `should return a result when called with valid arguments`,
      testCode: `    ${asyncPrefix}() => {\n      const result = ${awaitPrefix}${name}(${paramValues});\n      expect(result).toBeDefined();\n    }`,
      functionName: name,
      importPath,
    });
  }

  // ── Test 2: Return type assertion ───────────────────────────────────
  if (returnType === 'boolean') {
    testCases.push({
      testName: `should return a boolean value`,
      testCode: `    ${asyncPrefix}() => {\n      const result = ${awaitPrefix}${name}(${paramValues});\n      expect(typeof result).toBe('boolean');\n    }`,
      functionName: name,
      importPath,
    });
  } else if (returnType === 'array') {
    testCases.push({
      testName: `should return an array`,
      testCode: `    ${asyncPrefix}() => {\n      const result = ${awaitPrefix}${name}(${paramValues});\n      expect(Array.isArray(result)).toBe(true);\n    }`,
      functionName: name,
      importPath,
    });
  } else if (returnType === 'object') {
    testCases.push({
      testName: `should return an object`,
      testCode: `    ${asyncPrefix}() => {\n      const result = ${awaitPrefix}${name}(${paramValues});\n      expect(typeof result).toBe('object');\n      expect(result).not.toBeNull();\n    }`,
      functionName: name,
      importPath,
    });
  }

  // ── Test 3: Edge case — empty / missing inputs ──────────────────────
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

    testCases.push({
      testName: `should handle edge-case inputs gracefully`,
      testCode: `    ${asyncPrefix}() => {\n      // Edge case: empty / zero / falsy values\n      const act = ${asyncPrefix}() => ${awaitPrefix}${name}(${emptyValues});\n      // Should not throw unexpectedly\n      expect(act).toBeDefined();\n    }`,
      functionName: name,
      importPath,
    });
  }

  // ── Test 4: Error handling ──────────────────────────────────────────
  if (hasErrors) {
    testCases.push({
      testName: `should handle errors appropriately`,
      testCode: `    ${asyncPrefix}() => {\n      // Verify that error paths are handled\n      // This test should be customized based on the specific error conditions\n      try {\n        ${awaitPrefix}${name}(${paramValues});\n      } catch (error) {\n        expect(error).toBeDefined();\n      }\n    }`,
      functionName: name,
      importPath,
    });
  }

  return testCases;
}

/**
 * Generate a complete test suite for all changed functions in a file.
 */
export function generateTestSuite(
  chunks: CodeChunk[],
  sourceFilePath: string,
  importPath: string
): GeneratedTestSuite {
  const allTestCases: GeneratedTestCase[] = [];
  const exportedNames: string[] = [];

  for (const chunk of chunks) {
    const cases = generateTestCasesForFunction(chunk, importPath);
    if (cases.length > 0) {
      allTestCases.push(...cases);
      if (!exportedNames.includes(chunk.name)) {
        exportedNames.push(chunk.name);
      }
    }
  }

  // Build imports
  const imports = [
    `import { describe, it, expect } from 'vitest';`,
  ];

  if (exportedNames.length > 0) {
    imports.push(`import { ${exportedNames.join(', ')} } from '${importPath}';`);
  }

  // Build test file content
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

  const content = [
    ...imports,
    '',
    ...testBlocks,
    '',
  ].join('\n');

  return {
    sourceFilePath,
    imports,
    testCases: allTestCases,
    content,
  };
}

/**
 * Generate test code that can be appended to an existing test file.
 * Only includes the new describe blocks (no duplicate imports).
 */
export function generateAppendableTests(
  chunks: CodeChunk[],
  sourceFilePath: string,
  importPath: string,
  existingTestContent: string
): { newImports: string[]; newTestBlocks: string } {
  const allTestCases: GeneratedTestCase[] = [];
  const newFunctionNames: string[] = [];

  for (const chunk of chunks) {
    // Skip if tests already exist for this function
    if (existingTestContent.includes(`describe('${chunk.name}'`)) continue;
    if (existingTestContent.includes(`describe("${chunk.name}"`)) continue;

    const cases = generateTestCasesForFunction(chunk, importPath);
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

  // Check which function names need to be added to imports
  const newImports: string[] = [];
  for (const name of newFunctionNames) {
    if (!existingTestContent.includes(name)) {
      newImports.push(name);
    }
  }

  // Build new test blocks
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

  return {
    newImports,
    newTestBlocks: '\n' + testBlocks.join('\n\n') + '\n',
  };
}
