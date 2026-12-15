// Soroban RPC transport for the indexer: getEvents polling and
// read-only get_match snapshots (the variant, board, and
// deadline are not in the events, so handlers read them fresh).
// The backend never signs and never submits; reads go through
// simulateTransaction with a well-formed dummy source, exactly
// like the frontend SDK.

import {
  Account,
  Contract,
  TransactionBuilder,
  nativeToScVal,
  rpc,
  scValToNative,
} from "@stellar/stellar-sdk";
import type { Config } from "../config.js";
import {
  isMatchStatus,
  isVariant,
  type MatchStatus,
  type Variant,
} from "../lib/variants.js";
import type { RawContractEvent } from "./decode.js";

export interface EventsPage {
  events: RawContractEvent[];
  latestLedger: number;
  cursor: string;
}

export interface EventsRequest {
  startLedger?: number;
  cursor?: string;
  limit?: number;
}

/** The slice of contract match state the index stores. */
export interface MatchSnapshot {
  variant: Variant;
  status: MatchStatus;
  playerLight: string;
  playerDark: string | null;
  board: Uint8Array;
  turn: string;
  stake: bigint;
  secondsPerMove: bigint;
  winner: string | null;
  moveDeadline: bigint;
  moveCount: number;
  drawOfferedBy: string | null;
  drawOfferedAtMove: number;
}

export interface IndexerTransport {
  getEvents(request: EventsRequest): Promise<EventsPage>;
  getMatch(matchId: bigint): Promise<MatchSnapshot>;
  getLatestLedger(): Promise<number>;
}

/** The RPC rate-limited us; the poller backs off exponentially. */
export class RpcRateLimitError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RpcRateLimitError";
  }
}

/**
 * The requested start ledger is older than the RPC's retention:
 * coverage from there is gone and the gap must be reported, not
 * hidden.
 */
export class RpcRetentionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RpcRetentionError";
  }
}

function classify(cause: unknown): unknown {
  const message = cause instanceof Error ? cause.message : String(cause);
  if (/\b429\b|rate.?limit|too many requests/i.test(message)) {
    return new RpcRateLimitError(message);
  }
  if (
    /startLedger|oldest|retention|ledger range|not found.*ledger/i.test(
      message,
    ) &&
    /before|older|range|retention|oldest/i.test(message)
  ) {
    return new RpcRetentionError(message);
  }
  return cause;
}

// Simulation source for read-only calls. Reads are never signed
// or submitted, so the source only needs to be well-formed.
const READ_SOURCE =
  "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF";

function enumName(value: unknown): string {
  // Soroban unit variants decode as [name]; tolerate a bare string.
  if (Array.isArray(value) && typeof value[0] === "string") return value[0];
  if (typeof value === "string") return value;
  throw new Error("Malformed enum returned by the contract.");
}

function optAddress(value: unknown): string | null {
  return value === null || value === undefined ? null : String(value);
}

export function decodeMatchSnapshot(value: unknown): MatchSnapshot {
  if (typeof value !== "object" || value === null) {
    throw new Error("Malformed match returned by the contract.");
  }
  const m = value as Record<string, unknown>;
  const status = enumName(m["status"]);
  const variant = enumName(m["variant"]);
  if (!isMatchStatus(status) || !isVariant(variant)) {
    throw new Error("Malformed match returned by the contract.");
  }
  const board = m["board"];
  return {
    variant,
    status,
    playerLight: String(m["player_light"]),
    playerDark: optAddress(m["player_dark"]),
    board:
      board instanceof Uint8Array
        ? new Uint8Array(board)
        : new Uint8Array(board as ArrayLike<number>),
    turn: String(m["turn"]),
    stake: BigInt(m["stake"] as bigint),
    secondsPerMove: BigInt(m["seconds_per_move"] as bigint),
    winner: optAddress(m["winner"]),
    moveDeadline: BigInt(m["move_deadline"] as bigint),
    moveCount: Number(m["move_count"]),
    drawOfferedBy: optAddress(m["draw_offered_by"]),
    drawOfferedAtMove: Number(m["draw_offered_at_move"]),
  };
}

export function createRpcTransport(
  config: Config,
  contractId: string,
): IndexerTransport {
  const server = new rpc.Server(config.rpcUrl);
  const contract = new Contract(contractId);
  return {
    async getEvents(request) {
      try {
        const filters = [
          { type: "contract" as const, contractIds: [contractId] },
        ];
        const page =
          request.cursor !== undefined
            ? await server.getEvents({
                filters,
                cursor: request.cursor,
                ...(request.limit !== undefined
                  ? { limit: request.limit }
                  : {}),
              })
            : await server.getEvents({
                filters,
                startLedger: request.startLedger ?? 1,
                ...(request.limit !== undefined
                  ? { limit: request.limit }
                  : {}),
              });
        return {
          events: page.events.map((event) => ({
            id: event.id,
            ledger: event.ledger,
            txHash: event.txHash,
            topic: event.topic,
            value: event.value,
          })),
          latestLedger: page.latestLedger,
          cursor: page.cursor,
        };
      } catch (cause) {
        throw classify(cause);
      }
    },
    async getMatch(matchId) {
      const tx = new TransactionBuilder(new Account(READ_SOURCE, "0"), {
        fee: "100000",
        networkPassphrase: config.networkPassphrase,
      })
        .addOperation(
          contract.call(
            "get_match",
            nativeToScVal(matchId, { type: "u64" }),
          ),
        )
        .setTimeout(180)
        .build();
      let sim;
      try {
        sim = await server.simulateTransaction(tx);
      } catch (cause) {
        throw classify(cause);
      }
      if (rpc.Api.isSimulationError(sim)) {
        throw new Error(`get_match simulation failed: ${sim.error}`);
      }
      if (!sim.result) {
        throw new Error("get_match returned no value.");
      }
      return decodeMatchSnapshot(scValToNative(sim.result.retval));
    },
    async getLatestLedger() {
      try {
        const latest = await server.getLatestLedger();
        return latest.sequence;
      } catch (cause) {
        throw classify(cause);
      }
    },
  };
}
