import * as babelParser from '@babel/parser';
import * as _traverseNS from '@babel/traverse';
import type { CodeChunk, LogicProfile } from '@ai-dup-code-agent/types';

/**
 * Compatibility shim for @babel/traverse with esbuild's CJS bundler.
 *
 * esbuild (platform:node) generates __toESM(require("@babel/traverse"), 1) which:
 *   1. Creates target = Object.create(proto)
 *   2. Sets target.default = entireModule  (because isNodeMode=1)
 *   3. __copyProps skips 'default' because it's already own property
 * Result: import_traverse.default = entireModule (not the traverse fn!)
 *
 * The actual traverse fn sits at import_traverse.default.default
 * (because the module has __esModule:true and exports.default = traverse).
 * We check typeof to work in both bundled and unbundled environments.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const _mod = _traverseNS as unknown as { default: any };
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const traverse: (ast: any, visitors: any) => void =
  typeof _mod.default === 'function'
    ? _mod.default                 // non-bundled / browser: .default IS the fn
    : _mod.default?.default;       // esbuild node-mode: .default.default IS the fn

// ─── AST metadata helpers ────────────────────────────────────────────────────

/**
 * Walk a function-level AST path and extract multi-signal metadata:
 *   - astNodeTypes  : unique structural node types (IfStatement, BinaryExpression…)
 *   - identifiers   : unique identifier names referenced inside the function
 *   - logicProfile  : control-flow counts + operators
 *
 * Uses @babel/traverse's path.traverse() so we stay inside the function subtree.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function extractMetadata(funcPath: any): {
  astNodeTypes: string[];
  identifiers: string[];
  logicProfile: LogicProfile;
} {
  const nodeTypes = new Set<string>();
  const idSet = new Set<string>();

  const counts = {
    ifCount: 0,
    loopCount: 0,
    returnCount: 0,
    throwCount: 0,
    tryCatchCount: 0,
  };
  const opSet = new Set<string>();

  // Collect parameter names from the function node itself
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const params: any[] = funcPath.node.params ?? [];
  for (const param of params) {
    if (param && typeof param.name === 'string') idSet.add(param.name);
    // destructured params: { a, b } → ObjectPattern
    if (param?.properties) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      for (const prop of param.properties) {
        if (prop?.key?.name) idSet.add(prop.key.name);
        if (prop?.value?.name) idSet.add(prop.value.name);
      }
    }
  }

  const hasAsync = !!funcPath.node.async;

  try {
    funcPath.traverse({
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      enter(nodePath: any) {
        nodeTypes.add(nodePath.node.type);
      },
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      Identifier(idPath: any) {
        const parent = idPath.parent;
        // Skip: obj.prop where prop is the identifier (not a variable reference)
        if (
          parent?.type === 'MemberExpression' &&
          !parent.computed &&
          parent.property === idPath.node
        ) return;
        // Skip: import specifiers, type references, JSX attributes
        if (
          parent?.type === 'ImportSpecifier' ||
          parent?.type === 'TSTypeReference' ||
          parent?.type === 'TSPropertySignature' ||
          parent?.type === 'JSXAttribute'
        ) return;
        idSet.add(idPath.node.name);
      },
      IfStatement() { counts.ifCount++; },
      ForStatement() { counts.loopCount++; },
      WhileStatement() { counts.loopCount++; },
      DoWhileStatement() { counts.loopCount++; },
      ForOfStatement() { counts.loopCount++; },
      ForInStatement() { counts.loopCount++; },
      ReturnStatement() { counts.returnCount++; },
      ThrowStatement() { counts.throwCount++; },
      TryStatement() { counts.tryCatchCount++; },
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      BinaryExpression(p: any) { opSet.add(p.node.operator); },
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      LogicalExpression(p: any) { opSet.add(p.node.operator); },
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      AssignmentExpression(p: any) { opSet.add(p.node.operator); },
    });
  } catch {
    // If sub-traversal fails, return what we have so far
  }

  return {
    astNodeTypes: [...nodeTypes],
    identifiers: [...idSet],
    logicProfile: {
      ...counts,
      hasAsync,
      operators: [...opSet],
      paramCount: params.length,
    },
  };
}

// ─── Chunk extraction ────────────────────────────────────────────────────────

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

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const extractChunk = (name: string, start: number, end: number, funcPath: any): void => {
    const code = lines.slice(start - 1, end).join('\n');
    const metadata = extractMetadata(funcPath);
    chunks.push({
      id: `${filePath}::${name}::${start}`,
      filePath,
      name,
      code,
      startLine: start,
      endLine: end,
      language,
      astNodeTypes: metadata.astNodeTypes,
      identifiers: metadata.identifiers,
      logicProfile: metadata.logicProfile,
    });
  };

  traverse(ast, {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    FunctionDeclaration(path: any) {
      const name = path.node.id?.name ?? '<anonymous>';
      const start = path.node.loc?.start.line ?? 0;
      const end = path.node.loc?.end.line ?? 0;
      if (start && end) extractChunk(name, start, end, path);
    },
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    FunctionExpression(path: any) {
      const parent = path.parent;
      const name =
        ('key' in parent && parent.key && 'name' in parent.key
          ? (parent.key as { name: string }).name
          : null) ?? '<anonymous>';
      const start = path.node.loc?.start.line ?? 0;
      const end = path.node.loc?.end.line ?? 0;
      if (start && end) extractChunk(name, start, end, path);
    },
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    ArrowFunctionExpression(path: any) {
      const parent = path.parent;
      const name =
        ('id' in parent && parent.id && 'name' in parent.id
          ? (parent.id as { name: string }).name
          : null) ?? '<arrow>';
      const start = path.node.loc?.start.line ?? 0;
      const end = path.node.loc?.end.line ?? 0;
      if (start && end) extractChunk(name, start, end, path);
    },
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    ClassMethod(path: any) {
      const name = 'name' in path.node.key ? String(path.node.key.name) : '<method>';
      const start = path.node.loc?.start.line ?? 0;
      const end = path.node.loc?.end.line ?? 0;
      if (start && end) extractChunk(name, start, end, path);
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
      // Fallback: treat the whole file as one chunk (no AST metadata available)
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
