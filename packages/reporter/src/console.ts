import chalk from 'chalk';
import type { ScanResult, DuplicatePair } from '@ai-dup-code-agent/types';

/**
 * Print a formatted duplicate-code report to stdout.
 */
export function consoleReporter(result: ScanResult): void {
  const { clusters, totalChunks, totalFiles, threshold, scannedAt, repoPath } = result;

  console.log('\n' + chalk.bold.blue('═══════════════════════════════════════════════'));
  console.log(chalk.bold.blue('   🤖  AI Duplicate Code Agent — Scan Report   '));
  console.log(chalk.bold.blue('═══════════════════════════════════════════════\n'));

  console.log(`${chalk.dim('Repo      :')} ${repoPath}`);
  console.log(`${chalk.dim('Scanned   :')} ${scannedAt}`);
  console.log(`${chalk.dim('Files     :')} ${totalFiles}`);
  console.log(`${chalk.dim('Chunks    :')} ${totalChunks}`);
  console.log(`${chalk.dim('Threshold :')} ${(threshold * 100).toFixed(0)}%`);
  console.log(`${chalk.dim('Clusters  :')} ${clusters.length}\n`);

  if (clusters.length === 0) {
    console.log(chalk.green('✅  No duplicate code found above threshold.\n'));
    return;
  }

  for (const cluster of clusters) {
    const sim = (cluster.avgSimilarity * 100).toFixed(1);
    const label =
      cluster.avgSimilarity >= 0.98
        ? chalk.red(`[EXACT ~${sim}%]`)
        : cluster.avgSimilarity >= 0.93
        ? chalk.yellow(`[HIGH ~${sim}%]`)
        : chalk.cyan(`[SIMILAR ~${sim}%]`);

    console.log(`${chalk.bold(`Cluster #${cluster.id + 1}`)} ${label}`);

    for (const chunk of cluster.chunks) {
      console.log(
        `  ${chalk.dim('•')} ${chalk.green(chunk.name)} ${chalk.dim(`(${chunk.filePath}:${chunk.startLine}–${chunk.endLine})`)}`
      );
    }
    console.log();
  }
}

export function printResults(results: DuplicatePair[]) {
  if (results.length === 0) {
    console.log("✅ No duplicates found");
    return;
  }

  console.log("🚨 Duplicates Found:\n");

  results.forEach((r, i) => {
    console.log(`Pair ${i + 1}`);
    console.log(`File A: ${r.chunkA.filePath}`);
    console.log(`File B: ${r.chunkB.filePath}`);
    console.log(`Similarity: ${r.similarity.toFixed(2)}\n`);
  });
}
