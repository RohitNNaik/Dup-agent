import fs from 'node:fs/promises';
import path from 'node:path';
import type { ScanResult, DuplicateCluster } from '@ai-dup-code-agent/types';

function renderCluster(cluster: DuplicateCluster): string {
  const sim = (cluster.avgSimilarity * 100).toFixed(1);
  const badgeClass =
    cluster.avgSimilarity >= 0.98
      ? 'badge-exact'
      : cluster.avgSimilarity >= 0.93
      ? 'badge-high'
      : 'badge-similar';

  const rows = cluster.chunks
    .map(
      (c) => `
      <tr>
        <td><code>${c.name}</code></td>
        <td><code>${c.filePath}</code></td>
        <td>${c.startLine}–${c.endLine}</td>
        <td>${c.language}</td>
      </tr>`
    )
    .join('');

  return `
  <div class="cluster">
    <h3>Cluster #${cluster.id + 1} <span class="badge ${badgeClass}">~${sim}% similarity</span></h3>
    <table>
      <thead><tr><th>Function</th><th>File</th><th>Lines</th><th>Language</th></tr></thead>
      <tbody>${rows}</tbody>
    </table>
  </div>`;
}

/**
 * Generate a self-contained HTML report and write it to disk.
 * If `outputPath` is omitted, defaults to `./report.html`.
 */
export async function htmlReporter(
  result: ScanResult,
  outputPath = './report.html'
): Promise<void> {
  const { clusters, totalChunks, totalFiles, threshold, scannedAt, repoPath } = result;

  const clusterHTML = clusters.map(renderCluster).join('\n');

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>AI Dup Code Agent — Report</title>
  <style>
    body { font-family: system-ui, sans-serif; background: #0f1117; color: #e2e8f0; margin: 0; padding: 2rem; }
    h1 { color: #63b3ed; }
    h3 { color: #90cdf4; }
    .meta { background: #1a202c; border-radius: 8px; padding: 1rem; margin-bottom: 2rem; }
    .meta span { margin-right: 2rem; color: #a0aec0; }
    .meta strong { color: #e2e8f0; }
    .cluster { background: #1a202c; border-radius: 8px; padding: 1rem 1.5rem; margin-bottom: 1.5rem; border-left: 4px solid #4a5568; }
    table { width: 100%; border-collapse: collapse; margin-top: 0.75rem; }
    th { text-align: left; color: #718096; font-size: 0.85rem; padding: 0.4rem 0.75rem; }
    td { padding: 0.4rem 0.75rem; font-size: 0.9rem; border-top: 1px solid #2d3748; }
    code { background: #2d3748; padding: 0.1em 0.4em; border-radius: 4px; font-size: 0.85em; }
    .badge { padding: 0.2em 0.7em; border-radius: 999px; font-size: 0.8em; font-weight: 600; }
    .badge-exact { background: #fc8181; color: #1a202c; }
    .badge-high  { background: #f6ad55; color: #1a202c; }
    .badge-similar { background: #63b3ed; color: #1a202c; }
    .empty { color: #68d391; font-size: 1.1rem; }
  </style>
</head>
<body>
  <h1>🤖 AI Duplicate Code Agent — Scan Report</h1>
  <div class="meta">
    <span><strong>Repo:</strong> ${repoPath}</span>
    <span><strong>Scanned:</strong> ${scannedAt}</span>
    <span><strong>Files:</strong> ${totalFiles}</span>
    <span><strong>Chunks:</strong> ${totalChunks}</span>
    <span><strong>Threshold:</strong> ${(threshold * 100).toFixed(0)}%</span>
    <span><strong>Clusters:</strong> ${clusters.length}</span>
  </div>
  ${clusters.length === 0 ? '<p class="empty">✅ No duplicate code found above threshold.</p>' : clusterHTML}
</body>
</html>`;

  await fs.mkdir(path.dirname(path.resolve(outputPath)), { recursive: true });
  await fs.writeFile(outputPath, html, 'utf-8');
  console.log(`🌐  HTML report written to: ${outputPath}`);
}
