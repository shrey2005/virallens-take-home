import { Pool, type PoolConfig, type QueryResult, type QueryResultRow } from "pg";

/** Minimal queryable database interface for repositories and services. */
export interface DbQueryable {
  query<T extends QueryResultRow = QueryResultRow>(
    text: string,
    params?: readonly unknown[],
  ): Promise<QueryResult<T>>;
}

/** Creates a PostgreSQL connection pool from a connection string. */
export function createDbPool(databaseUrl: string, extra?: Omit<PoolConfig, "connectionString">): Pool {
  return new Pool({
    connectionString: databaseUrl,
    ...extra,
  });
}
