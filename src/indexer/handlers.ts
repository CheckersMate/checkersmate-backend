// One handler per contract event. match_created carries no
// variant, and boards and deadlines live only in get_match, so
// those handlers read a fresh snapshot and store it. A failed
// snapshot read never loses the event: the event's own fields
// are stored and a later event refreshes the snapshot.

import type { Db } from "../db/pool.js";
import type { ContractEvent } from "./decode.js";
import type { EventHandler, IndexerLogger } from "./poller.js";
import type { IndexerTransport, MatchSnapshot } from "./rpc.js";
import {
  applyDrawAccepted,
  applyDrawOffered,
  applyMatchAccepted,
  applyMatchCancelled,
  applyMatchCreated,
  applyMatchFinished,
  applyMoveMade,
  applyRatingUpdated,
} from "./state.js";

export function createEventHandler(
  transport: IndexerTransport,
  logger?: IndexerLogger,
): EventHandler {
  async function snapshot(
    matchId: bigint,
  ): Promise<MatchSnapshot | null> {
    try {
      return await transport.getMatch(matchId);
    } catch (cause) {
      logger?.warn(
        `get_match(${matchId}) failed, storing event fields only: ${
          cause instanceof Error ? cause.message : String(cause)
        }`,
      );
      return null;
    }
  }

  return async (tx: Db, event: ContractEvent): Promise<void> => {
    switch (event.type) {
      case "match_created":
        await applyMatchCreated(tx, event, await snapshot(event.matchId));
        return;
      case "match_accepted":
        await applyMatchAccepted(tx, event, await snapshot(event.matchId));
        return;
      case "match_cancelled":
        await applyMatchCancelled(tx, event);
        return;
      case "move_made": {
        const applied = await applyMoveMade(
          tx,
          event,
          await snapshot(event.matchId),
        );
        if (!applied) {
          logger?.warn(
            `move_made for unknown match ${event.matchId} at ledger ` +
              `${event.ledger}; snapshot unavailable, move not stored`,
          );
        }
        return;
      }
      case "match_finished":
        await applyMatchFinished(tx, event, await snapshot(event.matchId));
        return;
      case "rating_updated":
        await applyRatingUpdated(tx, event);
        return;
      case "draw_offered":
        await applyDrawOffered(tx, event);
        return;
      case "draw_accepted":
        await applyDrawAccepted(tx, event);
        return;
    }
  };
}
