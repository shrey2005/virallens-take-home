/** Formats a numeric embedding array as a pgvector literal string. */
export function formatVectorLiteral(embedding: readonly number[]): string {
  return `[${embedding.join(",")}]`;
}
