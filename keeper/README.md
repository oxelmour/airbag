# Local keeper

Run `pnpm bootstrap` against the existing Surfpool on port 8899 first. Do not start a second Surfpool instance.

Create `keeper/.dev.vars` (gitignored) with `SOLANA_RPC_URL`, `KEEPER_SECRET_KEY` (the JSON byte array from the local keeper keypair) and a random `START_SECRET`. Never put the admin or demo authority key in the keeper environment. `CLUSTER` defaults to `localnet`; deployment addresses come from `deployments/localnet.json`. Other clusters fail closed until their deployment files are added.

Run `pnpm --filter @airbag/keeper dev`, then POST `/start` with the `x-start-secret` header. Missing or incorrect secrets return 401. Repeated starts preserve the existing alarm. GET `/health` returns the last attempted tick time in Unix milliseconds and each oracle's last recorded tape timestamp and age in seconds; never-observed feeds have null timestamps and ages. Ages use the chain clock plus elapsed wall time, so Surfpool time travel works without negative ages.

One SQLite Durable Object coordinates this deployment. Each alarm schedules the next alarm three seconds ahead before reading RPC. Decisions use the chain clock and the existing pure `decideTick`; assets without open covers are skipped. The keeper never sets DEMO prices. Failed reads and submissions are logged without raw errors (which can contain credentials), then retried from chain state next tick. Submitted signatures are logged; submission alone does not mean confirmed settlement.

Cover accounts omit their purchase nonce. The keeper recovers and validates it from successful purchase transactions, including CPI instructions, and caches it in SQLite. An RPC retaining the purchase history is required after a cold start. Owner token accounts are derived as aUSDC ATAs, matching the app and smoke script.

The compatibility date is 2026-12-04, the machine's UTC date during this check; Wrangler rejected 2026-12-05 as a future date. Wrangler is pinned. This ticket uses local mode only.

With the keeper running and no outstanding DEMO covers, run:

```sh
pnpm --filter @airbag/sdk exec tsx ../../keeper/scripts/local-check.ts
```

This uses local signers and transactions only, reuses the smoke script's funding and purchase flow, touches the first cover's limit using the separate DEMO authority, and time-travels for activation and expiry. It waits for the keeper to settle each cover and asserts payout, rent refund, unlocked funds and main-vault isolation. It sends no manual trigger or expire instruction. Leave Surfpool running when stopping Wrangler.

Forked oracle accounts may stay frozen after cloning. The local check does not manufacture oracle updates: null live-feed observations and stale publication times must be reported honestly. Refreshing devnet feeds and deployment are separate work.
