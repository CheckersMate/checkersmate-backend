# CheckersMate Backend

![CheckersMate](assets/banner.png)

Indexer, API and bot engine for CheckersMate. No stakes and no ratings
live here — those are contract state. This service reads the chain and
serves the app.

## Maintainers

| Name | Contact |
| --- | --- |
| amutacharity6-cloud | [@amutacharity6-cloud](https://github.com/amutacharity6-cloud) on GitHub |

## Community

GitHub Issues in this repo.

## How it works

- Indexer: subscribes to contract events — `match_created`,
  `match_accepted`, `move_made`, `match_finished`, `rating_updated`,
  `draw_offered`, `draw_accepted` — and stores matches, moves and
  ratings in PostgreSQL 17.
- API: match history, ratings, profiles and open challenges for the
  frontend.
- Bot engine: free, unrated bot games in ELO bands. Bots never touch
  the contract and never carry stakes.

## Architecture

Backend + PostgreSQL 17 in Docker on an Oracle Cloud Always Free Arm VM
(Frankfurt), TLS via Cloudflare Tunnel, nightly backups to Oracle
Object Storage. Frontend: Cloudflare Workers. Full topology in
`checkersmate-docs`. Card-free fallback (Render + Supabase + Workers
cron indexer) is documented there if Oracle is unavailable.

## Quick start

```sh
npm install
npm run dev
```

Set the database URL and contract address in `.env.local` (never
commit it). Node v24.22.1 or later.

## Contributing

See CONTRIBUTING.md. Security reports: see SECURITY.md.
