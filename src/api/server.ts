// Fastify app: CORS, per-IP rate limiting, one error shape
// everywhere ({ error, message }), and the route table. The
// backend is a read index plus the bot opponent; no route here
// writes a match, a rating, or a stake.

import cors from "@fastify/cors";
import rateLimit from "@fastify/rate-limit";
import Fastify, { type FastifyInstance } from "fastify";
import type { Config } from "../config.js";

export interface HealthStatus {
  latestLedger: number;
  lag: number;
  gap: string | null;
}

export interface ServerDeps {
  config: Config;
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

  app.get("/health", async () => deps.health());

  return app;
}
