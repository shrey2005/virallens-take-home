import { Pool, type PoolConfig, type QueryResult, type QueryResultRow } from "pg";

/** Minimal queryable database interface for repositories and services. */
export interface DbQueryable {
  query<T extends QueryResultRow = QueryResultRow>(
    text: string,
    params?: readonly unknown[],
  ): Promise<QueryResult<T>>;
}

export interface DbTransactionClient extends DbQueryable {
  release(): void;
}

export interface DbPool extends DbQueryable {
  connect(): Promise<DbTransactionClient>;
}

/** Creates a PostgreSQL connection pool from a connection string. */
export function createDbPool(databaseUrl: string, extra?: Omit<PoolConfig, "connectionString">): Pool {
  return new Pool({
    connectionString: databaseUrl,
    ...extra,
  });
}

/** Runs work inside a single PostgreSQL transaction, rolling back on error. */
export async function withTransaction<T>(
  pool: DbPool,
  fn: (client: DbQueryable) => Promise<T>,
): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    try {
      await client.query("ROLLBACK");
    } catch {
      // Preserve original transaction failure.
    }
    throw error;
  } finally {
    client.release();
  }
}
