// Integer-only ELO and rating-bracket stake caps, mirroring
// contracts/checkers-game/src/ratings.rs number for number —
// deliberate duplication of the frontend SDK's ratings.ts, same
// numbers, same tests. The contract computes the real change
// at settlement; these functions explain it.

export const DEFAULT_RATING = 1000;
export const RATING_FLOOR = 100;
export const K_FACTOR = 32;
export const MAX_RATING_GAP = 400;

/**
 * Expected score in basis points (10000 = 1.0) for the
 * higher-rated player, by absolute rating gap.
 */
export function expectedBp(gap: number): number {
  const g = Math.abs(gap);
  if (g <= 99) return 5000;
  if (g <= 199) return 6400;
  if (g <= 299) return 7600;
  if (g <= 399) return 8500;
  return 9100;
}

/**
 * New rating after a result worth `actualBp` (10000 win, 5000
 * draw, 0 loss) against `opponent`. Integer division truncates
 * toward zero; the result is floored at 100.
 */
export function updatedRating(
  rating: number,
  opponent: number,
  actualBp: number,
  kFactor: number = K_FACTOR,
): number {
  const gap = Math.abs(rating - opponent);
  const expected =
    rating >= opponent ? expectedBp(gap) : 10_000 - expectedBp(gap);
  const delta = Math.trunc((kFactor * (actualBp - expected)) / 10_000);
  return Math.max(RATING_FLOOR, rating + delta);
}

export interface RatingPreview {
  win: number;
  draw: number;
  loss: number;
}

/** Rating change preview shown before a match is accepted. */
export function ratingPreview(
  rating: number,
  opponent: number,
): RatingPreview {
  return {
    win: updatedRating(rating, opponent, 10_000) - rating,
    draw: updatedRating(rating, opponent, 5_000) - rating,
    loss: updatedRating(rating, opponent, 0) - rating,
  };
}

export interface Bracket {
  /** Inclusive lower bound of the band. */
  min: number;
  /** Inclusive upper bound, or null for the open-ended top band. */
  max: number | null;
  /** Stake cap as a percentage of the global max stake. */
  capPercent: number;
  label: string;
}

/**
 * Rating bracket for a rating: 200-point bands from 1000. Ratings
 * below 1000 use the lowest bracket, as the contract does.
 */
export function bracketFor(rating: number): Bracket {
  if (rating <= 1199)
    return { min: 1000, max: 1199, capPercent: 25, label: "1000–1199" };
  if (rating <= 1399)
    return { min: 1200, max: 1399, capPercent: 50, label: "1200–1399" };
  if (rating <= 1599)
    return { min: 1400, max: 1599, capPercent: 75, label: "1400–1599" };
  return { min: 1600, max: null, capPercent: 100, label: "1600+" };
}

/** Maximum stake for a rating, as a fraction of the global max. */
export function stakeCap(maxStake: bigint, rating: number): bigint {
  return (maxStake * BigInt(bracketFor(rating).capPercent)) / 100n;
}

/**
 * The cap that applies to a match between two players is set by
 * the lower-rated player's bracket.
 */
export function matchStakeCap(
  maxStake: bigint,
  ratingA: number,
  ratingB: number,
): bigint {
  return stakeCap(maxStake, Math.min(ratingA, ratingB));
}

export function ratingGap(ratingA: number, ratingB: number): number {
  return Math.abs(ratingA - ratingB);
}
