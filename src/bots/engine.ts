// Bot move generation: negamax with alpha-beta pruning over
// the pure rules module. Evaluation is piece value (man 1,
// king 3, scaled to centipawns) plus a small advancement bonus
// so men push toward crowning. Every band only ever returns a
// move from legalMoves, so mandatory capture and majority
// rules hold at every difficulty.

import {
  DARK_KING,
  DARK_MAN,
  LIGHT_KING,
  LIGHT_MAN,
  boardSize,
  type Side,
  type Variant,
} from "../lib/variants.js";
import { bandProfile, type BotBand } from "./bands.js";
import { applyMove, legalMoves, otherSide } from "./rules.js";

const MAN_VALUE = 100;
const KING_VALUE = 300;
const MATE_SCORE = 1_000_000;

/** Static evaluation from `side`'s perspective, in centipawns. */
export function evaluate(board: Uint8Array, variant: Variant, side: Side): number {
  const n = boardSize(variant);
  let score = 0;
  for (let square = 0; square < board.length; square++) {
    const piece = board[square];
    const row = Math.floor(square / n);
    let value = 0;
    if (piece === LIGHT_MAN) value = MAN_VALUE + (n - 1 - row) * 2;
    else if (piece === LIGHT_KING) value = KING_VALUE;
    else if (piece === DARK_MAN) value = -(MAN_VALUE + row * 2);
    else if (piece === DARK_KING) value = -KING_VALUE;
    score += value;
  }
  return side === "light" ? score : -score;
}

interface SearchState {
  nodes: number;
  budget: number;
}

function negamax(
  board: Uint8Array,
  variant: Variant,
  side: Side,
  depth: number,
  alpha: number,
  beta: number,
  ply: number,
  state: SearchState,
): number {
  state.nodes++;
  const moves = legalMoves(board, variant, side);
  if (moves.length === 0) {
    // No pieces or no legal move: side to move loses. Prefer
    // faster wins and slower losses.
    return -MATE_SCORE + ply;
  }
  if (depth === 0 || state.nodes >= state.budget) {
    return evaluate(board, variant, side);
  }
  // Captures first: they are usually the forcing moves and
  // make alpha-beta prune far more.
  const ordered = moves
    .map((move) => ({ move, applied: applyMove(board, variant, side, move) }))
    .sort((a, b) => b.applied.captured - a.applied.captured);
  let best = Number.NEGATIVE_INFINITY;
  for (const { applied } of ordered) {
    const score = -negamax(
      applied.board,
      variant,
      otherSide(side),
      depth - 1,
      -beta,
      -alpha,
      ply + 1,
      state,
    );
    if (score > best) best = score;
    if (best > alpha) alpha = best;
    if (alpha >= beta) break;
  }
  return best;
}

/**
 * Choose a move for `side` at the given band. Returns null
 * when the side has no legal move (the game is lost). `rng`
 * is injectable so tests are deterministic.
 */
export function chooseBotMove(
  board: Uint8Array,
  variant: Variant,
  side: Side,
  band: BotBand,
  rng: () => number = Math.random,
): number[] | null {
  const moves = legalMoves(board, variant, side);
  if (moves.length === 0) return null;
  const profile = bandProfile(band);
  if (profile.searchDepthPlies === 0) {
    // Beginner: a random legal move. Captures are already
    // mandatory in legalMoves, so the blunder is in the choice,
    // never in breaking a rule.
    return moves[Math.floor(rng() * moves.length)] ?? moves[0] ?? null;
  }
  const state: SearchState = { nodes: 0, budget: profile.nodeBudget };
  const scored = moves.map((move) => {
    const applied = applyMove(board, variant, side, move);
    const score = -negamax(
      applied.board,
      variant,
      otherSide(side),
      profile.searchDepthPlies - 1,
      Number.NEGATIVE_INFINITY,
      Number.POSITIVE_INFINITY,
      1,
      state,
    );
    return { move, score };
  });
  const best = Math.max(...scored.map((entry) => entry.score));
  const candidates = scored.filter(
    (entry) => entry.score >= best - profile.randomnessWindow,
  );
  const pick = candidates[Math.floor(rng() * candidates.length)];
  return pick?.move ?? moves[0] ?? null;
}
