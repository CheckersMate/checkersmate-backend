// Bot game sessions: free, unrated, off-chain. The human
// always plays light (the frontend board is oriented that
// way); in English and Pool dark moves first, so the bot makes
// the opening move at creation. Sessions persist in Postgres
// and are never listed publicly. No wallet, no stake, no
// rating — a bot game touches none of those tables.

import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { isBotBand, type BotBand } from "../../bots/bands.js";
import { chooseBotMove } from "../../bots/engine.js";
import {
  RulesError,
  applyMove,
  firstMover,
  hasWon,
  initialBoard,
} from "../../bots/rules.js";
import type { Db } from "../../db/pool.js";
import { isVariant, type Side, type Variant } from "../../lib/variants.js";
import { badRequest } from "../schemas.js";
import { ApiError } from "../server.js";

interface BotGameRow extends Record<string, unknown> {
  id: string;
  variant: string;
  band: number;
  board: Uint8Array;
  turn: string;
  status: string;
  winner: string | null;
  last_bot_move: number[] | null;
}

function sessionShape(row: BotGameRow) {
  return {
    id: row.id,
    variant: row.variant,
    band: row.band,
    board: Array.from(row.board),
    turn: row.turn,
    status: row.status,
    winner: row.winner,
    lastBotMove: row.last_bot_move,
  };
}

async function loadSession(
  db: Db,
  id: string,
  forUpdate = false,
): Promise<BotGameRow> {
  const { rows } = await db.query<BotGameRow>(
    `SELECT id, variant, band, board, turn, status, winner, last_bot_move
     FROM bot_games WHERE id = $1${forUpdate ? " FOR UPDATE" : ""}`,
    [id],
  );
  const row = rows[0];
  if (!row) {
    throw new ApiError(
      404,
      "bot_game_not_found",
      "That practice game does not exist. Start a new one.",
    );
  }
  return row;
}

interface GameState {
  board: Uint8Array;
  turn: Side;
  status: "active" | "finished";
  winner: Side | null;
  lastBotMove: number[] | null;
}

/** Apply the bot's reply (dark) unless the game already ended. */
function botReply(
  board: Uint8Array,
  variant: Variant,
  band: BotBand,
): GameState {
  if (hasWon(board, variant, "light")) {
    return {
      board,
      turn: "dark",
      status: "finished",
      winner: "light",
      lastBotMove: null,
    };
  }
  const move = chooseBotMove(board, variant, "dark", band);
  if (move === null) {
    return {
      board,
      turn: "dark",
      status: "finished",
      winner: "light",
      lastBotMove: null,
    };
  }
  const applied = applyMove(board, variant, "dark", move);
  if (hasWon(applied.board, variant, "dark")) {
    return {
      board: applied.board,
      turn: "light",
      status: "finished",
      winner: "dark",
      lastBotMove: move,
    };
  }
  return {
    board: applied.board,
    turn: "light",
    status: "active",
    winner: null,
    lastBotMove: move,
  };
}

export function registerBotRoutes(app: FastifyInstance, db: Db): void {
  app.post<{ Body: { variant?: unknown; band?: unknown } }>(
    "/bot-games",
    async (request, reply) => {
      const { variant, band } = request.body ?? {};
      if (typeof variant !== "string" || !isVariant(variant)) {
        throw badRequest(
          "variant must be one of: English, International, Brazilian, " +
            "Russian, Pool, Italian, Spanish, Turkish.",
        );
      }
      if (typeof band !== "number" || !isBotBand(band)) {
        throw badRequest("band must be one of: 1000, 1200, 1400, 1600, 1800.");
      }
      let state: GameState = {
        board: initialBoard(variant),
        turn: firstMover(variant),
        status: "active",
        winner: null,
        lastBotMove: null,
      };
      if (state.turn === "dark") {
        state = botReply(state.board, variant, band);
      }
      const id = randomUUID();
      const { rows } = await db.query<BotGameRow>(
        `INSERT INTO bot_games (id, variant, band, board, turn, status,
                                winner, last_bot_move)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb)
         RETURNING id, variant, band, board, turn, status, winner,
                   last_bot_move`,
        [
          id,
          variant,
          band,
          state.board,
          state.turn,
          state.status,
          state.winner,
          state.lastBotMove ? JSON.stringify(state.lastBotMove) : null,
        ],
      );
      return reply.status(201).send(sessionShape(rows[0] as BotGameRow));
    },
  );

  app.get<{ Params: { id: string } }>(
    "/bot-games/:id",
    async (request) => sessionShape(await loadSession(db, request.params.id)),
  );

  app.post<{ Params: { id: string }; Body: { path?: unknown } }>(
    "/bot-games/:id/move",
    async (request) => {
      const path = request.body?.path;
      if (
        !Array.isArray(path) ||
        path.length < 2 ||
        !path.every((square) => Number.isInteger(square))
      ) {
        throw badRequest("path must be a list of at least two squares.");
      }
      return db.transaction(async (tx) => {
        const session = await loadSession(tx, request.params.id, true);
        if (session.status === "finished") {
          throw new ApiError(
            409,
            "game_finished",
            "That practice game is finished. Start a new one.",
          );
        }
        const variant = session.variant as Variant;
        const band = session.band as BotBand;
        let applied;
        try {
          applied = applyMove(
            new Uint8Array(session.board),
            variant,
            "light",
            path as number[],
          );
        } catch (cause) {
          if (cause instanceof RulesError) {
            throw new ApiError(
              400,
              cause.kind === "capture-required"
                ? "capture_required"
                : "invalid_move",
              cause.message,
            );
          }
          throw cause;
        }
        const state = botReply(applied.board, variant, band);
        const { rows } = await tx.query<BotGameRow>(
          `UPDATE bot_games SET board = $2, turn = $3, status = $4,
                  winner = $5, last_bot_move = $6::jsonb,
                  move_count = move_count + 1, updated_at = now()
           WHERE id = $1
           RETURNING id, variant, band, board, turn, status, winner,
                     last_bot_move`,
          [
            session.id,
            state.board,
            state.turn,
            state.status,
            state.winner,
            state.lastBotMove ? JSON.stringify(state.lastBotMove) : null,
          ],
        );
        return sessionShape(rows[0] as BotGameRow);
      });
    },
  );
}
