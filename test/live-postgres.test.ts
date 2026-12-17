// Live PostgreSQL verification (backend issue #1). The rest of
// the suite runs on PGlite (Postgres WASM); this file exercises
// the production pg Pool driver path against a real server.
//
// Gated behind TEST_DATABASE_URL so CI without a server skips it
// cleanly. Point it at a DEDICATED database: the suite drops and
// recreates every table.
//
//   TEST_DATABASE_URL=postgres://user:pass@127.0.0.1:5432/checkersmate_test \
//     pnpm vitest run test/live-postgres.test.ts

import { Address, Keypair, nativeToScVal, xdr } from "@stellar/stellar-sdk";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildServer } from "../src/api/server.js";
import { parseConfig } from "../src/config.js";
import { migrateDown, migrateUp } from "../src/db/migrate.js";
import { createPool, type Db } from "../src/db/pool.js";
import type { RawContractEvent } from "../src/indexer/decode.js";
import { createEventHandler } from "../src/indexer/handlers.js";
import { Indexer } from "../src/indexer/poller.js";
import type {
  EventsPage,
  EventsRequest,
  IndexerTransport,
  MatchSnapshot,
} from "../src/indexer/rpc.js";

const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;

const LIGHT = Keypair.random().publicKey();
const DARK = Keypair.random().publicKey();
const CAROL = Keypair.random().publicKey();

const addr = (a: string) => new Address(a).toScVal();
const u64 = (n: bigint) => nativeToScVal(n, { type: "u64" });
const u32 = (n: number) => nativeToScVal(n, { type: "u32" });

function raw(
  id: string,
  ledger: number,
  txHash: string,
  name: string,
  values: xdr.ScVal[],
): RawContractEvent {
  return {
    id,
    ledger,
    txHash,
    topic: [xdr.ScVal.scvSymbol(name)],
    value: xdr.ScVal.scvVec(values),
  };
}

class FakeTransport implements IndexerTransport {
  pages: EventsPage[] = [];
  snapshots = new Map<string, MatchSnapshot>();

  async getEvents(_request: EventsRequest): Promise<EventsPage> {
    return (
      this.pages.shift() ?? { events: [], latestLedger: 1000, cursor: "c" }
    );
  }

  async getMatch(matchId: bigint): Promise<MatchSnapshot> {
    const found = this.snapshots.get(matchId.toString());
    if (!found) throw new Error(`no snapshot for match ${matchId}`);
    return found;
  }

  async getLatestLedger(): Promise<number> {
    return 1000;
  }
}

function snapshot(): MatchSnapshot {
  const board = new Uint8Array(64);
  board[17] = 3;
  board[42] = 1;
  return {
    variant: "English",
    status: "Open",
    playerLight: LIGHT,
    playerDark: null,
    board,
    turn: LIGHT,
    stake: 20_000_000n,
    secondsPerMove: 300n,
    winner: null,
    moveDeadline: 0n,
    moveCount: 0,
    drawOfferedBy: null,
    drawOfferedAtMove: 0,
  };
}

describe.skipIf(!TEST_DATABASE_URL)("live PostgreSQL (pg Pool driver)", () => {
  let db: Db;
  let app: FastifyInstance;

  beforeAll(async () => {
    db = createPool(TEST_DATABASE_URL as string);
    // Dedicated test database: start from truly empty.
    await db.exec(
      `DROP TABLE IF EXISTS matches, moves, players, rating_updates,
         processed_events, indexer_cursor, bot_games, schema_migrations
       CASCADE`,
    );
  });

  afterAll(async () => {
    await app?.close();
    await db?.close();
  });

  it("reports a PostgreSQL 17 server version", async () => {
    const { rows } = await db.query<{ version: string }>(
      "SELECT version() AS version",
    );
    expect(rows[0]?.version).toMatch(/^PostgreSQL 17\./);
  });

  it("applies migrations from empty, idempotently, down and up", async () => {
    expect(await migrateUp(db)).toEqual(["0001_init", "0002_event_ids"]);
    expect(await migrateUp(db)).toEqual([]);
    expect(await migrateDown(db, 2)).toEqual([
      "0002_event_ids",
      "0001_init",
    ]);
    expect(await migrateUp(db)).toEqual(["0001_init", "0002_event_ids"]);
    expect(await migrateUp(db)).toEqual([]);
  });

  it("returns identical JS types through pg as the casts promise", async () => {
    const { rows } = await db.query<Record<string, unknown>>(
      `SELECT 20000000::bigint::text AS stake_text,
              300::bigint::int AS seconds_int,
              count(*)::int AS n,
              now() AS ts,
              '\\x0102'::bytea AS board,
              '[17,24]'::jsonb AS path`,
    );
    const row = rows[0] as Record<string, unknown>;
    expect(row.stake_text).toBe("20000000");
    expect(typeof row.stake_text).toBe("string");
    expect(row.seconds_int).toBe(300);
    expect(typeof row.seconds_int).toBe("number");
    expect(typeof row.n).toBe("number");
    expect(row.ts).toBeInstanceOf(Date);
    expect(Buffer.isBuffer(row.board)).toBe(true);
    expect(Array.from(row.board as Buffer)).toEqual([1, 2]);
    expect(row.path).toEqual([17, 24]);
  });

  it("indexes a lifecycle through the pool and replays as a no-op", async () => {
    const transport = new FakeTransport();
    transport.snapshots.set("7", snapshot());
    const events: RawContractEvent[] = [
      raw("e1", 901, "tx1", "match_created", [
        u64(7n),
        addr(LIGHT),
        xdr.ScVal.scvVoid(),
        nativeToScVal(20_000_000n, { type: "i128" }),
        u64(300n),
      ]),
      raw("e2", 902, "tx2", "match_accepted", [u64(7n), addr(DARK)]),
      raw("e3", 903, "tx3", "move_made", [
        u64(7n),
        addr(DARK),
        xdr.ScVal.scvVec([u32(17), u32(24)]),
      ]),
      raw("e4", 904, "tx4", "match_finished", [
        u64(7n),
        addr(LIGHT),
        xdr.ScVal.scvSymbol("resign"),
      ]),
      raw("e5", 904, "tx4", "rating_updated", [
        addr(LIGHT),
        u32(1000),
        u32(1016),
      ]),
      raw("e6", 904, "tx4", "rating_updated", [
        addr(DARK),
        u32(1000),
        u32(984),
      ]),
    ];
    transport.pages = [
      { events, latestLedger: 910, cursor: "c1" },
      { events, latestLedger: 910, cursor: "c1" },
    ];
    const indexer = new Indexer({
      db,
      transport,
      startLedger: 900,
      handler: createEventHandler(transport),
      sleep: async () => undefined,
      recheckLedgers: 0,
    });
    expect(await indexer.pollOnce()).toBe(6);
    expect(await indexer.pollOnce()).toBe(0);

    const { rows } = await db.query<Record<string, unknown>>(
      `SELECT match_id::text AS match_id, creator, opponent, variant,
              stake::text AS stake, status, winner, finish_reason,
              move_count, board
       FROM matches WHERE match_id = 7`,
    );
    expect(rows[0]).toMatchObject({
      match_id: "7",
      creator: LIGHT,
      opponent: DARK,
      variant: "English",
      stake: "20000000",
      status: "Finished",
      winner: LIGHT,
      finish_reason: "resign",
      move_count: 1,
    });
    // BYTEA board round-trips through the real driver.
    const board = rows[0]?.board as Buffer;
    expect(Buffer.isBuffer(board)).toBe(true);
    expect(board.length).toBe(64);
    expect(board[17]).toBe(3);
    expect(board[42]).toBe(1);

    const { rows: players } = await db.query<Record<string, unknown>>(
      "SELECT address, rating, wins, losses, matches_played FROM players ORDER BY rating DESC",
    );
    expect(players).toEqual([
      { address: LIGHT, rating: 1016, wins: 1, losses: 0, matches_played: 1 },
      { address: DARK, rating: 984, wins: 0, losses: 1, matches_played: 1 },
    ]);
  });

  it("serves API reads in the frontend shape from live rows", async () => {
    await db.query(
      `INSERT INTO players (address, rating, wins, losses, draws, matches_played)
       VALUES ($1, 1000, 0, 0, 0, 0) ON CONFLICT (address) DO NOTHING`,
      [CAROL],
    );
    await db.query(
      `INSERT INTO matches (match_id, creator, opponent, variant, stake,
                            seconds_per_move, status, board, created_ledger,
                            updated_ledger)
       VALUES (21, $1, NULL, 'English', 20000000, 300, 'Open', $3, 921, 921),
              (22, $2, NULL, 'Brazilian', 50000000, 60, 'Open', $3, 922, 922)`,
      [LIGHT, CAROL, new Uint8Array(64)],
    );
    app = buildServer({
      config: parseConfig({}),
      db,
      health: async () => ({ latestLedger: 910, lag: 0, gap: null }),
    });

    const open = await app.inject({ method: "GET", url: "/matches/open" });
    expect(open.statusCode).toBe(200);
    const challenges = open.json().challenges;
    expect(challenges.map((c: { matchId: string }) => c.matchId)).toEqual([
      "22",
      "21",
    ]);
    expect(challenges[1]).toEqual({
      matchId: "21",
      creator: LIGHT,
      opponent: null,
      variant: "English",
      stakeStroops: "20000000",
      secondsPerMove: 300,
      creatorRating: 1016,
      createdLedger: 921,
    });
    const byVariant = await app.inject({
      method: "GET",
      url: "/matches/open?variant=Brazilian&sort=stake",
    });
    expect(
      byVariant.json().challenges.map((c: { matchId: string }) => c.matchId),
    ).toEqual(["22"]);

    const detail = await app.inject({ method: "GET", url: "/matches/7" });
    expect(detail.statusCode).toBe(200);
    expect(detail.json()).toMatchObject({
      matchId: "7",
      status: "Finished",
      winner: LIGHT,
    });

    const profile = await app.inject({
      method: "GET",
      url: `/players/${LIGHT}`,
    });
    expect(profile.statusCode).toBe(200);
    expect(profile.json()).toMatchObject({ address: LIGHT, rating: 1016 });

    const history = await app.inject({
      method: "GET",
      url: `/players/${LIGHT}/matches`,
    });
    expect(history.statusCode).toBe(200);
    const finished = history
      .json()
      .matches.find((m: { matchId: string }) => m.matchId === "7");
    expect(finished).toMatchObject({
      opponent: DARK,
      result: "win",
      ratingChange: 16,
    });

    const board = await app.inject({ method: "GET", url: "/leaderboard" });
    expect(board.statusCode).toBe(200);
    expect(
      board.json().players.map((p: { address: string }) => p.address),
    ).toEqual([LIGHT, DARK]);

    const health = await app.inject({ method: "GET", url: "/health" });
    expect(health.statusCode).toBe(200);
    expect(health.json()).toMatchObject({ latestLedger: 910, gap: null });
  });

  it("plays bot sessions persisted in the live database", async () => {
    // English: dark moves first, so the bot opens at creation.
    const english = await app.inject({
      method: "POST",
      url: "/bot-games",
      payload: { variant: "English", band: 1200 },
    });
    expect(english.statusCode).toBe(201);
    const englishGame = english.json();
    expect(englishGame.turn).toBe("light");
    expect(englishGame.lastBotMove).not.toBeNull();
    expect(englishGame.board).toHaveLength(64);

    // Brazilian: human (light) opens 42 -> 33, bot replies.
    const created = await app.inject({
      method: "POST",
      url: "/bot-games",
      payload: { variant: "Brazilian", band: 1000 },
    });
    expect(created.statusCode).toBe(201);
    const game = created.json();
    const moved = await app.inject({
      method: "POST",
      url: `/bot-games/${game.id}/move`,
      payload: { path: [42, 33] },
    });
    expect(moved.statusCode).toBe(200);
    expect(moved.json().turn).toBe("light");
    expect(moved.json().lastBotMove).not.toBeNull();

    // A fresh server instance on a fresh pool sees the session:
    // persistence is in Postgres, not process memory.
    const db2 = createPool(TEST_DATABASE_URL as string);
    const app2 = buildServer({
      config: parseConfig({}),
      db: db2,
      health: async () => ({ latestLedger: 0, lag: 0, gap: null }),
    });
    try {
      const fetched = await app2.inject({
        method: "GET",
        url: `/bot-games/${game.id}`,
      });
      expect(fetched.statusCode).toBe(200);
      expect(fetched.json().id).toBe(game.id);
      expect(fetched.json().board).toEqual(moved.json().board);
    } finally {
      await app2.close();
      await db2.close();
    }
  });

  it("handles concurrent pool traffic without errors", async () => {
    const queries = Array.from({ length: 50 }, (_, i) =>
      db.query("SELECT $1::int AS n", [i]),
    );
    const results = await Promise.all(queries);
    expect(results.map((r) => (r.rows[0] as { n: number }).n)).toEqual(
      Array.from({ length: 50 }, (_, i) => i),
    );
    const reads = Array.from({ length: 20 }, () =>
      app.inject({ method: "GET", url: "/matches/open" }),
    );
    const responses = await Promise.all(reads);
    expect(responses.every((r) => r.statusCode === 200)).toBe(true);
  });
});
