# Contributing to CheckersMate

CheckersMate is a wagered, turn-based checkers game on Stellar (Soroban).
P2P matches carry USDC stakes. Bot games are free, unrated and off-chain.
One shared guide for all four repos: checkersmate-contract,
checkersmate-frontend, checkersmate-backend, checkersmate-docs.

## How work is organised

- One issue, one scoped change. Do not bundle unrelated fixes.
- Issues use commit-style titles, complexity/type labels, and a body with
  Summary, Acceptance Criteria as checkboxes, and Tech Stack.
- Branch from `main`. Name the branch after the issue, in plain words.
- One PR per issue. Keep the PR body short: what changed, what was
  checked, what is still unvalidated.
- Never mention "Drips Stellar Wave" in a PR or issue.

## Before you open a PR

- Run the repo tests. Contract: `cargo test`. App and backend: the test
  commands in that repo's README. A PR with failing tests is not merged.
- Validate against a clean checkout where the change touches shared
  behaviour. Say which checks passed and which parts are unvalidated.
- Keep scope minimal. Do not refactor files the issue does not touch.

## Contract rules

- The contract is one contract, `CheckersGame`. Settlement, payout and
  the rating update happen atomically in one invocation. Do not split
  them across contracts.
- Stakes are USDC only. Only P2P matches are staked. Bots never touch
  the contract.
- Ratings are ELO, start 1000, K-factor 32, floored at 100. Rating
  brackets and stake caps are enforced in the contract, not the app:
  200-point brackets from 1000, accept only if the rating gap is 400
  or less, max stake capped by the lower-rated player's bracket
  (25% / 50% / 75% / 100% of global max stake).
- Time controls are 60 seconds to 7 days per move. Draw offers stay
  valid for 2 moves, then clear.
- Eight variants: English, International, Brazilian, Russian, Pool,
  Italian, Spanish, Turkish. First move follows each variant's
  tradition: dark first in English and Pool, light first in the rest.

## App and backend rules

- Frontend: Next.js 16, React 19, TypeScript, Tailwind. Wallet is
  Freighter only. The contract client lives in `packages/sdk`; do not
  call the contract from UI code directly.
- Backend: indexer subscribes to the contract events listed in the
  contract spec (`match_created`, `match_accepted`, `move_made`,
  `match_finished`, `rating_updated`, `draw_offered`, `draw_accepted`).
  API and bot engine are backend concerns, not contract state.
- Never put secrets, private keys or real wallet addresses in code,
  issues or PRs. Environment variables go in `.env.local`, never
  committed.

## Reporting a problem

- Bugs: open an issue with steps to reproduce, expected behaviour, and
  what actually happened.
- Security problems: do not open a public issue. See SECURITY.md.
