import { ApiError, GoogleGenAI } from "@google/genai";
import { ServiceUnavailableError } from "../errors.js";

export const EMBEDDING_DIMENSIONS = 768;
export const DEFAULT_EMBEDDING_MODEL = "gemini-embedding-001";
const DEFAULT_BATCH_SIZE = 64;

export interface EmbeddingProvider {
  embedDocuments(texts: readonly string[]): Promise<number[][]>;
  embedQuery(text: string): Promise<number[]>;
}

export interface GenAiEmbedModelsClient {
  embedContent(params: {
    model: string;
    contents: string | string[];
    config?: {
      taskType?: string;
      outputDimensionality?: number;
    };
  }): Promise<{
    embeddings?: Array<{ values?: unknown }>;
  }>;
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

/** Gemini embeddings via @google/genai using gemini-embedding-001 with outputDimensionality=768. */
export class GeminiEmbeddingProvider implements EmbeddingProvider {
  private readonly models: GenAiEmbedModelsClient;
  private readonly model: string;

  constructor(options: {
    apiKey?: string;
    model?: string;
    modelsClient?: GenAiEmbedModelsClient;
  } = {}) {
    if (options.modelsClient) {
      this.models = options.modelsClient;
    } else {
      const apiKey = options.apiKey?.trim() || process.env.GEMINI_API_KEY?.trim();
      if (!apiKey) {
        throw new ServiceUnavailableError(
          "Embedding provider is not configured (set GEMINI_API_KEY)",
        );
      }
      const ai = new GoogleGenAI({ apiKey });
      this.models = ai.models;
    }
    this.model = options.model ?? DEFAULT_EMBEDDING_MODEL;
  }

  async embedDocuments(texts: readonly string[]): Promise<number[][]> {
    if (texts.length === 0) return [];
    const results: number[][] = [];

    for (const batch of chunkArray(texts, DEFAULT_BATCH_SIZE)) {
      try {
        const response = await this.models.embedContent({
          model: this.model,
          contents: [...batch],
          config: {
            taskType: "RETRIEVAL_DOCUMENT",
            outputDimensionality: EMBEDDING_DIMENSIONS,
          },
        });

        const vectors = response.embeddings ?? [];
        if (vectors.length !== batch.length) {
          throw new Error("Gemini embedding count mismatch");
        }
        results.push(...vectors.map((item) => assertValidVector(item.values)));
      } catch (error) {
        if (error instanceof ApiError) {
          throw new ServiceUnavailableError(
            `Gemini embedding request failed with status ${error.status}`,
          );
        }
        throw error;
      }
    }

    return results;
  }

  async embedQuery(text: string): Promise<number[]> {
    try {
      const response = await this.models.embedContent({
        model: this.model,
        contents: text,
        config: {
          taskType: "RETRIEVAL_QUERY",
          outputDimensionality: EMBEDDING_DIMENSIONS,
        },
      });

      return assertValidVector(response.embeddings?.[0]?.values);
    } catch (error) {
      if (error instanceof ApiError) {
        throw new ServiceUnavailableError(
          `Gemini query embedding request failed with status ${error.status}`,
        );
      }
      throw error;
    }
  }
}

class UnconfiguredEmbeddingProvider implements EmbeddingProvider {
  async embedDocuments(): Promise<number[][]> {
    throw new ServiceUnavailableError(
      "Embedding provider is not configured (set GEMINI_API_KEY)",
    );
  }

  async embedQuery(): Promise<number[]> {
    throw new ServiceUnavailableError(
      "Embedding provider is not configured (set GEMINI_API_KEY)",
    );
  }
}

/** Creates the @google/genai embedding provider using GEMINI_API_KEY, or an unconfigured fallback. */
export function createEmbeddingProvider(config: {
  geminiApiKey?: string;
  model?: string;
} = {}): EmbeddingProvider {
  const apiKey = config.geminiApiKey?.trim() || process.env.GEMINI_API_KEY?.trim();
  if (apiKey) {
    return new GeminiEmbeddingProvider({
      apiKey,
      model: config.model,
    });
  }

  return new UnconfiguredEmbeddingProvider();
}
