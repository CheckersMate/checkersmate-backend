// Player profile and match history. An address with no record
// reads as the contract's default: rating 1000, no matches.

import type { FastifyInstance } from "fastify";
import type { Db } from "../../db/pool.js";
import { DEFAULT_RATING } from "../../lib/ratings.js";
import { parseAddress } from "../schemas.js";

interface PlayerRow extends Record<string, unknown> {
  rating: number;
  wins: number;
  losses: number;
  draws: number;
  matches_played: number;
}

interface HistoryRow extends Record<string, unknown> {
  match_id: string;
  variant: string | null;
  opponent: string | null;
  stake: string;
  status: string;
  result: string;
  rating_change: number | null;
  created_ledger: number;
}

export function registerPlayerRoutes(app: FastifyInstance, db: Db): void {
  app.get<{ Params: { address: string } }>(
    "/players/:address",
    async (request) => {
      const address = parseAddress(request.params.address);
      const { rows } = await db.query<PlayerRow>(
        `SELECT rating, wins, losses, draws, matches_played
         FROM players WHERE address = $1`,
        [address],
      );
      const player = rows[0];
      return {
        address,
        rating: player?.rating ?? DEFAULT_RATING,
        wins: player?.wins ?? 0,
        losses: player?.losses ?? 0,
        draws: player?.draws ?? 0,
        matchesPlayed: player?.matches_played ?? 0,
      };
    },
  );

  app.get<{ Params: { address: string } }>(
    "/players/:address/matches",
    async (request) => {
      const address = parseAddress(request.params.address);
      const { rows } = await db.query<HistoryRow>(
        `SELECT m.match_id::text AS match_id, m.variant,
                CASE WHEN m.creator = $1 THEN m.opponent
                     ELSE m.creator END AS opponent,
                m.stake::text AS stake, m.status,
                CASE
                  WHEN m.status = 'Open' THEN 'open'
                  WHEN m.status = 'Active' THEN 'active'
                  WHEN m.status = 'Cancelled' THEN 'cancelled'
                  WHEN m.winner IS NULL THEN 'draw'
                  WHEN m.winner = $1 THEN 'win'
                  ELSE 'loss'
                END AS result,
                (r.new_rating - r.old_rating) AS rating_change,
                m.created_ledger::int AS created_ledger
         FROM matches m
         LEFT JOIN rating_updates r
           ON r.tx_hash = m.finished_tx_hash AND r.player = $1
         WHERE m.creator = $1 OR m.opponent = $1
         ORDER BY m.created_ledger DESC, m.match_id DESC
         LIMIT 200`,
        [address],
      );
      return {
        matches: rows.map((row) => ({
          matchId: row.match_id,
          variant: row.variant,
          opponent: row.opponent,
          stakeStroops: row.stake,
          status: row.status,
          result: row.result,
          ratingChange: row.rating_change,
          createdLedger: row.created_ledger,
        })),
      };
    },
  );
}
