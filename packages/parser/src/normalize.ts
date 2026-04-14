/**
 * Normalize a code snippet for embedding.
 * Strips comments, collapses whitespace, and lowercases identifiers
 * so that semantically equivalent but stylistically different snippets
 * produce similar vectors.
 */
export function normalizeCode(code: string): string {
  let normalized = code;

  // Remove single-line comments (// …)
  normalized = normalized.replace(/\/\/[^\n]*/g, '');

  // Remove multi-line comments (/* … */)
  normalized = normalized.replace(/\/\*[\s\S]*?\*\//g, '');

  // Remove Python/shell comments (# …)
  normalized = normalized.replace(/#[^\n]*/g, '');

  // Collapse multiple blank lines into one
  normalized = normalized.replace(/\n{3,}/g, '\n\n');

  // Collapse leading/trailing whitespace per line
  normalized = normalized
    .split('\n')
    .map((line) => line.trim())
    .join('\n');

  // Collapse multiple spaces into one
  normalized = normalized.replace(/ {2,}/g, ' ');

  return normalized.trim();
}


export function normalize(code: string): string {
  return code
    .replace(/\/\/.*$/gm, "") // remove comments
    .replace(/\s+/g, " ")     // normalize spaces
    .trim();
}
