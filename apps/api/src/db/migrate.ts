import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { DbQueryable } from "./pool.js";

const DEFAULT_MIGRATIONS_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../migrations",
);

/** Runs all .sql migration files in lexical order against the provided database. */
export async function runMigrations(
  db: DbQueryable,
  migrationsDir: string = DEFAULT_MIGRATIONS_DIR,
): Promise<string[]> {
  const entries = await readdir(migrationsDir, { withFileTypes: true });
  const sqlFiles = entries
    .filter((entry) => entry.isFile() && entry.name.endsWith(".sql"))
    .map((entry) => entry.name)
    .sort();

  for (const filename of sqlFiles) {
    const sql = await readFile(path.join(migrationsDir, filename), "utf8");
    await db.query(sql);
  }

  return sqlFiles;
}
