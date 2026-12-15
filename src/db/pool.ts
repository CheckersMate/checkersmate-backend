// PostgreSQL access. Production talks to PostgreSQL 17 through
// a pg Pool; tests inject an in-process Postgres (PGlite) behind
// the same small interface, so queries and migrations run
// identically in both. Selects cast BIGINT to text and counts to
// int so both drivers return the same JS types.

import pg from "pg";

export interface Db {
  query<Row extends Record<string, unknown>>(
    text: string,
    params?: unknown[],
  ): Promise<{ rows: Row[] }>;
  /** Run a multi-statement script (migrations). */
  exec(sql: string): Promise<void>;
  transaction<T>(fn: (tx: Db) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

export function createPool(databaseUrl: string): Db {
  const pool = new pg.Pool({ connectionString: databaseUrl });

  const db: Db = {
    async query(text, params) {
      const result = await pool.query(text, params as unknown[]);
      return { rows: result.rows as never[] };
    },
    async exec(sql) {
      await pool.query(sql);
    },
    async transaction(fn) {
      const client = await pool.connect();
      const tx: Db = {
        async query(text, params) {
          const result = await client.query(text, params as unknown[]);
          return { rows: result.rows as never[] };
        },
        async exec(sql) {
          await client.query(sql);
        },
        transaction: (inner) => inner(tx),
        close: async () => undefined,
      };
      try {
        await client.query("BEGIN");
        const result = await fn(tx);
        await client.query("COMMIT");
        return result;
      } catch (cause) {
        await client.query("ROLLBACK");
        throw cause;
      } finally {
        client.release();
      }
    },
    async close() {
      await pool.end();
    },
  };
  return db;
}
