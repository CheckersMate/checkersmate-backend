// Request validation for the API routes. Every failure is an
// ApiError with the shared { error, message } shape and a
// message that names the rule, never a raw parser complaint.

import { StrKey } from "@stellar/stellar-sdk";
import { isVariant, type Variant } from "../lib/variants.js";
import { ApiError } from "./server.js";

export function badRequest(message: string): ApiError {
  return new ApiError(400, "bad_request", message);
}

export function parseVariantQuery(
  value: string | undefined,
): Variant | null {
  if (value === undefined) return null;
  if (!isVariant(value)) {
    throw badRequest(
      `Unknown variant "${value}". Use one of: English, International, ` +
        "Brazilian, Russian, Pool, Italian, Spanish, Turkish.",
    );
  }
  return value;
}

export function parseStakeBound(
  name: string,
  value: string | undefined,
): bigint | null {
  if (value === undefined) return null;
  if (!/^\d+$/.test(value)) {
    throw badRequest(`${name} must be a whole number of USDC stroops.`);
  }
  return BigInt(value);
}

export type OpenSort = "newest" | "stake" | "creator_rating";

export function parseSort(value: string | undefined): OpenSort {
  if (value === undefined) return "newest";
  if (value === "newest" || value === "stake" || value === "creator_rating") {
    return value;
  }
  throw badRequest(
    `Unknown sort "${value}". Use newest, stake, or creator_rating.`,
  );
}

export function parseLimit(value: string | undefined): number {
  if (value === undefined) return 50;
  const limit = Number(value);
  if (!Number.isInteger(limit) || limit < 1 || limit > 200) {
    throw badRequest("limit must be a whole number between 1 and 200.");
  }
  return limit;
}

export function parseAddress(value: string): string {
  if (!StrKey.isValidEd25519PublicKey(value)) {
    throw badRequest("That is not a well-formed Stellar address.");
  }
  return value;
}

export function parseMatchId(value: string): bigint {
  if (!/^\d+$/.test(value)) {
    throw badRequest("Match id must be a whole number.");
  }
  return BigInt(value);
}
