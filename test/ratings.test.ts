// Same cases as the frontend SDK's ratings tests: the numbers
// must never drift between the two repos.

import { describe, expect, it } from "vitest";
import {
  bracketFor,
  expectedBp,
  matchStakeCap,
  ratingGap,
  ratingPreview,
  stakeCap,
  updatedRating,
} from "../src/lib/ratings.js";

describe("expectedBp", () => {
  it("covers every band and boundary", () => {
    expect(expectedBp(0)).toBe(5000);
    expect(expectedBp(99)).toBe(5000);
    expect(expectedBp(100)).toBe(6400);
    expect(expectedBp(199)).toBe(6400);
    expect(expectedBp(200)).toBe(7600);
    expect(expectedBp(299)).toBe(7600);
    expect(expectedBp(300)).toBe(8500);
    expect(expectedBp(399)).toBe(8500);
    expect(expectedBp(400)).toBe(9100);
    expect(expectedBp(2000)).toBe(9100);
  });
});

describe("updatedRating", () => {
  it("moves equal ratings by half of K", () => {
    expect(updatedRating(1000, 1000, 10_000)).toBe(1016);
    expect(updatedRating(1000, 1000, 0)).toBe(984);
    expect(updatedRating(1000, 1000, 5_000)).toBe(1000);
  });

  it("rewards an upset more than an expected win", () => {
    // Gap 400: underdog win gains 32 * 9100 / 10000 = 29 (truncated).
    expect(updatedRating(1000, 1400, 10_000)).toBe(1029);
    expect(updatedRating(1400, 1000, 10_000)).toBe(1402);
    expect(updatedRating(1400, 1000, 0)).toBe(1371);
  });

  it("floors at 100", () => {
    expect(updatedRating(110, 110, 0)).toBe(100);
    expect(updatedRating(100, 500, 0)).toBe(100);
  });

  it("previews win, draw, and loss", () => {
    expect(ratingPreview(1000, 1000)).toEqual({
      win: 16,
      draw: 0,
      loss: -16,
    });
  });
});

describe("brackets and stake caps", () => {
  it("covers every bracket boundary", () => {
    expect(bracketFor(100).capPercent).toBe(25);
    expect(bracketFor(1199).capPercent).toBe(25);
    expect(bracketFor(1200).capPercent).toBe(50);
    expect(bracketFor(1399).capPercent).toBe(50);
    expect(bracketFor(1400).capPercent).toBe(75);
    expect(bracketFor(1599).capPercent).toBe(75);
    expect(bracketFor(1600).capPercent).toBe(100);
    expect(bracketFor(2400).capPercent).toBe(100);
  });

  it("caps by the lower-rated player's bracket", () => {
    const max = 100_000_000n; // 10 USDC
    expect(stakeCap(max, 1000)).toBe(25_000_000n);
    expect(stakeCap(max, 1300)).toBe(50_000_000n);
    expect(matchStakeCap(max, 1700, 1100)).toBe(25_000_000n);
    expect(ratingGap(1700, 1100)).toBe(600);
  });
});
