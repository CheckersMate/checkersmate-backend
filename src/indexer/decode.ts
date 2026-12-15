// Contract event decoding, mirroring the frontend SDK's
// events.ts. The contract publishes one topic (the event name
// symbol) and a tuple value. A malformed event — including an
// undefined from scValToNative in stellar-sdk v17 — decodes to
// null; the poller logs and skips it, never stores it.

import { scValToNative, type xdr } from "@stellar/stellar-sdk";

export type FinishReason = "win" | "draw" | "resign" | "timeout";

const FINISH_REASONS: readonly string[] = [
  "win",
  "draw",
  "resign",
  "timeout",
];

export interface RawContractEvent {
  id: string;
  ledger: number;
  txHash: string;
  topic: xdr.ScVal[];
  value: xdr.ScVal;
}

interface EventBase {
  /** Raw RPC event id: the stable per-event identity. */
  id: string;
  ledger: number;
  txHash: string;
}

export interface MatchCreatedEvent extends EventBase {
  type: "match_created";
  matchId: bigint;
  creator: string;
  opponent: string | null;
  stake: bigint;
  secondsPerMove: bigint;
}

export interface MatchAcceptedEvent extends EventBase {
  type: "match_accepted";
  matchId: bigint;
  opponent: string;
}

export interface MatchCancelledEvent extends EventBase {
  type: "match_cancelled";
  matchId: bigint;
}

export interface MoveMadeEvent extends EventBase {
  type: "move_made";
  matchId: bigint;
  player: string;
  path: number[];
}

export interface MatchFinishedEvent extends EventBase {
  type: "match_finished";
  matchId: bigint;
  winner: string | null;
  reason: FinishReason;
}

export interface RatingUpdatedEvent extends EventBase {
  type: "rating_updated";
  player: string;
  oldRating: number;
  newRating: number;
}

export interface DrawOfferedEvent extends EventBase {
  type: "draw_offered";
  matchId: bigint;
  player: string;
}

export interface DrawAcceptedEvent extends EventBase {
  type: "draw_accepted";
  matchId: bigint;
}

export type ContractEvent =
  | MatchCreatedEvent
  | MatchAcceptedEvent
  | MatchCancelledEvent
  | MoveMadeEvent
  | MatchFinishedEvent
  | RatingUpdatedEvent
  | DrawOfferedEvent
  | DrawAcceptedEvent;

function optAddress(value: unknown): string | null {
  return value === null || value === undefined ? null : String(value);
}

/**
 * Decode one raw RPC event. Returns null for anything malformed
 * or not a CheckersGame event.
 */
export function decodeEvent(raw: RawContractEvent): ContractEvent | null {
  try {
    const topic0 = raw.topic[0];
    if (!topic0) return null;
    const name = scValToNative(topic0) as unknown;
    if (typeof name !== "string") return null;
    const value = scValToNative(raw.value) as unknown;
    if (!Array.isArray(value)) return null;
    const base = { id: raw.id, ledger: raw.ledger, txHash: raw.txHash };
    switch (name) {
      case "match_created": {
        const [matchId, creator, opponent, stake, secondsPerMove] = value;
        if (typeof creator !== "string") return null;
        return {
          ...base,
          type: "match_created",
          matchId: BigInt(matchId as bigint),
          creator,
          opponent: optAddress(opponent),
          stake: BigInt(stake as bigint),
          secondsPerMove: BigInt(secondsPerMove as bigint),
        };
      }
      case "match_accepted": {
        const [matchId, opponent] = value;
        if (typeof opponent !== "string") return null;
        return {
          ...base,
          type: "match_accepted",
          matchId: BigInt(matchId as bigint),
          opponent,
        };
      }
      case "match_cancelled":
        return {
          ...base,
          type: "match_cancelled",
          matchId: BigInt(value[0] as bigint),
        };
      case "move_made": {
        const [matchId, player, path] = value;
        if (typeof player !== "string" || !Array.isArray(path)) return null;
        return {
          ...base,
          type: "move_made",
          matchId: BigInt(matchId as bigint),
          player,
          path: path.map((square) => Number(square)),
        };
      }
      case "match_finished": {
        const [matchId, winner, reason] = value;
        if (typeof reason !== "string" || !FINISH_REASONS.includes(reason)) {
          return null;
        }
        return {
          ...base,
          type: "match_finished",
          matchId: BigInt(matchId as bigint),
          winner: optAddress(winner),
          reason: reason as FinishReason,
        };
      }
      case "rating_updated": {
        const [player, oldRating, newRating] = value;
        if (typeof player !== "string") return null;
        return {
          ...base,
          type: "rating_updated",
          player,
          oldRating: Number(oldRating),
          newRating: Number(newRating),
        };
      }
      case "draw_offered": {
        const [matchId, player] = value;
        if (typeof player !== "string") return null;
        return {
          ...base,
          type: "draw_offered",
          matchId: BigInt(matchId as bigint),
          player,
        };
      }
      case "draw_accepted":
        return {
          ...base,
          type: "draw_accepted",
          matchId: BigInt(value[0] as bigint),
        };
      default:
        return null;
    }
  } catch {
    return null;
  }
}
