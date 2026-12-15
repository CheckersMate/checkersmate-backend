// Entry point: starts the API and, when a contract ID and a
// database are configured, the indexer. The backend holds no
// wallet keys and never signs anything.

import { buildServer, type HealthStatus } from "./api/server.js";
import { parseConfig } from "./config.js";
import { migrateUp } from "./db/migrate.js";
import { createPool, type Db } from "./db/pool.js";
import { createEventHandler } from "./indexer/handlers.js";
import { Indexer, type IndexerLogger } from "./indexer/poller.js";
import { createRpcTransport } from "./indexer/rpc.js";

async function main(): Promise<void> {
  const config = parseConfig(process.env);

  let db: Db | null = null;
  let indexer: Indexer | null = null;
  let healthGap: string | null = null;

  if (config.databaseUrl === null) {
    healthGap = "DATABASE_URL is not set — listings are unavailable.";
  } else {
    db = createPool(config.databaseUrl);
    await migrateUp(db);
    if (config.contractId === null) {
      healthGap = "Contract not deployed yet — indexer is off.";
    } else {
      const transport = createRpcTransport(config, config.contractId);
      const logger: IndexerLogger = {
        info: (message) => process.stdout.write(`indexer: ${message}\n`),
        warn: (message) => process.stderr.write(`indexer: ${message}\n`),
        error: (message) => process.stderr.write(`indexer: ${message}\n`),
      };
      indexer = new Indexer({
        db,
        transport,
        startLedger: config.indexerStartLedger,
        handler: createEventHandler(transport, logger),
        logger,
      });
      await indexer.init();
    }
  }

  const app = buildServer({
    config,
    db,
    logger: true,
    health: async (): Promise<HealthStatus> => {
      if (indexer) return indexer.health();
      return { latestLedger: 0, lag: 0, gap: healthGap };
    },
  });

  const shutdown = (signal: string): void => {
    app.log.info(`received ${signal}, shutting down`);
    indexer?.stop();
    void app
      .close()
      .then(() => db?.close())
      .then(() => process.exit(0));
  };
  process.on("SIGINT", () => shutdown("SIGINT"));
  process.on("SIGTERM", () => shutdown("SIGTERM"));

  await app.listen({ port: config.port, host: config.host });
  if (indexer) {
    // The poll loop handles its own errors and backoff; a
    // rejection here means shutdown raced the loop.
    void indexer.start().catch((cause: unknown) => {
      app.log.error(cause, "indexer loop ended");
    });
  }
}

main().catch((cause: unknown) => {
  process.stderr.write(
    `checkersmate-backend failed to start: ${
      cause instanceof Error ? cause.message : String(cause)
    }\n`,
  );
  process.exit(1);
});
