// Variant metadata, mirroring the contract's Variant enum and
// the frontend SDK's types. The contract is the source of truth.

export const VARIANTS = [
  "English",
  "International",
  "Brazilian",
  "Russian",
  "Pool",
  "Italian",
  "Spanish",
  "Turkish",
] as const;

export type Variant = (typeof VARIANTS)[number];

export function isVariant(value: string): value is Variant {
  return (VARIANTS as readonly string[]).includes(value);
}

export const MATCH_STATUSES = [
  "Open",
  "Active",
  "Finished",
  "Cancelled",
] as const;

export type MatchStatus = (typeof MATCH_STATUSES)[number];

export function isMatchStatus(value: string): value is MatchStatus {
  return (MATCH_STATUSES as readonly string[]).includes(value);
}

/** Which colour a player holds. The creator is always light. */
export type Side = "light" | "dark";

/** Square values in the contract board bytes. */
export const EMPTY = 0;
export const LIGHT_MAN = 1;
export const LIGHT_KING = 2;
export const DARK_MAN = 3;
export const DARK_KING = 4;

/** Board edge length: 10 for International, 8 for the rest. */
export function boardSize(variant: Variant): number {
  return variant === "International" ? 10 : 8;
}

export function boardLength(variant: Variant): number {
  const n = boardSize(variant);
  return n * n;
}
