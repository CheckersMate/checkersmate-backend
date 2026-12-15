import { defineConfig } from "vitest/config";

// Tests never call a real network or a real database server:
// Postgres runs in-process via PGlite (see test/helpers.ts).
export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    testTimeout: 30_000,
    // PGlite (in-process Postgres) startup in a beforeEach hook
    // can take over 10s under parallel load.
    hookTimeout: 60_000,
  },
});
