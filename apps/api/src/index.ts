import { createApp } from "./app.js";
import { loadServerConfig } from "./config/env.js";
import { runMigrations } from "./db/migrate.js";
import { createDbPool } from "./db/pool.js";

async function start(): Promise<void> {
  const config = loadServerConfig();
  const pool = createDbPool(config.databaseUrl);

  await runMigrations(pool);

  const app = createApp({
    db: pool,
    jwtSecret: config.jwtSecret,
    corsOrigin: config.corsOrigin,
    isProduction: config.isProduction,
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
