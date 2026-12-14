import { createApp } from "./app.js";
import { loadServerConfig } from "./config/env.js";
import { runMigrations } from "./db/migrate.js";
import { createDbPool } from "./db/pool.js";
import { createChatLlmClient } from "./services/geminiChatClient.js";
import { createEmbeddingProvider } from "./services/embeddingService.js";
import { createDefaultPdfExtractor } from "./services/pdfExtractor.js";

async function start(): Promise<void> {
  const config = loadServerConfig();
  const pool = createDbPool(config.databaseUrl);

  await runMigrations(pool);

  const pdfExtractor = createDefaultPdfExtractor({
    llamaCloudApiKey: config.llamaCloudApiKey,
    pythonBin: config.pythonBin,
  });

  const embeddingProvider = createEmbeddingProvider({
    geminiApiKey: config.geminiApiKey,
  });

  const llmClient = createChatLlmClient({
    geminiApiKey: config.geminiApiKey,
    geminiModel: config.geminiModel,
  });

  const app = createApp({
    db: pool,
    jwtSecret: config.jwtSecret,
    corsOrigin: config.corsOrigin,
    isProduction: config.isProduction,
    uploadDir: config.uploadDir,
    maxUploadSizeBytes: config.maxUploadSizeBytes,
    pdfExtractor,
    embeddingProvider,
    llmClient,
  });

  const server = app.listen(config.port, () => {
    console.log(`API server listening on port ${config.port}`);
  });

  const shutdown = async (): Promise<void> => {
    server.close();
    await pool.end();
  };

  process.on("SIGINT", () => {
    void shutdown();
  });
  process.on("SIGTERM", () => {
    void shutdown();
  });
}

start().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : "Server startup failed";
  console.error(message);
  process.exit(1);
});
