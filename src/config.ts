// Environment parsing. Every deployment-specific value — the
// contract ID, the RPC endpoint, database credentials — comes
// from the environment, never from a source constant. A missing
// contract ID disables the indexer instead of guessing an
// address; mainnet without an RPC URL is refused outright
// because no SDF-run public mainnet RPC exists.

export const TESTNET_RPC_URL = "https://soroban-testnet.stellar.org";
export const TESTNET_PASSPHRASE = "Test SDF Network ; September 2015";
export const MAINNET_PASSPHRASE =
  "Public Global Stellar Network ; September 2015";

export type Network = "testnet" | "mainnet";

export interface Config {
  /** PostgreSQL connection string, or null when unset. */
  databaseUrl: string | null;
  network: Network;
  rpcUrl: string;
  networkPassphrase: string;
  /** Deployed CheckersGame contract ID, or null before deployment. */
  contractId: string | null;
  /** Ledger indexing starts from when no cursor is persisted. */
  indexerStartLedger: number;
  port: number;
  host: string;
  /** Browser origins allowed by CORS; empty allows none. */
  corsOrigins: string[];
  /** Read requests allowed per IP per minute. */
  rateLimitMax: number;
}

export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ConfigError";
  }
}

function optional(env: NodeJS.ProcessEnv, name: string): string | null {
  const value = env[name]?.trim();
  return value ? value : null;
}

function parsePort(env: NodeJS.ProcessEnv): number {
  const raw = optional(env, "PORT");
  if (raw === null) return 3000;
  const port = Number(raw);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new ConfigError(`PORT must be a port number, got "${raw}".`);
  }
  return port;
}

function parsePositiveInt(
  env: NodeJS.ProcessEnv,
  name: string,
  fallback: number,
): number {
  const raw = optional(env, name);
  if (raw === null) return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 0) {
    throw new ConfigError(`${name} must be a non-negative integer.`);
  }
  return value;
}

export function parseConfig(env: NodeJS.ProcessEnv): Config {
  const networkRaw = optional(env, "STELLAR_NETWORK") ?? "testnet";
  if (networkRaw !== "testnet" && networkRaw !== "mainnet") {
    throw new ConfigError(
      `STELLAR_NETWORK must be "testnet" or "mainnet", got "${networkRaw}".`,
    );
  }
  const network: Network = networkRaw;

  let rpcUrl = optional(env, "STELLAR_RPC_URL");
  if (rpcUrl === null && network === "mainnet") {
    rpcUrl = optional(env, "STELLAR_MAINNET_RPC_URL");
    if (rpcUrl === null) {
      throw new ConfigError(
        "Mainnet has no SDF-run public Soroban RPC. Set " +
          "STELLAR_MAINNET_RPC_URL to a provider endpoint, or run testnet.",
      );
    }
  }
  if (rpcUrl === null) rpcUrl = TESTNET_RPC_URL;

  const corsRaw = optional(env, "CORS_ORIGINS");
  const corsOrigins = corsRaw
    ? corsRaw
        .split(",")
        .map((origin) => origin.trim())
        .filter((origin) => origin.length > 0)
    : [];

  return {
    databaseUrl: optional(env, "DATABASE_URL"),
    network,
    rpcUrl,
    networkPassphrase:
      network === "mainnet" ? MAINNET_PASSPHRASE : TESTNET_PASSPHRASE,
    contractId: optional(env, "CONTRACT_ID"),
    indexerStartLedger: parsePositiveInt(env, "INDEXER_START_LEDGER", 1),
    port: parsePort(env),
    host: optional(env, "HOST") ?? "0.0.0.0",
    corsOrigins,
    rateLimitMax: parsePositiveInt(env, "RATE_LIMIT_MAX", 600),
  };
}
