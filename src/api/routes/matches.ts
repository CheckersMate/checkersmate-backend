// Open challenges and match detail, in the exact camelCase
// shapes the frontend's BackendClient expects.

import type { FastifyInstance } from "fastify";
import type { Db } from "../../db/pool.js";
import {
  parseMatchId,
  parseSort,
  parseStakeBound,
  parseVariantQuery,
} from "../schemas.js";
import { ApiError } from "../server.js";

interface OpenRow extends Record<string, unknown> {
  match_id: string;
  creator: string;
  opponent: string | null;
  variant: string;
  stake: string;
  seconds_per_move: number;
  creator_rating: number;
  created_ledger: number;
}

interface MatchRow extends Record<string, unknown> {
  match_id: string;
  creator: string;
  opponent: string | null;
  variant: string | null;
  stake: string;
  seconds_per_move: number;
  status: string;
  winner: string | null;
  finish_reason: string | null;
  board: Uint8Array | null;
  finished_tx_hash: string | null;
}

export function registerMatchRoutes(app: FastifyInstance, db: Db): void {
  app.get<{
    Querystring: {
      variant?: string;
      min_stake?: string;
      max_stake?: string;
      sort?: string;
    };
  }>("/matches/open", async (request) => {
    const variant = parseVariantQuery(request.query.variant);
    const minStake = parseStakeBound("min_stake", request.query.min_stake);
    const maxStake = parseStakeBound("max_stake", request.query.max_stake);
    const sort = parseSort(request.query.sort);
    if (minStake !== null && maxStake !== null && minStake > maxStake) {
      throw new ApiError(
        400,
        "bad_request",
        "min_stake must not be above max_stake.",
      );
    }
    const orderBy =
      sort === "stake"
        ? "m.stake DESC, m.created_ledger DESC"
        : sort === "creator_rating"
          ? "creator_rating DESC, m.created_ledger DESC"
          : "m.created_ledger DESC, m.match_id DESC";
    const { rows } = await db.query<OpenRow>(
      `SELECT m.match_id::text AS match_id, m.creator, m.opponent,
              m.variant, m.stake::text AS stake,
              m.seconds_per_move::int AS seconds_per_move,
              COALESCE(p.rating, 1000) AS creator_rating,
              m.created_ledger::int AS created_ledger
       FROM matches m
       LEFT JOIN players p ON p.address = m.creator
       WHERE m.status = 'Open'
         AND m.variant IS NOT NULL
         AND ($1::text IS NULL OR m.variant = $1)
         AND ($2::bigint IS NULL OR m.stake >= $2)
         AND ($3::bigint IS NULL OR m.stake <= $3)
       ORDER BY ${orderBy}
       LIMIT 200`,
      [variant, minStake?.toString() ?? null, maxStake?.toString() ?? null],
    );
    return {
      challenges: rows.map((row) => ({
        matchId: row.match_id,
        creator: row.creator,
        opponent: row.opponent,
        variant: row.variant,
        stakeStroops: row.stake,
        secondsPerMove: row.seconds_per_move,
        creatorRating: row.creator_rating,
        createdLedger: row.created_ledger,
      })),
    };
  });

  app.get<{ Params: { id: string } }>(
    "/matches/:id",
    async (request) => {
      const matchId = parseMatchId(request.params.id);
      const { rows } = await db.query<MatchRow>(
        `SELECT match_id::text AS match_id, creator, opponent, variant,
                stake::text AS stake,
                seconds_per_move::int AS seconds_per_move,
                status, winner, finish_reason, board, finished_tx_hash
         FROM matches WHERE match_id = $1`,
        [matchId.toString()],
      );
      const match = rows[0];
      if (!match) {
        throw new ApiError(
          404,
          "match_not_found",
          "That match is not in the index. It may not exist, or the " +
            "indexer has not reached it yet.",
        );
      }
      const { rows: moveRows } = await db.query<{
        player: string;
        path: number[];
        ledger: number;
      }>(
        `SELECT player, path, ledger::int AS ledger
         FROM moves WHERE match_id = $1
         ORDER BY ledger, event_id`,
        [matchId.toString()],
      );
      let ratingChanges: Record<string, number> | null = null;
      if (match.finished_tx_hash) {
        const { rows: ratingRows } = await db.query<{
          player: string;
          delta: number;
        }>(
          `SELECT player, (new_rating - old_rating) AS delta
           FROM rating_updates WHERE tx_hash = $1`,
          [match.finished_tx_hash],
        );
        if (ratingRows.length > 0) {
          ratingChanges = Object.fromEntries(
            ratingRows.map((row) => [row.player, row.delta]),
          );
        }
      }
      return {
        matchId: match.match_id,
        creator: match.creator,
        opponent: match.opponent,
        variant: match.variant,
        stakeStroops: match.stake,
        secondsPerMove: match.seconds_per_move,
        status: match.status,
        winner: match.winner,
        finishReason: match.finish_reason,
        board: match.board ? Array.from(match.board) : [],
        moves: moveRows.map((row) => ({
          player: row.player,
          path: row.path,
          ledger: row.ledger,
        })),
        ratingChanges,
      };
    },
  );
}
