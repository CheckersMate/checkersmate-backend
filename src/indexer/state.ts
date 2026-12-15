// Index writes: matches, moves, players, rating updates.
// Status only ever transitions from events, never from a
// get_match snapshot — a snapshot read while draining a backlog
// is newer than the event being applied, and letting it set
// status would skip the match_finished transition that updates
// player stats. Snapshots fill variant, board, and deadline.

import type { Db } from "../db/pool.js";
import type {
  DrawOfferedEvent,
  MatchAcceptedEvent,
  MatchCancelledEvent,
  MatchCreatedEvent,
  MatchFinishedEvent,
  MoveMadeEvent,
  RatingUpdatedEvent,
} from "./decode.js";
import type { MatchSnapshot } from "./rpc.js";

export async function ensurePlayer(tx: Db, address: string): Promise<void> {
  await tx.query(
    "INSERT INTO players (address) VALUES ($1) ON CONFLICT (address) DO NOTHING",
    [address],
  );
}

async function applyBoardSnapshot(
  tx: Db,
  matchId: bigint,
  snapshot: MatchSnapshot,
  ledger: number,
): Promise<void> {
  await tx.query(
    `UPDATE matches SET
       variant = $2,
       board = $3,
       move_deadline = $4,
       move_count = GREATEST(move_count, $5),
       draw_offered_by = $6,
       draw_offered_at_move = $7,
       updated_ledger = GREATEST(updated_ledger, $8)
     WHERE match_id = $1`,
    [
      matchId.toString(),
      snapshot.variant,
      snapshot.board,
      snapshot.moveDeadline.toString(),
      snapshot.moveCount,
      snapshot.drawOfferedBy,
      snapshot.drawOfferedBy === null ? null : snapshot.drawOfferedAtMove,
      ledger,
    ],
  );
}

/**
 * Create the match row from a snapshot when an event arrives
 * for a match whose match_created was never indexed (indexer
 * started late, coverage gap). Returns false when the row
 * already existed.
 */
async function ensureMatchFromSnapshot(
  tx: Db,
  matchId: bigint,
  snapshot: MatchSnapshot,
  ledger: number,
): Promise<boolean> {
  await ensurePlayer(tx, snapshot.playerLight);
  if (snapshot.playerDark) await ensurePlayer(tx, snapshot.playerDark);
  const { rows } = await tx.query<{ match_id: string }>(
    `INSERT INTO matches (match_id, creator, opponent, variant, stake,
                          seconds_per_move, status, board, move_deadline,
                          move_count, created_ledger, updated_ledger)
     VALUES ($1, $2, $3, $4, $5, $6, 'Open', $7, $8, $9, $10, $10)
     ON CONFLICT (match_id) DO NOTHING
     RETURNING match_id::text AS match_id`,
    [
      matchId.toString(),
      snapshot.playerLight,
      snapshot.playerDark,
      snapshot.variant,
      snapshot.stake.toString(),
      snapshot.secondsPerMove.toString(),
      snapshot.board,
      snapshot.moveDeadline.toString(),
      snapshot.moveCount,
      ledger,
    ],
  );
  return rows.length > 0;
}

export async function applyMatchCreated(
  tx: Db,
  event: MatchCreatedEvent,
  snapshot: MatchSnapshot | null,
): Promise<void> {
  await ensurePlayer(tx, event.creator);
  if (event.opponent) await ensurePlayer(tx, event.opponent);
  await tx.query(
    `INSERT INTO matches (match_id, creator, opponent, stake,
                          seconds_per_move, status, created_ledger,
                          updated_ledger)
     VALUES ($1, $2, $3, $4, $5, 'Open', $6, $6)
     ON CONFLICT (match_id) DO UPDATE SET
       creator = EXCLUDED.creator,
       opponent = COALESCE(matches.opponent, EXCLUDED.opponent),
       stake = EXCLUDED.stake,
       seconds_per_move = EXCLUDED.seconds_per_move,
       created_ledger = LEAST(matches.created_ledger, EXCLUDED.created_ledger)`,
    [
      event.matchId.toString(),
      event.creator,
      event.opponent,
      event.stake.toString(),
      event.secondsPerMove.toString(),
      event.ledger,
    ],
  );
  if (snapshot) {
    await applyBoardSnapshot(tx, event.matchId, snapshot, event.ledger);
  }
}

export async function applyMatchAccepted(
  tx: Db,
  event: MatchAcceptedEvent,
  snapshot: MatchSnapshot | null,
): Promise<void> {
  await ensurePlayer(tx, event.opponent);
  if (snapshot) {
    await ensureMatchFromSnapshot(tx, event.matchId, snapshot, event.ledger);
  }
  await tx.query(
    `UPDATE matches SET opponent = $2, status = 'Active',
            updated_ledger = GREATEST(updated_ledger, $3)
     WHERE match_id = $1 AND status = 'Open'`,
    [event.matchId.toString(), event.opponent, event.ledger],
  );
  if (snapshot) {
    await applyBoardSnapshot(tx, event.matchId, snapshot, event.ledger);
  }
}

export async function applyMatchCancelled(
  tx: Db,
  event: MatchCancelledEvent,
): Promise<void> {
  await tx.query(
    `UPDATE matches SET status = 'Cancelled',
            updated_ledger = GREATEST(updated_ledger, $2)
     WHERE match_id = $1 AND status = 'Open'`,
    [event.matchId.toString(), event.ledger],
  );
}

export async function applyMoveMade(
  tx: Db,
  event: MoveMadeEvent,
  snapshot: MatchSnapshot | null,
): Promise<boolean> {
  if (snapshot) {
    await ensureMatchFromSnapshot(tx, event.matchId, snapshot, event.ledger);
  }
  const { rows: matchRows } = await tx.query<{ match_id: string }>(
    "SELECT match_id::text AS match_id FROM matches WHERE match_id = $1",
    [event.matchId.toString()],
  );
  if (matchRows.length === 0) return false;
  await ensurePlayer(tx, event.player);
  // ON CONFLICT DO NOTHING covers both the event-id key and the
  // reorg dedupe key (same match, ledger, player, path).
  await tx.query(
    `INSERT INTO moves (event_id, match_id, player, path, path_text,
                        ledger, tx_hash)
     VALUES ($1, $2, $3, $4::jsonb, $5, $6, $7)
     ON CONFLICT DO NOTHING`,
    [
      event.id,
      event.matchId.toString(),
      event.player,
      JSON.stringify(event.path),
      event.path.join(","),
      event.ledger,
      event.txHash,
    ],
  );
  await tx.query(
    `UPDATE matches SET
       move_count = (SELECT count(*)::int FROM moves WHERE match_id = $1),
       updated_ledger = GREATEST(updated_ledger, $2)
     WHERE match_id = $1`,
    [event.matchId.toString(), event.ledger],
  );
  if (snapshot) {
    await applyBoardSnapshot(tx, event.matchId, snapshot, event.ledger);
  }
  return true;
}

export async function applyMatchFinished(
  tx: Db,
  event: MatchFinishedEvent,
  snapshot: MatchSnapshot | null,
): Promise<void> {
  if (snapshot) {
    await ensureMatchFromSnapshot(tx, event.matchId, snapshot, event.ledger);
    // A recovered row starts Open; the finish transition below
    // still runs exactly once.
    await tx.query(
      `UPDATE matches SET opponent = COALESCE(opponent, $2)
       WHERE match_id = $1`,
      [event.matchId.toString(), snapshot.playerDark],
    );
  }
  const { rows } = await tx.query<{
    creator: string;
    opponent: string | null;
  }>(
    `UPDATE matches SET status = 'Finished', winner = $2,
            finish_reason = $3, finished_tx_hash = $4,
            draw_offered_by = NULL, draw_offered_at_move = NULL,
            updated_ledger = GREATEST(updated_ledger, $5)
     WHERE match_id = $1 AND status <> 'Finished'
     RETURNING creator, opponent`,
    [
      event.matchId.toString(),
      event.winner,
      event.reason,
      event.txHash,
      event.ledger,
    ],
  );
  const match = rows[0];
  if (!match || !match.opponent) return;
  // The transition ran once, so stats increment once — even if
  // a reorg replays the finish under a new event id.
  await ensurePlayer(tx, match.creator);
  await ensurePlayer(tx, match.opponent);
  if (event.winner === null) {
    await tx.query(
      `UPDATE players SET draws = draws + 1,
              matches_played = matches_played + 1
       WHERE address IN ($1, $2)`,
      [match.creator, match.opponent],
    );
    return;
  }
  const loser =
    event.winner === match.creator ? match.opponent : match.creator;
  await tx.query(
    `UPDATE players SET wins = wins + 1,
            matches_played = matches_played + 1
     WHERE address = $1`,
    [event.winner],
  );
  await tx.query(
    `UPDATE players SET losses = losses + 1,
            matches_played = matches_played + 1
     WHERE address = $1`,
    [loser],
  );
}

export async function applyRatingUpdated(
  tx: Db,
  event: RatingUpdatedEvent,
): Promise<void> {
  await ensurePlayer(tx, event.player);
  await tx.query("UPDATE players SET rating = $2 WHERE address = $1", [
    event.player,
    event.newRating,
  ]);
  await tx.query(
    `INSERT INTO rating_updates (tx_hash, player, old_rating, new_rating)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (tx_hash, player) DO NOTHING`,
    [event.txHash, event.player, event.oldRating, event.newRating],
  );
}

export async function applyDrawOffered(
  tx: Db,
  event: DrawOfferedEvent,
): Promise<void> {
  await tx.query(
    `UPDATE matches SET draw_offered_by = $2,
            draw_offered_at_move = move_count,
            updated_ledger = GREATEST(updated_ledger, $3)
     WHERE match_id = $1 AND status = 'Active'`,
    [event.matchId.toString(), event.player, event.ledger],
  );
}

export async function applyDrawAccepted(
  tx: Db,
  event: { matchId: bigint; ledger: number },
): Promise<void> {
  await tx.query(
    `UPDATE matches SET draw_offered_by = NULL,
            draw_offered_at_move = NULL,
            updated_ledger = GREATEST(updated_ledger, $2)
     WHERE match_id = $1`,
    [event.matchId.toString(), event.ledger],
  );
}
