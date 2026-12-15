// Persisted indexer cursor: where getEvents resumes after a
// restart, how far behind the RPC we are, and any coverage gap
// the health endpoint must report instead of hiding.

import type { Db } from "../db/pool.js";

export interface CursorState {
  cursor: string | null;
  /** Latest ledger whose events have been applied. */
  latestLedger: number;
  /** Latest ledger the RPC reported at the last poll. */
  rpcLatestLedger: number;
  /** Coverage gap description, or null when coverage is whole. */
  gap: string | null;
}

interface CursorRow extends Record<string, unknown> {
  cursor: string | null;
  latest_ledger: string;
  rpc_latest_ledger: string;
  gap: string | null;
}

export async function loadCursor(db: Db): Promise<CursorState | null> {
  const { rows } = await db.query<CursorRow>(
    `SELECT cursor, latest_ledger::text AS latest_ledger,
            rpc_latest_ledger::text AS rpc_latest_ledger, gap
     FROM indexer_cursor WHERE id = 1`,
  );
  const row = rows[0];
  if (!row) return null;
  return {
    cursor: row.cursor,
    latestLedger: Number(row.latest_ledger),
    rpcLatestLedger: Number(row.rpc_latest_ledger),
    gap: row.gap,
  };
}

export async function saveCursor(db: Db, state: CursorState): Promise<void> {
  await db.query(
    `INSERT INTO indexer_cursor (id, cursor, latest_ledger, rpc_latest_ledger, gap)
     VALUES (1, $1, $2, $3, $4)
     ON CONFLICT (id) DO UPDATE SET
       cursor = EXCLUDED.cursor,
       latest_ledger = EXCLUDED.latest_ledger,
       rpc_latest_ledger = EXCLUDED.rpc_latest_ledger,
       gap = EXCLUDED.gap`,
    [state.cursor, state.latestLedger, state.rpcLatestLedger, state.gap],
  );
}
