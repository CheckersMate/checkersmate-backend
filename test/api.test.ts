import { Keypair } from "@stellar/stellar-sdk";
import type { FastifyInstance } from "fastify";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildServer } from "../src/api/server.js";
import { parseConfig } from "../src/config.js";
import type { Db } from "../src/db/pool.js";
import { testDb } from "./helpers.js";

const ALICE = Keypair.random().publicKey();
const BOB = Keypair.random().publicKey();
const CAROL = Keypair.random().publicKey();

let db: Db;
let app: FastifyInstance;

async function seed(database: Db): Promise<void> {
  await database.query(
    `INSERT INTO players (address, rating, wins, losses, draws, matches_played)
     VALUES ($1, 1250, 3, 1, 0, 4), ($2, 1100, 1, 3, 0, 4), ($3, 1000, 0, 0, 0, 0)`,
    [ALICE, BOB, CAROL],
  );
  await database.query(
    `INSERT INTO matches (match_id, creator, opponent, variant, stake,
                          seconds_per_move, status, board, created_ledger,
                          updated_ledger)
     VALUES
       (1, $1, NULL, 'English', 20000000, 300, 'Open', $4, 901, 901),
       (2, $2, NULL, 'Brazilian', 50000000, 60, 'Open', $4, 902, 902),
       (3, $1, $2, 'English', 10000000, 300, 'Finished', $4, 800, 850),
       (4, $3, NULL, 'Turkish', 10000000, 300, 'Open', $4, 903, 903)`,
    [ALICE, BOB, CAROL, new Uint8Array(64)],
  );
  await database.query(
    `UPDATE matches SET winner = $1, finish_reason = 'win',
            finished_tx_hash = 'tx-fin' WHERE match_id = 3`,
    [ALICE],
  );
  await database.query(
    `INSERT INTO moves (event_id, match_id, player, path, path_text,
                        ledger, tx_hash)
     VALUES ('m1', 3, $1, '[17,24]'::jsonb, '17,24', 810, 'tx-m1')`,
    [BOB],
  );
  await database.query(
    `INSERT INTO rating_updates (tx_hash, player, old_rating, new_rating)
     VALUES ('tx-fin', $1, 1234, 1250), ('tx-fin', $2, 1116, 1100)`,
    [ALICE, BOB],
  );
}

beforeEach(async () => {
  db = await testDb();
  await seed(db);
  app = buildServer({
    config: parseConfig({ CORS_ORIGINS: "https://checkersmate.example" }),
    db,
    health: async () => ({ latestLedger: 910, lag: 2, gap: null }),
  });
});

afterEach(async () => {
  await app.close();
  await db.close();
});

describe("GET /matches/open", () => {
  it("lists open challenges newest first in the frontend shape", async () => {
    const res = await app.inject({ method: "GET", url: "/matches/open" });
    expect(res.statusCode).toBe(200);
    const { challenges } = res.json();
    expect(challenges.map((c: { matchId: string }) => c.matchId)).toEqual([
      "4",
      "2",
      "1",
    ]);
    expect(challenges[2]).toEqual({
      matchId: "1",
      creator: ALICE,
      opponent: null,
      variant: "English",
      stakeStroops: "20000000",
      secondsPerMove: 300,
      creatorRating: 1250,
      createdLedger: 901,
    });
  });

  it("filters by variant and stake range, sorts by stake and rating", async () => {
    const byVariant = await app.inject({
      method: "GET",
      url: "/matches/open?variant=English",
    });
    expect(
      byVariant.json().challenges.map((c: { matchId: string }) => c.matchId),
    ).toEqual(["1"]);

    const byStake = await app.inject({
      method: "GET",
      url: "/matches/open?min_stake=15000000&max_stake=60000000&sort=stake",
    });
    expect(
      byStake.json().challenges.map((c: { matchId: string }) => c.matchId),
    ).toEqual(["2", "1"]);

    const byRating = await app.inject({
      method: "GET",
      url: "/matches/open?sort=creator_rating",
    });
    expect(
      byRating.json().challenges.map((c: { matchId: string }) => c.matchId),
    ).toEqual(["1", "2", "4"]);
  });

  it("rejects bad filters with the error shape", async () => {
    for (const url of [
      "/matches/open?variant=Chess",
      "/matches/open?min_stake=abc",
      "/matches/open?sort=random",
      "/matches/open?min_stake=10&max_stake=5",
    ]) {
      const res = await app.inject({ method: "GET", url });
      expect(res.statusCode).toBe(400);
      expect(res.json()).toMatchObject({ error: "bad_request" });
      expect(typeof res.json().message).toBe("string");
    }
  });
});

describe("GET /matches/:id", () => {
  it("returns detail with moves and rating changes", async () => {
    const res = await app.inject({ method: "GET", url: "/matches/3" });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body).toMatchObject({
      matchId: "3",
      creator: ALICE,
      opponent: BOB,
      variant: "English",
      status: "Finished",
      winner: ALICE,
      finishReason: "win",
      moves: [{ player: BOB, path: [17, 24], ledger: 810 }],
    });
    expect(body.board).toHaveLength(64);
    expect(body.ratingChanges).toEqual({ [ALICE]: 16, [BOB]: -16 });
  });

  it("404s an unknown match with the error shape", async () => {
    const res = await app.inject({ method: "GET", url: "/matches/999" });
    expect(res.statusCode).toBe(404);
    expect(res.json()).toMatchObject({ error: "match_not_found" });
  });
});

describe("players and leaderboard", () => {
  it("returns a profile, defaulting unknown addresses", async () => {
    const known = await app.inject({
      method: "GET",
      url: `/players/${ALICE}`,
    });
    expect(known.json()).toEqual({
      address: ALICE,
      rating: 1250,
      wins: 3,
      losses: 1,
      draws: 0,
      matchesPlayed: 4,
    });
    const unknown = Keypair.random().publicKey();
    const res = await app.inject({
      method: "GET",
      url: `/players/${unknown}`,
    });
    expect(res.json()).toMatchObject({ rating: 1000, matchesPlayed: 0 });
    const bad = await app.inject({
      method: "GET",
      url: "/players/not-an-address",
    });
    expect(bad.statusCode).toBe(400);
  });

  it("returns history with result and rating change per match", async () => {
    const res = await app.inject({
      method: "GET",
      url: `/players/${BOB}/matches`,
    });
    const { matches } = res.json();
    const finished = matches.find(
      (m: { matchId: string }) => m.matchId === "3",
    );
    expect(finished).toMatchObject({
      opponent: ALICE,
      result: "loss",
      ratingChange: -16,
    });
    const open = matches.find((m: { matchId: string }) => m.matchId === "2");
    expect(open).toMatchObject({ result: "open", ratingChange: null });
  });

  it("ranks only players with a finished rated match", async () => {
    const res = await app.inject({ method: "GET", url: "/leaderboard" });
    expect(res.json().players).toEqual([
      { address: ALICE, rating: 1250, matchesPlayed: 4 },
      { address: BOB, rating: 1100, matchesPlayed: 4 },
    ]);
    const limited = await app.inject({
      method: "GET",
      url: "/leaderboard?limit=1",
    });
    expect(limited.json().players).toHaveLength(1);
    const bad = await app.inject({
      method: "GET",
      url: "/leaderboard?limit=0",
    });
    expect(bad.statusCode).toBe(400);
  });
});

describe("health, CORS, rate limit, unconfigured", () => {
  it("serves health from the indexer provider", async () => {
    const res = await app.inject({ method: "GET", url: "/health" });
    expect(res.json()).toEqual({ latestLedger: 910, lag: 2, gap: null });
  });

  it("answers CORS preflight only for configured origins", async () => {
    const allowed = await app.inject({
      method: "OPTIONS",
      url: "/matches/open",
      headers: {
        origin: "https://checkersmate.example",
        "access-control-request-method": "GET",
      },
    });
    expect(allowed.headers["access-control-allow-origin"]).toBe(
      "https://checkersmate.example",
    );
    const denied = await app.inject({
      method: "OPTIONS",
      url: "/matches/open",
      headers: {
        origin: "https://evil.example",
        "access-control-request-method": "GET",
      },
    });
    expect(denied.headers["access-control-allow-origin"]).toBeUndefined();
  });

  it("rate-limits per IP with the error shape", async () => {
    const limited = buildServer({
      config: parseConfig({ RATE_LIMIT_MAX: "2" }),
      db,
      health: async () => ({ latestLedger: 0, lag: 0, gap: null }),
    });
    await limited.inject({ method: "GET", url: "/health" });
    await limited.inject({ method: "GET", url: "/health" });
    const third = await limited.inject({ method: "GET", url: "/health" });
    expect(third.statusCode).toBe(429);
    expect(third.json()).toMatchObject({ error: "rate_limited" });
    await limited.close();
  });

  it("503s data routes when no database is configured", async () => {
    const bare = buildServer({
      config: parseConfig({}),
      db: null,
      health: async () => ({ latestLedger: 0, lag: 0, gap: "off" }),
    });
    const res = await bare.inject({ method: "GET", url: "/matches/open" });
    expect(res.statusCode).toBe(503);
    expect(res.json()).toMatchObject({ error: "backend_not_configured" });
    await bare.close();
  });
});
