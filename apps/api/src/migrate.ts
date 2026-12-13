import { loadServerConfig } from "./config/env.js";
import { createDbPool } from "./db/pool.js";
import { runMigrations } from "./db/migrate.js";

async function main(): Promise<void> {
  const config = loadServerConfig();
  const pool = createDbPool(config.databaseUrl);

  try {
    const applied = await runMigrations(pool);
    console.log(`Applied migrations: ${applied.join(", ")}`);
  } finally {
    await pool.end();
  }
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : "Migration failed";
  console.error(message);
  process.exit(1);
});
