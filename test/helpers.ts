// Test database: real PostgreSQL compiled to WASM (PGlite),
// in-process, no server and no network. It runs the production
// migrations and queries unchanged; only the driver differs.
// The one visible difference is type mapping, which the code
// already normalises with casts (BIGINT to text, counts to int).
//
// PGlite startup takes seconds, so one instance is shared per
// test file and truncated between tests; close() is a no-op for
// the shared instance.

import { PGlite } from "@electric-sql/pglite";
import { migrateUp } from "../src/db/migrate.js";
import type { Db } from "../src/db/pool.js";

export function pgliteDb(): Db {
  const pg = new PGlite();
  const db: Db = {
    async query(text, params) {
      const result = await pg.query(text, params as unknown[]);
      return { rows: result.rows as never[] };
    },
    async exec(sql) {
      await pg.exec(sql);
    },
    async transaction(fn) {
      await pg.exec("BEGIN");
      try {
        const result = await fn(db);
        await pg.exec("COMMIT");
        return result;
      } catch (cause) {
        await pg.exec("ROLLBACK");
        throw cause;
      }
    },
    async close() {
      await pg.close();
    },
  };
  return db;
}

let shared: Db | null = null;

/** A migrated, empty test database. Close it when done. */
export async function testDb(): Promise<Db> {
  if (!shared) {
    shared = pgliteDb();
    await migrateUp(shared);
  }
  await shared.exec(
    `TRUNCATE matches, moves, players, rating_updates,
              processed_events, indexer_cursor, bot_games
     RESTART IDENTITY CASCADE`,
  );
  const inner = shared;
  return { ...inner, close: async () => undefined };
}
