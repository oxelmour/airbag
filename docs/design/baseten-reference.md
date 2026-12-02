# Baseten reference: what the site does beyond tokens

Explored with ego-browser on 2 Dec 2026 (baseten.co home and /pricing). Tokens (colours, type scale, spacing, grid) are in the Figma file "Airbag — Design References", page "Foundation — Baseten". This file records the patterns the tokens do not capture.

## Visual language

- **Isometric illustration is the brand.** Each major section has a WebGL canvas (3 on the home page, ~1282 px wide) drawing an isometric world: a pastel tile floor in the five hue ramps, solid blocks (green, purple, black) with window grids, a row of falling dominoes on the closing CTA. Flat colour, thin grey edges, no gradients except a fade at the edges.
- **Dotted texture page background** (`patterns/texture.png`, 60 px tile) with white content panels cut out of it. Panels sit on top of the illustration and overlap it.
- **Square everything.** Radius 0 on buttons, cards, tables, tags. No shadows except the 12 px white halo that separates panels from the illustration.
- **Pixel-grid product icons**: tiny squares-in-squares (about 14–28 px), one hue per product (green Dedicated Inference, pink Model APIs, …). The active nav item shows its icon in colour; inactive items show a small grey square.

## Components

| Component | How it looks |
|---|---|
| Primary button | Black fill, white text, 36 px tall, padding 8 / 10 / 8 / 14, label left and a 5×10 solid triangle chevron right (`justify-content: space-between`). Hover goes to `#242424`. |
| Secondary button | White fill, 1 px light border, same layout and chevron. "Log in" uses the grey-1 fill instead. |
| Eyebrow tag | Geist Mono 12 px uppercase, prefixed `::`. Two variants: black fill / white text, or grey-1 fill / black text. |
| Section side nav | Vertical list left of the content: active item black text + 1 px black underline + coloured pixel icon; inactive items grey (`#A2AE9D`) with a 1 px grey divider and grey square. Switching fades the panel in (0.3 s). |
| Info card | Grey-1 fill, padding 16 / 16 / 24, square. A highlight variant uses the full `#19E76E` green with black text (testimonial quote). |
| Headline rules | Big two-line headlines with a 1 px grey rule under each line. |
| Data table | Header row grey-1 fill, Geist Mono 12 px uppercase column labels. Body rows 55 px tall, 1 px grey dividers, first column regular black, numbers in beausite 350 at 16 px in `#323432` (not mono). |
| Numbered steps | `001`, `002`, `003` in grey mono above thin vertical column rules. |
| Footer | Black, 874 px tall, five link columns with mono uppercase headings, giant white wordmark across the full width. |
| Nav | 72 px, white, no border, links 16 px weight 350. |

## Motion

- One house easing: `cubic-bezier(0.75, 0, 0.1, 0.99)` at 0.4 s for background, transform and SVG path changes. A second, `cubic-bezier(0.22, 1, 0.36, 1)`, appears for softer moves.
- Reveals are opacity only: panels and cards fade in over 0.3 s `ease-out`; appended cards also rise 6 px over 0.2 s, and only under `prefers-reduced-motion: no-preference`.
- A cursor blink uses `steps(2)` at 1 s, for terminal-like text inside the illustration.
- No scroll-jacking, no parallax, no Lottie or video.

## What this means for Airbag

- Hairline (isometric line figures) matches Baseten's isometric world closely; it is the natural substitute for their WebGL scenes.
- Reusable directly: square primary button with triangle chevron, `::` mono eyebrow tags, side nav with pixel-icon states, mono-header data table (covers, vault history), black footer.
- Their numbers are not mono; ours stay mono (tabular) because prices and premiums update live.
- Pixel icons map well to Airbag assets: one hue per market (SOL, BTC, ETH, DEMO).
