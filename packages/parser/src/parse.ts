import fs from 'node:fs/promises';
import fsSync from "fs";
import path from 'node:path';
import { extractFunctions } from './extractFunctions.js';
import { normalizeCode } from './normalize.js';
import type { CodeChunk } from '@ai-dup-code-agent/types';

export function readFile(filePath: string): string {
  return fsSync.readFileSync(filePath, "utf-8");
}

/** Detect language from file extension */
function detectLanguage(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  const langMap: Record<string, string> = {
    '.ts': 'typescript',
    '.tsx': 'typescript',
    '.js': 'javascript',
    '.jsx': 'javascript',
    '.py': 'python',
    '.java': 'java',
    '.go': 'go',
  };
  return langMap[ext] ?? 'unknown';
}

/**
 * Parse a single source file and return all extracted code chunks.
 * Returns an empty array if the file cannot be parsed.
 */
export async function parseFile(filePath: string): Promise<CodeChunk[]> {
  const source = await fs.readFile(filePath, 'utf-8');
  const language = detectLanguage(filePath);

  const rawChunks = extractFunctions(source, filePath, language);

  return rawChunks.map((chunk) => ({
    ...chunk,
    code: normalizeCode(chunk.code),
  }));
}
