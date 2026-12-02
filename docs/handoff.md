# Handoff: Airbag (Solana "Perps and Prediction Markets" hackathon)

Written 3 Dec 2026, around 00:30 WIB. Deadline: Tue 8 Dec 2026 16:00 ET = Wed 9 Dec 04:00 WIB. The user is solo, writes in Indonesian, and wants plain explanations.

## Where everything lives (read these, do not re-derive)

- Repo: `C:\100K\perp-and-pred`, pushed to https://github.com/oxelmour/airbag (public, `gh` logged in as `oxelmour`).
- Product decisions, constants, verified devnet addresses: `docs/airbag-decisions.md`.
- Spec: https://github.com/oxelmour/airbag/issues/1. Tickets: its 47 sub-issues #2–#48 (issue number = T-number + 1), native GitHub "blocked by" edges, label `ready-for-agent`.
- Parallel-agent rules (lanes, claiming, branches, PRs, checks, secrets, stop list): `docs/agents/runbook.md`, linked from `AGENTS.md`.
- Design: Figma file "Airbag — Design References" (fileKey `Px1kRcYhnxgNpXjQOkA9wf`), pages "Foundation — Baseten", "Landing — Airbag", "App — Airbag" (mobile 390 + desktop 1440, light and dark). Written notes: `docs/design/baseten-reference.md`. Hairline Cushion figure: `design/hairline/cushion.js`.
- Project skills in repo `.kiro/skills/`: airbag-program, airbag-app, airbag-keeper, airbag-sdk, solana-dev, pinocchio-development, svelte-code-writer, svelte-core-bestpractices, shadcn-svelte, durable-objects, hairline-create, hairline-adopt, tdd, code-review (versions locked in `skills-lock.json`).

## State right now

- No application code exists yet. Only docs, skills, the Hairline figure and `.gitignore`.
- The user is about to delegate tonight's work to Muse (an orchestrator running Codex, OpenCode and Copilot). I gave them a Muse orchestrator prompt and per-agent prompts; all of them defer to `docs/agents/runbook.md`. Lanes: A program (Codex) #3 #4 #7–#12 #14–#16 #19–#25; B repo/sdk/keeper (OpenCode) #2 #5 #6 #13 #17 #18 #28 #32–#34; C app (Copilot) #35 #36 #39 #45. Startable at once: #2 and #3.
- Agents must not start devnet-dependent tickets: #26, #27, #29–#31, #37, #38, #40–#44, #46–#48. Those need the user.
- Muse will post a final report as the last comment on #1. Start the next session by reading it and the open/merged PRs.

## Environment facts

- Windows 11, PowerShell. WSL2 Ubuntu 26.04 already has Rust 1.99.1, Solana CLI 4.1.2 (Agave), cargo-build-sbf 4.1.0. Program builds go through WSL. Windows has Node 24, pnpm 11, Vercel CLI, gh 2.96; no Rust/Solana/wrangler on Windows.
- To run bash in WSL from PowerShell, write a script file (LF endings) and run `wsl -d Ubuntu -- bash -l <wslpath>`; inline quoting gets mangled.
- ego-browser (ego lite) is installed but not on this shell's PATH: `C:\Users\User\.local\share\ego\active_version_dir\ego-browser.exe`. Scripts must be `.mjs` files imported via `nodejs -e "await import('file:///...')"`; files are under `C:\Users\User\ego\`.
- Figma MCP and Playwright MCP are connected. Figma `use_figma` calls must be sequential. Gotcha: `resize()` on auto-layout frames sets both axes FIXED; reset the hugging axis to AUTO.
- CodeGraph CLI (`@colbymchenry/codegraph` 1.6.7) installed globally, repo indexed, `.codegraph/` git-ignored, telemetry off. The command name "codegraph" in some command lines triggers a false "interactive editor" guard; call it via `& (Get-Command codegraph).Source ...`. Not yet wired into Kiro: the user must add the MCP entry (`command: codegraph`, `args: ["serve","--mcp"]`) to `~/.kiro/settings/mcp.json`. The agent is blocked from writing `~/.kiro/settings/`; do not work around it.

## Waiting on the user

1. OrbitFlare devnet RPC: put `SOLANA_RPC_URL=https://devnet.rpc.orbitflare.com?api_key=<key>` in the repo's `.env` (git-ignored) and as a Muse secret. License must be in "API Key Only" mode. Offer to verify connectivity without printing the key. Developer plan (50 RPS) free for 7 days via OrbitFlare Discord ticket; suggest claiming close to submission.
2. About 8–9 devnet SOL and a deployer keypair (needed from #26 on).
3. Cloudflare account, a Turnstile widget (invisible), and a Workers API token + account ID as GitHub secrets (needed for #29, #37, #47).
4. Vercel login (needed for #47).

## Suggested next steps

1. Read Muse's report on #1 and the PR list; check `main` builds (`cargo build-sbf` in WSL, `pnpm typecheck`/`pnpm test`).
2. Review merged work against the spec, especially the program validation checklist.
3. Once the user provides SOL, keypair and RPC: drive #26 (devnet deploy and bootstrap) and #27 (smoke test), then the keeper and app tickets.
4. Submission story and demo video script (#48) around 7–8 Dec.

## Suggested skills

- `code-review` for reviewing Muse's PRs against spec #1.
- `airbag-program`, `solana-dev`, `pinocchio-development` for program work and the devnet deploy.
- `airbag-keeper` and `durable-objects` for #29 onward.
- `airbag-app`, `svelte-code-writer`, `svelte-core-bestpractices`, `shadcn-svelte` for app tickets.
- `tdd` when implementing tickets yourself.
- `to-tickets` only if the ticket set needs re-cutting.
