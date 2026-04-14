import * as babelParser from '@babel/parser';
import traverse from '@babel/traverse';
import type { CodeChunk } from '@ai-dup-code-agent/types';

/** Extract function/method/arrow-function declarations from JS/TS source */
function extractFromBabel(
  source: string,
  filePath: string,
  language: string
): CodeChunk[] {
  const chunks: CodeChunk[] = [];

  let ast;
  try {
    ast = babelParser.parse(source, {
      sourceType: 'module',
      plugins: language === 'typescript' ? ['typescript', 'jsx'] : ['jsx'],
      errorRecovery: true,
    });
  } catch {
    // Return empty if file cannot be parsed
    return chunks;
  }

  const lines = source.split('\n');

  const extractChunk = (name: string, start: number, end: number): void => {
    const startLine = start;
    const endLine = end;
    const code = lines.slice(startLine - 1, endLine).join('\n');
    chunks.push({
      id: `${filePath}::${name}::${startLine}`,
      filePath,
      name,
      code,
      startLine,
      endLine,
      language,
    });
  };

  traverse(ast, {
    FunctionDeclaration(path: any) {
      const name = path.node.id?.name ?? '<anonymous>';
      const start = path.node.loc?.start.line ?? 0;
      const end = path.node.loc?.end.line ?? 0;
      if (start && end) extractChunk(name, start, end);
    },
    FunctionExpression(path: any) {
      const parent = path.parent;
      const name =
        ('key' in parent && parent.key && 'name' in parent.key
          ? (parent.key as { name: string }).name
          : null) ?? '<anonymous>';
      const start = path.node.loc?.start.line ?? 0;
      const end = path.node.loc?.end.line ?? 0;
      if (start && end) extractChunk(name, start, end);
    },
    ArrowFunctionExpression(path: any) {
      const parent = path.parent;
      const name =
        ('id' in parent && parent.id && 'name' in parent.id
          ? (parent.id as { name: string }).name
          : null) ?? '<arrow>';
      const start = path.node.loc?.start.line ?? 0;
      const end = path.node.loc?.end.line ?? 0;
      if (start && end) extractChunk(name, start, end);
    },
    ClassMethod(path: any) {
      const name = 'name' in path.node.key ? String(path.node.key.name) : '<method>';
      const start = path.node.loc?.start.line ?? 0;
      const end = path.node.loc?.end.line ?? 0;
      if (start && end) extractChunk(name, start, end);
    },
  });

  return chunks;
}

/**
 * Entry point: dispatches to the right extractor based on language.
 * Falls back to whole-file chunking for unsupported languages.
 */
export function extractFunctions(
  source: string,
  filePath: string,
  language: string
): CodeChunk[] {
  switch (language) {
    case 'typescript':
    case 'javascript':
      return extractFromBabel(source, filePath, language);
    default:
      // Fallback: treat the whole file as one chunk
      return [
        {
          id: `${filePath}::__file__::1`,
          filePath,
          name: '__file__',
          code: source,
          startLine: 1,
          endLine: source.split('\n').length,
          language,
        },
      ];
  }
}
