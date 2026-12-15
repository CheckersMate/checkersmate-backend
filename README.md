# CheckersMate Backend

![CheckersMate](assets/banner.png)

Indexer, API and bot engine for CheckersMate. No stakes and no ratings
live here — those are contract state. This service reads the chain and
serves the app. It never submits a transaction, never holds a key, and
never changes a match outcome.

## Maintainers

| Name | Contact |
| --- | --- |
| amutacharity6-cloud | [@amutacharity6-cloud](https://github.com/amutacharity6-cloud) on GitHub |

## Community

GitHub Issues in this repo.

## How it works

- Indexer: polls Soroban RPC `getEvents` for the `CheckersGame`
  contract — `match_created`, `match_accepted`, `match_cancelled`,
  `move_made`, `match_finished`, `rating_updated`, `draw_offered`,
  `draw_accepted` — and stores matches, moves and ratings in
  PostgreSQL 17. The cursor is persisted, so a restart resumes where
  it stopped; every handler is idempotent, keyed by the raw RPC event
  id, so reprocessing a batch changes nothing. The last few ledgers
  are re-checked each poll as a reorganisation guard. Polling backs
  off exponentially on RPC rate limits, and any coverage gap (events
  that fell out of RPC retention before indexing) is reported in
  `GET /health`, never hidden. The variant, board and deadline are
  not in the events, so handlers read them from `get_match`; status
  only ever transitions from events. The contract is the source of
  truth — the index is a read cache.
- API: open challenges, match detail, player profiles and history,
  leaderboard and health for the frontend, in the exact shapes its
  `BackendClient` expects. One error shape everywhere:
  `{ "error": <code>, "message": <plain words> }`. Reads are
  rate-limited per IP; CORS allows only the origins named in
  `CORS_ORIGINS`.
- Bot engine: free, unrated bot games in five ELO-labelled bands
  (1000 Beginner to 1800 Master). The human plays light; sessions
  persist in Postgres. Bots obey the same rules module as the
  contract — mandatory capture included — and never touch the
  contract, a rating, or a stake.

## API reference

| Endpoint | Description |
| --- | --- |
| `GET /health` | `{ latestLedger, lag, gap }` — indexer status |
| `GET /matches/open?variant=&min_stake=&max_stake=&sort=` | Open challenges; sort `newest` (default), `stake`, `creator_rating`; stakes in stroops |
| `GET /matches/:id` | One match with move list, board snapshot, rating changes |
| `GET /players/:address` | Rating, wins, losses, draws, matches played (defaults for unknown addresses) |
| `GET /players/:address/matches` | Match history, newest first, with result and rating change |
| `GET /leaderboard?limit=` | Players with at least one finished rated match, by rating |
| `POST /bot-games` | Create a practice session: `{ variant, band }` |
| `GET /bot-games/:id` | Session state |
| `POST /bot-games/:id/move` | Play a move: `{ path: [square, ...] }`; returns state after the bot reply |

No other endpoints. No endpoint writes a match, a rating, or a stake.

## Architecture

Backend + PostgreSQL 17 in Docker on an Oracle Cloud Always Free Arm VM
(Frankfurt), TLS via Cloudflare Tunnel, nightly backups to Oracle
Object Storage. Frontend: Cloudflare Workers. Full topology in
`checkersmate-docs`. Card-free fallback (Render + Supabase + Workers
cron indexer) is documented there if Oracle is unavailable.

Stack: Node 24, TypeScript 7.0.2, Fastify 5.12.9, pg 8.23.1,
@stellar/stellar-sdk 17.4.0, PostgreSQL 17. Migrations are plain SQL
in `src/db/migrations/`, applied in order at startup, never edited
after they have run anywhere.

## Quick start

```sh
pnpm install
cp .env.example .env   # fill in DATABASE_URL; CONTRACT_ID once deployed
pnpm build
pnpm start
```

Configuration is environment-only (see `.env.example`): `DATABASE_URL`,
`STELLAR_NETWORK` (`testnet` default; `mainnet` requires
`STELLAR_MAINNET_RPC_URL` — there is no SDF-run public mainnet RPC),
`STELLAR_RPC_URL`, `CONTRACT_ID` (empty until the contract is deployed:
the indexer stays off and `/health` says so), `INDEXER_START_LEDGER`,
`PORT`, `HOST`, `CORS_ORIGINS`, `RATE_LIMIT_MAX`. Never commit a real
`.env`.

## Tests

```sh
pnpm typecheck
pnpm lint
pnpm test
pnpm build
```

Tests never call a real network or database server: PostgreSQL runs
in-process via PGlite, executing the production migrations and
queries unchanged.

## Contributing

See CONTRIBUTING.md. Security reports: see SECURITY.md.
