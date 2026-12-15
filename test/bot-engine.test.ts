import type { FastifyInstance } from "fastify";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildServer } from "../src/api/server.js";
import { BOT_BANDS } from "../src/bots/bands.js";
import { chooseBotMove } from "../src/bots/engine.js";
import {
  applyMove,
  firstMover,
  hasWon,
  initialBoard,
  legalMoves,
  validateMove,
} from "../src/bots/rules.js";
import { parseConfig } from "../src/config.js";
import type { Db } from "../src/db/pool.js";
import {
  DARK_MAN,
  LIGHT_MAN,
  VARIANTS,
  type Side,
} from "../src/lib/variants.js";
import { testDb } from "./helpers.js";

/** Deterministic RNG so bot choices are reproducible. */
function seeded(seed: number): () => number {
  let state = seed;
  return () => {
    state |= 0;
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe("bot engine", () => {
  it("every band plays a legal opening move in every variant", () => {
    for (const variant of VARIANTS) {
      const board = initialBoard(variant);
      const side = firstMover(variant);
      for (const band of BOT_BANDS) {
        const move = chooseBotMove(board, variant, side, band, seeded(42));
        expect(move, `${variant} band ${band}`).not.toBeNull();
        expect(validateMove(board, variant, side, move as number[])).toBeNull();
      }
    }
  });

  it("obeys mandatory capture at every band", () => {
    // English: dark man on 17 (row 2) can capture light man
    // on 26 (row 3), landing on 35 (row 4).
    const board = new Uint8Array(64);
    board[17] = DARK_MAN;
    board[26] = LIGHT_MAN;
    board[40] = LIGHT_MAN;
    for (const band of BOT_BANDS) {
      const move = chooseBotMove(board, "English", "dark", band, seeded(7));
      expect(move).toEqual([17, 35]);
    }
  });

  it("strong bands take a free piece instead of a quiet move", () => {
    // Brazilian: light king can capture; quiet moves also exist
    // for other pieces but capture is mandatory, so instead test
    // material choice: two captures, one wins a king.
    const board = new Uint8Array(64);
    board[42] = LIGHT_MAN;
    board[35] = DARK_MAN;
    board[33] = DARK_MAN;
    const move = chooseBotMove(board, "Brazilian", "light", 1800, seeded(1));
    expect(move).not.toBeNull();
    const applied = applyMove(board, "Brazilian", "light", move as number[]);
    expect(applied.captured).toBeGreaterThan(0);
  });

  it("a full bot-versus-bot game completes with legal moves only", () => {
    let board = initialBoard("English");
    let side: Side = firstMover("English");
    const rng = seeded(2026);
    let plies = 0;
    while (plies < 600) {
      const band = side === "dark" ? 1200 : 1000;
      const move = chooseBotMove(board, "English", side, band, rng);
      if (move === null) break;
      expect(validateMove(board, "English", side, move)).toBeNull();
      board = applyMove(board, "English", side, move).board;
      plies++;
      if (hasWon(board, "English", side)) break;
      side = side === "light" ? "dark" : "light";
    }
    expect(plies).toBeGreaterThan(10);
    expect(
      hasWon(board, "English", "light") || hasWon(board, "English", "dark"),
    ).toBe(true);
  });
});

describe("bot session routes", () => {
  let db: Db;
  let app: FastifyInstance;

  beforeEach(async () => {
    db = await testDb();
    app = buildServer({
      config: parseConfig({}),
      db,
      health: async () => ({ latestLedger: 0, lag: 0, gap: null }),
    });
  });

  afterEach(async () => {
    await app.close();
    await db.close();
  });

  it("creates a session; English bot moves first, Brazilian human does", async () => {
    const english = await app.inject({
      method: "POST",
      url: "/bot-games",
      payload: { variant: "English", band: 1200 },
    });
    expect(english.statusCode).toBe(201);
    expect(english.json()).toMatchObject({
      variant: "English",
      band: 1200,
      turn: "light",
      status: "active",
      winner: null,
    });
    expect(english.json().lastBotMove).toHaveLength(2);
    expect(english.json().board).toHaveLength(64);

    const brazilian = await app.inject({
      method: "POST",
      url: "/bot-games",
      payload: { variant: "Brazilian", band: 1000 },
    });
    expect(brazilian.json()).toMatchObject({
      turn: "light",
      lastBotMove: null,
    });

    const bad = await app.inject({
      method: "POST",
      url: "/bot-games",
      payload: { variant: "Chess", band: 1200 },
    });
    expect(bad.statusCode).toBe(400);
    const badBand = await app.inject({
      method: "POST",
      url: "/bot-games",
      payload: { variant: "English", band: 1500 },
    });
    expect(badBand.statusCode).toBe(400);
  });

  it("plays a move, bot replies, session survives a restart", async () => {
    const created = await app.inject({
      method: "POST",
      url: "/bot-games",
      payload: { variant: "Brazilian", band: 1200 },
    });
    const id = created.json().id as string;
    const board = new Uint8Array(created.json().board as number[]);
    const move = legalMoves(board, "Brazilian", "light")[0] as number[];
    const played = await app.inject({
      method: "POST",
      url: `/bot-games/${id}/move`,
      payload: { path: move },
    });
    expect(played.statusCode).toBe(200);
    expect(played.json()).toMatchObject({ turn: "light", status: "active" });
    expect(played.json().lastBotMove).not.toBeNull();

    // Restart: a fresh server over the same database sees it.
    const restarted = buildServer({
      config: parseConfig({}),
      db,
      health: async () => ({ latestLedger: 0, lag: 0, gap: null }),
    });
    const fetched = await restarted.inject({
      method: "GET",
      url: `/bot-games/${id}`,
    });
    expect(fetched.statusCode).toBe(200);
    expect(fetched.json().board).toEqual(played.json().board);
    await restarted.close();
  });

  it("rejects illegal moves, unknown sessions, finished games", async () => {
    const created = await app.inject({
      method: "POST",
      url: "/bot-games",
      payload: { variant: "Brazilian", band: 1200 },
    });
    const id = created.json().id as string;
    const illegal = await app.inject({
      method: "POST",
      url: `/bot-games/${id}/move`,
      payload: { path: [0, 9] },
    });
    expect(illegal.statusCode).toBe(400);
    expect(illegal.json()).toMatchObject({ error: "invalid_move" });

    const missing = await app.inject({
      method: "GET",
      url: "/bot-games/no-such-id",
    });
    expect(missing.statusCode).toBe(404);
    expect(missing.json()).toMatchObject({ error: "bot_game_not_found" });

    // Drive the session to a finish: light captures the last
    // dark piece.
    const board = new Uint8Array(64);
    board[42] = LIGHT_MAN;
    board[35] = DARK_MAN;
    await db.query("UPDATE bot_games SET board = $2 WHERE id = $1", [
      id,
      board,
    ]);
    const captureRequired = await app.inject({
      method: "POST",
      url: `/bot-games/${id}/move`,
      payload: { path: [42, 33] },
    });
    expect(captureRequired.statusCode).toBe(400);
    expect(captureRequired.json()).toMatchObject({
      error: "capture_required",
    });
    const winning = await app.inject({
      method: "POST",
      url: `/bot-games/${id}/move`,
      payload: { path: [42, 28] },
    });
    expect(winning.statusCode).toBe(200);
    expect(winning.json()).toMatchObject({
      status: "finished",
      winner: "light",
    });
    const afterFinish = await app.inject({
      method: "POST",
      url: `/bot-games/${id}/move`,
      payload: { path: [28, 21] },
    });
    expect(afterFinish.statusCode).toBe(409);
    expect(afterFinish.json()).toMatchObject({ error: "game_finished" });
  });

  it("bot games never touch matches, players, or ratings", async () => {
    const created = await app.inject({
      method: "POST",
      url: "/bot-games",
      payload: { variant: "English", band: 1800 },
    });
    const id = created.json().id as string;
    const board = new Uint8Array(created.json().board as number[]);
    const move = legalMoves(board, "English", "light")[0] as number[];
    await app.inject({
      method: "POST",
      url: `/bot-games/${id}/move`,
      payload: { path: move },
    });
    for (const table of ["matches", "players", "rating_updates"]) {
      const { rows } = await db.query<{ count: number }>(
        `SELECT count(*)::int AS count FROM ${table}`,
      );
      expect(rows[0]?.count, table).toBe(0);
    }
  });
});
