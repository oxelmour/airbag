---
name: airbag-sdk
description: Shared TypeScript package in packages/sdk (Codama client, PDA helpers, premium math, perp DEX adapters, types). Use when changing the generated client, premium preview math, golden vectors, or a DEX position adapter.
---

# Airbag SDK (packages/sdk)

Load the `solana-dev` skill, `references/kit/codama.md` and `references/idl-codegen.md`, before touching the generated client.

## Contents

- `generated/`: Codama output from the program IDL. Never hand-edit; regenerate after program changes.
- PDA helpers and constants (program ID, mints, oracle feed addresses).
- Premium math mirroring the program's fixed-point implementation, checked against `golden-vectors.json` (shared with the Rust tests; drift > 0.01 aUSDC fails).
- DEX adapters, one per venue, each mapping a venue response to
  `{ venue, asset, side, size, entry, liqPrice, marginMode, liqPriceSource }`.

## Adapter rules

- MVP venues: Jupiter, Pacifica, Phoenix. Endpoints and unit quirks are in `docs/airbag-decisions.md` (Jupiter USD values are ×1e6; Phoenix sizes are lots).
- Adapters run server-side only (called from `app` `/api/positions`). Each has a timeout, and one failing venue returns an error entry instead of failing the whole response.
- Parse responses with a schema validator; treat every field from a venue API as untrusted input.
- Each adapter has a test against a recorded real response fixture.
