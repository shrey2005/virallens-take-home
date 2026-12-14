import { existsSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { loadServerConfig } from "../src/config/env.js";
import { ServiceUnavailableError } from "../src/errors.js";
import { chunkExtractedPages } from "../src/services/chunker.js";
import {
  createEmbeddingProvider,
  DEFAULT_EMBEDDING_MODEL,
  EMBEDDING_DIMENSIONS,
  GeminiEmbeddingProvider,
  type GenAiEmbedModelsClient,
} from "../src/services/embeddingService.js";

describe("chunkExtractedPages", () => {
  it("splits at heading boundaries and attaches page numbers", () => {
    const chunks = chunkExtractedPages(
      [
        {
          pageNumber: 1,
          markdown: [
            "# Section One",
            "First paragraph under section one.",
            "## Section Two",
            "Second paragraph under section two.",
          ].join("\n\n"),
        },
        {
          pageNumber: 2,
          markdown: "# Page Two Heading\n\nContent on page two.",
        },
      ],
      { maxChunkChars: 500 },
    );

    expect(chunks).toEqual([
      {
        pageNumber: 1,
        content: "# Section One\n\nFirst paragraph under section one.",
      },
      {
        pageNumber: 1,
        content: "## Section Two\n\nSecond paragraph under section two.",
      },
      {
        pageNumber: 2,
        content: "# Page Two Heading\n\nContent on page two.",
      },
    ]);
  });

  it("never splits mid-table row and repeats Markdown header when splitting large tables", () => {
    const chunks = chunkExtractedPages(
      [
        {
          pageNumber: 3,
          markdown: [
            "| Metric | Value | Notes |",
            "| --- | --- | --- |",
            "| Revenue_Alpha | 1000 | First quarter total |",
            "| Revenue_Beta | 2000 | Second quarter total |",
            "| Revenue_Gamma | 3000 | Third quarter total |",
          ].join("\n"),
        },
      ],
      { maxChunkChars: 115 },
    );

    expect(chunks.length).toBeGreaterThan(1);
    for (const chunk of chunks) {
      expect(chunk.pageNumber).toBe(3);
      const lines = chunk.content.split("\n");
      expect(lines[0]).toBe("| Metric | Value | Notes |");
      expect(lines[1]).toBe("| --- | --- | --- |");
      for (const line of lines.slice(2)) {
        expect(line.startsWith("| ")).toBe(true);
        expect(line.endsWith(" |")).toBe(true);
      }
    }

    const joined = chunks.map((c) => c.content).join("\n");
    expect(joined).toContain("Revenue_Alpha");
    expect(joined).toContain("Revenue_Beta");
    expect(joined).toContain("Revenue_Gamma");
  });
});

describe("GeminiEmbeddingProvider", () => {
  it("calls @google/genai gemini-embedding-001 with outputDimensionality=768", async () => {
    expect(EMBEDDING_DIMENSIONS).toBe(768);
    const validVector = Array.from({ length: 768 }, (_, i) => i * 0.001);
    const embedContent = vi.fn(async () => ({
      embeddings: [{ values: validVector }],
    }));
    const modelsClient: GenAiEmbedModelsClient = { embedContent };

    const provider = new GeminiEmbeddingProvider({ modelsClient });
    const vectors = await provider.embedDocuments(["hello table"]);

    expect(vectors).toHaveLength(1);
    expect(vectors[0]).toHaveLength(768);
    expect(embedContent).toHaveBeenCalledWith({
      model: DEFAULT_EMBEDDING_MODEL,
      contents: ["hello table"],
      config: {
        taskType: "RETRIEVAL_DOCUMENT",
        outputDimensionality: 768,
      },
    });
  });

  it("uses RETRIEVAL_QUERY with outputDimensionality=768 and rejects mismatched vector length", async () => {
    const embedContent = vi.fn(async () => ({
      embeddings: [{ values: [0.1, 0.2, 0.3] }],
    }));
    const modelsClient: GenAiEmbedModelsClient = { embedContent };

    const provider = new GeminiEmbeddingProvider({ modelsClient });
    await expect(provider.embedQuery("bad dims")).rejects.toThrow(/768/);
    expect(embedContent).toHaveBeenCalledWith({
      model: DEFAULT_EMBEDDING_MODEL,
      contents: "bad dims",
      config: {
        taskType: "RETRIEVAL_QUERY",
        outputDimensionality: 768,
      },
    });
  });

  it("throws ServiceUnavailableError when GEMINI_API_KEY is not configured", async () => {
    const previous = process.env.GEMINI_API_KEY;
    delete process.env.GEMINI_API_KEY;
    try {
      const provider = createEmbeddingProvider({});
      await expect(provider.embedDocuments(["test"])).rejects.toBeInstanceOf(
        ServiceUnavailableError,
      );
    } finally {
      if (previous !== undefined) {
        process.env.GEMINI_API_KEY = previous;
      }
    }
  });

  it("loads GEMINI_API_KEY from root .env even when DATABASE_URL and JWT_SECRET are already set", () => {
    const rootEnvPath = path.resolve(import.meta.dirname, "../../../.env");
    if (!existsSync(rootEnvPath)) {
      return;
    }

    const prevDb = process.env.DATABASE_URL;
    const prevJwt = process.env.JWT_SECRET;
    const prevGemini = process.env.GEMINI_API_KEY;
    process.env.DATABASE_URL = "postgresql://postgres:test@localhost:5432/rag_docs";
    process.env.JWT_SECRET = "preset-jwt-secret-for-test-only-1234";
    delete process.env.GEMINI_API_KEY;

    try {
      const config = loadServerConfig();
      expect(config.geminiApiKey).toBeTruthy();
      expect(process.env.GEMINI_API_KEY).toBeTruthy();
    } finally {
      if (prevDb === undefined) delete process.env.DATABASE_URL;
      else process.env.DATABASE_URL = prevDb;
      if (prevJwt === undefined) delete process.env.JWT_SECRET;
      else process.env.JWT_SECRET = prevJwt;
      if (prevGemini === undefined) delete process.env.GEMINI_API_KEY;
      else process.env.GEMINI_API_KEY = prevGemini;
    }
  });
});
