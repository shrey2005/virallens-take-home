import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { Pool } from "pg";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app.js";
import { loadServerConfig } from "../src/config/env.js";
import { runMigrations } from "../src/db/migrate.js";
import { createDbPool } from "../src/db/pool.js";
import type { ChatCompletionInput, ChatLlmClient } from "../src/services/geminiChatClient.js";
import { ABSTENTION_ANSWER } from "../src/services/chatService.js";
import {
  EMBEDDING_DIMENSIONS,
  type EmbeddingProvider,
} from "../src/services/embeddingService.js";
import { createSampleTablePdfBuffer } from "./helpers/createTestPdf.js";

const TEST_EMAIL_PREFIX = "chat-int-test-";

function makeTopicVector(text: string): number[] {
  const lower = text.toLowerCase();
  const vec = new Array<number>(EMBEDDING_DIMENSIONS).fill(0);

  if (/\b(revenue|region|north|south|q1|q2|quarterly)\b/.test(lower)) {
    vec[0] = 1;
  } else if (/\b(appendix|audited|notes|figures)\b/.test(lower)) {
    vec[1] = 1;
  } else {
    vec[2] = 1;
  }

  return vec;
}

class TopicEmbeddingProvider implements EmbeddingProvider {
  async embedDocuments(texts: readonly string[]): Promise<number[][]> {
    return texts.map((text) => makeTopicVector(text));
  }

  async embedQuery(text: string): Promise<number[]> {
    return makeTopicVector(text);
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

describe("Chat API integration", () => {
  let pool: Pool;
  let uploadDir: string;
  let app: ReturnType<typeof createApp>;
  let llmGenerateSpy: ReturnType<typeof vi.fn<(input: ChatCompletionInput) => Promise<string>>>;

  beforeAll(async () => {
    const config = loadServerConfig();
    pool = createDbPool(config.databaseUrl);
    await runMigrations(pool);
    uploadDir = await mkdtemp(path.join(os.tmpdir(), "virallens-chat-test-"));

    llmGenerateSpy = vi.fn(async () => "North Q1 revenue was 120 [1].");
    const llmClient: ChatLlmClient = {
      generateAnswer: llmGenerateSpy,
    };

    app = createApp({
      db: pool,
      jwtSecret: config.jwtSecret,
      corsOrigin: config.corsOrigin,
      isProduction: false,
      uploadDir,
      maxUploadSizeBytes: 1024 * 1024,
      embeddingProvider: new TopicEmbeddingProvider(),
      llmClient,
    });
  });

  beforeEach(async () => {
    await pool.query("DELETE FROM users WHERE email LIKE $1", [`${TEST_EMAIL_PREFIX}%`]);
    llmGenerateSpy.mockClear();
  });

  afterAll(async () => {
    await pool.query("DELETE FROM users WHERE email LIKE $1", [`${TEST_EMAIL_PREFIX}%`]);
    await pool.end();
    await rm(uploadDir, { recursive: true, force: true });
  });

  it("returns 401 when unauthenticated and 400 on invalid question payload", async () => {
    await request(app).post("/api/chat").send({ question: "Hello?" }).expect(401);

    const { agent } = await signupAndGetAgent(app, "validation");
    await agent.post("/api/chat").send({}).expect(400);
    await agent.post("/api/chat").send({ question: "   " }).expect(400);
  });

  it("retrieves active tenant chunks with pgvector, passes <retrieved_context>, cites inline, enforces tenant isolation, and abstains below threshold", async () => {
    const owner = await signupAndGetAgent(app, "owner");
    const otherUser = await signupAndGetAgent(app, "other");
    const pdfBuffer = createSampleTablePdfBuffer();

    const uploadV1 = await owner.agent
      .post("/api/documents")
      .field("groupKey", "rev-report")
      .attach("file", pdfBuffer, {
        filename: "revenue-v1.pdf",
        contentType: "application/pdf",
      })
      .expect(201);

    // Replace with v2 so v1 becomes is_active = false
    const uploadV2 = await owner.agent
      .post("/api/documents")
      .field("replaceDocumentId", uploadV1.body.document.id)
      .attach("file", pdfBuffer, {
        filename: "revenue-v2.pdf",
        contentType: "application/pdf",
      })
      .expect(201);

    const v2DocId = uploadV2.body.document.id as string;

    // 1. Matching question -> retrieves only active v2 chunks, calls Claude, returns citation
    const chatRes = await owner.agent
      .post("/api/chat")
      .send({ question: "What was North Q1 revenue?" })
      .expect(200);

    expect(llmGenerateSpy).toHaveBeenCalledTimes(1);
    const promptArg = llmGenerateSpy.mock.calls[0]?.[0];
    expect(promptArg?.userMessage).toContain("<retrieved_context>");
    expect(promptArg?.userMessage).toContain(`doc_id="${v2DocId}"`);
    expect(promptArg?.userMessage).toContain('filename="revenue-v2.pdf"');
    expect(promptArg?.userMessage).not.toContain('filename="revenue-v1.pdf"');

    expect(chatRes.body).toEqual({
      answer: "North Q1 revenue was 120 [1].",
      abstained: false,
      citations: [
        expect.objectContaining({
          chunkId: "1",
          documentId: v2DocId,
          filename: "revenue-v2.pdf",
          pageNumber: 1,
        }),
      ],
    });
    expect(chatRes.body.citations[0].snippet).toContain("North");

    // 2. Unrelated question (< 0.35 cosine similarity) -> abstains without calling Claude
    llmGenerateSpy.mockClear();
    const unrelatedRes = await owner.agent
      .post("/api/chat")
      .send({ question: "What is the weather forecast tomorrow?" })
      .expect(200);

    expect(unrelatedRes.body).toEqual({
      answer: ABSTENTION_ANSWER,
      abstained: true,
      citations: [],
    });
    expect(llmGenerateSpy).not.toHaveBeenCalled();

    // 3. Tenant isolation -> another user cannot retrieve owner's chunks
    const otherRes = await otherUser.agent
      .post("/api/chat")
      .send({ question: "What was North Q1 revenue?" })
      .expect(200);

    expect(otherRes.body).toEqual({
      answer: ABSTENTION_ANSWER,
      abstained: true,
      citations: [],
    });
    expect(llmGenerateSpy).not.toHaveBeenCalled();
  });
});
