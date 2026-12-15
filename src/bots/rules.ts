// Pure checkers rules for the bot engine: deliberate
// duplication of the frontend SDK's rules.ts, itself a faithful
// port of contracts/checkers-game/src/rules.rs. The contract is
// the final authority; a bot move the contract would reject is
// a bug here. Captured pieces stay on the board (marked,
// blocking, impossible to jump twice) until the chain ends,
// except in Turkish where they are removed at once — the WCDF
// position for English too (Rules 1.19-1.20).
//
// Board: 64 squares for 8x8 variants, 100 for International,
// index = row * n + col. Values: 0 empty, 1 light man, 2 light
// king, 3 dark man, 4 dark king. Light sits on the near rows
// (bottom) and moves toward row 0; dark moves toward the last row.

import {
  DARK_KING,
  DARK_MAN,
  EMPTY,
  LIGHT_KING,
  LIGHT_MAN,
  type Side,
  type Variant,
} from "../lib/variants.js";

export type { Side };

export function otherSide(side: Side): Side {
  return side === "light" ? "dark" : "light";
}

export function sideOwns(side: Side, piece: number): boolean {
  return side === "light"
    ? piece === LIGHT_MAN || piece === LIGHT_KING
    : piece === DARK_MAN || piece === DARK_KING;
}

export function sideOfPiece(piece: number): Side | null {
  if (piece === LIGHT_MAN || piece === LIGHT_KING) return "light";
  if (piece === DARK_MAN || piece === DARK_KING) return "dark";
  return null;
}

export function isKingPiece(piece: number): boolean {
  return piece === LIGHT_KING || piece === DARK_KING;
}

function manOf(side: Side): number {
  return side === "light" ? LIGHT_MAN : DARK_MAN;
}

function kingOf(side: Side): number {
  return side === "light" ? LIGHT_KING : DARK_KING;
}

/** Row direction men move and (in forward-only variants) capture. */
function forwardOf(side: Side): number {
  return side === "light" ? -1 : 1;
}

function backRankOf(side: Side, n: number): number {
  return side === "light" ? 0 : n - 1;
}

type Majority = "any" | "most" | "most-then-kings" | "italian";
type Crowning = "ends-move" | "continue-as-man" | "crown-and-continue";

interface VariantRules {
  n: number;
  turkish: boolean;
  manCapturesAllDirections: boolean;
  flyingKings: boolean;
  majority: Majority;
  crowning: Crowning;
  removeCapturedAtOnce: boolean;
}

function rulesFor(variant: Variant): VariantRules {
  switch (variant) {
    case "English":
      return {
        n: 8,
        turkish: false,
        manCapturesAllDirections: false,
        flyingKings: false,
        majority: "any",
        crowning: "ends-move",
        removeCapturedAtOnce: false,
      };
    case "International":
      return {
        n: 10,
        turkish: false,
        manCapturesAllDirections: true,
        flyingKings: true,
        majority: "most",
        crowning: "continue-as-man",
        removeCapturedAtOnce: false,
      };
    case "Brazilian":
      return {
        n: 8,
        turkish: false,
        manCapturesAllDirections: true,
        flyingKings: true,
        majority: "most",
        crowning: "continue-as-man",
        removeCapturedAtOnce: false,
      };
    case "Russian":
      return {
        n: 8,
        turkish: false,
        manCapturesAllDirections: true,
        flyingKings: true,
        majority: "any",
        crowning: "crown-and-continue",
        removeCapturedAtOnce: false,
      };
    case "Pool":
      return {
        n: 8,
        turkish: false,
        manCapturesAllDirections: true,
        flyingKings: true,
        majority: "any",
        crowning: "continue-as-man",
        removeCapturedAtOnce: false,
      };
    case "Italian":
      return {
        n: 8,
        turkish: false,
        manCapturesAllDirections: false,
        flyingKings: false,
        majority: "italian",
        crowning: "ends-move",
        removeCapturedAtOnce: false,
      };
    case "Spanish":
      return {
        n: 8,
        turkish: false,
        manCapturesAllDirections: false,
        flyingKings: true,
        majority: "most-then-kings",
        crowning: "ends-move",
        removeCapturedAtOnce: false,
      };
    case "Turkish":
      return {
        n: 8,
        turkish: true,
        manCapturesAllDirections: false,
        flyingKings: true,
        majority: "most",
        crowning: "crown-and-continue",
        removeCapturedAtOnce: true,
      };
  }
}

export function boardSize(variant: Variant): number {
  return rulesFor(variant).n;
}

export function boardLength(variant: Variant): number {
  const n = boardSize(variant);
  return n * n;
}

/** First mover follows the variant's tradition. */
export function firstMover(variant: Variant): Side {
  return variant === "English" || variant === "Pool" ? "dark" : "light";
}

export function initialBoard(variant: Variant): Uint8Array {
  const r = rulesFor(variant);
  const n = r.n;
  const board = new Uint8Array(n * n);
  if (r.turkish) {
    // All 64 squares are used; each side fills its second and
    // third rows, leaving the back rank empty for crowning.
    for (let col = 0; col < 8; col++) {
      board[8 + col] = DARK_MAN;
      board[16 + col] = DARK_MAN;
      board[40 + col] = LIGHT_MAN;
      board[48 + col] = LIGHT_MAN;
    }
  } else {
    const rows = n === 10 ? 4 : 3;
    for (let row = 0; row < n; row++) {
      for (let col = 0; col < n; col++) {
        if ((row + col) % 2 === 1) {
          if (row < rows) board[row * n + col] = DARK_MAN;
          else if (row >= n - rows) board[row * n + col] = LIGHT_MAN;
        }
      }
    }
  }
  return board;
}

interface State {
  board: Uint8Array;
  captured: boolean[];
}

function newState(board: Uint8Array): State {
  const copy = new Uint8Array(100);
  copy.set(board.subarray(0, Math.min(board.length, 100)));
  return { board: copy, captured: new Array<boolean>(100).fill(false) };
}

function rowOf(r: VariantRules, square: number): number {
  return Math.floor(square / r.n);
}

function colOf(r: VariantRules, square: number): number {
  return square % r.n;
}

function inBounds(r: VariantRules, row: number, col: number): boolean {
  return row >= 0 && row < r.n && col >= 0 && col < r.n;
}

function squareAt(r: VariantRules, row: number, col: number): number {
  return row * r.n + col;
}

/**
 * Movement directions for a piece. Diagonal variants use the four
 * diagonals; Turkish uses the four orthogonal directions. Men in
 * forward-only variants capture forward (Turkish men also
 * sideways, never backward).
 */
function directions(
  r: VariantRules,
  side: Side,
  piece: number,
  capture: boolean,
): Array<[number, number]> {
  const f = forwardOf(side);
  if (r.turkish) {
    if (isKingPiece(piece) || !capture) {
      return [
        [f, 0],
        [0, -1],
        [0, 1],
        [-f, 0],
      ];
    }
    return [
      [f, 0],
      [0, -1],
      [0, 1],
    ];
  }
  if (isKingPiece(piece) || r.manCapturesAllDirections || !capture) {
    return [
      [f, -1],
      [f, 1],
      [-f, -1],
      [-f, 1],
    ];
  }
  return [
    [f, -1],
    [f, 1],
  ];
}

interface CaptureStep {
  landing: number;
  captured: number;
}

/** Every capture jump available to `piece` standing on `pos`. */
function capturesFrom(
  r: VariantRules,
  state: State,
  side: Side,
  pos: number,
  piece: number,
): CaptureStep[] {
  const steps: CaptureStep[] = [];
  const row = rowOf(r, pos);
  const col = colOf(r, pos);
  const flying = isKingPiece(piece) && r.flyingKings;
  for (const [dr, dc] of directions(r, side, piece, true)) {
    if (!flying) {
      const landRow = row + 2 * dr;
      const landCol = col + 2 * dc;
      if (!inBounds(r, landRow, landCol)) continue;
      const mid = squareAt(r, row + dr, col + dc);
      const landing = squareAt(r, landRow, landCol);
      if (
        sideOwns(otherSide(side), state.board[mid] ?? EMPTY) &&
        !state.captured[mid] &&
        state.board[landing] === EMPTY
      ) {
        steps.push({ landing, captured: mid });
      }
    } else {
      // Slide until the first piece; if it is an uncaptured
      // opponent, every empty square beyond it is a landing.
      let step = 1;
      for (;;) {
        const cr = row + dr * step;
        const cc = col + dc * step;
        if (!inBounds(r, cr, cc)) break;
        const sq = squareAt(r, cr, cc);
        const occupant = state.board[sq] ?? EMPTY;
        if (occupant === EMPTY) {
          step++;
          continue;
        }
        if (sideOwns(otherSide(side), occupant) && !state.captured[sq]) {
          let landStep = step + 1;
          for (;;) {
            const lr = row + dr * landStep;
            const lc = col + dc * landStep;
            if (!inBounds(r, lr, lc)) break;
            const landing = squareAt(r, lr, lc);
            if (state.board[landing] !== EMPTY) break;
            steps.push({ landing, captured: sq });
            landStep++;
          }
        }
        break;
      }
    }
  }
  return steps;
}

function hasCaptureFrom(
  r: VariantRules,
  state: State,
  side: Side,
  pos: number,
  piece: number,
): boolean {
  return capturesFrom(r, state, side, pos, piece).length > 0;
}

/**
 * Apply one capture jump to a cloned state. Returns the new state,
 * the piece value after any mid-chain crowning, and whether the
 * chain must end here.
 */
function applyCaptureStep(
  r: VariantRules,
  state: State,
  side: Side,
  pos: number,
  piece: number,
  step: CaptureStep,
): { state: State; piece: number; ends: boolean } {
  const next: State = {
    board: new Uint8Array(state.board),
    captured: [...state.captured],
  };
  next.board[pos] = EMPTY;
  next.captured[step.captured] = true;
  if (r.removeCapturedAtOnce) next.board[step.captured] = EMPTY;
  let nextPiece = piece;
  let ends = false;
  if (
    piece === manOf(side) &&
    rowOf(r, step.landing) === backRankOf(side, r.n)
  ) {
    if (r.crowning === "ends-move") {
      nextPiece = kingOf(side);
      ends = true;
    } else if (r.crowning === "crown-and-continue") {
      nextPiece = kingOf(side);
    }
  }
  next.board[step.landing] = nextPiece;
  return { state: next, piece: nextPiece, ends };
}

/** Quality of a complete capture sequence, for majority rules. */
interface Metric {
  count: number;
  moverKing: boolean;
  kings: number;
  firstKingAt: number;
}

function betterThan(a: Metric, b: Metric, majority: Majority): boolean {
  switch (majority) {
    case "any":
      return false;
    case "most":
      return a.count > b.count;
    case "most-then-kings":
      return (
        a.count > b.count || (a.count === b.count && a.kings > b.kings)
      );
    case "italian": {
      if (a.count !== b.count) return a.count > b.count;
      if (a.moverKing !== b.moverKing) return a.moverKing;
      if (a.kings !== b.kings) return a.kings > b.kings;
      return a.firstKingAt < b.firstKingAt;
    }
  }
}

function satisfies(metric: Metric, best: Metric, majority: Majority): boolean {
  switch (majority) {
    case "any":
      return true;
    case "most":
      return metric.count === best.count;
    case "most-then-kings":
      return metric.count === best.count && metric.kings === best.kings;
    case "italian":
      return (
        metric.count === best.count &&
        metric.moverKing === best.moverKing &&
        metric.kings === best.kings &&
        metric.firstKingAt === best.firstKingAt
      );
  }
}

function extendMetric(
  acc: Metric,
  capturedPiece: number,
): Metric {
  const metric = { ...acc, count: acc.count + 1 };
  if (isKingPiece(capturedPiece)) {
    metric.kings += 1;
    if (metric.firstKingAt === Number.MAX_SAFE_INTEGER) {
      metric.firstKingAt = acc.count;
    }
  }
  return metric;
}

/**
 * Best complete capture sequence starting with `piece` on `pos`,
 * given what has already been captured. Null when no capture is
 * available from `pos`.
 */
function bestCaptureFrom(
  r: VariantRules,
  state: State,
  side: Side,
  pos: number,
  piece: number,
  acc: Metric,
): Metric | null {
  let best: Metric | null = null;
  for (const step of capturesFrom(r, state, side, pos, piece)) {
    const metric = extendMetric(acc, state.board[step.captured] ?? EMPTY);
    const applied = applyCaptureStep(r, state, side, pos, piece, step);
    const complete = applied.ends
      ? metric
      : (bestCaptureFrom(
          r,
          applied.state,
          side,
          step.landing,
          applied.piece,
          metric,
        ) ?? metric);
    if (best === null || betterThan(complete, best, r.majority)) {
      best = complete;
    }
  }
  return best;
}

function bestCapture(
  r: VariantRules,
  state: State,
  side: Side,
): Metric | null {
  let best: Metric | null = null;
  for (let pos = 0; pos < r.n * r.n; pos++) {
    const piece = state.board[pos] ?? EMPTY;
    if (!sideOwns(side, piece)) continue;
    const acc: Metric = {
      count: 0,
      moverKing: isKingPiece(piece),
      kings: 0,
      firstKingAt: Number.MAX_SAFE_INTEGER,
    };
    const metric = bestCaptureFrom(r, state, side, pos, piece, acc);
    if (
      metric !== null &&
      (best === null || betterThan(metric, best, r.majority))
    ) {
      best = metric;
    }
  }
  return best;
}

/** Is `from -> to` a legal quiet (non-capturing) move? */
function isQuietMove(
  r: VariantRules,
  state: State,
  side: Side,
  from: number,
  to: number,
  piece: number,
): boolean {
  if (state.board[to] !== EMPTY) return false;
  const dr = rowOf(r, to) - rowOf(r, from);
  const dc = colOf(r, to) - colOf(r, from);
  if (dr === 0 && dc === 0) return false;
  const flying = isKingPiece(piece) && r.flyingKings;
  if (r.turkish) {
    if (dr !== 0 && dc !== 0) return false;
    if (!isKingPiece(piece)) {
      return Math.abs(dr) + Math.abs(dc) === 1 && dr !== -forwardOf(side);
    }
    if (!flying) return Math.abs(dr) + Math.abs(dc) === 1;
  } else {
    if (Math.abs(dr) !== Math.abs(dc)) return false;
    if (!isKingPiece(piece)) {
      return dr === forwardOf(side) && Math.abs(dc) === 1;
    }
    if (!flying) return Math.abs(dr) === 1;
  }
  // Flying king: every square between must be empty.
  const stepR = Math.sign(dr);
  const stepC = Math.sign(dc);
  let row = rowOf(r, from) + stepR;
  let col = colOf(r, from) + stepC;
  while (row !== rowOf(r, to) || col !== colOf(r, to)) {
    if (state.board[squareAt(r, row, col)] !== EMPTY) return false;
    row += stepR;
    col += stepC;
  }
  return true;
}

function anyQuietMove(r: VariantRules, state: State, side: Side): boolean {
  for (let from = 0; from < r.n * r.n; from++) {
    const piece = state.board[from] ?? EMPTY;
    if (!sideOwns(side, piece)) continue;
    for (let to = 0; to < r.n * r.n; to++) {
      if (isQuietMove(r, state, side, from, to, piece)) return true;
    }
  }
  return false;
}

export type MoveErrorKind = "invalid" | "capture-required";

export class RulesError extends Error {
  readonly kind: MoveErrorKind;
  constructor(kind: MoveErrorKind) {
    super(
      kind === "capture-required"
        ? "A capture is available — you must take it."
        : "That move is not legal in this variant.",
    );
    this.name = "RulesError";
    this.kind = kind;
  }
}

export interface AppliedMove {
  board: Uint8Array;
  captured: number;
}

function crownedIfBackRank(
  r: VariantRules,
  side: Side,
  piece: number,
  pos: number,
): number {
  return piece === manOf(side) && rowOf(r, pos) === backRankOf(side, r.n)
    ? kingOf(side)
    : piece;
}

/**
 * Validate `path` as a move for `side` and return the resulting
 * board. Captures are mandatory; a capture chain must be completed
 * and, where the variant requires it, must be a majority capture.
 * Throws RulesError mirroring the contract's MoveError.
 */
export function applyMove(
  board: Uint8Array,
  variant: Variant,
  side: Side,
  path: number[],
): AppliedMove {
  const r = rulesFor(variant);
  const len = r.n * r.n;
  if (board.length !== len || path.length < 2 || path.length > 32) {
    throw new RulesError("invalid");
  }
  for (const square of path) {
    if (!Number.isInteger(square) || square < 0 || square >= len) {
      throw new RulesError("invalid");
    }
  }
  let state = newState(board);
  const start = path[0] as number;
  let piece = state.board[start] ?? EMPTY;
  if (!sideOwns(side, piece)) throw new RulesError("invalid");
  const best = bestCapture(r, state, side);

  // Quiet move: exactly one step to an empty square.
  if (
    path.length === 2 &&
    isQuietMove(r, state, side, start, path[1] as number, piece)
  ) {
    if (best !== null) throw new RulesError("capture-required");
    const next = new Uint8Array(state.board.subarray(0, len));
    next[start] = EMPTY;
    next[path[1] as number] = crownedIfBackRank(
      r,
      side,
      piece,
      path[1] as number,
    );
    return { board: next, captured: 0 };
  }

  // Anything else must be a capture chain. A single-step first
  // move that is not a capture, while a capture exists, is a
  // mandatory-capture violation rather than a malformed path.
  const firstDr = Math.abs(rowOf(r, path[1] as number) - rowOf(r, start));
  const firstDc = Math.abs(colOf(r, path[1] as number) - colOf(r, start));
  if (best !== null && firstDr <= 1 && firstDc <= 1) {
    throw new RulesError("capture-required");
  }
  if (best === null) throw new RulesError("invalid");

  let pos = start;
  let metric: Metric = {
    count: 0,
    moverKing: isKingPiece(piece),
    kings: 0,
    firstKingAt: Number.MAX_SAFE_INTEGER,
  };
  let endedByCrowning = false;
  for (let i = 1; i < path.length; i++) {
    const landing = path[i] as number;
    const step = capturesFrom(r, state, side, pos, piece).find(
      (candidate) => candidate.landing === landing,
    );
    if (!step) throw new RulesError("invalid");
    metric = extendMetric(metric, state.board[step.captured] ?? EMPTY);
    const applied = applyCaptureStep(r, state, side, pos, piece, step);
    state = applied.state;
    piece = applied.piece;
    pos = landing;
    if (applied.ends) {
      if (i !== path.length - 1) throw new RulesError("invalid");
      endedByCrowning = true;
    }
  }

  // The chain must be complete: no capture may remain available.
  if (!endedByCrowning && hasCaptureFrom(r, state, side, pos, piece)) {
    throw new RulesError("invalid");
  }
  if (!satisfies(metric, best, r.majority)) {
    throw new RulesError("invalid");
  }

  // Remove captured pieces and crown a man that ended its move on
  // the back rank (continue-as-man variants).
  const next = new Uint8Array(state.board.subarray(0, len));
  for (let square = 0; square < len; square++) {
    if (state.captured[square]) next[square] = EMPTY;
  }
  next[pos] = crownedIfBackRank(r, side, piece, pos);
  return { board: next, captured: metric.count };
}

/** Null when the move is legal, otherwise the error kind. */
export function validateMove(
  board: Uint8Array,
  variant: Variant,
  side: Side,
  path: number[],
): MoveErrorKind | null {
  try {
    applyMove(board, variant, side, path);
    return null;
  } catch (cause) {
    if (cause instanceof RulesError) return cause.kind;
    throw cause;
  }
}

export function hasLegalMove(
  board: Uint8Array,
  variant: Variant,
  side: Side,
): boolean {
  const r = rulesFor(variant);
  if (board.length !== r.n * r.n) return false;
  const state = newState(board);
  return bestCapture(r, state, side) !== null || anyQuietMove(r, state, side);
}

export function pieceCount(board: Uint8Array, side: Side): number {
  let count = 0;
  for (const piece of board) if (sideOwns(side, piece)) count++;
  return count;
}

/** `side` has won when the opponent has no pieces or no legal move. */
export function hasWon(
  board: Uint8Array,
  variant: Variant,
  side: Side,
): boolean {
  return (
    pieceCount(board, otherSide(side)) === 0 ||
    !hasLegalMove(board, variant, otherSide(side))
  );
}

export function mustCapture(
  board: Uint8Array,
  variant: Variant,
  side: Side,
): boolean {
  const r = rulesFor(variant);
  if (board.length !== r.n * r.n) return false;
  return bestCapture(r, newState(board), side) !== null;
}

/**
 * Every complete legal move for `side` as a path of squares.
 * Captures are mandatory and majority-filtered where the variant
 * requires it, so the UI can highlight only legal destinations.
 */
export function legalMoves(
  board: Uint8Array,
  variant: Variant,
  side: Side,
): number[][] {
  const r = rulesFor(variant);
  const len = r.n * r.n;
  if (board.length !== len) return [];
  const state = newState(board);
  const best = bestCapture(r, state, side);
  const moves: number[][] = [];

  if (best === null) {
    for (let from = 0; from < len; from++) {
      const piece = state.board[from] ?? EMPTY;
      if (!sideOwns(side, piece)) continue;
      for (let to = 0; to < len; to++) {
        if (isQuietMove(r, state, side, from, to, piece)) {
          moves.push([from, to]);
        }
      }
    }
    return moves;
  }

  const walk = (
    current: State,
    pos: number,
    piece: number,
    path: number[],
    metric: Metric,
  ): void => {
    const steps = capturesFrom(r, current, side, pos, piece);
    if (steps.length === 0) {
      if (path.length > 1 && satisfies(metric, best, r.majority)) {
        moves.push([...path]);
      }
      return;
    }
    for (const step of steps) {
      const nextMetric = extendMetric(
        metric,
        current.board[step.captured] ?? EMPTY,
      );
      const applied = applyCaptureStep(r, current, side, pos, piece, step);
      path.push(step.landing);
      if (applied.ends) {
        if (satisfies(nextMetric, best, r.majority)) {
          moves.push([...path]);
        }
      } else {
        walk(applied.state, step.landing, applied.piece, path, nextMetric);
      }
      path.pop();
    }
  };

  for (let pos = 0; pos < len; pos++) {
    const piece = state.board[pos] ?? EMPTY;
    if (!sideOwns(side, piece)) continue;
    walk(state, pos, piece, [pos], {
      count: 0,
      moverKing: isKingPiece(piece),
      kings: 0,
      firstKingAt: Number.MAX_SAFE_INTEGER,
    });
  }
  return moves;
}

/**
 * Legal next squares given a partial path so far (empty path:
 * every square that can start a legal move).
 */
export function legalNextSquares(
  board: Uint8Array,
  variant: Variant,
  side: Side,
  partialPath: number[],
): number[] {
  const next = new Set<number>();
  for (const move of legalMoves(board, variant, side)) {
    if (move.length <= partialPath.length) continue;
    let matches = true;
    for (let i = 0; i < partialPath.length; i++) {
      if (move[i] !== partialPath[i]) {
        matches = false;
        break;
      }
    }
    if (matches) next.add(move[partialPath.length] as number);
  }
  return [...next].sort((a, b) => a - b);
}

/** True when the partial path is a complete legal move. */
export function isCompleteMove(
  board: Uint8Array,
  variant: Variant,
  side: Side,
  path: number[],
): boolean {
  return validateMove(board, variant, side, path) === null;
}
