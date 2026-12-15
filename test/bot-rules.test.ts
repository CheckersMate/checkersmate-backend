import { describe, expect, it } from "vitest";
import {
  RulesError,
  applyMove,
  firstMover,
  hasLegalMove,
  hasWon,
  initialBoard,
  isCompleteMove,
  legalMoves,
  legalNextSquares,
  mustCapture,
  pieceCount,
  validateMove,
} from "../src/bots/rules.js";
import {
  DARK_KING,
  DARK_MAN,
  EMPTY,
  LIGHT_KING,
  LIGHT_MAN,
  VARIANTS,
  type Variant,
} from "../src/lib/variants.js";

// Same cases as the frontend SDK rules tests, mirroring
// contracts/checkers-game/src/rules.rs; the contract is the
// reference behaviour and the bot must never break it.

function sq(row: number, col: number): number {
  return row * 8 + col;
}
function sq10(row: number, col: number): number {
  return row * 10 + col;
}
function board8(pieces: Array<[number, number, number]>): Uint8Array {
  const board = new Uint8Array(64);
  for (const [row, col, piece] of pieces) board[row * 8 + col] = piece;
  return board;
}
function board10(pieces: Array<[number, number, number]>): Uint8Array {
  const board = new Uint8Array(100);
  for (const [row, col, piece] of pieces) board[row * 10 + col] = piece;
  return board;
}
function errKind(
  board: Uint8Array,
  variant: Variant,
  side: "light" | "dark",
  path: number[],
): string {
  try {
    applyMove(board, variant, side, path);
  } catch (cause) {
    if (cause instanceof RulesError) return cause.kind;
    throw cause;
  }
  throw new Error(`expected illegal move ${path}`);
}

describe("initial boards", () => {
  it("piece counts per variant", () => {
    for (const variant of [
      "English",
      "Brazilian",
      "Russian",
      "Pool",
      "Italian",
      "Spanish",
    ] as Variant[]) {
      const board = initialBoard(variant);
      expect(board).toHaveLength(64);
      expect(pieceCount(board, "light")).toBe(12);
      expect(pieceCount(board, "dark")).toBe(12);
    }
    const intl = initialBoard("International");
    expect(intl).toHaveLength(100);
    expect(pieceCount(intl, "light")).toBe(20);
    expect(pieceCount(intl, "dark")).toBe(20);
    const turkish = initialBoard("Turkish");
    expect(turkish).toHaveLength(64);
    expect(pieceCount(turkish, "light")).toBe(16);
    expect(pieceCount(turkish, "dark")).toBe(16);
  });

  it("first mover follows variant tradition", () => {
    expect(firstMover("English")).toBe("dark");
    expect(firstMover("Pool")).toBe("dark");
    for (const variant of VARIANTS) {
      if (variant !== "English" && variant !== "Pool") {
        expect(firstMover(variant)).toBe("light");
      }
    }
  });

  it("every variant has legal opening moves for the first mover", () => {
    for (const variant of VARIANTS) {
      const board = initialBoard(variant);
      const moves = legalMoves(board, variant, firstMover(variant));
      expect(moves.length).toBeGreaterThan(0);
      for (const move of moves) {
        expect(validateMove(board, variant, firstMover(variant), move)).toBeNull();
      }
    }
  });
});

describe("english", () => {
  it("man moves and captures forward only", () => {
    const board = board8([
      [5, 2, LIGHT_MAN],
      [0, 7, DARK_MAN],
    ]);
    applyMove(board, "English", "light", [sq(5, 2), sq(4, 1)]);
    expect(errKind(board, "English", "light", [sq(5, 2), sq(6, 1)])).toBe(
      "invalid",
    );
    const capture = board8([
      [5, 2, LIGHT_MAN],
      [4, 3, DARK_MAN],
    ]);
    const applied = applyMove(capture, "English", "light", [sq(5, 2), sq(3, 4)]);
    expect(applied.captured).toBe(1);
    expect(applied.board[sq(4, 3)]).toBe(EMPTY);
    const backward = board8([
      [3, 4, LIGHT_MAN],
      [4, 3, DARK_MAN],
    ]);
    expect(errKind(backward, "English", "light", [sq(3, 4), sq(5, 2)])).toBe(
      "invalid",
    );
  });

  it("mandatory capture and multi-jump must complete", () => {
    const board = board8([
      [5, 2, LIGHT_MAN],
      [4, 3, DARK_MAN],
      [6, 5, LIGHT_MAN],
    ]);
    expect(errKind(board, "English", "light", [sq(6, 5), sq(5, 4)])).toBe(
      "capture-required",
    );
    expect(mustCapture(board, "English", "light")).toBe(true);
    const double = board8([
      [6, 1, LIGHT_MAN],
      [5, 2, DARK_MAN],
      [3, 4, DARK_MAN],
    ]);
    const applied = applyMove(double, "English", "light", [
      sq(6, 1),
      sq(4, 3),
      sq(2, 5),
    ]);
    expect(applied.captured).toBe(2);
    expect(errKind(double, "English", "light", [sq(6, 1), sq(4, 3)])).toBe(
      "invalid",
    );
    // Click-by-click building sees only the completing landing.
    expect(legalNextSquares(double, "English", "light", [])).toEqual([sq(6, 1)]);
    expect(legalNextSquares(double, "English", "light", [sq(6, 1)])).toEqual([
      sq(4, 3),
    ]);
    expect(
      legalNextSquares(double, "English", "light", [sq(6, 1), sq(4, 3)]),
    ).toEqual([sq(2, 5)]);
    expect(isCompleteMove(double, "English", "light", [sq(6, 1), sq(4, 3)])).toBe(
      false,
    );
    expect(
      isCompleteMove(double, "English", "light", [sq(6, 1), sq(4, 3), sq(2, 5)]),
    ).toBe(true);
  });

  it("short king and crowning ends the move", () => {
    const board = board8([
      [4, 3, LIGHT_KING],
      [0, 7, DARK_MAN],
    ]);
    applyMove(board, "English", "light", [sq(4, 3), sq(5, 4)]);
    expect(errKind(board, "English", "light", [sq(4, 3), sq(6, 5)])).toBe(
      "invalid",
    );
    const kingCapture = board8([
      [4, 3, LIGHT_KING],
      [5, 4, DARK_MAN],
    ]);
    applyMove(kingCapture, "English", "light", [sq(4, 3), sq(6, 5)]);
    const crowning = board8([
      [2, 1, LIGHT_MAN],
      [1, 2, DARK_MAN],
      [1, 4, DARK_MAN],
    ]);
    const applied = applyMove(crowning, "English", "light", [sq(2, 1), sq(0, 3)]);
    expect(applied.board[sq(0, 3)]).toBe(LIGHT_KING);
    expect(
      errKind(crowning, "English", "light", [sq(2, 1), sq(0, 3), sq(2, 5)]),
    ).toBe("invalid");
  });

  it("any capture route is allowed; Brazilian requires the double", () => {
    const board = board8([
      [6, 1, LIGHT_MAN],
      [5, 2, DARK_MAN],
      [3, 2, DARK_MAN],
      [6, 7, LIGHT_MAN],
      [5, 6, DARK_MAN],
    ]);
    applyMove(board, "English", "light", [sq(6, 7), sq(4, 5)]);
    expect(errKind(board, "Brazilian", "light", [sq(6, 7), sq(4, 5)])).toBe(
      "invalid",
    );
    applyMove(board, "Brazilian", "light", [sq(6, 1), sq(4, 3), sq(2, 1)]);
  });
});

describe("international", () => {
  it("backward capture, flying king, majority", () => {
    const backward = board10([
      [5, 4, LIGHT_MAN],
      [6, 5, DARK_MAN],
    ]);
    applyMove(backward, "International", "light", [sq10(5, 4), sq10(7, 6)]);
    const flying = board10([
      [8, 1, LIGHT_KING],
      [5, 4, DARK_MAN],
    ]);
    applyMove(flying, "International", "light", [sq10(8, 1), sq10(4, 5)]);
    applyMove(flying, "International", "light", [sq10(8, 1), sq10(2, 7)]);
    const majority = board10([
      [8, 1, LIGHT_MAN],
      [7, 2, DARK_MAN],
      [5, 4, DARK_MAN],
      [8, 9, LIGHT_MAN],
      [7, 8, DARK_MAN],
    ]);
    expect(
      errKind(majority, "International", "light", [sq10(8, 9), sq10(6, 7)]),
    ).toBe("invalid");
    const applied = applyMove(majority, "International", "light", [
      sq10(8, 1),
      sq10(6, 3),
      sq10(4, 5),
    ]);
    expect(applied.captured).toBe(2);
  });

  it("crowning continues as man", () => {
    const board = board10([
      [2, 3, LIGHT_MAN],
      [1, 4, DARK_MAN],
      [1, 6, DARK_MAN],
    ]);
    const applied = applyMove(board, "International", "light", [
      sq10(2, 3),
      sq10(0, 5),
      sq10(2, 7),
    ]);
    expect(applied.board[sq10(2, 7)]).toBe(LIGHT_MAN);
    expect(
      errKind(board, "International", "light", [sq10(2, 3), sq10(0, 5)]),
    ).toBe("invalid");
    const ending = board10([
      [2, 1, LIGHT_MAN],
      [1, 2, DARK_MAN],
    ]);
    const crowned = applyMove(ending, "International", "light", [
      sq10(2, 1),
      sq10(0, 3),
    ]);
    expect(crowned.board[sq10(0, 3)]).toBe(LIGHT_KING);
  });
});

describe("russian and pool", () => {
  it("russian crowns mid-chain and continues as king", () => {
    const board = board8([
      [2, 1, LIGHT_MAN],
      [1, 2, DARK_MAN],
      [2, 5, DARK_MAN],
    ]);
    const applied = applyMove(board, "Russian", "light", [
      sq(2, 1),
      sq(0, 3),
      sq(3, 6),
    ]);
    expect(applied.captured).toBe(2);
    expect(applied.board[sq(3, 6)]).toBe(LIGHT_KING);
    expect(errKind(board, "Russian", "light", [sq(2, 1), sq(0, 3)])).toBe(
      "invalid",
    );
    const backward = board8([
      [3, 4, LIGHT_MAN],
      [4, 3, DARK_MAN],
    ]);
    applyMove(backward, "Russian", "light", [sq(3, 4), sq(5, 2)]);
  });

  it("pool continues as man, men capture backward", () => {
    const board = board8([
      [2, 3, LIGHT_MAN],
      [1, 4, DARK_MAN],
      [1, 6, DARK_MAN],
    ]);
    const applied = applyMove(board, "Pool", "light", [
      sq(2, 3),
      sq(0, 5),
      sq(2, 7),
    ]);
    expect(applied.board[sq(2, 7)]).toBe(LIGHT_MAN);
    const backward = board8([
      [3, 4, LIGHT_MAN],
      [4, 3, DARK_MAN],
    ]);
    applyMove(backward, "Pool", "light", [sq(3, 4), sq(5, 2)]);
  });
});

describe("italian and spanish", () => {
  it("italian strict capture priority", () => {
    const mostPieces = board8([
      [6, 1, LIGHT_MAN],
      [5, 2, DARK_MAN],
      [3, 2, DARK_MAN],
      [6, 7, LIGHT_KING],
      [5, 6, DARK_MAN],
    ]);
    expect(errKind(mostPieces, "Italian", "light", [sq(6, 7), sq(4, 5)])).toBe(
      "invalid",
    );
    applyMove(mostPieces, "Italian", "light", [sq(6, 1), sq(4, 3), sq(2, 1)]);
    const kingMover = board8([
      [6, 1, LIGHT_MAN],
      [5, 2, DARK_MAN],
      [6, 7, LIGHT_KING],
      [5, 6, DARK_MAN],
    ]);
    expect(errKind(kingMover, "Italian", "light", [sq(6, 1), sq(4, 3)])).toBe(
      "invalid",
    );
    applyMove(kingMover, "Italian", "light", [sq(6, 7), sq(4, 5)]);
    const mostKings = board8([
      [6, 1, LIGHT_MAN],
      [5, 2, DARK_KING],
      [6, 7, LIGHT_MAN],
      [5, 6, DARK_MAN],
    ]);
    expect(errKind(mostKings, "Italian", "light", [sq(6, 7), sq(4, 5)])).toBe(
      "invalid",
    );
    applyMove(mostKings, "Italian", "light", [sq(6, 1), sq(4, 3)]);
    const firstKing = board8([
      [6, 3, LIGHT_MAN],
      [5, 2, DARK_MAN],
      [3, 2, DARK_KING],
      [5, 4, DARK_KING],
      [3, 6, DARK_MAN],
    ]);
    expect(
      errKind(firstKing, "Italian", "light", [sq(6, 3), sq(4, 1), sq(2, 3)]),
    ).toBe("invalid");
    applyMove(firstKing, "Italian", "light", [sq(6, 3), sq(4, 5), sq(2, 7)]);
    const backward = board8([
      [3, 4, LIGHT_MAN],
      [4, 3, DARK_MAN],
    ]);
    expect(errKind(backward, "Italian", "light", [sq(3, 4), sq(5, 2)])).toBe(
      "invalid",
    );
  });

  it("spanish flying king, majority most-kings, crowning ends", () => {
    const flying = board8([
      [7, 0, LIGHT_KING],
      [4, 3, DARK_MAN],
    ]);
    applyMove(flying, "Spanish", "light", [sq(7, 0), sq(2, 5)]);
    const backward = board8([
      [3, 4, LIGHT_MAN],
      [4, 3, DARK_MAN],
    ]);
    expect(errKind(backward, "Spanish", "light", [sq(3, 4), sq(5, 2)])).toBe(
      "invalid",
    );
    const majority = board8([
      [6, 1, LIGHT_MAN],
      [5, 2, DARK_KING],
      [6, 7, LIGHT_MAN],
      [5, 6, DARK_MAN],
    ]);
    expect(errKind(majority, "Spanish", "light", [sq(6, 7), sq(4, 5)])).toBe(
      "invalid",
    );
    applyMove(majority, "Spanish", "light", [sq(6, 1), sq(4, 3)]);
    const crowning = board8([
      [2, 1, LIGHT_MAN],
      [1, 2, DARK_MAN],
      [1, 4, DARK_MAN],
    ]);
    const applied = applyMove(crowning, "Spanish", "light", [sq(2, 1), sq(0, 3)]);
    expect(applied.board[sq(0, 3)]).toBe(LIGHT_KING);
  });
});

describe("turkish", () => {
  it("orthogonal movement and capture", () => {
    const board = board8([
      [5, 3, LIGHT_MAN],
      [0, 0, DARK_MAN],
    ]);
    applyMove(board, "Turkish", "light", [sq(5, 3), sq(4, 3)]);
    applyMove(board, "Turkish", "light", [sq(5, 3), sq(5, 2)]);
    expect(errKind(board, "Turkish", "light", [sq(5, 3), sq(6, 3)])).toBe(
      "invalid",
    );
    expect(errKind(board, "Turkish", "light", [sq(5, 3), sq(4, 2)])).toBe(
      "invalid",
    );
    const sideways = board8([
      [5, 3, LIGHT_MAN],
      [5, 4, DARK_MAN],
    ]);
    applyMove(sideways, "Turkish", "light", [sq(5, 3), sq(5, 5)]);
    const backward = board8([
      [3, 3, LIGHT_MAN],
      [4, 3, DARK_MAN],
    ]);
    expect(errKind(backward, "Turkish", "light", [sq(3, 3), sq(5, 3)])).toBe(
      "invalid",
    );
    const rook = board8([
      [4, 4, LIGHT_KING],
      [0, 0, DARK_MAN],
    ]);
    applyMove(rook, "Turkish", "light", [sq(4, 4), sq(4, 7)]);
    applyMove(rook, "Turkish", "light", [sq(4, 4), sq(0, 4)]);
    expect(errKind(rook, "Turkish", "light", [sq(4, 4), sq(2, 6)])).toBe(
      "invalid",
    );
  });

  it("majority, immediate removal, crowning continues as rook", () => {
    const majority = board8([
      [6, 1, LIGHT_MAN],
      [5, 1, DARK_MAN],
      [4, 2, DARK_MAN],
      [6, 6, LIGHT_MAN],
      [5, 6, DARK_MAN],
    ]);
    expect(errKind(majority, "Turkish", "light", [sq(6, 6), sq(4, 6)])).toBe(
      "invalid",
    );
    applyMove(majority, "Turkish", "light", [sq(6, 1), sq(4, 1), sq(4, 3)]);
    // Captured pieces removed at once: the final rook jump passes
    // through the square of the first captured piece.
    const removal = board8([
      [4, 0, LIGHT_KING],
      [4, 2, DARK_MAN],
      [2, 3, DARK_MAN],
      [1, 1, DARK_MAN],
      [3, 0, DARK_MAN],
      [4, 5, DARK_MAN],
    ]);
    const applied = applyMove(removal, "Turkish", "light", [
      sq(4, 0),
      sq(4, 3),
      sq(1, 3),
      sq(1, 0),
      sq(4, 0),
      sq(4, 6),
    ]);
    expect(applied.captured).toBe(5);
    const crowning = board8([
      [2, 3, LIGHT_MAN],
      [1, 3, DARK_MAN],
      [0, 6, DARK_MAN],
    ]);
    const crowned = applyMove(crowning, "Turkish", "light", [
      sq(2, 3),
      sq(0, 3),
      sq(0, 7),
    ]);
    expect(crowned.board[sq(0, 7)]).toBe(LIGHT_KING);
    expect(errKind(crowning, "Turkish", "light", [sq(2, 3), sq(0, 3)])).toBe(
      "invalid",
    );
  });
});

describe("illegal paths and win detection", () => {
  it("rejects empty start, opponent piece, off-board, too short, occupied landing", () => {
    const board = board8([
      [5, 2, LIGHT_MAN],
      [4, 3, DARK_MAN],
    ]);
    expect(errKind(board, "English", "light", [sq(4, 1), sq(3, 2)])).toBe(
      "invalid",
    );
    expect(errKind(board, "English", "light", [sq(4, 3), sq(5, 2)])).toBe(
      "invalid",
    );
    expect(errKind(board, "English", "light", [sq(5, 2), 64])).toBe("invalid");
    expect(errKind(board, "English", "light", [sq(5, 2)])).toBe("invalid");
    const occupied = board8([
      [5, 2, LIGHT_MAN],
      [4, 3, DARK_MAN],
      [3, 4, DARK_MAN],
    ]);
    expect(errKind(occupied, "English", "light", [sq(5, 2), sq(3, 4)])).toBe(
      "invalid",
    );
  });

  it("win by capture", () => {
    const board = board8([[4, 3, LIGHT_MAN]]);
    expect(hasWon(board, "English", "light")).toBe(true);
    expect(hasWon(board, "English", "dark")).toBe(false);
    expect(pieceCount(board, "dark")).toBe(0);
  });

  it("win by block", () => {
    const board = board8([
      [6, 1, DARK_MAN],
      [7, 0, LIGHT_MAN],
      [7, 2, LIGHT_MAN],
      [0, 7, LIGHT_KING],
    ]);
    expect(hasLegalMove(board, "English", "dark")).toBe(false);
    expect(hasWon(board, "English", "light")).toBe(true);
    expect(hasLegalMove(board, "English", "light")).toBe(true);
    expect(hasWon(board, "English", "dark")).toBe(false);
  });

  it("no win while opponent can move", () => {
    for (const variant of VARIANTS) {
      const board = initialBoard(variant);
      expect(hasWon(board, variant, "light")).toBe(false);
      expect(hasWon(board, variant, "dark")).toBe(false);
    }
  });

  it("legalMoves only returns moves applyMove accepts, in every variant", () => {
    for (const variant of VARIANTS) {
      const board = initialBoard(variant);
      for (const side of ["light", "dark"] as const) {
        for (const move of legalMoves(board, variant, side)) {
          expect(validateMove(board, variant, side, move)).toBeNull();
        }
      }
    }
  });
});
