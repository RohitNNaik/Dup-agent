import fs from 'node:fs/promises';
import path from 'node:path';
import { glob } from 'glob';
import { parseFile } from '@ai-dup-code-agent/parser';
import type { CodeChunk, ScanOptions } from '@ai-dup-code-agent/types';
import { extractFunctions } from "@ai-dup-code-agent/parser/extractFunctions";
import { normalize } from "@ai-dup-code-agent/parser/normalize";

/**
 * Walk a repository and collect all code chunks from matching source files.
 */
export async function collectChunks(options: ScanOptions): Promise<{
  chunks: CodeChunk[];
  totalFiles: number;
}> {
  const { repoPath, extensions, excludeDirs } = options;

  // Build glob pattern for all supported extensions
  const extPattern =
    extensions.length === 1
      ? `**/*${extensions[0]}`
      : `**/*{${extensions.join(',')}}`;

  const files = await glob(extPattern, {
    cwd: repoPath,
    absolute: true,
    ignore: excludeDirs.map((d) => `**/${d}/**`),
  });

  const MAX_SIZE_BYTES =
    parseInt(process.env.MAX_FILE_SIZE_KB ?? '500', 10) * 1024;

  const chunks: CodeChunk[] = [];
  let parsedFiles = 0;

  await Promise.all(
    files.map(async (filePath: string) => {
      try {
        const stat = await fs.stat(filePath);
        if (stat.size > MAX_SIZE_BYTES) return; // skip very large files

        const fileChunks = await parseFile(filePath);
        chunks.push(...fileChunks);
        parsedFiles++;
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
