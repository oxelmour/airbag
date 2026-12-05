# F20 local purchase nonce evidence

Checked on 5 December 2026 with local Wrangler on port 8788 and Surfpool RPC
`http://localhost:8899`. The SDK bought a DEMO-SOL cover with nonce
`9007199254740993` (above JavaScript's safe integer range), after successful
simulation. No clock changes, devnet or mainnet transactions, or deployment.
Signer secrets were read from the local WSL Solana config; Worker secrets stayed
in gitignored `.dev.vars`. Wrangler was stopped after the check.

Purchase signature:
`5awgZ7hureU1kGtNcbeZB5975fJSETD7isicH5XM77bp8U3ffPoF7hpPkMti79tWDM7NpBTxzQRAVHkTt81yA1XM`.

`GET http://localhost:8788/covers?owner=HTJCBebPqJGfC1QQWSaq8uDUGNEUmzjRL6ZwoMMFcwok`
returned HTTP 200, including after restarting Wrangler with the same persisted
index:

```json
[
  {
    "address": "CFMUMt8an22SVieosAqJwCxamcoyb7ETTEfrCdbqS3xL",
    "owner": "HTJCBebPqJGfC1QQWSaq8uDUGNEUmzjRL6ZwoMMFcwok",
    "asset": "3T1k5v4F3zu9UhwGEd3YjBAR18ZgnwMadEiZpfPjvY92",
    "side": 0,
    "limit": "14700000000",
    "payout": "10000000",
    "premium": "100000",
    "startTs": "1796436929",
    "expiryTs": "1796437229",
    "nonce": "9007199254740993",
    "state": "open",
    "outcome": "pending"
  }
]
```

The purchase indexing test failed before implementation because `nonce` was
missing. Vitest now covers verified top-level and CPI purchases with loaded
addresses, mismatched PDAs, missing instructions and other programs, persistence
through settlement and restart, legacy payloads returning null, and HTTP output.
