---
name: airbag-keeper
description: Airbag keeper in keeper/ (Cloudflare Worker + Durable Object). Use when writing the observe/trigger/expire loop, volatility updates, the event indexer, the /health endpoint, or wrangler config.
---

# Airbag keeper (Cloudflare Durable Object)

Load these before writing code:
- `durable-objects` skill for alarms, SQLite storage, and limits.
- `solana-dev` skill, `references/kit/`, for building and sending transactions with `@solana/kit`.

## Loop (one alarm tick, every 3 s)

1. Read the 6 feed accounts (SOL/BTC/ETH × Pyth/Chainlink) in one `getMultipleAccounts` call.
2. If a feed has a new `publish_time` and its asset has active covers, add it to one `observe` transaction.
3. Trigger covers whose barrier was touched; expire covers past expiry.
4. Re-arm the alarm before doing slow work, so one failed tick never stops the loop.

## Rules

- Alarms run at least once and may repeat. Every on-chain action is safe to repeat: the program rejects duplicate `observe`, and `trigger`/`expire` on a closed cover is a no-op the keeper tolerates.
- The keeper key and RPC URL are Worker secrets (`wrangler secret put`), never in `wrangler.jsonc` or the repo. Local dev uses `.dev.vars` (git-ignored).
- The keeper key can only call `observe`, `trigger`, `expire`, `set_volatility`. It never holds admin authority.
- Volatility written on-chain is clamped to 40–200% before sending; the program clamps again.
- Indexer: decode program events from transaction logs into Durable Object SQLite; serve history, stats, and `/health` (last observe per feed) as JSON.
- Stay inside the Workers Free limits: ~28.8k alarm invocations per day out of 100k.
