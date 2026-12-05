# T30 local indexer evidence

On 5 December 2026, a separate Surfpool fork on 19999/20000 was deployed and bootstrapped, then the SDK smoke CLI ran against it. The shared 8899 clock was never advanced. A local Wrangler Worker on 8788 polled the isolated fork and served the following responses after both cover accounts had closed.

Buyer: `5AsKtJr1RSZjcPZSSETYLnoRFrCNWy3gcJGzvra3xj7x`. Paid cover: `AnfpF76gYLsxT9LmX86YrQy2iUEtETpc3heimSiFnBwV`. Trigger transaction: `4iSGaUd6SGWAwJm5AifXzepUryubF17BY6EArDgo4NPybwk35A9QTvnwwMZ7XLpYZfijLoZdmJrhnkgqUAS3GQc2`.

The smoke asserted a 10 aUSDC payout, two 0.1 aUSDC premiums, rent returned on expiry, no locked funds remaining, and an unchanged main vault. Recorded deposit, buy, trigger and expiry logs are checked by Vitest in `events-recorded.test.ts`; SQLite tests check restart persistence and signature deduplication. Polling tests cover missing transactions, failed transactions, ordering and pagination.

All four responses were HTTP 200 with open CORS and five-second caching. No devnet transactions or Worker deployment were performed.

```json
{
  "/covers?owner=5AsKtJr1RSZjcPZSSETYLnoRFrCNWy3gcJGzvra3xj7x": {
    "status": 200,
    "cache": "public, max-age=5",
    "cors": "*",
    "body": [
      {
        "address": "6NTsnjhGv15v73ZmFnCEFNd763nszNEHMgGraycbh3kM",
        "owner": "5AsKtJr1RSZjcPZSSETYLnoRFrCNWy3gcJGzvra3xj7x",
        "asset": "3T1k5v4F3zu9UhwGEd3YjBAR18ZgnwMadEiZpfPjvY92",
        "side": 0,
        "limit": "147000000",
        "payout": "10000000",
        "premium": "100000",
        "startTs": "1796432628",
        "expiryTs": "1796432928",
        "state": "expired",
        "outcome": "expired"
      },
      {
        "address": "AnfpF76gYLsxT9LmX86YrQy2iUEtETpc3heimSiFnBwV",
        "owner": "5AsKtJr1RSZjcPZSSETYLnoRFrCNWy3gcJGzvra3xj7x",
        "asset": "3T1k5v4F3zu9UhwGEd3YjBAR18ZgnwMadEiZpfPjvY92",
        "side": 0,
        "limit": "147000000",
        "payout": "10000000",
        "premium": "100000",
        "startTs": "1796432506",
        "expiryTs": "1796432806",
        "state": "triggered",
        "outcome": "paid",
        "triggeredAt": "1796432507",
        "triggerPrice": "146706000"
      }
    ]
  },
  "/stats": {
    "status": 200,
    "cache": "public, max-age=5",
    "cors": "*",
    "body": {
      "uniqueBuyers": 1,
      "coversBought": 2,
      "premiums": "200000",
      "payouts": "10000000",
      "lpDeposits": "110000000000",
      "byAsset": {
        "3T1k5v4F3zu9UhwGEd3YjBAR18ZgnwMadEiZpfPjvY92": {
          "coversBought": 2,
          "premiums": "200000",
          "payouts": "10000000"
        }
      }
    }
  },
  "/vault/0/activity?limit=50": {
    "status": 200,
    "cache": "public, max-age=5",
    "cors": "*",
    "body": [
      {
        "signature": "3MVzBkH5wudBGwvqm2Bm6CVM4QYhcLn7REsjvkdniuK2DBDYhbQkT6s5rcaoK9sF4AkMtxnvCw9Tx3167VKFN7N3",
        "eventIndex": 0,
        "event": {
          "type": "deposit",
          "vault": "BLyhdHR59a8pe2jrqsn9aWgS9k4pukvzB94AwrA8eKuV",
          "owner": "ELVo1cXsrwyFvzTdadGC1QL42roe9hnvqrFha8dWMfpN",
          "amount": "100000000000",
          "shares": "100000000000"
        }
      }
    ]
  },
  "/vault/1/activity?limit=50": {
    "status": 200,
    "cache": "public, max-age=5",
    "cors": "*",
    "body": [
      {
        "signature": "2imVP8fd3pnxpApcTZZLRj1tJcT7o8rU85BU4BtA9gZS6hFzBwnaydqs3jWCNdREUNw3PJ3km4Wj3R86BByRRyeB",
        "eventIndex": 0,
        "event": {
          "type": "coverExpired",
          "cover": "6NTsnjhGv15v73ZmFnCEFNd763nszNEHMgGraycbh3kM",
          "owner": "5AsKtJr1RSZjcPZSSETYLnoRFrCNWy3gcJGzvra3xj7x"
        }
      },
      {
        "signature": "3B329m99fKEsKqF2EbfpSF4ytzLAr3RWA3VbzrD3gDqd9H2KjuQB7W8WqP5vFngNcDKEK1rad1fKBB7heUoRvNi9",
        "eventIndex": 0,
        "event": {
          "type": "coverBought",
          "cover": "6NTsnjhGv15v73ZmFnCEFNd763nszNEHMgGraycbh3kM",
          "owner": "5AsKtJr1RSZjcPZSSETYLnoRFrCNWy3gcJGzvra3xj7x",
          "asset": "3T1k5v4F3zu9UhwGEd3YjBAR18ZgnwMadEiZpfPjvY92",
          "side": 0,
          "limit": "147000000",
          "payout": "10000000",
          "premium": "100000",
          "startTs": "1796432628",
          "expiryTs": "1796432928"
        }
      },
      {
        "signature": "4iSGaUd6SGWAwJm5AifXzepUryubF17BY6EArDgo4NPybwk35A9QTvnwwMZ7XLpYZfijLoZdmJrhnkgqUAS3GQc2",
        "eventIndex": 0,
        "event": {
          "type": "coverTriggered",
          "cover": "AnfpF76gYLsxT9LmX86YrQy2iUEtETpc3heimSiFnBwV",
          "owner": "5AsKtJr1RSZjcPZSSETYLnoRFrCNWy3gcJGzvra3xj7x",
          "payout": "10000000",
          "price": "146706000",
          "ts": "1796432507",
          "source": 2
        }
      },
      {
        "signature": "3FjrziJgSBM9eUbe1JqtwtATXdert2QhbvwM1GiRrD1kig3PtS8Wqafk7uH2ky4TPxe1bi5RzSfm3YEhSneUrYsU",
        "eventIndex": 0,
        "event": {
          "type": "coverBought",
          "cover": "AnfpF76gYLsxT9LmX86YrQy2iUEtETpc3heimSiFnBwV",
          "owner": "5AsKtJr1RSZjcPZSSETYLnoRFrCNWy3gcJGzvra3xj7x",
          "asset": "3T1k5v4F3zu9UhwGEd3YjBAR18ZgnwMadEiZpfPjvY92",
          "side": 0,
          "limit": "147000000",
          "payout": "10000000",
          "premium": "100000",
          "startTs": "1796432506",
          "expiryTs": "1796432806"
        }
      },
      {
        "signature": "2omuBycuHPyWSEwzF1Zjr1Yw9bpuMe61MCV84rBmuijj2UE6v8WTzwSpxioZ16KB25YC9LhC5b3YmM68quRq5Ghz",
        "eventIndex": 0,
        "event": {
          "type": "deposit",
          "vault": "ANaBDgwY29absL4PkzygNS2RzzCn5tm9CQ8nigEPY72J",
          "owner": "ELVo1cXsrwyFvzTdadGC1QL42roe9hnvqrFha8dWMfpN",
          "amount": "10000000000",
          "shares": "10000000000"
        }
      }
    ]
  }
}
```
