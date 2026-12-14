import { ApiError, GoogleGenAI } from "@google/genai";
import { ServiceUnavailableError } from "../errors.js";

export const DEFAULT_GEMINI_MODEL = "gemini-3.5-flash-lite";
const DEFAULT_MAX_TOKENS = 1024;

export interface ChatCompletionInput {
  systemPrompt: string;
  userMessage: string;
  maxTokens?: number;
}

export interface ChatLlmClient {
  generateAnswer(input: ChatCompletionInput): Promise<string>;
}

/** @google/genai client for grounded RAG responses. */
export class GeminiChatClient implements ChatLlmClient {
  private readonly ai: GoogleGenAI;
  private readonly model: string;

  constructor(options: { apiKey?: string; model?: string } = {}) {
    const apiKey = options.apiKey?.trim() || process.env.GEMINI_API_KEY?.trim();
    if (!apiKey) {
      throw new ServiceUnavailableError(
        "Gemini chat client is not configured (set GEMINI_API_KEY)",
      );
    }
    this.ai = new GoogleGenAI({ apiKey });
    this.model = options.model ?? DEFAULT_GEMINI_MODEL;
  }

  async generateAnswer(input: ChatCompletionInput): Promise<string> {
    try {
      const response = await this.ai.models.generateContent({
        model: this.model,
        contents: input.userMessage,
        config: {
          systemInstruction: input.systemPrompt,
          temperature: 0,
          maxOutputTokens: input.maxTokens ?? DEFAULT_MAX_TOKENS,
        },
      });

      const text = response.text?.trim();
      if (!text) {
        throw new Error("Gemini returned an empty response");
      }

      return text;
    } catch (error) {
      if (error instanceof ApiError) {
        throw new ServiceUnavailableError(
          `Gemini request failed with status ${error.status}`,
        );
      }
      throw error;
    }
  }
}

class UnconfiguredChatLlmClient implements ChatLlmClient {
  async generateAnswer(): Promise<string> {
    throw new ServiceUnavailableError(
      "Gemini chat client is not configured (set GEMINI_API_KEY)",
    );
  }
}

/** Creates the configured @google/genai chat client or an unconfigured placeholder. */
export function createChatLlmClient(options: {
  geminiApiKey?: string;
  geminiModel?: string;
} = {}): ChatLlmClient {
  const apiKey = options.geminiApiKey?.trim() || process.env.GEMINI_API_KEY?.trim();
  if (apiKey) {
    return new GeminiChatClient({
      apiKey,
      model: options.geminiModel,
    });
  }
  return new UnconfiguredChatLlmClient();
}
