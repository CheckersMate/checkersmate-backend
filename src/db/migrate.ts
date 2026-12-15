// Plain-SQL migration runner. Files in ./migrations named
// NNNN_name.sql apply in order, each in its own transaction,
// recorded in schema_migrations. A migration that has run
// anywhere is never edited; fix forward with a new file. The
// matching NNNN_name.down.sql exists for tests and local resets.

import { readdir, readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Db } from "./pool.js";

const MIGRATIONS_DIR = join(dirname(fileURLToPath(import.meta.url)), "migrations");

export interface Migration {
  name: string;
  up: string;
  down: string;
}

export async function loadMigrations(
  dir: string = MIGRATIONS_DIR,
): Promise<Migration[]> {
  const files = (await readdir(dir)).sort();
  const migrations: Migration[] = [];
  for (const file of files) {
    if (!file.endsWith(".sql") || file.endsWith(".down.sql")) continue;
    const name = file.replace(/\.sql$/, "");
    const up = await readFile(join(dir, file), "utf8");
    const down = await readFile(join(dir, `${name}.down.sql`), "utf8").catch(
      () => "",
    );
    migrations.push({ name, up, down });
  }
  return migrations;
}

async function ensureMigrationsTable(db: Db): Promise<void> {
  await db.exec(
    `CREATE TABLE IF NOT EXISTS schema_migrations (
       name TEXT PRIMARY KEY,
       applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
     )`,
  );
}

async function appliedNames(db: Db): Promise<Set<string>> {
  const { rows } = await db.query<{ name: string }>(
    "SELECT name FROM schema_migrations ORDER BY name",
  );
  return new Set(rows.map((row) => row.name));
}

/** Apply every pending migration. Returns the names applied. */
export async function migrateUp(
  db: Db,
  migrations?: Migration[],
): Promise<string[]> {
  const all = migrations ?? (await loadMigrations());
  await ensureMigrationsTable(db);
  const applied = await appliedNames(db);
  const done: string[] = [];
  for (const migration of all) {
    if (applied.has(migration.name)) continue;
    await db.transaction(async (tx) => {
      await tx.exec(migration.up);
      await tx.query("INSERT INTO schema_migrations (name) VALUES ($1)", [
        migration.name,
      ]);
    });
    done.push(migration.name);
  }
  return done;
}

/** Roll back the most recent `steps` migrations (tests, resets). */
export async function migrateDown(
  db: Db,
  steps = 1,
  migrations?: Migration[],
): Promise<string[]> {
  const all = migrations ?? (await loadMigrations());
  await ensureMigrationsTable(db);
  const applied = await appliedNames(db);
  const done: string[] = [];
  for (const migration of [...all].reverse()) {
    if (done.length >= steps) break;
    if (!applied.has(migration.name)) continue;
    if (!migration.down) {
      throw new Error(`Migration ${migration.name} has no down file.`);
    }
    await db.transaction(async (tx) => {
      await tx.exec(migration.down);
      await tx.query("DELETE FROM schema_migrations WHERE name = $1", [
        migration.name,
      ]);
    });
    done.push(migration.name);
  }
  return done;
}
