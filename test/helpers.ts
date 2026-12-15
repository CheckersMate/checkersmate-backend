// Test database: real PostgreSQL compiled to WASM (PGlite),
// in-process, no server and no network. It runs the production
// migrations and queries unchanged; only the driver differs.
// The one visible difference is type mapping, which the code
// already normalises with casts (BIGINT to text, counts to int).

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

/** A migrated, empty test database. Close it when done. */
export async function testDb(): Promise<Db> {
  const db = pgliteDb();
  await migrateUp(db);
  return db;
}
