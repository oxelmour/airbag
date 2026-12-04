# Airbag

Wick insurance for Solana perp traders. Product rules are in
[docs/airbag-decisions.md](docs/airbag-decisions.md).

## Local bootstrap

From the repository root, install dependencies with `pnpm install`. Start
Surfpool with `./scripts/surfpool-up.sh`, then run:

```sh
SOLANA_RPC_URL=http://127.0.0.1:8899 pnpm bootstrap
```

If Surfpool is already running, reuse it. **Surfpool loses state when stopped:**
after restarting it, run the bootstrap again. The startup script builds and
deploys the program; bootstrap creates the remaining accounts. See
[program setup](programs/airbag/README.md#local-surfpool-fork).

Bootstrap uses `SOLANA_RPC_URL` (default `http://127.0.0.1:8899`) and
`AIRBAG_CLUSTER` (default `localnet`, also accepts `devnet`). Localnet requires a
loopback endpoint; the genesis hash check rejects mainnet even behind a custom
endpoint. Devnet execution is reserved for the owner in #98.

Keypairs default to `~/.config/solana/`:

| Environment variable         | Filename                 | Role                                                |
| ---------------------------- | ------------------------ | --------------------------------------------------- |
| `DEPLOYER_KEYPAIR_PATH`      | `id.json`                | Admin, upgrade authority, payer, mint authority, LP |
| `AIRBAG_KEEPER_KEYPAIR_PATH` | `airbag-keeper.json`     | Keeper                                              |
| `AIRBAG_DEMO_KEYPAIR_PATH`   | `airbag-demo.json`       | Demo authority                                      |
| `AIRBAG_MINT_KEYPAIR_PATH`   | `airbag-ausdc-mint.json` | Stable aUSDC mint                                   |

Bootstrap generates the mint keypair once, with private file permissions, and
reuses it on subsequent runs and clusters. Preserve it across Surfpool restarts
and the later devnet deployment. Keep all keypair files outside the repository.

It creates 6-decimal aUSDC, Config, SOL/BTC/ETH/DEMO-SOL assets, four fully grown
2,048-entry tapes, and separate main/demo vaults. Initial volatility is
80%/50%/65%/80%. The admin deposits 100,000 aUSDC into main and 10,000 into demo
through the normal LP instruction. Minting and each deposit are atomic.
An existing admin LP position marks the seed as complete; subsequent runs do
not top up vaults after claims or withdrawals or reset keeper volatility.
Do not run multiple bootstrap processes concurrently.

The script reads back Config, vault balances/shares and tape headers, and prints
transaction count and SOL spent. A second run should end with `No changes; SOL
spent: 0`. Failed/interrupted runs can be rerun, including partially grown tapes.

Public addresses live in `deployments/localnet.json` (or
`deployments/<AIRBAG_CLUSTER>.json`), without endpoints or key material.
The SDK exports `localnetDeployment` for app/keeper consumers. Commit the public
manifest after bootstrapping a new cluster; no faucet or keeper wiring is
included here.
