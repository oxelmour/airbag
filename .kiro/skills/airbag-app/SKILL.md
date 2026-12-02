---
name: airbag-app
description: Airbag web app in app/ (SvelteKit, Svelte 5, Tailwind, shadcn-svelte, Vercel). Use when building pages, components, server routes (/api/faucet, /api/rpc, /api/positions), wallet flows, or charts.
---

# Airbag app (SvelteKit on Vercel)

Load these before writing code:
- `svelte-code-writer` and `svelte-core-bestpractices` for every `.svelte` / `.svelte.ts` file. Svelte 5 runes only (`$state`, `$derived`, `$effect`, `$props`).
- `shadcn-svelte` for UI components.
- `solana-dev` skill, `references/kit/` and `references/frontend.md`, for `@solana/kit` clients and Wallet Standard.
- The design source of truth is the Figma file "Airbag — Design References" plus the UI decisions once recorded.

## Secrets and trust boundary

- The browser never sees the RPC URL, the faucet key, or any API key. Server routes read them from Vercel env vars (`$env/static/private` or `$env/dynamic/private`).
- `/api/rpc` forwards only whitelisted JSON-RPC methods and is rate limited per IP (Upstash Redis).
- `/api/faucet` is protected by Cloudflare Turnstile (invisible) plus per-IP and per-wallet limits.
- `/api/positions?wallet=` calls the DEX adapters in `packages/sdk` server-side; validate the wallet as a base58 32-byte address before any outbound call.

## Conventions

- Mobile-first: design at 390 px wide, then widen.
- Burner wallet keypair lives in localStorage with an "Export key" action; Phantom and others via Wallet Standard.
- Numbers (prices, premiums, payouts) use the tabular mono font and the SDK formatters.
- Poll on-chain state at ≥ 15 s and pause when the tab is hidden.
- Premium previews call the TS premium function from `packages/sdk`; the program is the final authority.

## Illustrations (Hairline)

- Built-in figures come from `@lucasmarkes/hairline` (v0.5.x, MIT). Each figure function is a Svelte action: `use:vault={{ intensity, play }}`. Call figures only in the browser; on the server they render as an empty 5:4 box.
- Theme figures through the six `--hairline-*` CSS variables; set `--hairline-plate` to the exact background colour behind the figure.
- Mobile has no hover: give figures `play: true` or use them where touch-free motion is fine.
- Figures decorate; the numbers that matter (distance to barrier, premium, countdown) stay in plain UI text beside them.
- Keep figures to a few places; final placement comes from the UI design decisions.
- Custom figures come from the `hairline-create` / `hairline-adopt` skills as one self-contained HTML file. The npm package exports only the built-in figures (no kernel entry), so a custom figure is embedded from its generated file rather than imported from the package.
