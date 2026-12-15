import { afterEach, describe, expect, it } from "vitest";
import { migrateDown, migrateUp } from "../src/db/migrate.js";
import type { Db } from "../src/db/pool.js";
import { pgliteDb } from "./helpers.js";

let db: Db | null = null;
afterEach(async () => {
  await db?.close();
  db = null;
});

async function tableNames(database: Db): Promise<string[]> {
  const { rows } = await database.query<{ table_name: string }>(
    `SELECT table_name FROM information_schema.tables
     WHERE table_schema = 'public' ORDER BY table_name`,
  );
  return rows.map((row) => row.table_name);
}

describe("migrations", () => {
  it("migrates up, is idempotent, migrates down and up again", async () => {
    db = pgliteDb();
    expect(await migrateUp(db)).toEqual(["0001_init", "0002_event_ids"]);
    expect(await tableNames(db)).toEqual([
      "bot_games",
      "indexer_cursor",
      "matches",
      "moves",
      "players",
      "processed_events",
      "rating_updates",
      "schema_migrations",
    ]);

    // Second run applies nothing.
    expect(await migrateUp(db)).toEqual([]);

    expect(await migrateDown(db, 2)).toEqual(["0002_event_ids", "0001_init"]);
    expect(await tableNames(db)).toEqual(["schema_migrations"]);

    expect(await migrateUp(db)).toEqual(["0001_init", "0002_event_ids"]);
    expect(await tableNames(db)).toContain("matches");
  });

  it("enforces the schema constraints", async () => {
    db = pgliteDb();
    await migrateUp(db);
    await expect(
      db.query(
        `INSERT INTO matches (match_id, creator, stake, seconds_per_move,
                              status, created_ledger, updated_ledger)
         VALUES (1, 'GCREATOR', 100, 300, 'Bogus', 10, 10)`,
      ),
    ).rejects.toThrow();
    await expect(
      db.query(
        `INSERT INTO bot_games (id, variant, band, board, turn)
         VALUES ('g1', 'English', 999, $1, 'light')`,
        [new Uint8Array(64)],
      ),
    ).rejects.toThrow();
  });

  it("rolls back a failed transaction", async () => {
    db = pgliteDb();
    await migrateUp(db);
    await expect(
      db.transaction(async (tx) => {
        await tx.query("INSERT INTO players (address) VALUES ('GALICE')");
        throw new Error("boom");
      }),
    ).rejects.toThrow("boom");
    const { rows } = await db.query<{ count: number }>(
      "SELECT count(*)::int AS count FROM players",
    );
    expect(rows[0]?.count).toBe(0);
  });
});
