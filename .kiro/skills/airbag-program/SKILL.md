---
name: airbag-program
description: Airbag on-chain program in programs/airbag (Pinocchio, Rust). Use when writing, reviewing, or testing any instruction, account layout, oracle parsing, premium math, or vault accounting.
---

# Airbag program (Pinocchio)

The program is the trust boundary of Airbag: it holds LP funds and pays claims. Every instruction is written as if an attacker controls every account and every byte of instruction data.

Load these before writing code:
- `solana-dev` skill, then its `references/programs/pinocchio.md` and `references/security.md`.
- `pinocchio-development` skill for account patterns and CPI reference.
- `docs/airbag-decisions.md` for the product rules (limits, caps, delays, oracle addresses).

## Validation checklist (every instruction)

Each account an instruction reads or writes passes every applicable check before any state changes. Every row has a negative LiteSVM test that fails without the check.

| Check | Rule |
|---|---|
| Signer | Authority accounts (buyer, LP, admin, keeper) are `is_signer`. |
| Writable | Only accounts the instruction mutates are writable; assert it. |
| Owner | Program accounts are owned by the Airbag program ID. Oracle accounts are owned by the expected oracle program (Pyth receiver `rec5EK…` / `rec2HH…`, Chainlink store `HEvSK…`). Token accounts are owned by the token program. |
| Discriminator | Each program account starts with its type discriminator; a Vault is never accepted where a Cover is expected. |
| PDA | Derived addresses are recomputed from seeds and compared; stored bumps are used, never caller-supplied. |
| Relationships | Cover.vault == vault, Cover.owner == payout destination owner, vault token account == Vault.token_account, mint == Vault.mint. |
| Oracle identity | Feed ID inside the oracle account matches the asset config; staleness ≤ 120 s on buy. |
| Role | Admin-only and keeper-only instructions compare against the keys stored in Config. |
| Arithmetic | `checked_*` everywhere on u64/u128; no `as` narrowing without a bounds check. |
| Close | Closed accounts: lamports moved, data zeroed, owner reassigned to System program. |

## Invariants to test

- Locked payouts ≤ vault balance after every instruction.
- Locked payout per asset per side ≤ cap (25%) of vault value at buy time.
- `observe` rejects a `publish_time` ≤ the last tape entry for that oracle source.
- `trigger` only pays when a tape entry inside [activation, expiry] touches the barrier.
- Pause blocks `buy_cover` only; `trigger`, `expire`, and unlocked withdraws keep working.
- Admin parameter updates stay inside the bounds hard-coded in the program.

## Conventions

- Oracle accounts are parsed by hand from fixed offsets after the owner + discriminator check. Real devnet account bytes live in test fixtures; layout drift fails tests.
- Premium math is fixed-point (no f64). The Rust and TS implementations share `packages/sdk/golden-vectors.json`; drift > 0.01 aUSDC fails.
- IDL comes from Codama macros; regenerate the TS client in `packages/sdk` after any instruction or account change.
- Emit an event for buy, trigger, expire, deposit, withdraw; the keeper indexer depends on them.
