import fs from 'node:fs';
import path from 'node:path';
import { parseFile } from '@ai-dup-code-agent/parser';
import type { CodeChunk, ScanOptions } from '@ai-dup-code-agent/types';
import { extractFunctions } from "@ai-dup-code-agent/parser/extractFunctions";
import { normalize } from "@ai-dup-code-agent/parser/normalize";

/** Recursively collect all source files matching the given extensions. */
function walkDir(
  dir: string,
  extensions: string[],
  excludeDirs: Set<string>,
  results: string[] = []
): string[] {
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return results;
  }

  for (const entry of entries) {
    if (entry.isDirectory()) {
      if (!excludeDirs.has(entry.name)) {
        walkDir(path.join(dir, entry.name), extensions, excludeDirs, results);
      }
    } else if (entry.isFile()) {
      const ext = path.extname(entry.name).toLowerCase();
      if (extensions.includes(ext)) {
        results.push(path.join(dir, entry.name));
      }
    }
  }
  return results;
}

/**
 * Walk a repository and collect all code chunks from matching source files.
 */
export async function collectChunks(options: ScanOptions): Promise<{
  chunks: CodeChunk[];
  totalFiles: number;
}> {
  const { repoPath, extensions, excludeDirs } = options;
  const excludeSet = new Set(excludeDirs);

  const MAX_SIZE_BYTES =
    parseInt(process.env['MAX_FILE_SIZE_KB'] ?? '500', 10) * 1024;

  // Skip test/spec files — they share repetitive describe/it/expect patterns
  // that produce a huge number of low-value duplicate warnings.
  const TEST_PATTERN = /\.(test|spec)\.(ts|tsx|js|jsx)$/;
  const allFiles = walkDir(repoPath, extensions, excludeSet);
  const files = allFiles.filter((f) => !TEST_PATTERN.test(f));

  const chunks: CodeChunk[] = [];
  let parsedFiles = 0;

  await Promise.all(
    files.map(async (filePath: string) => {
      try {
        const stat = fs.statSync(filePath);
        if (stat.size > MAX_SIZE_BYTES) return;

        const fileChunks = await parseFile(filePath);
        // Skip very short chunks (< 5 lines) — too small to be meaningful duplicates
        const meaningful = fileChunks.filter(
          (c) => (c.endLine - c.startLine) >= 4
        );
        if (meaningful.length > 0) {
          chunks.push(...meaningful);
          parsedFiles++;
        }
      } catch {
        // Silently skip files that cannot be read / parsed
      }
    })
  );

  return { chunks, totalFiles: parsedFiles };
}

export function createChunks(code: string, filePath: string) {
  const ext = path.extname(filePath).toLowerCase();
  const language = ext === '.ts' || ext === '.tsx' ? 'typescript' : 'javascript';
  const chunks = extractFunctions(code, filePath, language);

  return chunks.map((chunk, index) => ({
    id: `${filePath}-${index}`,
    filePath,
    content: normalize(chunk.code)
  }));
}
