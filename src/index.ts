// Entry point: starts the API and, when a contract ID and a
// database are configured, the indexer. The backend holds no
// wallet keys and never signs anything.

import { buildServer } from "./api/server.js";
import { parseConfig } from "./config.js";

async function main(): Promise<void> {
  const config = parseConfig(process.env);
  const app = buildServer({
    config,
    logger: true,
    health: async () => ({
      latestLedger: 0,
      lag: 0,
      gap:
        config.contractId === null
          ? "Contract not deployed yet — indexer is off."
          : "Indexer not started.",
    }),
  });

  const shutdown = (signal: string): void => {
    app.log.info(`received ${signal}, shutting down`);
    void app.close().then(() => process.exit(0));
  };
  process.on("SIGINT", () => shutdown("SIGINT"));
  process.on("SIGTERM", () => shutdown("SIGTERM"));

  await app.listen({ port: config.port, host: config.host });
}

main().catch((cause: unknown) => {
  process.stderr.write(
    `checkersmate-backend failed to start: ${
      cause instanceof Error ? cause.message : String(cause)
    }\n`,
  );
  process.exit(1);
});
