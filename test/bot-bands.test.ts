import { describe, expect, it } from "vitest";
import { BOT_BANDS, bandProfile, isBotBand } from "../src/bots/bands.js";
import {
  applyMove,
  firstMover,
  initialBoard,
  legalMoves,
} from "../src/bots/rules.js";
import { VARIANTS } from "../src/lib/variants.js";

describe("bot bands", () => {
  it("has the five ELO-labelled bands in order", () => {
    expect(BOT_BANDS).toEqual([1000, 1200, 1400, 1600, 1800]);
    expect(BOT_BANDS.map((band) => bandProfile(band).label)).toEqual([
      "Beginner",
      "Casual",
      "Club",
      "Strong",
      "Master",
    ]);
    expect(isBotBand(1400)).toBe(true);
    expect(isBotBand(1500)).toBe(false);
  });

  it("searches deeper as the band rises", () => {
    const depths = BOT_BANDS.map(
      (band) => bandProfile(band).searchDepthPlies,
    );
    expect(depths).toEqual([...depths].sort((a, b) => a - b));
    expect(bandProfile(1000).searchDepthPlies).toBe(0);
  });

  it("every opening move the rules generate is legal, in every variant", () => {
    for (const variant of VARIANTS) {
      const board = initialBoard(variant);
      const side = firstMover(variant);
      const moves = legalMoves(board, variant, side);
      expect(moves.length).toBeGreaterThan(0);
      for (const move of moves) {
        expect(() => applyMove(board, variant, side, move)).not.toThrow();
      }
    }
  });
});
