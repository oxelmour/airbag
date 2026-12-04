# T29 local Surfpool evidence

All transactions used localhost:8899 with the separate keeper signer. No devnet transaction or Cloudflare deployment. The existing fork was restarted to remove the clock offset left by T28 time travel, then bootstrapped; latest main bootstrap also restored faucet balances to 2 SOL and 1,000,000 aUSDC.

## Streaming

Registered all six oracle accounts with surfnet_streamAccount on Surfpool 1.7.0. SOL Pyth and all three Chainlink accounts now refresh; BTC/ETH Pyth remain frozen at publication time 1796183174 upstream. Initial streaming reads transiently returned missing accounts before remote fetch completed; subsequent ticks recovered. No oracle bytes were manufactured.

With Wrangler running, a real SOL cover let its tape grow from 165 to 228 entries (later 340). SOL Chainlink health age was 1 second. BTC/ETH cover purchases failed simulation with StalePrice (25), including bounded retries, so their tapes stayed at zero; all-three tape growth is not demonstrated. Their fresh Chainlink prices do produce volatility samples.

## Health and hourly job

Sample count growth through GET /health (timestamps are Unix milliseconds):

```json
[
  {
    "lastTickTime": 1796424190673,
    "volatility": [
      {
        "assetId": 0,
        "currentBps": 11012,
        "realizedBps": 11012,
        "lastChecked": 1796424186,
        "sampleCount": 12,
        "lastSampleTime": 1796424180
      },
      {
        "assetId": 1,
        "currentBps": 15241,
        "realizedBps": 15241,
        "lastChecked": 1796424186,
        "sampleCount": 7,
        "lastSampleTime": 1796424180
      },
      {
        "assetId": 2,
        "currentBps": 16121,
        "realizedBps": 16121,
        "lastChecked": 1796424186,
        "sampleCount": 7,
        "lastSampleTime": 1796424180
      }
    ]
  },
  {
    "lastTickTime": 1796424759500,
    "volatility": [
      {
        "assetId": 0,
        "currentBps": 20000,
        "realizedBps": 97372,
        "lastChecked": 1796424749,
        "sampleCount": 21,
        "lastSampleTime": 1796424720
      },
      {
        "assetId": 1,
        "currentBps": 20000,
        "realizedBps": 57000,
        "lastChecked": 1796424752,
        "sampleCount": 16,
        "lastSampleTime": 1796424720
      },
      {
        "assetId": 2,
        "currentBps": 20000,
        "realizedBps": 86113,
        "lastChecked": 1796424752,
        "sampleCount": 16,
        "lastSampleTime": 1796424720
      }
    ]
  }
]
```

Initial calculation sent finalized set_volatility updates for all real assets to 4,000 bps:

- SOL: SNT2hHgqdxzK2Pxz3GVC5MAwyMfrV5Tv7KxA4vagWzdTaiuAM2y779FDj3nQfq3FuwdYsHAws9HHztterQh6mG6
- BTC: 5AkESkUNpQWm6sFuz9izvXyBR2UtLMowCg6wjZR1vceEJ75MfyA9CazmkQFpHBof3pYZKVnocL4x9KP44v2CR3gR
- ETH: 2ybkFfGwg5G6ptrXMUuxeUzYPe8RnFDLDHaASsvA6p82siV8cWWxeG6pEzf518vxpS1F3vZdcyFY6GxtLqD6e3S6

getSignatureStatuses returned finalized with err:null for all three. Subsequent /health reads confirmed their on-chain values. Restarted Wrangler with LOCAL_VOLATILITY_INTERVAL_SECONDS=15 to exercise later checks early; minute samples stayed unchanged in cadence. Values subsequently rose with actual remote prices and clamped at 20,000 bps; lastChecked continued advancing while already at the clamp, correctly skipping redundant updates.

## Verification and self-review

pnpm install, pnpm typecheck, pnpm test and pnpm format:check passed after rebase onto origin/main. SDK 197 + keeper 55 + app 127 = 379 tests. Keeper tests exercise real SQLite sample deduplication, persistence across store construction, trim, gaps and scheduling; RPC snapshot checks the generated volatility instruction and signer/config/asset accounts. Existing synthetic-series test checks annualized 80% volatility.

Sequential self-review using code-review skill against origin/main and issue #30, as requested without helper agents: Standards checked documented scope, secret handling, SQL bindings, oracle identity/owner/length validation and existing SDK reuse; no outstanding blocking finding. Spec checked minute cadence, 24-hour retention, hourly gating, clamp and strict threshold, keeper signer, health, streaming evidence and local-only override; no outstanding blocking finding.

Limits: cold start computes with the available contiguous tail (at least two prices), so initial estimates are noisy; stale or missing feeds omit samples and gaps restart the return series. Fresh Pyth is preferred with Chainlink fallback, which can introduce source-switch differences. Production deployment, a full 24-hour live run and BTC/ETH tape growth were not checked.
