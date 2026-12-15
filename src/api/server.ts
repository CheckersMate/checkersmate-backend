// Fastify app: CORS, per-IP rate limiting, one error shape
// everywhere ({ error, message }), and the route table. The
// backend is a read index plus the bot opponent; no route here
// writes a match, a rating, or a stake.

import cors from "@fastify/cors";
import rateLimit from "@fastify/rate-limit";
import Fastify, { type FastifyInstance } from "fastify";
import type { Config } from "../config.js";
import type { Db } from "../db/pool.js";
import { registerBotRoutes } from "./routes/bots.js";
import { registerLeaderboardRoutes } from "./routes/leaderboard.js";
import { registerMatchRoutes } from "./routes/matches.js";
import { registerPlayerRoutes } from "./routes/players.js";

export interface HealthStatus {
  latestLedger: number;
  lag: number;
  gap: string | null;
}

export interface ServerDeps {
  config: Config;
  /** Index database; null serves /health and honest 503s. */
  db?: Db | null;
  /** Indexer status for GET /health. */
  health: () => Promise<HealthStatus>;
  logger?: boolean;
}

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
  }
}

export function buildServer(deps: ServerDeps): FastifyInstance {
  const app = Fastify({ logger: deps.logger ?? false });

  // The frontend is cross-origin in production. Only origins
  // named in CORS_ORIGINS get CORS headers; empty allows none.
  void app.register(cors, {
    origin: deps.config.corsOrigins.length > 0 ? deps.config.corsOrigins : false,
    methods: ["GET", "POST", "OPTIONS"],
  });
  void app.register(rateLimit, {
    max: deps.config.rateLimitMax,
    timeWindow: "1 minute",
    errorResponseBuilder: () => ({
      error: "rate_limited",
      message: "Too many requests — slow down and try again in a minute.",
    }),
  });

  app.setErrorHandler((cause, _request, reply) => {
    if (cause instanceof ApiError) {
      return reply
        .status(cause.status)
        .send({ error: cause.code, message: cause.message });
    }
    // The rate-limit plugin throws the errorResponseBuilder
    // object as-is, without a statusCode.
    if (
      typeof cause === "object" &&
      cause !== null &&
      "error" in cause &&
      cause.error === "rate_limited"
    ) {
      return reply.status(429).send({
        error: "rate_limited",
        message:
          "message" in cause && typeof cause.message === "string"
            ? cause.message
            : "Too many requests — slow down and try again in a minute.",
      });
    }
    const status =
      typeof cause === "object" &&
      cause !== null &&
      "statusCode" in cause &&
      typeof cause.statusCode === "number"
        ? cause.statusCode
        : 500;
    if (status === 400) {
      return reply.status(400).send({
        error: "bad_request",
        message: "That request was not well-formed.",
      });
    }
    app.log.error(cause);
    return reply.status(status).send({
      error: "internal_error",
      message: "The backend hit an unexpected error.",
    });
  });

  app.setNotFoundHandler((_request, reply) => {
    return reply.status(404).send({
      error: "not_found",
      message: "That endpoint does not exist.",
    });
  });

  // Routes register inside a plugin callback so the CORS and
  // rate-limit hooks (added when those plugins load) apply to
  // them; routes defined synchronously here would miss the
  // rate-limit hook.
  void app.register(async (instance) => {
    instance.get("/health", async () => deps.health());
    registerDataRoutes(instance, deps);
  });

  return app;
}

function registerDataRoutes(app: FastifyInstance, deps: ServerDeps): void {
  if (deps.db) {
    registerMatchRoutes(app, deps.db);
    registerPlayerRoutes(app, deps.db);
    registerLeaderboardRoutes(app, deps.db);
    registerBotRoutes(app, deps.db);
  } else {
    // No database configured: say so plainly instead of serving
    // empty lists dressed as live data.
    const unavailable = async () => {
      throw new ApiError(
        503,
        "backend_not_configured",
        "The CheckersMate backend has no database configured, so " +
          "listings are unavailable.",
      );
    };
    app.all("/matches/*", unavailable);
    app.all("/players/*", unavailable);
    app.all("/leaderboard", unavailable);
    app.all("/bot-games", unavailable);
    app.all("/bot-games/*", unavailable);
  }
}
