// getEvents poller. Resumes from the persisted cursor, never
// from the beginning; re-checks the last few ledgers each poll
// so a reorganisation is re-applied idempotently; backs off
// exponentially on 429; records coverage gaps for /health
// instead of hiding them. Every event is applied in one
// transaction with its processed_events row, so a crash
// mid-batch reprocesses the batch and changes nothing.

import type { Db } from "../db/pool.js";
import { loadCursor, saveCursor, type CursorState } from "./cursor.js";
import { decodeEvent, type ContractEvent } from "./decode.js";
import {
  RpcRateLimitError,
  RpcRetentionError,
  type IndexerTransport,
} from "./rpc.js";

export interface IndexerLogger {
  info: (message: string) => void;
  warn: (message: string) => void;
  error: (message: string) => void;
}

export type EventHandler = (
  tx: Db,
  event: ContractEvent,
) => Promise<void>;

export interface PollerOptions {
  db: Db;
  transport: IndexerTransport;
  /** Ledger indexing starts from when no cursor is persisted. */
  startLedger: number;
  handler: EventHandler;
  logger?: IndexerLogger;
  /**
   * Poll interval. Never poll the public testnet RPC faster
   * than 5 seconds; values below that are clamped unless a
   * sleep function is injected (tests).
   */
  pollIntervalMs?: number;
  sleep?: (ms: number) => Promise<void>;
  /** Ledgers re-fetched each poll as a reorganisation guard. */
  recheckLedgers?: number;
  pageLimit?: number;
}

const MAX_BACKOFF_MS = 120_000;
const MAX_PAGES_PER_POLL = 50;

export class Indexer {
  private readonly options: PollerOptions;
  private readonly logger: IndexerLogger;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly intervalMs: number;
  private state: CursorState | null = null;
  private stopped = false;
  private backoffMs: number;

  constructor(options: PollerOptions) {
    this.options = options;
    this.logger = options.logger ?? {
      info: () => undefined,
      warn: () => undefined,
      error: () => undefined,
    };
    this.sleep =
      options.sleep ??
      ((ms) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
    this.intervalMs = options.sleep
      ? (options.pollIntervalMs ?? 5000)
      : Math.max(5000, options.pollIntervalMs ?? 5000);
    this.backoffMs = this.intervalMs;
  }

  /** Load (or seed) the persisted cursor. Call before polling. */
  async init(): Promise<CursorState> {
    const existing = await loadCursor(this.options.db);
    if (existing) {
      this.state = existing;
    } else {
      this.state = {
        cursor: null,
        latestLedger: Math.max(0, this.options.startLedger - 1),
        rpcLatestLedger: 0,
        gap: null,
      };
      await saveCursor(this.options.db, this.state);
    }
    return this.state;
  }

  async health(): Promise<{
    latestLedger: number;
    lag: number;
    gap: string | null;
  }> {
    const state = this.state ?? (await loadCursor(this.options.db));
    if (!state) {
      return { latestLedger: 0, lag: 0, gap: "Indexer not started." };
    }
    return {
      latestLedger: state.latestLedger,
      lag: Math.max(0, state.rpcLatestLedger - state.latestLedger),
      gap: state.gap,
    };
  }

  stop(): void {
    this.stopped = true;
  }

  /** Poll loop; runs until stop(). Errors never kill the loop. */
  async start(): Promise<void> {
    if (!this.state) await this.init();
    while (!this.stopped) {
      try {
        await this.pollOnce();
        this.backoffMs = this.intervalMs;
      } catch (cause) {
        if (this.stopped) return;
        if (cause instanceof RpcRateLimitError) {
          this.logger.warn(
            `RPC rate limit; backing off ${this.backoffMs}ms`,
          );
          await this.sleep(this.backoffMs);
          this.backoffMs = Math.min(this.backoffMs * 2, MAX_BACKOFF_MS);
          continue;
        }
        this.logger.error(
          `indexer poll failed: ${
            cause instanceof Error ? cause.message : String(cause)
          }`,
        );
      }
      if (!this.stopped) await this.sleep(this.intervalMs);
    }
  }

  /**
   * One poll: reorg re-check window, then drain new pages.
   * Returns how many events were newly applied.
   */
  async pollOnce(): Promise<number> {
    const state = this.state ?? (await this.init());
    let applied = 0;
    try {
      applied += await this.recheckWindow(state);
      for (let page = 0; page < MAX_PAGES_PER_POLL; page++) {
        const result = await this.options.transport.getEvents(
          state.cursor !== null
            ? { cursor: state.cursor, limit: this.pageLimit() }
            : {
                startLedger: Math.max(
                  this.options.startLedger,
                  state.latestLedger + 1,
                ),
                limit: this.pageLimit(),
              },
        );
        state.rpcLatestLedger = Math.max(
          state.rpcLatestLedger,
          result.latestLedger,
        );
        applied += await this.applyPage(state, result.events);
        if (result.cursor) state.cursor = result.cursor;
        if (result.events.length < this.pageLimit()) {
          // A short page means getEvents scanned through its
          // latestLedger and returned every matching event, so
          // we are caught up to there even if no event landed
          // in the tail ledgers. Without this, latestLedger
          // freezes at the last event's ledger and lag grows
          // forever on a quiet contract.
          state.latestLedger = Math.max(
            state.latestLedger,
            result.latestLedger,
          );
          await saveCursor(this.options.db, state);
          break;
        }
        await saveCursor(this.options.db, state);
      }
    } catch (cause) {
      if (cause instanceof RpcRetentionError) {
        await this.recordGap(state, cause);
        return applied;
      }
      throw cause;
    }
    return applied;
  }

  private pageLimit(): number {
    return this.options.pageLimit ?? 200;
  }

  /**
   * Re-fetch the last few processed ledgers. Already-applied
   * events dedupe to nothing; events a reorg rewrote arrive
   * under new ids and the handlers absorb them idempotently.
   */
  private async recheckWindow(state: CursorState): Promise<number> {
    const recheck = this.options.recheckLedgers ?? 5;
    if (state.cursor === null || recheck <= 0) return 0;
    const from = Math.max(
      this.options.startLedger,
      state.latestLedger - recheck + 1,
    );
    if (from > state.latestLedger) return 0;
    const result = await this.options.transport.getEvents({
      startLedger: from,
      limit: this.pageLimit(),
    });
    state.rpcLatestLedger = Math.max(
      state.rpcLatestLedger,
      result.latestLedger,
    );
    const inWindow = result.events.filter(
      (event) => event.ledger <= state.latestLedger,
    );
    return this.applyPage(state, inWindow);
  }

  private async applyPage(
    state: CursorState,
    rawEvents: Awaited<
      ReturnType<IndexerTransport["getEvents"]>
    >["events"],
  ): Promise<number> {
    const ordered = [...rawEvents].sort(
      (a, b) => a.ledger - b.ledger || (a.id < b.id ? -1 : 1),
    );
    let applied = 0;
    for (const raw of ordered) {
      const event = decodeEvent(raw);
      if (event === null) {
        this.logger.warn(
          `skipping malformed event ${raw.id} at ledger ${raw.ledger}`,
        );
        await this.markProcessed(raw.id, raw.ledger, raw.txHash);
        continue;
      }
      const inserted = await this.options.db.transaction(async (tx) => {
        const { rows } = await tx.query<{ event_id: string }>(
          `INSERT INTO processed_events (event_id, ledger, tx_hash)
           VALUES ($1, $2, $3)
           ON CONFLICT (event_id) DO NOTHING
           RETURNING event_id`,
          [event.id, event.ledger, event.txHash],
        );
        if (rows.length === 0) return false;
        await this.options.handler(tx, event);
        return true;
      });
      if (inserted) applied++;
      state.latestLedger = Math.max(state.latestLedger, raw.ledger);
    }
    return applied;
  }

  private async markProcessed(
    id: string,
    ledger: number,
    txHash: string,
  ): Promise<void> {
    await this.options.db.query(
      `INSERT INTO processed_events (event_id, ledger, tx_hash)
       VALUES ($1, $2, $3) ON CONFLICT (event_id) DO NOTHING`,
      [id, ledger, txHash],
    );
  }

  /**
   * The RPC no longer retains ledgers we have not processed.
   * Record the gap for /health and resume from the RPC's latest
   * ledger; the missing range stays reported, never hidden.
   */
  private async recordGap(
    state: CursorState,
    cause: RpcRetentionError,
  ): Promise<void> {
    const rpcLatest = await this.options.transport
      .getLatestLedger()
      .catch(() => state.rpcLatestLedger);
    const gap =
      `Coverage gap: events after ledger ${state.latestLedger} ` +
      `fell out of RPC retention before indexing (${cause.message}). ` +
      `Listings may be incomplete.`;
    this.logger.error(gap);
    state.gap = gap;
    state.cursor = null;
    state.latestLedger = Math.max(state.latestLedger, rpcLatest);
    state.rpcLatestLedger = Math.max(state.rpcLatestLedger, rpcLatest);
    await saveCursor(this.options.db, state);
  }
}
