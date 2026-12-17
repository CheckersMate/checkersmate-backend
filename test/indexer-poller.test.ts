import { Address, Keypair, nativeToScVal, xdr } from "@stellar/stellar-sdk";
import { afterEach, describe, expect, it } from "vitest";
import type { Db } from "../src/db/pool.js";
import type { ContractEvent, RawContractEvent } from "../src/indexer/decode.js";
import { Indexer } from "../src/indexer/poller.js";
import {
  RpcRateLimitError,
  RpcRetentionError,
  type EventsPage,
  type EventsRequest,
  type IndexerTransport,
  type MatchSnapshot,
} from "../src/indexer/rpc.js";
import { testDb } from "./helpers.js";

const CREATOR = Keypair.random().publicKey();

function rawEvent(
  id: string,
  ledger: number,
  name: string,
  values: xdr.ScVal[],
): RawContractEvent {
  return {
    id,
    ledger,
    txHash: `tx-${id}`,
    topic: [xdr.ScVal.scvSymbol(name)],
    value: xdr.ScVal.scvVec(values),
  };
}

function matchCreated(id: string, ledger: number, matchId: bigint) {
  return rawEvent(id, ledger, "match_created", [
    nativeToScVal(matchId, { type: "u64" }),
    new Address(CREATOR).toScVal(),
    xdr.ScVal.scvVoid(),
    nativeToScVal(20_000_000n, { type: "i128" }),
    nativeToScVal(300n, { type: "u64" }),
  ]);
}

class FakeTransport implements IndexerTransport {
  pages: Array<EventsPage | Error> = [];
  requests: EventsRequest[] = [];
  latestLedger = 1000;

  async getEvents(request: EventsRequest): Promise<EventsPage> {
    this.requests.push(request);
    const next = this.pages.shift();
    if (!next) {
      return { events: [], latestLedger: this.latestLedger, cursor: "c-end" };
    }
    if (next instanceof Error) throw next;
    return next;
  }

  async getMatch(): Promise<MatchSnapshot> {
    throw new Error("not used in poller tests");
  }

  async getLatestLedger(): Promise<number> {
    return this.latestLedger;
  }
}

let db: Db | null = null;
afterEach(async () => {
  await db?.close();
  db = null;
});

function recordingIndexer(
  database: Db,
  transport: FakeTransport,
  handled: ContractEvent[],
  extra: Partial<ConstructorParameters<typeof Indexer>[0]> = {},
): Indexer {
  return new Indexer({
    db: database,
    transport,
    startLedger: 900,
    handler: async (_tx, event) => {
      handled.push(event);
    },
    sleep: async () => undefined,
    ...extra,
  });
}

describe("indexer poller", () => {
  it("delivers events in ledger order and persists the cursor", async () => {
    db = await testDb();
    const transport = new FakeTransport();
    transport.pages = [
      {
        events: [matchCreated("e2", 905, 2n), matchCreated("e1", 903, 1n)],
        latestLedger: 910,
        cursor: "cursor-1",
      },
    ];
    const handled: ContractEvent[] = [];
    const indexer = recordingIndexer(db, transport, handled);
    expect(await indexer.pollOnce()).toBe(2);
    expect(handled.map((e) => e.ledger)).toEqual([903, 905]);
    expect(handled[0]).toMatchObject({
      type: "match_created",
      matchId: 1n,
      creator: CREATOR,
      opponent: null,
      stake: 20_000_000n,
    });
    // The short page scanned through ledger 910, so we are
    // caught up to 910 even though the last event was at 905.
    expect(await indexer.health()).toEqual({
      latestLedger: 910,
      lag: 0,
      gap: null,
    });
  });

  it("advances to chain head across empty pages", async () => {
    db = await testDb();
    const transport = new FakeTransport();
    transport.pages = [
      {
        events: [matchCreated("e1", 903, 1n)],
        latestLedger: 910,
        cursor: "cursor-1",
      },
    ];
    const indexer = recordingIndexer(db, transport, []);
    await indexer.pollOnce();
    expect((await indexer.health()).latestLedger).toBe(910);

    // Quiet contract: re-check window page, then an empty page
    // at a newer head. latestLedger must follow the head, not
    // freeze at the last event, and lag must stay at zero.
    transport.pages = [
      { events: [], latestLedger: 1500, cursor: "cursor-2" },
      { events: [], latestLedger: 1500, cursor: "cursor-2" },
    ];
    expect(await indexer.pollOnce()).toBe(0);
    expect(await indexer.health()).toEqual({
      latestLedger: 1500,
      lag: 0,
      gap: null,
    });
  });

  it("catches up to chain head over multiple full pages", async () => {
    db = await testDb();
    const transport = new FakeTransport();
    transport.pages = [
      {
        events: [matchCreated("e1", 903, 1n), matchCreated("e2", 904, 2n)],
        latestLedger: 920,
        cursor: "cursor-1",
      },
      {
        events: [matchCreated("e3", 910, 3n), matchCreated("e4", 911, 4n)],
        latestLedger: 920,
        cursor: "cursor-2",
      },
      { events: [], latestLedger: 920, cursor: "cursor-3" },
    ];
    const handled: ContractEvent[] = [];
    const indexer = recordingIndexer(db, transport, handled, {
      pageLimit: 2,
    });
    expect(await indexer.pollOnce()).toBe(4);
    expect(handled.map((e) => e.ledger)).toEqual([903, 904, 910, 911]);
    expect(await indexer.health()).toEqual({
      latestLedger: 920,
      lag: 0,
      gap: null,
    });
  });

  it("resumes from the persisted cursor after a restart", async () => {
    db = await testDb();
    const transport = new FakeTransport();
    transport.pages = [
      {
        events: [matchCreated("e1", 903, 1n)],
        latestLedger: 910,
        cursor: "cursor-1",
      },
    ];
    const first = recordingIndexer(db, transport, []);
    await first.pollOnce();

    // New process, same database: first request after the reorg
    // re-check must carry the persisted cursor, not start over.
    transport.requests = [];
    transport.pages = [
      { events: [], latestLedger: 920, cursor: "cursor-2" },
      { events: [], latestLedger: 920, cursor: "cursor-2" },
    ];
    const second = recordingIndexer(db, transport, []);
    await second.pollOnce();
    const cursors = transport.requests.map((r) => r.cursor);
    expect(cursors).toContain("cursor-1");
  });

  it("reprocessing the same page applies nothing twice", async () => {
    db = await testDb();
    const transport = new FakeTransport();
    const page: EventsPage = {
      events: [matchCreated("e1", 903, 1n)],
      latestLedger: 910,
      cursor: "cursor-1",
    };
    transport.pages = [page, page, page];
    const handled: ContractEvent[] = [];
    const indexer = recordingIndexer(db, transport, handled);
    expect(await indexer.pollOnce()).toBe(1);
    // Second poll re-checks the window and re-fetches the page;
    // the event is already processed either way.
    expect(await indexer.pollOnce()).toBe(0);
    expect(handled).toHaveLength(1);
  });

  it("skips a malformed event and keeps polling", async () => {
    db = await testDb();
    const transport = new FakeTransport();
    const malformed: RawContractEvent = {
      id: "bad-1",
      ledger: 904,
      txHash: "tx-bad",
      topic: [xdr.ScVal.scvSymbol("match_created")],
      value: xdr.ScVal.scvSymbol("not-a-tuple"),
    };
    transport.pages = [
      {
        events: [malformed, matchCreated("e1", 905, 1n)],
        latestLedger: 910,
        cursor: "cursor-1",
      },
    ];
    const warnings: string[] = [];
    const handled: ContractEvent[] = [];
    const indexer = recordingIndexer(db, transport, handled, {
      logger: {
        info: () => undefined,
        warn: (m) => warnings.push(m),
        error: () => undefined,
      },
    });
    expect(await indexer.pollOnce()).toBe(1);
    expect(handled).toHaveLength(1);
    expect(warnings.join(" ")).toContain("malformed event bad-1");
  });

  it("backs off exponentially on 429 and recovers", async () => {
    db = await testDb();
    const transport = new FakeTransport();
    transport.pages = [
      new RpcRateLimitError("429 too many requests"),
      new RpcRateLimitError("429 too many requests"),
      {
        events: [matchCreated("e1", 903, 1n)],
        latestLedger: 910,
        cursor: "cursor-1",
      },
    ];
    const sleeps: number[] = [];
    const handled: ContractEvent[] = [];
    const holder: { indexer: Indexer | null } = { indexer: null };
    const indexer = recordingIndexer(db, transport, handled, {
      pollIntervalMs: 100,
      sleep: async (ms) => {
        sleeps.push(ms);
        if (handled.length > 0) holder.indexer?.stop();
      },
    });
    holder.indexer = indexer;
    await indexer.start();
    expect(handled).toHaveLength(1);
    // Two rate-limit backoffs (100, then doubled 200) before the
    // successful poll; the trailing sleep is the poll interval.
    expect(sleeps.slice(0, 2)).toEqual([100, 200]);
  });

  it("records a coverage gap when retention is exceeded", async () => {
    db = await testDb();
    const transport = new FakeTransport();
    transport.latestLedger = 5000;
    transport.pages = [
      new RpcRetentionError("startLedger 900 is before oldest ledger 4000"),
    ];
    const errors: string[] = [];
    const indexer = recordingIndexer(db, transport, [], {
      logger: {
        info: () => undefined,
        warn: () => undefined,
        error: (m) => errors.push(m),
      },
    });
    expect(await indexer.pollOnce()).toBe(0);
    const health = await indexer.health();
    expect(health.latestLedger).toBe(5000);
    expect(health.gap).toContain("Coverage gap");
    expect(errors.join(" ")).toContain("Coverage gap");
  });
});
