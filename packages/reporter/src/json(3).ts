import fs from 'node:fs/promises';
import path from 'node:path';
import type { ScanResult } from '@ai-dup-code-agent/types';

/**
 * Write the scan result as pretty-printed JSON.
 * If `outputPath` is omitted, prints to stdout.
 */
export async function jsonReporter(
  result: ScanResult,
  outputPath?: string
): Promise<void> {
  const json = JSON.stringify(result, null, 2);

  if (!outputPath) {
    console.log(json);
    return;
  }

  await fs.mkdir(path.dirname(outputPath), { recursive: true });
  await fs.writeFile(outputPath, json, 'utf-8');
  console.log(`📄  JSON report written to: ${outputPath}`);
}
