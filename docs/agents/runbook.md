# Runbook for coding agents working in parallel

Several agents (Codex, OpenCode, Copilot) work on oxelmour/airbag at the same time. This file is how they avoid stepping on each other. Read it, `AGENTS.md`, `docs/airbag-decisions.md` and spec #1 before the first ticket.

## Where the work is

- Spec: issue #1. Tickets: its 47 sub-issues, #2 to #48. A ticket's number is its T-number plus one (T15 is #16).
- Each ticket lists what to build, technical details, acceptance criteria and the skills to read. Skills live in `.kiro/skills/<name>/SKILL.md`; open them directly if your tool does not load Kiro skills.

## Lanes

Each agent owns one lane and only takes tickets from it. A lane is mostly one package, so branches rarely touch the same files.

### Fix round (from 4 Dec, after review #82 and audit #83)

| Lane | Agent | Where it runs | Tickets, in order |
|---|---|---|---|
| W: program and generated client | Codex in WSL | own clone `~/airbag-dev` (Linux `node_modules`) | F08 #84, then F01 #85, then F02 #86 |
| N: keeper, sdk, app | Codex on Windows | `C:\100K\perp-and-pred` | F03 #87, F04 #88, F05 #89, F06 #90, F07 #91 |

Lane W is the only lane that touches `programs/`, `.github/`, `.gitattributes` and `packages/sdk/src/generated/`. Lane N never edits those paths and never runs `cargo`. Both lanes still follow every rule below.

### Surfpool round (after the fix round)

| Lane | Agent | Where it runs | Scope |
|---|---|---|---|
| W: program, keeper, bootstrap and smoke scripts | Codex in WSL | `~/airbag-dev` | `programs/`, `keeper/`, `.github/`, `packages/sdk/src/generated/`, Surfpool scripts |
| C: app and sdk | GitHub Copilot on Windows | `C:\100K\perp-and-pred` | `app/`, `packages/sdk/` except `generated/` |
| Review | Codex on Windows | `C:\100K\perp-and-pred` | report only, `.kiro/skills/code-review/SKILL.md` |

Copilot never runs `cargo`; any ticket that needs a program build belongs to lane W. Kiro coordinates through Orca and checks CI, `cargo` in WSL and `pnpm` before each round is called done.

### First round (done)

| Lane | Agent | Tickets (issue numbers) |
|---|---|---|
| A: program (Rust) | Codex | T02 #3, T03 #4, T06 #7, T07 #8, T08 #9, T09 #10, T10 #11, T11 #12, T13 #14, T14 #15, T15 #16, T18 #19, T19 #20, T20 #21, T21 #22, T22 #23, T23 #24, T24 #25 |
| B: repo, sdk, keeper (TypeScript) | OpenCode | T01 #2, T04 #5, T05 #6, T12 #13, T16 #17, T17 #18, T27 #28, T31 #32, T32 #33, T33 #34 |
| C: app (SvelteKit) | Copilot | T34 #35, T35 #36, T38 #39, T44 #45 |

Tickets from T25 (#26) onward that touch devnet (deploy, faucet, keeper on devnet, buying from the app) need the owner's keypair. Do not start #26, #27, #29, #30, #31, #37, #38, #40, #41, #42, #43, #44, #46, #47 or #48 until the owner says so. Development runs on a local Surfpool first; do not deploy to devnet. When your lane has nothing startable left, stop.

## Picking a ticket

1. Take the lowest-numbered open ticket in your lane whose blockers are all closed:
   `gh api repos/oxelmour/airbag/issues/<n> --jq .issue_dependencies_summary.blocked_by` must print `0`.
2. Claim it before writing code: `gh issue comment <n> --body "Claimed by <agent name>."` Skip tickets another agent already claimed.
3. If a blocker is closed but its output is missing or wrong, comment on your ticket explaining what is missing and move to the next ticket. Do not rework another lane's ticket.

## Branches and pull requests

- One branch per ticket from the latest `main`: `t<NN>-<short-slug>` (for example `t15-price-tape`).
- Keep the diff to the ticket's scope. Open the PR titled `T<NN> <ticket title>` with `Closes #<n>` in the body, plus a short list of what was done and how each acceptance criterion was checked.
- Before merging: rebase on `main`, run the checks below, and make sure CI is green once CI exists (T05, #6).
- Squash-merge your own PR when the checks pass. The issue closes through `Closes #<n>`, which unblocks the next tickets.
- After merging, pull `main` before starting the next ticket.

## Files more than one lane touches

- `pnpm-lock.yaml` and root `package.json`: on conflict, take `main`, then run `pnpm install` and commit the result.
- The generated TypeScript client in the sdk: regenerate it with `pnpm gen` in the same PR that changes program instructions or accounts. Never edit it by hand.
- `docs/airbag-decisions.md`: do not edit. If a ticket forces a different decision, say so in the PR and the ticket.

## Checks before every PR

- Program lane: `cargo build-sbf`, `cargo test`, `cargo clippy -- -D warnings`.
- TypeScript lanes: `pnpm install`, `pnpm typecheck`, `pnpm test`, `pnpm format:check`.
- App lane, in addition: `svelte-check`.

## Workflow skills

- **Test first:** for every program, sdk and keeper ticket, follow `.kiro/skills/tdd/SKILL.md`. Write the failing test through the ticket's seam (a LiteSVM transaction for the program, the public sdk function, the keeper's tick function), then make it pass. App tickets are checked by hand and `svelte-check`, so tdd is optional there.
- **Review before merge:** follow `.kiro/skills/code-review/SKILL.md` on your branch before squash-merging. Use `origin/main` as the fixed point and the ticket as the spec; do not ask anyone for them. If your tool has no sub-agents, run the Standards and Spec reviews one after the other. Fix every finding that breaks an acceptance criterion or a documented rule before merging; note the rest in the PR.
- **Docs lookups:** use the `context7` MCP for library and framework docs, and the `exa` MCP for anything else on the web (venue APIs, Solana changes). Do not guess an API.

## Toolchain

- Program builds need Linux with Rust and the Agave Solana toolchain pinned in the repo (the human's machine runs Rust 1.99.1, Solana CLI 4.1.2, cargo-build-sbf 4.1.0). Install the pinned Agave release from anza.xyz if it is missing.
- Node 24 and pnpm 11.

## Secrets

- `SOLANA_RPC_URL` comes from the environment (an OrbitFlare devnet URL with an API key). Never print it, log it, write it into files, issues or PRs. If it is missing, use `https://api.devnet.solana.com` for read-only work.
- Never commit keypairs. Never create or fund a devnet deployer. Never loop on devnet airdrops.

## When stuck

Comment on the ticket with what you tried and what is blocking you, label nothing, and move to the next startable ticket in your lane. When the lane is empty, post one summary comment on #1: tickets merged, tickets skipped and why.
