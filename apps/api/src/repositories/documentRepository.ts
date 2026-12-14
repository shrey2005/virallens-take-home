import type { DbQueryable } from "../db/pool.js";
import { formatVectorLiteral } from "../db/vector.js";
import { NotFoundError, UnprocessableEntityError } from "../errors.js";
import type {
  DocumentSummary,
  EmbeddedChunkInput,
  StoredDocumentMeta,
} from "../types/documents.js";

interface DocumentSummaryRow {
  id: string;
  group_key: string;
  filename: string;
  version: number;
  is_active: boolean;
  chunk_count: number;
  created_at: Date;
}

interface DocumentRow {
  id: string;
  group_key: string;
  filename: string;
  version: number;
  is_active: boolean;
  created_at: Date;
}

interface DocumentMetaRow {
  id: string;
  user_id: string;
  file_path: string;
}

function toDocumentSummary(row: DocumentSummaryRow): DocumentSummary {
  return {
    id: row.id,
    groupKey: row.group_key,
    filename: row.filename,
    version: row.version,
    isActive: row.is_active,
    chunkCount: row.chunk_count,
    createdAt: row.created_at,
  };
}

export interface InsertDocumentVersionParams {
  userId: string;
  groupKey: string;
  filename: string;
  filePath: string;
  replaceDocumentId?: string;
  chunks: readonly EmbeddedChunkInput[];
}

const CHUNK_INSERT_BATCH_SIZE = 200;

/**
 * Inserts a new active document version and bulk-inserts its chunks inside an active transaction,
 * deactivating any previous active version matching replaceDocumentId or (user_id, group_key).
 */
export async function insertDocumentVersionTx(
  tx: DbQueryable,
  params: InsertDocumentVersionParams,
): Promise<DocumentSummary> {
  if (params.chunks.length === 0) {
    throw new UnprocessableEntityError("Cannot save document with 0 chunks");
  }

  let effectiveGroupKey = params.groupKey;

  if (params.replaceDocumentId) {
    const targetResult = await tx.query<{ id: string; group_key: string }>(
      `SELECT id, group_key
       FROM documents
       WHERE id = $1 AND user_id = $2
       LIMIT 1
       FOR UPDATE`,
      [params.replaceDocumentId, params.userId],
    );

    const target = targetResult.rows[0];
    if (!target) {
      throw new NotFoundError("Document to replace not found");
    }
    effectiveGroupKey = target.group_key;
  }

  const existingResult = await tx.query<{ id: string; version: number }>(
    `SELECT id, version
     FROM documents
     WHERE user_id = $1 AND group_key = $2
     FOR UPDATE`,
    [params.userId, effectiveGroupKey],
  );

  const maxVersion = existingResult.rows.reduce(
    (highest, row) => Math.max(highest, row.version),
    0,
  );

  if (params.replaceDocumentId || existingResult.rows.length > 0) {
    await tx.query(
      `UPDATE documents
       SET is_active = FALSE
       WHERE user_id = $1 AND group_key = $2 AND is_active = TRUE`,
      [params.userId, effectiveGroupKey],
    );
  }

  const nextVersion = maxVersion + 1;

  const docResult = await tx.query<DocumentRow>(
    `INSERT INTO documents (user_id, group_key, filename, version, is_active, file_path)
     VALUES ($1, $2, $3, $4, TRUE, $5)
     RETURNING id, group_key, filename, version, is_active, created_at`,
    [params.userId, effectiveGroupKey, params.filename, nextVersion, params.filePath],
  );

  const insertedDoc = docResult.rows[0];
  if (!insertedDoc) {
    throw new Error("Failed to insert document record");
  }

  for (let offset = 0; offset < params.chunks.length; offset += CHUNK_INSERT_BATCH_SIZE) {
    const batch = params.chunks.slice(offset, offset + CHUNK_INSERT_BATCH_SIZE);
    const values: unknown[] = [];
    const placeholders: string[] = [];

    for (let i = 0; i < batch.length; i += 1) {
      const chunk = batch[i]!;
      const base = i * 5;
      placeholders.push(
        `($${base + 1}, $${base + 2}, $${base + 3}, $${base + 4}, $${base + 5}::vector)`,
      );
      values.push(
        insertedDoc.id,
        params.userId,
        chunk.pageNumber,
        chunk.content,
        formatVectorLiteral(chunk.embedding),
      );
    }

    await tx.query(
      `INSERT INTO chunks (document_id, user_id, page_number, content, embedding)
       VALUES ${placeholders.join(", ")}`,
      values,
    );
  }

  return {
    id: insertedDoc.id,
    groupKey: insertedDoc.group_key,
    filename: insertedDoc.filename,
    version: insertedDoc.version,
    isActive: insertedDoc.is_active,
    chunkCount: params.chunks.length,
    createdAt: insertedDoc.created_at,
  };
}

/** Lists active documents owned by the authenticated user. */
export async function listActiveDocumentsByUser(
  db: DbQueryable,
  userId: string,
): Promise<DocumentSummary[]> {
  const result = await db.query<DocumentSummaryRow>(
    `SELECT d.id,
            d.group_key,
            d.filename,
            d.version,
            d.is_active,
            d.created_at,
            COUNT(c.id)::int AS chunk_count
     FROM documents d
     LEFT JOIN chunks c ON c.document_id = d.id AND c.user_id = $1
     WHERE d.user_id = $1 AND d.is_active = TRUE
     GROUP BY d.id
     ORDER BY d.created_at DESC`,
    [userId],
  );

  return result.rows.map(toDocumentSummary);
}

/** Looks up a document owned by the authenticated user prior to physical file removal. */
export async function findOwnedDocumentMeta(
  db: DbQueryable,
  documentId: string,
  userId: string,
): Promise<StoredDocumentMeta | null> {
  const result = await db.query<DocumentMetaRow>(
    `SELECT id, user_id, file_path
     FROM documents
     WHERE id = $1 AND user_id = $2
     LIMIT 1`,
    [documentId, userId],
  );

  const row = result.rows[0];
  if (!row) {
    return null;
  }

  return {
    id: row.id,
    userId: row.user_id,
    filePath: row.file_path,
  };
}

/** Deletes a user-owned document row (cascading to chunks via ON DELETE CASCADE). */
export async function deleteOwnedDocument(
  db: DbQueryable,
  documentId: string,
  userId: string,
): Promise<boolean> {
  const result = await db.query<{ id: string }>(
    `DELETE FROM documents
     WHERE id = $1 AND user_id = $2
     RETURNING id`,
    [documentId, userId],
  );

  return result.rows.length > 0;
}
