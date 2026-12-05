# Local keeper

For normal operation, run `pnpm bootstrap` against the existing Surfpool on port 8899 first. Tests that time-travel must use their own throwaway Surfpool; agents must never time-travel shared port 8899.

Create `keeper/.dev.vars` (gitignored) with `SOLANA_RPC_URL`, `KEEPER_SECRET_KEY` (the JSON byte array from the local keeper keypair), `DEMO_AUTHORITY_SECRET_KEY` (the JSON byte array from the local demo authority keypair), and a random `START_SECRET`. The demo authority signs only DEMO-SOL price steps; keeper actions continue to use the separate keeper key, and the admin key never belongs in the keeper environment. Set the same two Worker secrets for hosted runs. Optional `HISTORY_RPC_URL` serves `getSignaturesForAddress` and `getTransaction` (the event indexer and cover nonce recovery) when `SOLANA_RPC_URL` keeps no transaction history, as OrbitFlare devnet does; it defaults to `SOLANA_RPC_URL`. `CLUSTER` defaults to `localnet`; deployment addresses come from `deployments/localnet.json`. Other clusters fail closed until their deployment files are added.

Run `pnpm --filter @airbag/keeper dev`, then POST `/start` with the `x-start-secret` header. Missing or incorrect secrets return 401. Repeated starts preserve the existing alarm. GET `/health` returns the last attempted tick time in Unix milliseconds and each oracle's last recorded tape timestamp and age in seconds; never-observed feeds have null timestamps and ages. Ages use the chain clock plus elapsed wall time, so Surfpool time travel works without negative ages.

One SQLite Durable Object coordinates this deployment. Each alarm schedules the next alarm three seconds ahead before reading RPC. Decisions use the chain clock and the existing pure `decideTick`; assets without open covers are skipped. The keeper never sets DEMO prices. Failed reads and submissions are logged without raw errors (which can contain credentials), then retried from chain state next tick. Submitted signatures are logged; submission alone does not mean confirmed settlement.

Cover accounts omit their purchase nonce. The keeper recovers and validates it from successful purchase transactions, including CPI instructions, and caches it in SQLite. An RPC retaining the purchase history is required after a cold start. Owner token accounts are derived as aUSDC ATAs, matching the app and smoke script.

The compatibility date is 2026-12-04, the machine's UTC date during this check; Wrangler rejected 2026-12-05 as a future date. Wrangler is pinned. This ticket uses local mode only.

With the keeper running and no outstanding DEMO covers, run:

```sh
pnpm --filter @airbag/sdk exec tsx ../../keeper/scripts/local-check.ts
```

Run this check only with `SOLANA_RPC_URL` and the keeper pointing at an isolated fork. It uses local signers and transactions only, reuses the smoke script's funding and purchase flow, touches the first cover's limit using the separate DEMO authority, and time-travels for activation and expiry. It waits for the keeper to settle each cover and asserts payout, rent refund, unlocked funds and main-vault isolation. It sends no manual trigger or expire instruction. Leave the shared Surfpool running when stopping Wrangler.

The alarm also polls program signatures, fetches confirmed transactions oldest first,
and decodes their logs with the existing event decoder. SQLite retains signatures,
events and cover outcomes after accounts close. Each transaction's events, cover
updates and cursor commit atomically; missing transactions retry without advancing
past them. Failed transactions contribute no events. Indexing failures and keeper
action failures are handled independently.

Read API: `GET /covers?owner=<address>`, `GET /vault/0/activity?limit=50`
(vault 1 is DEMO; limit 0–100), and `GET /stats`. All three return JSON with
open CORS and `Cache-Control: public, max-age=5`; `GET /health` shares these headers. Token amounts and timestamps
are decimal strings to preserve integer precision. Each cover includes its purchase `nonce` as a decimal
string after verification against its PDA, including CPI purchases and loaded
addresses. Unverifiable nonces and older indexed covers return `nonce: null`.
History requires an RPC that retains program transactions. Stats aggregate retained events in memory for MVP
traffic; SQL rollups will be needed as history grows. See `T30-LOCAL-CHECK.md`
for the local paid-cover evidence.

`scripts/surfpool-up.sh` registers all six oracle accounts with `surfnet_streamAccount`. SOL Pyth and the three Chainlink feeds refresh on access; BTC/ETH Pyth may remain stale upstream. No oracle data is fabricated. Restart the fork after time-travel tests before testing live prices.

Volatility samples are independent of active covers: each real asset records the first valid price per chain-clock minute in SQLite, retaining 24 hours. Prefer fresh Pyth with confidence at most 2%, otherwise fresh Chainlink; normalize each to USD. Reject prices older than 120 seconds or more than 10 seconds ahead (remote clock skew). Gaps break the return series, so calculation uses the contiguous tail and needs at least two samples. Initial calculation runs as soon as ready; subsequent checks run hourly, clamp to 40–200%, and send only changes greater than 500 bps. Failed or unconfirmed updates retry on later ticks. `/health.volatility` exposes current on-chain bps, last computed realized bps, last successful check in chain seconds, retained sample count and latest sample time.

For an early repeat check, set `LOCAL_VOLATILITY_INTERVAL_SECONDS=15` in `.dev.vars` and restart Wrangler. This override requires a loopback RPC and localnet cluster; sample cadence and annualization stay at one minute. Remove it after the check. No extra HTTP route or deployment is needed.
