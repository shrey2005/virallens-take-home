import type { DbQueryable } from "../db/pool.js";
import { formatVectorLiteral } from "../db/vector.js";
import type { RetrievedChunk } from "../types/chat.js";

interface SimilarChunkRow {
  id: string;
  document_id: string;
  filename: string;
  page_number: number;
  content: string;
  similarity: number;
}

/**
 * Queries top-k chunks across active documents owned by the authenticated user,
 * ordered by pgvector cosine distance (<=>).
 */
export async function searchSimilarActiveChunks(
  db: DbQueryable,
  params: {
    userId: string;
    queryEmbedding: readonly number[];
    limit: number;
  },
): Promise<RetrievedChunk[]> {
  const vectorLiteral = formatVectorLiteral(params.queryEmbedding);

  const result = await db.query<SimilarChunkRow>(
    `SELECT c.id,
            c.document_id,
            d.filename,
            c.page_number,
            c.content,
            (1 - (c.embedding <=> $2::vector))::double precision AS similarity
     FROM chunks c
     INNER JOIN documents d
       ON d.id = c.document_id
      AND d.user_id = $1
     WHERE c.user_id = $1
       AND d.is_active = TRUE
     ORDER BY c.embedding <=> $2::vector ASC
     LIMIT $3`,
    [params.userId, vectorLiteral, params.limit],
  );

  return result.rows.map((row) => ({
    dbChunkId: row.id,
    documentId: row.document_id,
    filename: row.filename,
    pageNumber: row.page_number,
    content: row.content,
    similarity: Number(row.similarity),
  }));
}
