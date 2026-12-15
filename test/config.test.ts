import { describe, expect, it } from "vitest";
import { buildServer } from "../src/api/server.js";
import {
  ConfigError,
  TESTNET_PASSPHRASE,
  TESTNET_RPC_URL,
  parseConfig,
} from "../src/config.js";

describe("parseConfig", () => {
  it("defaults to testnet with the SDF RPC and no contract", () => {
    const config = parseConfig({});
    expect(config.network).toBe("testnet");
    expect(config.rpcUrl).toBe(TESTNET_RPC_URL);
    expect(config.networkPassphrase).toBe(TESTNET_PASSPHRASE);
    expect(config.contractId).toBeNull();
    expect(config.databaseUrl).toBeNull();
    expect(config.port).toBe(3000);
    expect(config.corsOrigins).toEqual([]);
  });

  it("refuses mainnet without an RPC URL", () => {
    expect(() => parseConfig({ STELLAR_NETWORK: "mainnet" })).toThrow(
      ConfigError,
    );
    const config = parseConfig({
      STELLAR_NETWORK: "mainnet",
      STELLAR_MAINNET_RPC_URL: "https://rpc.example.com",
    });
    expect(config.rpcUrl).toBe("https://rpc.example.com");
  });

  it("rejects an unknown network and a bad port", () => {
    expect(() => parseConfig({ STELLAR_NETWORK: "futurenet" })).toThrow(
      ConfigError,
    );
    expect(() => parseConfig({ PORT: "not-a-port" })).toThrow(ConfigError);
  });

  it("parses CORS origins as a trimmed list", () => {
    const config = parseConfig({
      CORS_ORIGINS: "https://checkersmate.example, https://www.example ",
    });
    expect(config.corsOrigins).toEqual([
      "https://checkersmate.example",
      "https://www.example",
    ]);
  });
});

describe("server boot", () => {
  it("serves the health shape and the error shape", async () => {
    const app = buildServer({
      config: parseConfig({}),
      health: async () => ({ latestLedger: 0, lag: 0, gap: "off" }),
    });
    const health = await app.inject({ method: "GET", url: "/health" });
    expect(health.statusCode).toBe(200);
    expect(health.json()).toEqual({ latestLedger: 0, lag: 0, gap: "off" });

    const missing = await app.inject({ method: "GET", url: "/nope" });
    expect(missing.statusCode).toBe(404);
    expect(missing.json()).toEqual({
      error: "not_found",
      message: "That endpoint does not exist.",
    });
    await app.close();
  });
});
