# Airbag

Wick insurance for Solana perp traders, built for the Solana "Perps and Prediction Markets" hackathon (submission deadline 8 Dec 2026, 16:00 ET). Product decisions live in `docs/airbag-decisions.md`; read it before changing behaviour.

## Packages

Each package has a skill; load it before working there.

| Path | What | Skill |
|---|---|---|
| `programs/airbag/` | On-chain program (Pinocchio, Rust) | `airbag-program` |
| `app/` | SvelteKit web app, faucet, RPC proxy, position import (Vercel) | `airbag-app` |
| `keeper/` | Cloudflare Worker + Durable Object (observe, trigger, expire, indexer) | `airbag-keeper` |
| `packages/sdk/` | Codama client, PDA helpers, premium math, DEX adapters | `airbag-sdk` |

Program build: `cd programs/airbag && cargo build-sbf`.

## Secrets

Keypairs, RPC URLs, and API keys come from env vars (`.env`, `.dev.vars`, Vercel env, Worker secrets) and stay out of git. The Solana RPC endpoint is the team's own devnet RPC, provided through env only.

## Agent skills

### Issue tracker

Issues live in GitHub Issues for oxelmour/airbag, managed with the `gh` CLI. See `docs/agents/issue-tracker.md`.

### Triage labels

Default vocabulary: needs-triage, needs-info, ready-for-agent, ready-for-human, wontfix. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: `GLOSSARY.md` and `docs/adr/` at the repo root. See `docs/agents/domain.md`.

### Parallel agents

Several agents work the tickets at once, one lane each. See `docs/agents/runbook.md` before picking a ticket.
