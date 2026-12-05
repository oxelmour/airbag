# Airbag program

Pinocchio on-chain skeleton for Airbag, wick insurance for Solana perp traders.
`initialize_config` creates the `config` PDA with protocol authorities and bounded
defaults. The payer must sign as the upgrade authority recorded in the canonical,
loader-owned ProgramData account, supplied read-only after the System program.
Admin, keeper, and demo authority must be nonzero. Config and Asset initialization
accept pre-funded empty System-owned PDAs. Asset IDs 0–2 require oracle kind;
ID 3 requires demo kind. Insurance operations are not implemented yet. Instruction `0` remains a
stateless placeholder that emits an empty `PlaceholderEvent` via authenticated
self-CPI; `228` is the internal event receiver. Ordinary instructions use a one-byte
discriminator. Event CPI retains the template's eight-byte Anchor-compatible
prefix plus one-byte event type. The event authority PDA must sign the self-CPI.
`AirbagError::InvalidEventAuthority` maps to custom error code `0`.

Airbag-owned accounts use a shared one-byte type discriminator at byte offset 0;
`AccountDiscriminator` assigns each account type a unique value. Config uses value
`1`, followed by its fixed-width fields in declaration order, little-endian for
integers, and without Rust alignment padding. Its protocol defaults are 25% premium
margin, 25% exposure cap, 40–200% volatility, 120-second staleness and activation
delay, 1% minimum distance, 0.10 aUSDC minimum premium, 1,000 aUSDC maximum payout,
15-minute to 7-day windows, and a 5-minute demo window.

The program will remain upgradeable during the hackathon. It is deployed only to
the local Surfpool fork; no devnet or mainnet deployment is part of this setup.

## Vault initialization (T09)

`initialize_vault(vault_id, mint)` (instruction discriminator `8`) is admin-only.
Vault `0` is the main vault; vault `1` is the separate DEMO vault. It accepts any
initialized six-decimal standard SPL Token mint, with no address restriction
(aUSDC on devnet). Token-2022 is not supported.

Accounts, in order: admin (signer, writable, pays rent), Config, vault (writable),
mint account, custody token account (writable), System program, SPL Token program.
The instruction payload after the discriminator is `vault_id: u8, mint: Address`;
the mint argument must match the supplied mint account.

The vault PDA uses `[b"vault", &[vault_id]]`; its custody PDA uses
`[b"vault_token", &[vault_id]]`, both under the Airbag program. Custody is a
165-byte SPL Token account with the vault PDA as its token authority. Vault state
uses discriminator `3` and 155 unpadded bytes: `vault_id`, `mint`, `token_account`,
`total_shares: u128`, `locked: u64`, `locked_by_asset_side: [[u64; 2]; 4]`, and
`bump`. All shares and locks start at zero. Assets are indexed SOL, BTC, ETH, DEMO;
the inner dimension is long/short. Vault value is the live custody token balance,
not a cached field; premiums can therefore increase it directly. Initializing an
existing vault fails without resetting its state. Pre-funded, empty System-owned
PDAs are topped up only to the required rent before allocation and assignment.

## LP deposits (T10)

`deposit(amount: u64)` (instruction discriminator `9`) transfers raw SPL Token
units from the signing owner's token account into vault custody. Accounts, in
order: owner (signer, writable, pays position rent), vault (writable), LP position
(writable), owner token account (writable), vault token account (writable), System
program, SPL Token program, event authority, Airbag program.

The LP position PDA uses `[b"lp", vault, owner]`. It is created on first deposit,
including when the empty System-owned PDA was pre-funded. It uses discriminator
`4` and 82 unpadded bytes: `owner`, `vault`, `shares: u128`, `bump`. Subsequent
deposits accumulate shares in the existing account without paying rent again.

When `total_shares == 0`, new shares equal the raw amount (100 aUSDC with six
decimals gives 100,000,000 shares). Otherwise, new shares are
`floor(amount * total_shares / custody_balance)` using the balance before the
transfer and checked u128 arithmetic. Zero amounts, zero rounded shares and
nonempty share supplies with zero custody value fail without moving funds.
Deposits do not change locked amounts and do not depend on the purchase pause.

The authenticated event self-CPI carries event type `1` followed by
`vault: Address, owner: Address, amount: u64, shares: u128`, in declaration order
with little-endian integers. The receiver also writes the type and payload to a
base64 `Program data:` log. The IDL exposes its payload as `DepositEvent`.

## LP withdrawals (T11)

`withdraw(shares: u128)` (instruction discriminator `10`) burns the signing
owner's LP shares for `floor(shares * custody_balance / total_shares)` raw token
units. Accounts, in order: owner (signer, writable, receives position rent), vault
(writable), LP position (writable), owner token account (writable), vault token
account (writable), SPL Token program, event authority, Airbag program. The
destination must belong to the owner and use the vault mint. The validated vault
PDA signs the SPL Token transfer.

The payout cannot exceed `custody_balance - locked`; an excess returns
`AirbagError::InsufficientUnlocked` (custom code `6`) without changing balances or
shares. Locks and per-asset/side exposure remain unchanged. There is no waiting
period or Config account dependency, so withdrawals work while purchases are
paused. Zero shares and shares above the owner's balance are rejected; nonzero
shares redeeming to zero token units may still be burned.

Partial withdrawals decrease both LP shares and total shares. At zero remaining
shares, all position lamports return to the owner, its data is zeroed and removed,
and its owner is reset to the System program. Withdraw event type `2` uses the
same authenticated self-CPI and log encoding as deposits, with
`vault: Address, owner: Address, amount: u64, shares: u128` exposed in the IDL as
`WithdrawEvent`.

## Cover trigger (T21)

`trigger(nonce: u64)` (instruction discriminator `16`) lets any signer settle a
purchased cover. The nonce is the original purchase nonce, supplied only to
recompute `[b"cover", owner, nonce]` with the cover's stored bump; the existing
Cover layout is unchanged.

Accounts, in order: caller (signer), cover (writable), vault (writable), cover
owner (writable, receives rent), owner's token account (writable), vault custody
(writable), price tape, SPL Token program, event authority, Airbag program. The
owner need not sign. The token destination must use the vault mint and have the
cover owner as its SPL Token authority. Tape, token program, event authority and
Airbag program must be read-only.

The cover must be active and the current clock at or after its start; otherwise
`NotActive` (custom code `33`) is returned. The asset's tape PDA is scanned over
its populated slots, including a wrapped ring. Any retained Pyth (`0`), Chainlink
(`1`) or Demo (`2`) entry in the inclusive `[start_ts, expiry_ts]` interval can
qualify: price at or below the limit for long covers, at or above for short.
`NoTouch` (custom code `32`) leaves all state and balances unchanged when no entry
qualifies. A historical touch remains claimable after expiry while retained in
the tape. Config is not required, so purchase pause cannot block settlement.

The vault PDA signs the exact payout transfer. Total locked funds and the cover's
asset/side exposure decrease by the payout; LP shares and other exposure stay
unchanged. The cover is marked triggered (the paid state), then zeroed and closed
with all rent returned to the owner. Authenticated event type `4`, exposed as
`CoverTriggeredEvent`, carries `cover: Address, owner: Address, payout: u64,
price: u64, ts: i64, source: u8` in that order with little-endian integers, and is
also logged through the same `Program data:` encoding as deposits.

## DEMO-SOL prices (T23)

`set_demo_price(price: u64)` (discriminator `18`) appends a positive USD x 1e8
price with the current clock timestamp and Demo source (`2`). Accounts, in order:
demo authority (signer), Config, Asset, price tape (writable), event authority,
Airbag program. The signer must match `Config.demo_authority`; the asset must be
DEMO-SOL (`asset_id = 3`, demo kind), with its vault set to the vault `1` PDA.
`buy_cover` already reads this tape and requires the separate DEMO vault.

`simulate_wick(nonce: u64)` (discriminator `19`) accepts any signer. Accounts, in
order: caller (signer), cover (writable), Asset, price tape (writable), event
authority, Airbag program. The original purchase nonce validates the cover PDA.
The cover must belong to DEMO-SOL and its DEMO vault, have active state, and
satisfy `start_ts <= now < expiry_ts`. The instruction appends a Demo price 0.2%
past its limit (below for long, above for short), rounded away from the limit to
the next price unit. Unrepresentable or zero prices fail with checked arithmetic.
Only `trigger` pays the cover; simulation moves no tokens.

Cover is now 110 bytes: `demo_wick_simulated: bool` occupies byte `108`, before
the bump at byte `109`. New covers start with this flag false; successful
simulation sets it permanently, preventing a second wick even after tape wrap.
Existing 109-byte covers need to be settled before upgrading to this layout.
Both instructions use the fully allocated tape and permit multiple Demo entries
in one clock second; older timestamps fail. Restoring the gentle price after a
wick is the keeper's responsibility via `set_demo_price`.

Authenticated event types `6` (`DemoPriceSetEvent`: asset, price, timestamp) and
`7` (`DemoWickSimulatedEvent`: cover, price, timestamp) use the deposit self-CPI
and `Program data:` log pattern. Addresses are 32 bytes, prices are `u64`, and
timestamps are `i64`, encoded little-endian. Errors `36`, `37`, and `38` mean
unauthorized demo authority, non-demo asset/vault, and repeat simulation.

## Pinned toolchain

- Rust **1.99.1**, pinned in the root `rust-toolchain.toml`.
- Agave / Solana CLI **4.1.2**.
- `cargo-build-sbf` **4.1.0**, platform-tools **v1.58**.

These versions were confirmed using version queries on the ticket machine. Host
Rust is distinct from the Rust compiler bundled with Agave's SBF platform-tools.
Use these exact CLI versions; the Rust toolchain file does not install Agave.
Direct dependencies are pinned to versions declared in the official template.
A resolved Cargo.lock must be produced/reviewed by the coordinator when verifying;
no dependency resolution, builds or tests were run for this ticket.

From `programs/airbag`, run in order:

```sh
cargo build-sbf
cargo test
cargo clippy -- -D warnings
```

The LiteSVM integration tests load `target/deploy/airbag.so` at runtime and send
signed transactions. They require the SBF build first, and fail if it is missing.
They check successful dispatch with self-CPI, malformed instruction data, missing
accounts, wrong event authority/program, and an unauthenticated event call.
The success test was written before the implementation; all tests are **unrun**
by instruction, including the red/green execution cycle. Do not interpret this
source scaffold as passing build, test, clippy or IDL verification.

## Program ID and keypairs

`program-id.txt` is the single build configuration source for the public program
address, currently `EdFTX3LfK9boJL96gw9XdLseDv212XCWCqFKj1X348cE`. It matches the
public key in `~/.config/solana/airbag-program.json`. `build.rs` reads it and
generates `declare_id!` in Cargo's `OUT_DIR`; program code, PDA derivation and
tests all consume `airbag::ID`. Do not hand-edit several copies of the ID.

## Local Surfpool fork

`pnpm smoke` starts a throwaway Surfpool on ports 18999 (RPC) and 19000
(WebSocket), deploys and bootstraps it, runs the time-travelling smoke flow, and
stops its process on success or failure. Those ports must be free. It never uses
the shared fork on 8899. Agents must never time-travel port 8899: that makes live
oracle prices stale until the shared network is reset.

From the repository root, run `./scripts/surfpool-up.sh`. It builds the `--arch
v3` program, starts Surfpool in the background on `http://127.0.0.1:8899`, funds
the local authority, keeper and demo keypairs, and deploys the program with the
authority in `~/.config/solana/id.json`. `SOLANA_RPC_URL`, when set, is used only
as Surfpool's remote datasource; the deploy target remains local. The program
keypair is not airdropped because that creates a System account at the program
address before deployment. Default keypair paths can be overridden with
`DEPLOYER_KEYPAIR_PATH`,
`AIRBAG_PROGRAM_KEYPAIR_PATH`, `AIRBAG_KEEPER_KEYPAIR_PATH`, and
`AIRBAG_DEMO_KEYPAIR_PATH`. Keypair files stay outside the repository.

Stop a Surfpool started by the script with `./scripts/surfpool-up.sh stop`.
Startup refuses to run when port 8899 already answers `getHealth`; stop the
existing instance before starting a fresh fork.
Windows clients should use `http://localhost:8899`; if WSL localhost forwarding
is unavailable, use the WSL address from `hostname -I` instead.

## Codama IDL

Instruction, event and error definitions retain the template's `CodamaInstructions`,
`CodamaType` and `CodamaErrors` attributes. `GENERATE_IDL=1 cargo build-sbf` opts
into Codama generation; `build.rs` writes `airbag.json` to the package's Cargo
`OUT_DIR` by default and takes its public key from `program-id.txt`. The root
`pnpm gen` command runs that build with an output path under
`packages/sdk/src/generated/`, then feeds the Rust-produced IDL to Codama's
JavaScript renderer to create the `@solana/kit` client. Generated files are
checked in for consumers and must be regenerated with `pnpm gen`, never edited by
hand. Generation propagates errors rather than printing the template's
success/failure warnings.

## Official template provenance and adaptations

The [official Solana template page](https://solana.com/developers/templates/pinocchio-counter)
was fetched via Exa/Tavily during this ticket. It still links to
`solana-foundation/templates/kit/pinocchio-counter`, which current upstream `main`
has removed in commit `c5db20e85743bab3f6401493e2bddc0493eb8ca7`.
The Rust source was fetched from the last template-changing revision before that
removal: [af05e999b0c3d6b3abc06e89745b43dde2538f93](https://github.com/solana-foundation/templates/tree/af05e999b0c3d6b3abc06e89745b43dde2538f93/kit/pinocchio-counter).
Its manifests declare Pinocchio `^0.10.1` (CPI/copy features), Codama `^0.7.2`,
const-crypto `^0.3.0`, thiserror `^2.0.17`, serde_json `^1.0.145`, LiteSVM
`^0.16.0` and solana-sdk `4.0.1`; this crate pins those declared versions exactly.

Intentional scope adaptations: one Rust crate under `programs/airbag`; a stateless
placeholder instead of create/increment/close counter operations; only the event
PDA and CPI helpers retained; direct Rust transaction construction instead of a
generated counter client; build-configured ID and opt-in IDL output under
`OUT_DIR`; Airbag errors; Rust 1.99.1 and the skill's SBF release profile. Generated
clients, the upstream TypeScript workspace and counter-specific fixtures are
omitted to keep this ticket inside the program lane. The pnpm workspace is unchanged.
