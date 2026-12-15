// Leaderboard: rated players only — at least one finished
// rated match — ordered by rating descending.

import type { FastifyInstance } from "fastify";
import type { Db } from "../../db/pool.js";
import { parseLimit } from "../schemas.js";

export function registerLeaderboardRoutes(
  app: FastifyInstance,
  db: Db,
): void {
  app.get<{ Querystring: { limit?: string } }>(
    "/leaderboard",
    async (request) => {
      const limit = parseLimit(request.query.limit);
      const { rows } = await db.query<{
        address: string;
        rating: number;
        matches_played: number;
      }>(
        `SELECT address, rating, matches_played
         FROM players
         WHERE matches_played >= 1
         ORDER BY rating DESC, matches_played DESC, address
         LIMIT $1`,
        [limit],
      );
      return {
        players: rows.map((row) => ({
          address: row.address,
          rating: row.rating,
          matchesPlayed: row.matches_played,
        })),
      };
    },
  );
}
