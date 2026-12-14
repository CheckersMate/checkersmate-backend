# Security Policy

## Supported versions

CheckersMate is pre-release. There is no released version yet. Security
reports are accepted against `main` of any of the four repos.

## Reporting a vulnerability

Do not open a public issue for a security problem.

Report it privately through GitHub private vulnerability reporting on
the affected repo (Security tab → Report a vulnerability), or contact
[@amutacharity6-cloud](https://github.com/amutacharity6-cloud) on
GitHub. Non-sensitive reports can go through GitHub Issues.

Include: which repo and file, what the problem is, steps to reproduce,
and the impact you see. A fix is prioritised by whether funds or
ratings can be moved incorrectly.

## Scope

In scope: the Soroban contract (`checkersmate-contract`), the frontend
and SDK (`checkersmate-frontend`), the indexer, API and bot engine
(`checkersmate-backend`), and the docs (`checkersmate-docs`).

Out of scope: Stellar itself, the USDC Stellar Asset Contract, Freighter,
and third-party hosting (Cloudflare, Oracle Cloud, Render, Supabase).
Report problems in those to their own vendors.

## Audit status

The contract is unaudited. Do not stake more than you can afford to
lose. Stakes are capped at 10 USDC per player by the contract, and are
real USDC on mainnet once deployed; testnet first, mainnet only after
the testnet flow is proven.
