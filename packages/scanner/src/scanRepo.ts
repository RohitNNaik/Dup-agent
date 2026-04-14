import type { ScanOptions, ScanResult, DuplicatePair } from '@ai-dup-code-agent/types';
import { buildPipeline } from './pipeline.js';
import fs from "fs";
import path from "path";
import { readFile } from "@ai-dup-code-agent/parser";
import { createChunks } from "./chunker.js";
import { getEmbedding } from "@ai-dup-code-agent/embeddings";
import { cosineSimilarity } from "@ai-dup-code-agent/similarity";
import { SIMILARITY_THRESHOLD } from "@ai-dup-code-agent/similarity/threshold";

/**
 * Main entry point for the scanner package.
 * Runs the full duplicate-detection pipeline for a given repository.
 */
export async function scanRepo(options: ScanOptions): Promise<ScanResult> {
  const pipeline = buildPipeline(options);
  return pipeline.run();
}

function getAllFiles(dir: string, ext = [".js", ".ts"]): string[] {
  let results: string[] = [];

  fs.readdirSync(dir).forEach((file) => {
    const fullPath = path.join(dir, file);
    const stat = fs.statSync(fullPath);

    if (stat.isDirectory()) {
      results = results.concat(getAllFiles(fullPath, ext));
    } else if (ext.includes(path.extname(fullPath))) {
      results.push(fullPath);
    }
  });

  return results;
}

export async function scanRepoForDuplicates(root: string): Promise<DuplicatePair[]> {
  const files = getAllFiles(root);

  let chunks: any[] = [];

  for (const file of files) {
    const code = readFile(file);
    chunks.push(...createChunks(code, file));
  }

  const embedded = await Promise.all(
    chunks.map(async (c) => ({
      ...c,
      embedding: await getEmbedding(c.content)
    }))
  );

  const duplicates: DuplicatePair[] = [];

  for (let i = 0; i < embedded.length; i++) {
    for (let j = i + 1; j < embedded.length; j++) {
      const sim = cosineSimilarity(
        embedded[i].embedding,
        embedded[j].embedding
      );

      if (sim > SIMILARITY_THRESHOLD) {
        duplicates.push({
          chunkA: embedded[i],
          chunkB: embedded[j],
          similarity: sim
        });
      }
    }
  }

  return duplicates;
}
