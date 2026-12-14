import { open, unlink } from "node:fs/promises";
import path from "node:path";
import { type DbPool, withTransaction } from "../db/pool.js";
import { BadRequestError, NotFoundError, UnprocessableEntityError } from "../errors.js";
import {
  deleteOwnedDocument,
  findOwnedDocumentMeta,
  insertDocumentVersionTx,
  listActiveDocumentsByUser,
} from "../repositories/documentRepository.js";
import type { DocumentSummary, EmbeddedChunkInput } from "../types/documents.js";
import { chunkExtractedPages } from "./chunker.js";
import type { EmbeddingProvider } from "./embeddingService.js";
import type { PdfExtractor } from "./pdfExtractor.js";

const PDF_MAGIC_PREFIX = Buffer.from("%PDF-");

export interface DocumentServiceDeps {
  db: DbPool;
  uploadDir: string;
  pdfExtractor: PdfExtractor;
  embeddingProvider: EmbeddingProvider;
}

export interface IngestDocumentInput {
  userId: string;
  originalFilename: string;
  storedFileName: string;
  storedFilePath: string;
  groupKey: string;
  replaceDocumentId?: string;
}

/** Resolves a stored file path inside uploadDir while preventing directory traversal. */
export function resolveUploadFilePath(uploadDir: string, storedPath: string): string {
  const baseDir = path.resolve(uploadDir);
  const candidate = path.isAbsolute(storedPath)
    ? path.resolve(storedPath)
    : path.resolve(baseDir, storedPath);

  const relative = path.relative(baseDir, candidate);
  if (relative.startsWith("..") || path.isAbsolute(relative) || relative.length === 0) {
    throw new BadRequestError("Invalid document file path");
  }

  return candidate;
}

/** Silently removes a file on disk if it exists, ignoring missing-file errors. */
export async function removeFileIfExists(filePath: string): Promise<void> {
  try {
    await unlink(filePath);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code !== "ENOENT") {
      throw error;
    }
  }
}

async function verifyPdfMagicBytes(filePath: string): Promise<void> {
  const handle = await open(filePath, "r");
  try {
    const header = Buffer.alloc(PDF_MAGIC_PREFIX.length);
    const { bytesRead } = await handle.read(header, 0, header.length, 0);
    if (bytesRead < PDF_MAGIC_PREFIX.length || !header.equals(PDF_MAGIC_PREFIX)) {
      throw new BadRequestError("Uploaded file is not a valid PDF document");
    }
  } finally {
    await handle.close();
  }
}

/** Extracts, chunks, embeds, and persists a PDF document version in a single transaction. */
export async function ingestDocument(
  deps: DocumentServiceDeps,
  input: IngestDocumentInput,
): Promise<DocumentSummary> {
  try {
    await verifyPdfMagicBytes(input.storedFilePath);

    const pages = await deps.pdfExtractor.extractPages(input.storedFilePath);
    const extractedTextLength = pages.reduce(
      (total, page) => total + page.markdown.trim().length,
      0,
    );

    if (extractedTextLength === 0) {
      console.warn(
        `[documents] Extracted empty text from PDF (pages=${pages.length}, textLength=0)`,
      );
      throw new UnprocessableEntityError("No extractable text found in PDF");
    }

    const chunks = chunkExtractedPages(pages);
    console.log(
      `[documents] Extracted pages=${pages.length}, textLength=${extractedTextLength}, chunks=${chunks.length}`,
    );

    if (chunks.length === 0) {
      throw new UnprocessableEntityError("Document produced zero chunks after parsing");
    }

    const embeddings = await deps.embeddingProvider.embedDocuments(
      chunks.map((chunk) => chunk.content),
    );

    if (embeddings.length !== chunks.length) {
      throw new Error("Embedding count does not match chunk count");
    }

    const embeddedChunks: EmbeddedChunkInput[] = chunks.map((chunk, index) => ({
      pageNumber: chunk.pageNumber,
      content: chunk.content,
      embedding: embeddings[index]!,
    }));

    console.log(
      `[documents] Generated ${embeddedChunks.length} embeddings (dims=${embeddedChunks[0]?.embedding.length ?? 0}); writing document and chunks in DB transaction`,
    );

    return await withTransaction(deps.db, (tx) =>
      insertDocumentVersionTx(tx, {
        userId: input.userId,
        groupKey: input.groupKey,
        filename: input.originalFilename,
        filePath: input.storedFileName,
        replaceDocumentId: input.replaceDocumentId,
        chunks: embeddedChunks,
      }),
    );
  } catch (error) {
    console.error(
      "[documents] Ingestion failed:",
      error instanceof Error ? `${error.name}: ${error.message}` : "Unknown error",
    );
    await removeFileIfExists(input.storedFilePath);
    throw error;
  }
}

/** Returns all active documents owned by the authenticated user. */
export async function getActiveDocuments(
  db: DbPool,
  userId: string,
): Promise<DocumentSummary[]> {
  return listActiveDocumentsByUser(db, userId);
}

/** Deletes a user-owned document's physical file and database record (cascading to chunks). */
export async function deleteDocument(
  deps: Pick<DocumentServiceDeps, "db" | "uploadDir">,
  documentId: string,
  userId: string,
): Promise<void> {
  const meta = await findOwnedDocumentMeta(deps.db, documentId, userId);
  if (!meta) {
    throw new NotFoundError("Document not found");
  }

  const physicalPath = resolveUploadFilePath(deps.uploadDir, meta.filePath);
  await removeFileIfExists(physicalPath);

  const deleted = await deleteOwnedDocument(deps.db, documentId, userId);
  if (!deleted) {
    throw new NotFoundError("Document not found");
  }
}
