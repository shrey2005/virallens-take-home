import { ServiceUnavailableError } from "../errors.js";

export const EMBEDDING_DIMENSIONS = 1024;
const DEFAULT_BATCH_SIZE = 64;

export interface EmbeddingProvider {
  embedDocuments(texts: readonly string[]): Promise<number[][]>;
  embedQuery(text: string): Promise<number[]>;
}

function assertValidVector(vector: unknown): number[] {
  if (!Array.isArray(vector) || vector.length !== EMBEDDING_DIMENSIONS) {
    const actual = Array.isArray(vector) ? vector.length : typeof vector;
    throw new Error(
      `Expected ${EMBEDDING_DIMENSIONS}-dimensional embedding vector, received ${actual}`,
    );
  }
  for (const value of vector) {
    if (typeof value !== "number" || !Number.isFinite(value)) {
      throw new Error("Embedding vector contains non-numeric value");
    }
  }
  return vector as number[];
}

function chunkArray<T>(items: readonly T[], size: number): T[][] {
  const batches: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    batches.push(items.slice(i, i + size));
  }
  return batches;
}

/** Voyage AI embeddings using voyage-3 (native 1024 dimensions matching vector(1024)). */
export class VoyageEmbeddingProvider implements EmbeddingProvider {
  private readonly apiKey: string;
  private readonly model: string;
  private readonly baseUrl: string;

  constructor(options: { apiKey: string; model?: string; baseUrl?: string }) {
    this.apiKey = options.apiKey;
    this.model = options.model ?? "voyage-3";
    this.baseUrl = (options.baseUrl ?? "https://api.voyageai.com/v1").replace(/\/+$/, "");
  }

  async embedDocuments(texts: readonly string[]): Promise<number[][]> {
    if (texts.length === 0) return [];
    const results: number[][] = [];
    for (const batch of chunkArray(texts, DEFAULT_BATCH_SIZE)) {
      const vectors = await this.requestEmbeddings(batch, "document");
      results.push(...vectors);
    }
    return results;
  }

  async embedQuery(text: string): Promise<number[]> {
    const [vector] = await this.requestEmbeddings([text], "query");
    if (!vector) {
      throw new Error("Voyage AI returned no query embedding");
    }
    return vector;
  }

  private async requestEmbeddings(
    input: readonly string[],
    inputType: "document" | "query",
  ): Promise<number[][]> {
    const response = await fetch(`${this.baseUrl}/embeddings`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${this.apiKey}`,
      },
      body: JSON.stringify({
        model: this.model,
        input,
        input_type: inputType,
      }),
    });

    if (!response.ok) {
      throw new ServiceUnavailableError(
        `Voyage embedding request failed with status ${response.status}`,
      );
    }

    const payload = (await response.json()) as {
      data?: Array<{ index?: number; embedding?: unknown }>;
    };
    const sorted = [...(payload.data ?? [])].sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
    if (sorted.length !== input.length) {
      throw new Error("Voyage embedding count mismatch");
    }

    return sorted.map((item) => assertValidVector(item.embedding));
  }
}

/** OpenAI embeddings configured to 1024 dimensions matching vector(1024). */
export class OpenAIEmbeddingProvider implements EmbeddingProvider {
  private readonly apiKey: string;
  private readonly model: string;
  private readonly baseUrl: string;

  constructor(options: { apiKey: string; model?: string; baseUrl?: string }) {
    this.apiKey = options.apiKey;
    this.model = options.model ?? "text-embedding-3-small";
    this.baseUrl = (options.baseUrl ?? "https://api.openai.com/v1").replace(/\/+$/, "");
  }

  async embedDocuments(texts: readonly string[]): Promise<number[][]> {
    if (texts.length === 0) return [];
    const results: number[][] = [];
    for (const batch of chunkArray(texts, DEFAULT_BATCH_SIZE)) {
      const vectors = await this.requestEmbeddings(batch);
      results.push(...vectors);
    }
    return results;
  }

  async embedQuery(text: string): Promise<number[]> {
    const [vector] = await this.requestEmbeddings([text]);
    if (!vector) {
      throw new Error("OpenAI returned no query embedding");
    }
    return vector;
  }

  private async requestEmbeddings(input: readonly string[]): Promise<number[][]> {
    const response = await fetch(`${this.baseUrl}/embeddings`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${this.apiKey}`,
      },
      body: JSON.stringify({
        model: this.model,
        input,
        dimensions: EMBEDDING_DIMENSIONS,
      }),
    });

    if (!response.ok) {
      throw new ServiceUnavailableError(
        `OpenAI embedding request failed with status ${response.status}`,
      );
    }

    const payload = (await response.json()) as {
      data?: Array<{ index?: number; embedding?: unknown }>;
    };
    const sorted = [...(payload.data ?? [])].sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
    if (sorted.length !== input.length) {
      throw new Error("OpenAI embedding count mismatch");
    }

    return sorted.map((item) => assertValidVector(item.embedding));
  }
}

/** Gemini embeddings using outputDimensionality=1024 matching vector(1024). */
export class GeminiEmbeddingProvider implements EmbeddingProvider {
  private readonly apiKey: string;
  private readonly model: string;
  private readonly baseUrl: string;

  constructor(options: { apiKey: string; model?: string; baseUrl?: string }) {
    this.apiKey = options.apiKey;
    this.model = options.model ?? "gemini-embedding-001";
    this.baseUrl = (
      options.baseUrl ?? "https://generativelanguage.googleapis.com/v1beta"
    ).replace(/\/+$/, "");
  }

  async embedDocuments(texts: readonly string[]): Promise<number[][]> {
    if (texts.length === 0) return [];
    const results: number[][] = [];
    for (const batch of chunkArray(texts, DEFAULT_BATCH_SIZE)) {
      const response = await fetch(
        `${this.baseUrl}/models/${this.model}:batchEmbedContents`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-goog-api-key": this.apiKey,
          },
          body: JSON.stringify({
            requests: batch.map((text) => ({
              model: `models/${this.model}`,
              content: { parts: [{ text }] },
              taskType: "RETRIEVAL_DOCUMENT",
              outputDimensionality: EMBEDDING_DIMENSIONS,
            })),
          }),
        },
      );

      if (!response.ok) {
        throw new ServiceUnavailableError(
          `Gemini embedding request failed with status ${response.status}`,
        );
      }

      const payload = (await response.json()) as {
        embeddings?: Array<{ values?: unknown }>;
      };
      const vectors = payload.embeddings ?? [];
      if (vectors.length !== batch.length) {
        throw new Error("Gemini embedding count mismatch");
      }
      results.push(...vectors.map((item) => assertValidVector(item.values)));
    }
    return results;
  }

  async embedQuery(text: string): Promise<number[]> {
    const response = await fetch(`${this.baseUrl}/models/${this.model}:embedContent`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": this.apiKey,
      },
      body: JSON.stringify({
        model: `models/${this.model}`,
        content: { parts: [{ text }] },
        taskType: "RETRIEVAL_QUERY",
        outputDimensionality: EMBEDDING_DIMENSIONS,
      }),
    });

    if (!response.ok) {
      throw new ServiceUnavailableError(
        `Gemini query embedding request failed with status ${response.status}`,
      );
    }

    const payload = (await response.json()) as { embedding?: { values?: unknown } };
    return assertValidVector(payload.embedding?.values);
  }
}

class UnconfiguredEmbeddingProvider implements EmbeddingProvider {
  async embedDocuments(): Promise<number[][]> {
    throw new ServiceUnavailableError(
      "Embedding provider is not configured (set EMBEDDING_API_KEY or GEMINI_API_KEY)",
    );
  }

  async embedQuery(): Promise<number[]> {
    throw new ServiceUnavailableError(
      "Embedding provider is not configured (set EMBEDDING_API_KEY or GEMINI_API_KEY)",
    );
  }
}

export function createEmbeddingProvider(config: {
  embeddingProvider?: string;
  embeddingApiKey?: string;
  geminiApiKey?: string;
}): EmbeddingProvider {
  const provider = config.embeddingProvider?.toLowerCase();

  if (provider === "voyage" && config.embeddingApiKey) {
    return new VoyageEmbeddingProvider({ apiKey: config.embeddingApiKey });
  }
  if (provider === "openai" && config.embeddingApiKey) {
    return new OpenAIEmbeddingProvider({ apiKey: config.embeddingApiKey });
  }
  if (provider === "gemini" && (config.embeddingApiKey || config.geminiApiKey)) {
    return new GeminiEmbeddingProvider({
      apiKey: config.embeddingApiKey ?? config.geminiApiKey!,
    });
  }

  if (config.embeddingApiKey) {
    if (config.embeddingApiKey.startsWith("sk-")) {
      return new OpenAIEmbeddingProvider({ apiKey: config.embeddingApiKey });
    }
    return new VoyageEmbeddingProvider({ apiKey: config.embeddingApiKey });
  }

  if (config.geminiApiKey) {
    return new GeminiEmbeddingProvider({ apiKey: config.geminiApiKey });
  }

  return new UnconfiguredEmbeddingProvider();
}
