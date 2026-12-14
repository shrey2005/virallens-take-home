import cookieParser from "cookie-parser";
import cors from "cors";
import express, { type Express } from "express";
import type { DbPool } from "./db/pool.js";
import { errorHandler } from "./middleware/errorHandler.js";
import { createAuthRouter } from "./routes/auth.js";
import { createChatRouter } from "./routes/chat.js";
import { createDocumentsRouter } from "./routes/documents.js";
import { createHealthRouter } from "./routes/health.js";
import { createChatLlmClient, type ChatLlmClient } from "./services/geminiChatClient.js";
import { createEmbeddingProvider, type EmbeddingProvider } from "./services/embeddingService.js";
import { PdfplumberExtractor, type PdfExtractor } from "./services/pdfExtractor.js";

const DEFAULT_MAX_UPLOAD_SIZE_BYTES = 10 * 1024 * 1024;

export interface CreateAppOptions {
  db: DbPool;
  jwtSecret: string;
  corsOrigin: string;
  isProduction?: boolean;
  uploadDir?: string;
  maxUploadSizeBytes?: number;
  pdfExtractor?: PdfExtractor;
  embeddingProvider?: EmbeddingProvider;
  llmClient?: ChatLlmClient;
  minChatSimilarity?: number;
}

/** Creates and configures the Express application instance. */
export function createApp(options: CreateAppOptions): Express {
  const app = express();

  app.use(
    cors({
      origin: options.corsOrigin,
      credentials: true,
    }),
  );
  app.use(express.json());
  app.use(cookieParser());

  const embeddingProvider = options.embeddingProvider ?? createEmbeddingProvider({});
  const llmClient = options.llmClient ?? createChatLlmClient({});

  app.use(createHealthRouter());
  app.use(
    "/api/auth",
    createAuthRouter({
      db: options.db,
      jwtSecret: options.jwtSecret,
      isProduction: options.isProduction ?? false,
    }),
  );
  app.use(
    "/api/documents",
    createDocumentsRouter({
      db: options.db,
      jwtSecret: options.jwtSecret,
      uploadDir: options.uploadDir ?? "./uploads",
      maxUploadSizeBytes: options.maxUploadSizeBytes ?? DEFAULT_MAX_UPLOAD_SIZE_BYTES,
      pdfExtractor: options.pdfExtractor ?? new PdfplumberExtractor(),
      embeddingProvider,
    }),
  );
  app.use(
    "/api/chat",
    createChatRouter({
      db: options.db,
      jwtSecret: options.jwtSecret,
      embeddingProvider,
      llmClient,
      minSimilarity: options.minChatSimilarity,
    }),
  );

  app.use(errorHandler);

  return app;
}
