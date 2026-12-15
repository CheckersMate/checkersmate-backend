import { Address, Keypair, nativeToScVal, xdr } from "@stellar/stellar-sdk";
import { afterEach, describe, expect, it } from "vitest";
import type { Db } from "../src/db/pool.js";
import type { RawContractEvent } from "../src/indexer/decode.js";
import { createEventHandler } from "../src/indexer/handlers.js";
import { Indexer } from "../src/indexer/poller.js";
import type {
  EventsPage,
  EventsRequest,
  IndexerTransport,
  MatchSnapshot,
} from "../src/indexer/rpc.js";
import { testDb } from "./helpers.js";

const LIGHT = Keypair.random().publicKey();
const DARK = Keypair.random().publicKey();

function board(): Uint8Array {
  const b = new Uint8Array(64);
  b[17] = 3;
  b[42] = 1;
  return b;
}

function snapshot(overrides: Partial<MatchSnapshot> = {}): MatchSnapshot {
  return {
    variant: "English",
    status: "Open",
    playerLight: LIGHT,
    playerDark: null,
    board: board(),
    turn: LIGHT,
    stake: 20_000_000n,
    secondsPerMove: 300n,
    winner: null,
    moveDeadline: 0n,
    moveCount: 0,
    drawOfferedBy: null,
    drawOfferedAtMove: 0,
    ...overrides,
  };
}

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

const addr = (a: string) => new Address(a).toScVal();
const u64 = (n: bigint) => nativeToScVal(n, { type: "u64" });
const u32 = (n: number) => nativeToScVal(n, { type: "u32" });

class FakeTransport implements IndexerTransport {
  pages: EventsPage[] = [];
  snapshots = new Map<string, MatchSnapshot>();
  snapshotError: Error | null = null;

  async getEvents(_request: EventsRequest): Promise<EventsPage> {
    return (
      this.pages.shift() ?? { events: [], latestLedger: 1000, cursor: "c" }
    );
  }

  async getMatch(matchId: bigint): Promise<MatchSnapshot> {
    if (this.snapshotError) throw this.snapshotError;
    const found = this.snapshots.get(matchId.toString());
    if (!found) throw new Error(`no snapshot for match ${matchId}`);
    return found;
  }

  async getLatestLedger(): Promise<number> {
    return 1000;
  }
}

let db: Db | null = null;
afterEach(async () => {
  await db?.close();
  db = null;
});

function makeIndexer(database: Db, transport: FakeTransport): Indexer {
  return new Indexer({
    db: database,
    transport,
    startLedger: 900,
    handler: createEventHandler(transport),
    sleep: async () => undefined,
    recheckLedgers: 0,
  });
}

async function matchRow(database: Db, id: number) {
  const { rows } = await database.query<Record<string, unknown>>(
    `SELECT match_id::text AS match_id, creator, opponent, variant,
            stake::text AS stake, status, winner, finish_reason,
            move_count, draw_offered_by, created_ledger::int AS created_ledger
     FROM matches WHERE match_id = $1`,
    [id],
  );
  return rows[0];
}

async function playerRow(database: Db, address: string) {
  const { rows } = await database.query<Record<string, unknown>>(
    `SELECT rating, wins, losses, draws, matches_played
     FROM players WHERE address = $1`,
    [address],
  );
  return rows[0];
}

describe("indexer handlers", () => {
  it("indexes a full lifecycle: create, accept, move, draw, ratings", async () => {
    db = await testDb();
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
      raw("e4", 904, "tx4", "draw_offered", [u64(7n), addr(LIGHT)]),
      raw("e5", 905, "tx5", "draw_accepted", [u64(7n)]),
      raw("e6", 905, "tx5", "match_finished", [
        u64(7n),
        xdr.ScVal.scvVoid(),
        xdr.ScVal.scvSymbol("draw"),
      ]),
      raw("e7", 905, "tx5", "rating_updated", [
        addr(LIGHT),
        u32(1000),
        u32(1000),
      ]),
      raw("e8", 905, "tx5", "rating_updated", [
        addr(DARK),
        u32(1000),
        u32(1000),
      ]),
    ];
    transport.pages = [
      { events, latestLedger: 910, cursor: "c1" },
      // Replay the identical page: nothing may change twice.
      { events, latestLedger: 910, cursor: "c1" },
    ];
    const indexer = makeIndexer(db, transport);
    expect(await indexer.pollOnce()).toBe(8);
    expect(await indexer.pollOnce()).toBe(0);

    const match = await matchRow(db, 7);
    expect(match).toMatchObject({
      creator: LIGHT,
      opponent: DARK,
      variant: "English",
      stake: "20000000",
      status: "Finished",
      winner: null,
      finish_reason: "draw",
      move_count: 1,
      draw_offered_by: null,
      created_ledger: 901,
    });
    expect(await playerRow(db, LIGHT)).toEqual({
      rating: 1000,
      wins: 0,
      losses: 0,
      draws: 1,
      matches_played: 1,
    });
    expect(await playerRow(db, DARK)).toEqual({
      rating: 1000,
      wins: 0,
      losses: 0,
      draws: 1,
      matches_played: 1,
    });
    const { rows: moves } = await db.query(
      "SELECT player, path FROM moves WHERE match_id = 7",
    );
    expect(moves).toEqual([{ player: DARK, path: [17, 24] }]);
    const { rows: ratings } = await db.query(
      "SELECT player FROM rating_updates WHERE tx_hash = 'tx5' ORDER BY player",
    );
    expect(ratings).toHaveLength(2);
  });

  it("records a win and updates both players once", async () => {
    db = await testDb();
    const transport = new FakeTransport();
    transport.snapshots.set(
      "9",
      snapshot({ status: "Active", playerDark: DARK }),
    );
    const events = [
      raw("e1", 901, "tx1", "match_created", [
        u64(9n),
        addr(LIGHT),
        addr(DARK),
        nativeToScVal(10_000_000n, { type: "i128" }),
        u64(60n),
      ]),
      raw("e2", 902, "tx2", "match_accepted", [u64(9n), addr(DARK)]),
      raw("e3", 903, "tx3", "match_finished", [
        u64(9n),
        addr(LIGHT),
        xdr.ScVal.scvSymbol("resign"),
      ]),
      raw("e4", 903, "tx3", "rating_updated", [
        addr(LIGHT),
        u32(1000),
        u32(1016),
      ]),
      raw("e5", 903, "tx3", "rating_updated", [
        addr(DARK),
        u32(1000),
        u32(984),
      ]),
    ];
    transport.pages = [{ events, latestLedger: 910, cursor: "c1" }];
    const indexer = makeIndexer(db, transport);
    await indexer.pollOnce();
    expect(await matchRow(db, 9)).toMatchObject({
      status: "Finished",
      winner: LIGHT,
      finish_reason: "resign",
    });
    expect(await playerRow(db, LIGHT)).toEqual({
      rating: 1016,
      wins: 1,
      losses: 0,
      draws: 0,
      matches_played: 1,
    });
    expect(await playerRow(db, DARK)).toEqual({
      rating: 984,
      wins: 0,
      losses: 1,
      draws: 0,
      matches_played: 1,
    });
  });

  it("marks a cancelled challenge and keeps variant from snapshot", async () => {
    db = await testDb();
    const transport = new FakeTransport();
    transport.snapshots.set("3", snapshot({ variant: "Turkish" }));
    transport.pages = [
      {
        events: [
          raw("e1", 901, "tx1", "match_created", [
            u64(3n),
            addr(LIGHT),
            xdr.ScVal.scvVoid(),
            nativeToScVal(10_000_000n, { type: "i128" }),
            u64(300n),
          ]),
          raw("e2", 902, "tx2", "match_cancelled", [u64(3n)]),
        ],
        latestLedger: 910,
        cursor: "c1",
      },
    ];
    await makeIndexer(db, transport).pollOnce();
    expect(await matchRow(db, 3)).toMatchObject({
      status: "Cancelled",
      variant: "Turkish",
    });
  });

  it("stores event fields when the snapshot read fails, then recovers", async () => {
    db = await testDb();
    const transport = new FakeTransport();
    transport.snapshotError = new Error("RPC down");
    transport.pages = [
      {
        events: [
          raw("e1", 901, "tx1", "match_created", [
            u64(4n),
            addr(LIGHT),
            xdr.ScVal.scvVoid(),
            nativeToScVal(10_000_000n, { type: "i128" }),
            u64(300n),
          ]),
        ],
        latestLedger: 910,
        cursor: "c1",
      },
    ];
    await makeIndexer(db, transport).pollOnce();
    expect(await matchRow(db, 4)).toMatchObject({
      status: "Open",
      variant: null,
    });

    transport.snapshotError = null;
    transport.snapshots.set(
      "4",
      snapshot({ variant: "Brazilian", status: "Active", playerDark: DARK }),
    );
    transport.pages = [
      {
        events: [raw("e2", 902, "tx2", "match_accepted", [u64(4n), addr(DARK)])],
        latestLedger: 920,
        cursor: "c2",
      },
    ];
    await makeIndexer(db, transport).pollOnce();
    expect(await matchRow(db, 4)).toMatchObject({
      status: "Active",
      variant: "Brazilian",
      opponent: DARK,
    });
  });

  it("recovers an unknown match from the snapshot on move_made", async () => {
    db = await testDb();
    const transport = new FakeTransport();
    transport.snapshots.set(
      "11",
      snapshot({ status: "Active", playerDark: DARK, moveCount: 1 }),
    );
    transport.pages = [
      {
        events: [
          raw("e1", 950, "tx1", "move_made", [
            u64(11n),
            addr(DARK),
            xdr.ScVal.scvVec([u32(17), u32(24)]),
          ]),
        ],
        latestLedger: 960,
        cursor: "c1",
      },
    ];
    await makeIndexer(db, transport).pollOnce();
    expect(await matchRow(db, 11)).toMatchObject({
      creator: LIGHT,
      opponent: DARK,
      variant: "English",
      move_count: 1,
    });
  });
});
