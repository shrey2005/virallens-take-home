import { mkdtemp, readdir, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { Pool } from "pg";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { loadServerConfig } from "../src/config/env.js";
import { runMigrations } from "../src/db/migrate.js";
import { createDbPool, withTransaction } from "../src/db/pool.js";
import { UnprocessableEntityError } from "../src/errors.js";
import { insertDocumentVersionTx } from "../src/repositories/documentRepository.js";
import {
  EMBEDDING_DIMENSIONS,
  type EmbeddingProvider,
} from "../src/services/embeddingService.js";
import {
  createBlankPdfBuffer,
  createSampleTablePdfBuffer,
} from "./helpers/createTestPdf.js";

const TEST_EMAIL_PREFIX = "docs-int-test-";
const MAX_TEST_UPLOAD_BYTES = 1024 * 1024;

function makeDeterministicVector(seedText: string): number[] {
  let hash = 0;
  for (let i = 0; i < seedText.length; i += 1) {
    hash = (hash * 31 + seedText.charCodeAt(i)) >>> 0;
  }
  const vec = Array.from({ length: EMBEDDING_DIMENSIONS }, (_, i) =>
    Math.sin(hash + i + 1) * 0.5,
  );
  const norm = Math.sqrt(vec.reduce((sum, v) => sum + v * v, 0)) || 1;
  return vec.map((v) => v / norm);
}

class DeterministicTestEmbeddingProvider implements EmbeddingProvider {
  async embedDocuments(texts: readonly string[]): Promise<number[][]> {
    return texts.map((text) => makeDeterministicVector(text));
  }

  async embedQuery(text: string): Promise<number[]> {
    return makeDeterministicVector(text);
  }
}

async function signupAndGetAgent(
  app: ReturnType<typeof createApp>,
  suffix: string,
): Promise<{ agent: ReturnType<typeof request.agent>; userId: string }> {
  const agent = request.agent(app);
  const email = `${TEST_EMAIL_PREFIX}${suffix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}@example.com`;
  const res = await agent
    .post("/api/auth/signup")
    .send({ email, password: "StrongPassword123!" })
    .expect(201);

  return { agent, userId: res.body.user.id as string };
}

describe("Documents API integration", () => {
  let pool: Pool;
  let uploadDir: string;
  let app: ReturnType<typeof createApp>;

  beforeAll(async () => {
    const config = loadServerConfig();
    pool = createDbPool(config.databaseUrl);
    await runMigrations(pool);
    uploadDir = await mkdtemp(path.join(os.tmpdir(), "virallens-docs-test-"));

    app = createApp({
      db: pool,
      jwtSecret: config.jwtSecret,
      corsOrigin: config.corsOrigin,
      isProduction: false,
      uploadDir,
      maxUploadSizeBytes: MAX_TEST_UPLOAD_BYTES,
      embeddingProvider: new DeterministicTestEmbeddingProvider(),
    });
  });

  beforeEach(async () => {
    await pool.query("DELETE FROM users WHERE email LIKE $1", [`${TEST_EMAIL_PREFIX}%`]);
    const files = await readdir(uploadDir);
    await Promise.all(
      files.map((file) => rm(path.join(uploadDir, file), { force: true, recursive: true })),
    );
  });

  afterAll(async () => {
    await pool.query("DELETE FROM users WHERE email LIKE $1", [`${TEST_EMAIL_PREFIX}%`]);
    await pool.end();
    await rm(uploadDir, { recursive: true, force: true });
  });

  it("returns 401 when unauthenticated", async () => {
    await request(app).get("/api/documents").expect(401);
    await request(app)
      .post("/api/documents")
      .attach("file", Buffer.from("%PDF-1.4\n"), "test.pdf")
      .expect(401);
    await request(app)
      .delete("/api/documents/00000000-0000-0000-0000-000000000000")
      .expect(401);
  });

  it("rejects non-PDF files and oversized uploads without leaving files on disk", async () => {
    const { agent } = await signupAndGetAgent(app, "validation");

    await agent
      .post("/api/documents")
      .attach("file", Buffer.from("plain text content"), {
        filename: "notes.txt",
        contentType: "text/plain",
      })
      .expect(400);

    await agent
      .post("/api/documents")
      .attach("file", Buffer.from("not actually a pdf"), {
        filename: "fake.pdf",
        contentType: "application/pdf",
      })
      .expect(400);

    const oversizedBuffer = Buffer.concat([
      Buffer.from("%PDF-1.4\n"),
      Buffer.alloc(MAX_TEST_UPLOAD_BYTES + 1024, 65),
    ]);
    await agent
      .post("/api/documents")
      .attach("file", oversizedBuffer, {
        filename: "too-big.pdf",
        contentType: "application/pdf",
      })
      .expect(413);

    expect(await readdir(uploadDir)).toEqual([]);
  });

  it("returns 422 and saves 0 document/chunk rows for blank PDFs, and rolls back transactions if chunk insert fails", async () => {
    const { agent, userId } = await signupAndGetAgent(app, "blank-and-rollback");

    // 1. Blank PDF -> 422, no file on disk, no document row
    await agent
      .post("/api/documents")
      .attach("file", createBlankPdfBuffer(), {
        filename: "blank.pdf",
        contentType: "application/pdf",
      })
      .expect(422);

    expect(await readdir(uploadDir)).toEqual([]);
    const docsAfterBlank = await pool.query<{ count: number }>(
      "SELECT COUNT(*)::int AS count FROM documents WHERE user_id = $1",
      [userId],
    );
    expect(docsAfterBlank.rows[0]?.count).toBe(0);

    // 2. Repository rejects 0-chunk inserts with 422
    await expect(
      withTransaction(pool, (tx) =>
        insertDocumentVersionTx(tx, {
          userId,
          groupKey: "empty-chunks",
          filename: "empty.pdf",
          filePath: "empty.pdf",
          chunks: [],
        }),
      ),
    ).rejects.toBeInstanceOf(UnprocessableEntityError);

    // 3. Failed chunk insert inside transaction rolls back the documents row
    await expect(
      withTransaction(pool, (tx) =>
        insertDocumentVersionTx(tx, {
          userId,
          groupKey: "bad-vector",
          filename: "bad-vector.pdf",
          filePath: "bad-vector.pdf",
          chunks: [
            {
              pageNumber: 1,
              content: "Valid text",
              embedding: [0.1, 0.2, 0.3], // wrong dims triggers pgvector error after INSERT documents
            },
          ],
        }),
      ),
    ).rejects.toThrow();

    const docsAfterRollback = await pool.query<{ count: number }>(
      "SELECT COUNT(*)::int AS count FROM documents WHERE user_id = $1",
      [userId],
    );
    expect(docsAfterRollback.rows[0]?.count).toBe(0);
  });

  it("extracts Markdown tables with page numbers, stores vector(768) chunks, versions replacements, enforces tenant isolation, and cascades delete", async () => {
    const owner = await signupAndGetAgent(app, "owner");
    const otherUser = await signupAndGetAgent(app, "other");
    const pdfBuffer = createSampleTablePdfBuffer();

    const uploadV1 = await owner.agent
      .post("/api/documents")
      .field("groupKey", "quarterly-report")
      .attach("file", pdfBuffer, {
        filename: "report-q1.pdf",
        contentType: "application/pdf",
      })
      .expect(201);

    const docV1 = uploadV1.body.document;
    expect(docV1).toMatchObject({
      groupKey: "quarterly-report",
      filename: "report-q1.pdf",
      version: 1,
      isActive: true,
    });
    expect(docV1.chunkCount).toBeGreaterThanOrEqual(2);

    const v1Chunks = await pool.query<{
      page_number: number;
      content: string;
      dims: number;
    }>(
      `SELECT page_number, content, vector_dims(embedding) AS dims
       FROM chunks
       WHERE document_id = $1 AND user_id = $2
       ORDER BY page_number ASC`,
      [docV1.id, owner.userId],
    );

    expect(EMBEDDING_DIMENSIONS).toBe(768);
    expect(v1Chunks.rows.length).toBe(docV1.chunkCount);
    expect(v1Chunks.rows.every((row) => row.dims === 768)).toBe(true);
    expect(v1Chunks.rows.some((row) => row.page_number === 1)).toBe(true);
    expect(v1Chunks.rows.some((row) => row.page_number === 2)).toBe(true);

    const page1Content = v1Chunks.rows
      .filter((row) => row.page_number === 1)
      .map((row) => row.content)
      .join("\n");
    expect(page1Content).toContain("| Region | Q1 | Q2 |");
    expect(page1Content).toContain("| North | 120 | 145 |");
    expect(page1Content).toContain("| South | 95 | 110 |");

    const page2Content = v1Chunks.rows
      .filter((row) => row.page_number === 2)
      .map((row) => row.content)
      .join("\n");
    expect(page2Content).toContain("All figures are audited.");

    // Version 2 via matching (user_id, group_key)
    const uploadV2 = await owner.agent
      .post("/api/documents")
      .field("groupKey", "quarterly-report")
      .attach("file", pdfBuffer, {
        filename: "report-q2.pdf",
        contentType: "application/pdf",
      })
      .expect(201);

    expect(uploadV2.body.document).toMatchObject({
      groupKey: "quarterly-report",
      filename: "report-q2.pdf",
      version: 2,
      isActive: true,
    });

    // Version 3 via explicit replaceDocumentId
    const uploadV3 = await owner.agent
      .post("/api/documents")
      .field("replaceDocumentId", uploadV2.body.document.id)
      .attach("file", pdfBuffer, {
        filename: "report-q3.pdf",
        contentType: "application/pdf",
      })
      .expect(201);

    const docV3 = uploadV3.body.document;
    expect(docV3).toMatchObject({
      groupKey: "quarterly-report",
      filename: "report-q3.pdf",
      version: 3,
      isActive: true,
    });

    const dbVersions = await pool.query<{ version: number; is_active: boolean }>(
      `SELECT version, is_active
       FROM documents
       WHERE user_id = $1 AND group_key = $2
       ORDER BY version ASC`,
      [owner.userId, "quarterly-report"],
    );
    expect(dbVersions.rows).toEqual([
      { version: 1, is_active: false },
      { version: 2, is_active: false },
      { version: 3, is_active: true },
    ]);

    // GET /api/documents returns only active documents for req.user.id
    const ownerList = await owner.agent.get("/api/documents").expect(200);
    expect(ownerList.body.documents).toHaveLength(1);
    expect(ownerList.body.documents[0]).toMatchObject({
      id: docV3.id,
      version: 3,
      isActive: true,
    });

    // Tenant isolation: another user cannot list, replace, or delete owner's document
    const otherList = await otherUser.agent.get("/api/documents").expect(200);
    expect(otherList.body.documents).toEqual([]);

    await otherUser.agent
      .post("/api/documents")
      .field("replaceDocumentId", docV3.id)
      .attach("file", pdfBuffer, {
        filename: "hijack.pdf",
        contentType: "application/pdf",
      })
      .expect(404);

    await otherUser.agent.delete(`/api/documents/${docV3.id}`).expect(404);

    // Owner deletes v3 -> physical file deleted + chunks cascaded
    const filesBeforeDelete = await readdir(uploadDir);
    expect(filesBeforeDelete.length).toBe(3);

    await owner.agent.delete(`/api/documents/${docV3.id}`).expect(200);

    const filesAfterDelete = await readdir(uploadDir);
    expect(filesAfterDelete.length).toBe(2);

    const remainingChunksForV3 = await pool.query<{ count: number }>(
      "SELECT COUNT(*)::int AS count FROM chunks WHERE document_id = $1",
      [docV3.id],
    );
    expect(remainingChunksForV3.rows[0]?.count).toBe(0);

    const activeAfterDelete = await owner.agent.get("/api/documents").expect(200);
    expect(activeAfterDelete.body.documents).toEqual([]);
  });
});
