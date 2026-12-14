import { afterEach, describe, expect, it, vi } from "vitest";
import { chunkExtractedPages } from "../src/services/chunker.js";
import {
  EMBEDDING_DIMENSIONS,
  OpenAIEmbeddingProvider,
  VoyageEmbeddingProvider,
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

describe("Embedding providers", () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it("calls Voyage AI voyage-3 and enforces 1024 dimensions", async () => {
    const validVector = Array.from({ length: EMBEDDING_DIMENSIONS }, (_, i) => i * 0.001);
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        data: [{ index: 0, embedding: validVector }],
      }),
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const provider = new VoyageEmbeddingProvider({ apiKey: "test-voyage-key" });
    const vectors = await provider.embedDocuments(["hello table"]);

    expect(vectors).toHaveLength(1);
    expect(vectors[0]).toHaveLength(EMBEDDING_DIMENSIONS);
    expect(fetchMock).toHaveBeenCalledWith(
      "https://api.voyageai.com/v1/embeddings",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({
          model: "voyage-3",
          input: ["hello table"],
          input_type: "document",
        }),
      }),
    );
  });

  it("calls OpenAI with dimensions=1024 and rejects mismatched embedding length", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        data: [{ index: 0, embedding: [0.1, 0.2, 0.3] }],
      }),
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const provider = new OpenAIEmbeddingProvider({ apiKey: "sk-test-openai-key" });
    await expect(provider.embedQuery("bad dims")).rejects.toThrow(/1024/);
  });
});
