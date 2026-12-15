// Bot difficulty bands. The numbers are ELO labels, not
// ratings: a band sets how the engine picks its move, nothing
// else. Captures are mandatory in every variant and the bot
// obeys the same rules as a player at every band — Beginner
// blunders by choosing badly among legal moves, never by
// breaking a rule.

export const BOT_BANDS = [1000, 1200, 1400, 1600, 1800] as const;

export type BotBand = (typeof BOT_BANDS)[number];

export function isBotBand(value: number): value is BotBand {
  return (BOT_BANDS as readonly number[]).includes(value);
}

export interface BandProfile {
  band: BotBand;
  label: string;
  /**
   * Negamax search depth in plies (one ply = one side's move).
   * Club searches one full move ahead (its move and the reply,
   * plus the follow-up), Strong two, Master three.
   */
  searchDepthPlies: number;
  /**
   * Pick uniformly among root moves scoring within this many
   * centipawns of the best. Beginner ignores scores entirely.
   */
  randomnessWindow: number;
  /** Hard cap on searched nodes, so a move always returns. */
  nodeBudget: number;
}

export const BAND_PROFILES: Record<BotBand, BandProfile> = {
  1000: {
    band: 1000,
    label: "Beginner",
    searchDepthPlies: 0,
    randomnessWindow: Number.POSITIVE_INFINITY,
    nodeBudget: 0,
  },
  1200: {
    band: 1200,
    label: "Casual",
    // Its move plus the opponent's reply: prefers captures and
    // avoids hanging a piece, with loose tie-breaking.
    searchDepthPlies: 2,
    randomnessWindow: 60,
    nodeBudget: 20_000,
  },
  1400: {
    band: 1400,
    label: "Club",
    searchDepthPlies: 3,
    randomnessWindow: 15,
    nodeBudget: 60_000,
  },
  1600: {
    band: 1600,
    label: "Strong",
    searchDepthPlies: 4,
    randomnessWindow: 0,
    nodeBudget: 150_000,
  },
  1800: {
    band: 1800,
    label: "Master",
    searchDepthPlies: 6,
    randomnessWindow: 0,
    nodeBudget: 400_000,
  },
};

export function bandProfile(band: BotBand): BandProfile {
  return BAND_PROFILES[band];
}
