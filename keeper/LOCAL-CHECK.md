# T28 local Surfpool evidence

All transactions ran against the existing local Surfpool at port 8899. No deployment, devnet transaction, oracle mutation, or program change was made.

## Alarm and forked feeds

Authenticated POST /start returned 200; unauthenticated POST returned 401. Alarms continued every roughly three seconds through Wrangler reloads.

Two snapshots 206 seconds apart had identical six oracle publication times and SOL/BTC/ETH tape counts `[0, 0, 0]`. Pyth timestamps: SOL 1796415418, BTC and ETH 1796183174. Chainlink timestamps: SOL 1796419866, BTC 1796419867, ETH 1796419868. The fork does not refresh these accounts. There were no open covers for these assets, so decideTick correctly skipped observation. Continuous live-feed tape growth and Chainlink ages under ten seconds were **not demonstrated**; those need refreshed feeds and real-asset covers. No feed data was faked. The Vitest RPC snapshot test verifies covered-asset observe transaction construction and recovery after NothingNew.

## Automatic DEMO settlement

Reproducible command: `pnpm --filter @airbag/sdk exec tsx ../../keeper/scripts/local-check.ts` with Wrangler running and /start armed. The script reuses the smoke flow, sets DEMO to $150, buys a long cover at $147, advances past activation, and sets the price exactly to the limit with the separate DEMO signer. It waits for the keeper to trigger, then buys another cover and advances beyond expiry without touching its limit. There are no manual trigger or expire instructions in this script.

Final run keeper trigger: `2keT4jVm9QcfWK6ke854SFB4Jm6hdnv9BqXxafjbzGqftnQ9bpd1287b7inZYFNasLDXs8f2Gj8bz9mn2kPX7hoo`.

Final run keeper expire: `5AGQQ7WbkfezuaQWcciQ7TeBGoyDQQYDJEYX6jBjqrhjvvKsj7tbhaM4qiiuDMRgCf7b643Ppkhz1reej9zgkQcW`.

Assertions passed: 10 aUSDC payout, 0.1 aUSDC premium each, buyer ends at 109.8 aUSDC, both covers closed, 1,209,040 lamports rent returned on expiry, zero locked funds, and main vault unchanged at 100,000 aUSDC. DEMO vault moved from 9,931.1 to 9,921.3 aUSDC, matching premiums minus payout.

## Health

GET /health returned 200 and lastTickTime advanced. Live feeds had null lastObservedTimestamp/ageSeconds because nothing was observed. DEMO reported a recorded timestamp and age. Ages use chain time, so Surfpool time travel is reflected rather than producing negative ages.

```json
{
  "lastTickTime": 1796421012253,
  "feeds": [
    {
      "assetId": 0,
      "source": "pyth",
      "lastObservedTimestamp": null,
      "ageSeconds": null
    },
    {
      "assetId": 0,
      "source": "chainlink",
      "lastObservedTimestamp": null,
      "ageSeconds": null
    },
    {
      "assetId": 1,
      "source": "pyth",
      "lastObservedTimestamp": null,
      "ageSeconds": null
    },
    {
      "assetId": 1,
      "source": "chainlink",
      "lastObservedTimestamp": null,
      "ageSeconds": null
    },
    {
      "assetId": 2,
      "source": "pyth",
      "lastObservedTimestamp": null,
      "ageSeconds": null
    },
    {
      "assetId": 2,
      "source": "chainlink",
      "lastObservedTimestamp": null,
      "ageSeconds": null
    },
    {
      "assetId": 3,
      "source": "demo",
      "lastObservedTimestamp": 1796421941,
      "ageSeconds": 1348
    }
  ]
}
```

## Checks and self-review

pnpm install, pnpm typecheck, pnpm test, pnpm format:check and git diff --check passed. Tests: SDK 195, keeper 54, app 108 (357 total). No Rust checks: programs/ is unchanged.

Sequential self-review against origin/main and issue #29 (no helper agents): Standards review checked secret handling, account ownership/discriminators/lengths, authority separation, existing SDK reuse and scope. Spec review checked re-arm order, SQLite binding, account filters, pure decisions, all three builders, nonce recovery, repeat-safe submissions and health/start routes. No blocking code findings remain. Limits: fork feeds do not refresh; settlement requires RPC purchase history after cold start and an owner aUSDC ATA; other cluster deployment files and Cloudflare deployment are deferred.
