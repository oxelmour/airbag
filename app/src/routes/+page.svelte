<script lang="ts">
  import { cn } from "$lib/utils";
  import geist from "@fontsource/geist-sans/files/geist-sans-latin-400-normal.woff2?url";
  import geistMedium from "@fontsource/geist-sans/files/geist-sans-latin-500-normal.woff2?url";
  import geistMono from "@fontsource/geist-mono/files/geist-mono-latin-400-normal.woff2?url";
  import { Button } from "$lib/components/ui/button";
  import { Tag } from "$lib/components/ui/tag";
  import HairlineFigure from "$lib/components/landing/HairlineFigure.svelte";
  import LandingNav from "$lib/components/landing/LandingNav.svelte";
  import LandingFooter from "$lib/components/landing/LandingFooter.svelte";
  import { steps, rules, stats, exposure, glossary, questions, docsUrl, githubUrl } from "$lib/components/landing/content";

  import { onMount } from "svelte";
  import { MARKETS, readLandingMarkets, type Market } from "$lib/protect/market";
  import { buildMarketRow, type LandingSnapshot } from "$lib/components/landing/live";
  import { startPolling } from "$lib/components/airbags/poll";

  let snapshots = $state.raw<Partial<Record<Market, LandingSnapshot>>>({});
  let now = $state(0);
  const markets = $derived((Object.keys(MARKETS) as Market[]).map((market) => buildMarketRow(market, snapshots[market], now)));
  const hero = $derived(markets[0]);
  onMount(() => {
    now = Math.floor(Date.now() / 1000);
    const clock = setInterval(() => now = Math.floor(Date.now() / 1000), 1000);
    let stopped = false;
    let lastAttempt = 0;
    const stop = startPolling(async () => {
      if (Date.now() - lastAttempt < 30_000) return;
      lastAttempt = Date.now();
      try {
        const next = await readLandingMarkets();
        if (!stopped) snapshots = next;
      } catch {
        // Retain the last prices; freshness checks turn them stale when they age out.
      }
    }, 30_000, document);
    return () => { stopped = true; stop(); clearInterval(clock); };
  });

  const venues = [["Perps", "Jupiter"], ["Perps", "Pacifica"], ["Perps", "Phoenix"], ["Oracle", "Pyth"], ["Oracle", "Chainlink"], ["Devnet", "DEMO-SOL"]];
  const timeline = [["T+0:00", "Buy cover"], ["T+2:00", "Cover active"], ["T+2:10", "Simulate wick"], ["T+2:20", "Paid 60.00 aUSDC"]];
  let expanded = $state<string[]>([questions[0].question]);
</script>

<svelte:head>
  <link rel="icon" type="image/svg+xml" href="/favicon.svg" />
  <link rel="preload" href={geist} as="font" type="font/woff2" crossorigin="anonymous" />
  <link rel="preload" href={geistMedium} as="font" type="font/woff2" crossorigin="anonymous" />
  <link rel="preload" href={geistMono} as="font" type="font/woff2" crossorigin="anonymous" />
  <title>Airbag — Wick insurance for Solana perp traders</title>
  <meta name="description" content="Wicks happen. Airbag pays. Pick a limit and a window, pay a premium, and get paid on an oracle touch. Try it on Solana devnet with test aUSDC." />
</svelte:head>

<div class="landing">
  <LandingNav />
  <main id="main-content">
    <section class="hero wrap" aria-labelledby="hero-title">
      <div class="hero-top">
        <div><Tag>Wick insurance for Solana perps</Tag><h1 id="hero-title">Wicks happen.<br />Airbag pays.</h1></div>
        <div class="hero-lead"><p>Cover for Solana perp traders. Pick the price where you would be liquidated, pay a small premium, and get paid if the oracle touches it.</p><div class="buttons"><Button href="/app/protect">Protect a position</Button><Button href="/app/vault" variant="secondary">Earn as an LP</Button></div><p class="micro proof">Live on devnet · SOL, BTC, ETH · 15M–7D</p></div>
      </div>
      <div class="hero-panel">
        <figure class="cushion"><HairlineFigure kind="cushion" label="Seven price candles above cushions that catch their wicks" /><figcaption class="micro">:: Fig. 01 · A cushion under the wick</figcaption></figure>
        <div class="cover-card">
          <div class="cover-head"><span class="mono">SOL LONG · 24H</span><span class="status">{hero.status}</span></div>
          <dl class="cover-facts">{#each [["Oracle price", hero.price], ["Limit (−5%)", hero.limit], ["Premium", `${hero.premium} aUSDC`], ["Window", "24h"]] as [label, value] (label)}<div><dt>{label}</dt><dd>{value}</dd></div>{/each}</dl>
          <div class="cover-payout"><span>Pays on touch</span><strong>100.00 aUSDC</strong></div>
        </div>
        <p class="micro hero-example">Live devnet oracle price · Test aUSDC</p>
      </div>
    </section>

    <section class="integrations wrap" aria-label="Integrations">
      <div class="integration-intro"><span class="micro">Integrations</span><p>Positions from three perp DEXs, prices from two oracles.</p></div>
      <div class="venue-grid">{#each venues as [type, name] (name)}<div class:demo-venue={name === "DEMO-SOL"}><span class="micro">{type}</span><p>{name}</p></div>{/each}</div>
    </section>

    <section id="how-it-works" class="section" aria-labelledby="how-title"><div class="wrap">
      <div class="section-header"><div><Tag>How it works</Tag><h2 id="how-title"><span>Three steps.</span><span>No claims desk.</span></h2></div><p class="lead">From an open position to a paid claim. Nothing to file, nobody to convince.</p></div>
      <ol class="steps">{#each steps as step (step.number)}<li><span class="step-number mono">{step.number}</span><div><h3>{step.title}</h3><p>{step.body}</p><Tag variant="light">{step.tag}</Tag></div></li>{/each}</ol>
    </div></section>

    <section id="math" class="section" aria-labelledby="math-title"><div class="wrap">
      <div class="section-header"><div><Tag>The math</Tag><h2 id="math-title"><span>A wick costs 44,</span><span>not 100.</span></h2></div><p class="lead">SOL long at $150, 10x, 100 aUSDC margin, liquidation near $136. A 24-hour Airbag costs 4 aUSDC and pays 60 on touch.</p></div>
      <div class="math-row"><div><table class="math-table"><caption class="sr-only">Example outcomes in aUSDC, not live</caption><thead><tr><th scope="col">Scenario</th><th scope="col"><span class="desktop-only">Without Airbag</span><span class="mobile-only">Without</span></th><th scope="col"><span class="desktop-only">With Airbag</span><span class="mobile-only">With</span></th></tr></thead><tbody><tr><th scope="row">SOL stays above $136</th><td>0.00</td><td>−4.00</td></tr><tr><th scope="row">SOL wicks to $136, then recovers</th><td>−100.00</td><td>−44.00</td></tr></tbody></table><p class="table-note">Example numbers, not live · aUSDC, devnet test money.</p></div><aside class="math-highlight"><blockquote>“My read was right. The wick still took my margin.”</blockquote><div><p class="micro">Why Airbag exists</p><p>Premiums are priced from volatility, distance and time, on-chain.</p></div></aside></div>
    </div></section>

    <section id="markets" class="section" aria-labelledby="markets-title"><div class="wrap">
      <div class="section-header"><div><Tag>Markets</Tag><h2 id="markets-title"><span>Three markets.</span><span>One demo.</span></h2></div><p class="lead">Example long cover: 24 hours (DEMO: 5 minutes), limit 5% below the oracle price.</p></div>
      <div class="market-meta"><span class="mono desktop-only">Long cover · 24H window · Limit −5%</span><span class="example-label">Live devnet oracle price · Test aUSDC</span></div>
      <table class="market-table"><caption class="sr-only">Live devnet oracle prices and example long cover premiums in test aUSDC</caption><thead><tr><th scope="col">Market</th><th scope="col">Oracle price</th><th scope="col">Limit (−5%)</th><th scope="col">Premium per 100</th><th scope="col">Exposure cap</th><th scope="col">Status</th></tr></thead><tbody>
        {#each markets as market (market.name)}<tr><th scope="row"><a href={market.demo ? "/app/demo" : "/app/protect"}><span class="market-pixel" class:demo-pixel={market.demo} aria-hidden="true"></span><span>{market.name}<small>{market.demo ? "Demo oracle · Devnet" : "Pyth · Chainlink"}</small></span></a></th><td data-label="Price">{market.price}</td><td data-label="Limit">{market.limit}</td><td data-label="Premium / 100">{market.premium}<span class="unit"> aUSDC</span></td><td class="cap-cell">{market.cap} aUSDC</td><td class="status-cell"><span class="status" class:demo-status={market.demo}>{market.status}</span></td></tr>{/each}
      </tbody></table>
      <p class="table-note market-note">Exposure cap: 25% of the vault per asset and side (25,000 aUSDC main, 2,500 aUSDC DEMO). Each cover pays at most 1,000 aUSDC, up to 100% of margin. DEMO covers last 5 minutes.</p>
    </div></section>

    <section id="demo" class="section demo-section" aria-labelledby="demo-title"><div class="wrap demo-grid">
      <div class="demo-copy"><Tag variant="light">DEMO-SOL</Tag><h2 id="demo-title"><span>Simulate a wick.</span><span>Watch it pay.</span></h2><p class="lead">DEMO-SOL runs on an oracle we control, with its own 10,000 aUSDC vault. Buy a 5-minute cover, press Simulate wick, and the price dips through your limit.</p><div class="buttons demo-buttons"><Button href="/app/demo">Open DEMO-SOL</Button><Button href="#safety" variant="secondary">How triggers work</Button></div></div>
      <div class="demo-panel"><div class="demo-panel-head"><span class="mono">DEMO-SOL · LONG · 5 MIN</span><Button href="/app/demo" variant="gold">Simulate wick</Button></div>
        <svg class="demo-chart" viewBox="0 0 630 240" preserveAspectRatio="none" role="img" aria-label="Example price dips through the $142.50 limit at T+2:10 and recovers. These are illustrative prices, not live."><g class="chart-grid"><path d="M0 40H630M0 120H630M0 200H630" /></g><path class="chart-price" d="M0 95L35 83L70 90L105 76L140 88L175 82L210 96L245 88L280 105L315 92L350 100L385 112L420 196L455 118L490 95L525 85L560 92L595 78L630 84" /><path class="chart-limit" d="M0 170H630" /><rect x="407" y="166" width="8" height="8" fill="var(--color-gold)" /><text x="0" y="190">LIMIT $142.50</text><text x="460" y="218">TOUCH · T+2:10</text><text x="570" y="60">$150.00</text></svg>
        <ol class="timeline">{#each timeline as [time, event] (time)}<li><span class="micro">{time}</span><span>{event}</span></li>{/each}</ol><p class="micro demo-note">Example numbers, not live. Cover activates 2 minutes after purchase. Times are illustrative.</p>
      </div>
    </div></section>

    <section id="safety" class="section" aria-labelledby="safety-title"><div class="wrap">
      <div class="section-header"><div><Tag>Why trust it</Tag><h2 id="safety-title"><span>The program checks the price.</span><span>Not us.</span></h2></div><p class="lead">Payouts, limits and triggers are rules in the program. The team runs a keeper, but it cannot decide who gets paid.</p></div>
      <div class="safety-grid"><div class="safety-sidebar"><nav aria-label="Safety rules"><a href="#safety-payout">Payouts locked at purchase <span>▪</span></a><a href="#safety-oracles">Two oracles <span>▪</span></a><a href="#safety-trigger">No admin on claims <span>▪</span></a><a href="#safety-activation">2-minute activation <span>▪</span></a><a href={githubUrl}>Open source <span>▪</span></a></nav><div class="source-card"><p class="micro">Program · Devnet</p><p>Open source. Read the program, the keeper and the tests.</p><a class="micro" href={githubUrl}>View on GitHub →</a></div></div>
        <div class="safety-detail"><h3>Payouts locked at purchase</h3><p>Every cover locks its full payout in the vault when you buy. The program pays on a proven touch; the team cannot choose or cancel a claim.</p><dl class="rule-list">{#each rules as [id, label, body] (id)}<div id={`safety-${id}`}><dt>{label}</dt><dd>{body}</dd></div>{/each}</dl><p class="risk-note">Devnet prototype, upgradeable during the hackathon. Short wicks between oracle updates can be missed. Exchange prices can differ; keeper downtime can leave gaps in the price tape.</p></div>
        <figure class="padlock-panel"><HairlineFigure kind="padlock" label="An isometric padlock representing payouts locked at purchase" /><figcaption class="micro">:: Fig. 03 · Locked at purchase</figcaption></figure>
      </div>
    </div></section>

    <section id="vault" class="section" aria-labelledby="vault-title"><div class="wrap">
      <div class="section-header"><div><Tag>For liquidity providers</Tag><h2 id="vault-title"><span>Sell cover.</span><span>Earn the premium.</span></h2></div><p class="lead">Deposit test USDC and take the other side of every Airbag. Premiums are priced 25% above the fair chance of a touch; LPs earn that margin and pay the claims.</p></div>
      <div class="vault-grid"><figure class="vault-figure"><HairlineFigure kind="vault" label="An isometric vault door with a turning dial" /><figcaption class="micro">:: Fig. 04 · The vault</figcaption></figure><div class="vault-data">
        <div class="market-meta"><span class="mono">Main vault <span class="desktop-only">· SOL, BTC, ETH, both sides</span></span><span class="example-label">Example numbers, not live</span></div>
        <dl class="vault-stats">{#each stats as [label, value] (label)}<div><dt class="micro">{label}</dt><dd>{value}<small>aUSDC</small></dd></div>{/each}</dl>
        <div class="exposure"><div class="exposure-head micro"><span>Exposure per asset and side</span><span>Cap 25%</span></div>{#each exposure as item (item.label)}<div class="exposure-row"><span class="micro">{item.label}</span><meter min="0" max="25" value={item.value} aria-label={`${item.label} exposure, ${item.value}% of vault, cap 25%`}>{item.value}%</meter><span class="mono">{item.value}%</span></div>{/each}</div>
        <div class="buttons"><Button href="/app/vault">Deposit test USDC</Button><Button href="/app/vault" variant="secondary">Withdraw</Button></div><p class="table-note">Withdraw any time, except funds locked for active covers.</p><p class="risk-note">LPs can lose money when claims exceed premiums. Late depositors miss premiums already earned but share claims on older covers.</p>
      </div></div>
    </div></section>

    <section id="faq" class="section" aria-labelledby="faq-title"><div class="wrap faq-grid">
      <div class="faq-intro"><Tag>FAQ</Tag><h2 id="faq-title"><span>Questions,</span><span>answered.</span></h2><p class="lead">Short answers. The docs have the long ones.</p></div>
      <div class="questions">{#each questions as question, i (question.question)}<div class="question"><h3><span class="question-heading"><span class="question-number mono">{String(i + 1).padStart(3, "0")}</span><span>{question.question}</span></span><button aria-expanded={expanded.includes(question.question)} aria-controls={`answer-${i}`} onclick={() => expanded = expanded.includes(question.question) ? expanded.filter((q) => q !== question.question) : [...expanded, question.question]}><span class="question-number mono">{String(i + 1).padStart(3, "0")}</span><span>{question.question}</span><span class="question-sign" aria-hidden="true">{expanded.includes(question.question) ? "−" : "+"}</span></button></h3><p id={`answer-${i}`} class={cn(!expanded.includes(question.question) && "collapsed")}>{question.answer}</p></div>{/each}</div>
      <aside class="glossary"><h3 class="micro">Four words to know</h3><dl>{#each glossary as [term, definition] (term)}<div><dt class="micro">{term}</dt><dd>{definition}</dd></div>{/each}</dl><p>Read how premiums, limits and triggers work in the program.</p><Button href={docsUrl}>Read the docs</Button></aside>
    </div></section>

    <section class="section final-cta" aria-labelledby="final-title"><div class="wrap section-header"><div><Tag>Try it on devnet</Tag><h2 id="final-title"><span>Feel a wick</span><span>before it happens.</span></h2></div><div><p class="lead">Get a burner wallet with 1,000 test aUSDC, cover a position, then press Simulate wick on DEMO-SOL.</p><div class="buttons"><Button href="/app/protect">Launch app</Button><Button href={docsUrl} variant="secondary">Read the docs</Button></div><p class="micro">Devnet only · No real money</p></div></div></section>
  </main>
  <LandingFooter />
</div>

<style>
  .landing { --hairline-plate: var(--illustration-plate); --hairline-hi: var(--illustration-hi); --hairline-edge: var(--illustration-edge); --hairline-mid: var(--illustration-mid); --hairline-lo: var(--illustration-lo); --hairline-stroke: .9; }
  .landing :global(a:focus-visible), .landing :global(button:focus-visible) { outline: 2px solid var(--color-gold); outline-offset: 4px; }
  .wrap { max-width: 1440px; margin: 0 auto; padding-left: 36px; padding-right: 36px; }
  .mono, .micro, .example-label, td, dd { font-family: var(--font-mono); font-variant-numeric: tabular-nums; }
  .micro { font-size: 10px; line-height: 1.4; text-transform: uppercase; letter-spacing: .04em; }
  .mono { font-size: 12px; }
  .hero { padding-top: 72px; padding-bottom: 12px; }
  .hero-top { display: grid; grid-template-columns: 58fr 42fr; gap: 12px; }
  h1 { margin: 32px 0 0; font-size: 88px; line-height: 1.11; font-weight: 400; letter-spacing: -3.5px; }
  .hero-lead { padding-top: 54px; max-width: 448px; }
  .hero-lead > p:first-child { min-height: 88px; font-size: 20px; line-height: 1.1; }
  .buttons { display: flex; gap: 12px; margin-top: 24px; }
  .buttons :global(a) { flex: 1; max-width: 218px; }
  .proof { margin-top: 24px; color: var(--color-muted); }
  .hero-panel { overflow: hidden; margin-top: 56px; height: 520px; background: var(--color-surface); position: relative; display: flex; align-items: center; justify-content: flex-end; padding-right: 72px; }
  figure { margin: 0; position: relative; background: var(--color-surface); }
  .cushion { position: absolute; left: 8%; top: -64px; width: 56.14%; height: 614px; }
  .cushion figcaption { position: absolute; top: 88px; left: calc(-14.25% + 24px); white-space: nowrap; }
  .hero-example { position: absolute; bottom: 24px; left: 24px; color: var(--color-muted); }
  .cover-card { width: 320px; background: var(--color-bg); border: 1px solid var(--color-border); position: relative; }
  .cover-head { padding: 14px 16px; display: flex; justify-content: space-between; align-items: center; gap: 8px; }
  .cover-head .mono { font-size: 11px; }
  .status { display: inline-flex; background: color-mix(in srgb, var(--color-success) 20%, var(--color-bg)); color: var(--color-text); padding: 2px 8px; font: 10px/1 var(--font-mono); text-transform: uppercase; }
  .cover-facts > div { display: flex; justify-content: space-between; gap: 12px; border-top: 1px solid var(--color-border); padding: 12px 16px; font-size: 14px; }
  .cover-facts dd { font-size: 16px; }
  .cover-payout { display: flex; align-items: center; justify-content: space-between; gap: 8px; background: var(--color-gold); color: var(--color-on-gold); padding: 16px; font-size: 14px; }
  .cover-payout strong { font: 24px/1.25 var(--font-mono); letter-spacing: -1px; }
  .integrations { display: grid; grid-template-columns: 218fr 1138fr; gap: 12px; padding-top: 0; padding-bottom: 96px; }
  .integration-intro { padding: 16px; border: 1px solid var(--color-border); }
  .integration-intro p { font-size: 12px; line-height: 1.4; margin-top: 24px; }
  .venue-grid { display: grid; grid-template-columns: repeat(5,1fr); gap: 12px; }
  .venue-grid > div { border: 1px solid var(--color-border); padding: 16px; display: flex; flex-direction: column; justify-content: space-between; min-height: 104px; }
  .venue-grid p { font-size: 20px; letter-spacing: -.6px; }
  .demo-venue { display: none !important; }
  .section { border-top: 1px solid var(--color-border); padding-top: 96px; padding-bottom: 96px; scroll-margin-top: 24px; }
  .section-header { display: grid; grid-template-columns: 2.027fr 1fr; gap: 12px; align-items: end; margin-bottom: 56px; }
  h2 { font-size: 56px; line-height: 1.1; letter-spacing: -2px; font-weight: 400; margin-top: 24px; }
  h2 > span { display: block; border-bottom: 1px solid var(--color-border); padding-bottom: 7px; }
  h3 { font-size: 24px; line-height: 1.25; font-weight: 400; letter-spacing: -.7px; }
  .lead { font-size: 16px; line-height: 1.4; max-width: 570px; }
  .steps { display: grid; grid-template-columns: repeat(3,1fr); gap: 12px; }
  .steps li { border-left: 1px solid var(--color-border); padding-left: 20px; padding-right: 24px; }
  .step-number { display: block; margin-bottom: 32px; }
  .steps h3 { margin-bottom: 12px; }
  .steps p { font-size: 14px; line-height: 1.45; min-height: 60px; margin-bottom: 36px; }
  .math-row { display: grid; grid-template-columns: 2.027fr 1fr; gap: 12px; }
  table { width: 100%; border-collapse: collapse; text-align: left; }
  thead { background: var(--color-surface); }
  thead th { font: 12px/1.2 var(--font-mono); text-transform: uppercase; }
  .math-table th, .math-table td { padding: 16px; border-bottom: 1px solid var(--color-border); font-weight: 400; }
  .math-table thead th { padding-top: 13px; padding-bottom: 13px; }
  .math-table tbody th { font-size: 14px; }
  .math-table td { width: 24%; font-size: 16px; }
  .table-note { font-size: 12px; line-height: 1.45; color: var(--color-muted); padding-top: 16px; }
  .math-highlight { background: var(--color-gold); color: var(--color-on-gold); padding: 24px; display: flex; flex-direction: column; justify-content: space-between; gap: 24px; }
  blockquote { font-size: 24px; line-height: 1.25; letter-spacing: -.6px; }
  .math-highlight > div > p:last-child { font-size: 12px; line-height: 1.4; margin-top: 8px; }
  .market-meta { display: flex; align-items: center; justify-content: space-between; gap: 10px; margin-bottom: 12px; text-transform: uppercase; }
  .example-label { background: color-mix(in srgb, var(--color-gold) 28%, var(--color-bg)); font-size: 10px; padding: 4px 8px; text-transform: uppercase; white-space: nowrap; }
  .market-table th, .market-table td { padding: 16px; border-bottom: 1px solid var(--color-border); font-weight: 400; }
  .market-table thead th { padding-top: 13px; padding-bottom: 13px; font-size: 11px; }
  .market-table { table-layout: fixed; }
  .market-table .status { white-space: normal; height: 30px; align-items: center; }
  .cover-head .status { width: 130px; height: 24px; align-items: center; }
  .market-table tbody th { width: 25%; font-size: 14px; }
  .market-table tbody th a { display: flex; align-items: center; gap: 12px; }
  .market-table small { display: block; margin-top: 4px; font: 10px/1 var(--font-mono); text-transform: uppercase; color: var(--color-muted); }
  .market-table td { font-size: 16px; white-space: nowrap; }
  .market-pixel { width: 14px; height: 14px; background: var(--color-gold); box-shadow: inset 0 0 0 4px var(--color-gold); flex-shrink: 0; }
  .demo-pixel { background: var(--color-faint); box-shadow: none; }
  .demo-status { background: var(--color-gold); color: var(--color-on-gold); }
  .market-note { padding-left: 16px; max-width: 1080px; }
  #markets { padding-bottom: 128px; }
  .demo-section { background: #0b0b0a; color: #f5f5f2; --color-bg: #0b0b0a; --color-surface: #232322; --color-border: #323432; --color-primary: #fff; --color-on-primary: #111110; --color-text: #f5f5f2; }
  .demo-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 9%; }
  .demo-copy .lead { margin-top: 24px; }
  .demo-buttons { margin-top: 40px; }
  .demo-panel { padding: 24px; background: #171716; }
  .demo-panel-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
  .demo-chart { display: block; width: 100%; height: 240px; margin-top: 24px; }
  .chart-grid path { fill: none; stroke: #323432; }
  .chart-price { fill: none; stroke: #f5f5f2; stroke-width: 1.5; vector-effect: non-scaling-stroke; }
  .chart-limit { fill: none; stroke: var(--color-gold); stroke-dasharray: 4 4; }
  .demo-chart text { font: 10px var(--font-mono); fill: #a2ae9d; }
  .timeline { display: grid; grid-template-columns: repeat(4,1fr); margin-top: 24px; }
  .timeline li { border: 1px solid #323432; padding: 12px; display: flex; flex-direction: column; gap: 8px; font-size: 12px; }
  .timeline li:last-child { background: var(--color-gold); color: var(--color-on-gold); }
  .demo-note { margin-top: 24px; color: #a2ae9d; }
  .safety-grid { display: grid; grid-template-columns: 1fr 1.35fr 1.7fr; gap: 12px; align-items: start; }
  .safety-sidebar { font-size: 14px; }
  .safety-sidebar nav a { display: flex; justify-content: space-between; align-items: center; padding: 15px 0; border-top: 1px solid var(--color-border); }
  .safety-sidebar nav a:first-child { border-color: var(--color-text); }
  .safety-sidebar nav a span { color: var(--color-gold); padding-right: 8px; }
  .source-card { background: var(--color-surface); padding: 16px; margin-top: 0; }
  .source-card > p:nth-child(2) { margin: 36px 0 8px; line-height: 1.4; }
  .safety-detail > p { font-size: 14px; line-height: 1.45; margin-top: 16px; }
  .rule-list { margin-top: 16px; }
  .rule-list > div { display: grid; grid-template-columns: 88px 1fr; gap: 12px; padding: 12px 0; border-top: 1px solid var(--color-border); scroll-margin-top: 24px; }
  .rule-list dt { font: 10px/1.5 var(--font-mono); text-transform: uppercase; }
  .rule-list dd { font: 12px/1.4 var(--font-sans); }
  .risk-note { color: var(--color-muted); font-size: 12px !important; line-height: 1.45; margin-top: 16px; }
  .padlock-panel { height: 378px; }
  .padlock-panel figcaption, .vault-figure figcaption { position: absolute; bottom: 20px; left: 20px; color: var(--color-muted); }
  .vault-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
  .vault-figure { height: 525px; }
  .vault-stats { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
  .vault-stats > div { padding: 16px; background: var(--color-surface); min-height: 115px; display: flex; flex-direction: column; justify-content: space-between; gap: 24px; }
  .vault-stats dd { font-size: 24px; line-height: 1.25; letter-spacing: -.6px; }
  .vault-stats small { font: 12px/1.4 var(--font-sans); margin-left: 8px; letter-spacing: 0; }
  .exposure { margin-top: 32px; }
  .exposure-head { display: flex; justify-content: space-between; gap: 12px; }
  .exposure-row { display: grid; grid-template-columns: 96px 1fr 64px; gap: 12px; align-items: center; min-height: 47px; }
  .exposure-row > span:last-child { text-align: right; font-size: 16px; }
  meter { appearance: none; width: 100%; height: 8px; background: var(--color-border); border: 0; border-radius: 0; }
  meter::-webkit-meter-bar { background: var(--color-border); border: 0; border-radius: 0; height: 8px; }
  meter::-webkit-meter-optimum-value { background: var(--color-text); border-radius: 0; }
  meter::-moz-meter-bar { background: var(--color-text); }
  .vault-data > .buttons { margin-top: 24px; }
  .faq-grid { display: grid; grid-template-columns: 1fr 2.027fr; gap: 40px 12px; }
  .faq-intro { grid-column: 1; grid-row: 1; }
  .faq-intro .lead { margin-top: 24px; }
  .questions { grid-column: 2; grid-row: 1 / span 2; }
  .question { border-top: 1px solid var(--color-border); padding: 24px 0; }
  .question h3 { font-size: 20px; letter-spacing: -.5px; }
  .question-heading { display: grid; grid-template-columns: 103px 1fr; gap: 12px; }
  .question button { display: none; grid-template-columns: 103px 1fr 20px; gap: 12px; text-align: left; width: 100%; cursor: pointer; align-items: start; }
  .question-number { font-size: 12px; line-height: 26px; letter-spacing: 0; }
  .question p { margin: 8px 32px 0 115px; font-size: 14px; line-height: 1.45; }
  .glossary { background: var(--color-surface); padding: 16px; grid-column: 1; grid-row: 2; align-self: start; }
  .glossary dl { margin-top: 22px; }
  .glossary dl > div { display: grid; grid-template-columns: 72px 1fr; gap: 12px; padding: 12px 0; border-top: 1px solid var(--color-border); }
  .glossary dd { font: 12px/1.4 var(--font-sans); }
  .glossary > p { font-size: 14px; line-height: 1.4; margin: 20px 0 16px; }
  .glossary :global(a) { width: 218px; }
  .final-cta { background: var(--color-surface); }
  .final-cta .section-header { margin-bottom: 0; }
  .final-cta .micro { margin-top: 24px; }
  .mobile-only { display: none; }
  @media (min-width: 768px) and (max-width: 1100px) { h1 { font-size: 64px; } h2 { font-size: 44px; } .hero-panel { padding-right: 24px; } .market-table th, .market-table td { padding: 12px 8px; font-size: 12px; } .market-table thead th { font-size: 9px; } .demo-grid { gap: 24px; } .demo-panel-head .mono { font-size: 10px; } .vault-stats small { display: block; margin-left: 0; } }
  @media (max-width: 767px) {
    .wrap { padding-left: 18px; padding-right: 18px; }
    .hero { padding-top: 32px; padding-bottom: 40px; }
    .hero-top { display: flex; flex-direction: column; gap: 20px; }
    h1 { font-size: 44px; line-height: 1.05; letter-spacing: -1.1px; margin-top: 20px; }
    .hero-lead { padding: 0; max-width: none; }
    .hero-lead > p:first-child { min-height: 0; font-size: 16px; line-height: 1.4; }
    .buttons { flex-direction: column; gap: 10px; margin-top: 20px; }
    .buttons :global(a) { max-width: none; flex: auto; height: 44px; }
    .proof { display: none; }
    .hero-panel { overflow: hidden; margin-top: 20px; height: auto; display: flex; flex-direction: column; padding: 0; background: transparent; }
    .cushion { position: relative; left: auto; top: auto; width: 100%; height: 300px; }
    .cushion figcaption { top: auto; bottom: 16px; left: 12px; font-size: 9px; }
    .cover-card { width: 100%; margin-top: 20px; }
    .cover-head { padding: 12px; }
    .cover-facts { display: grid; grid-template-columns: 1fr 1fr; }
    .cover-facts > div { padding: 12px; display: flex; flex-direction: column; gap: 8px; }
    .cover-facts > div:nth-child(even) { border-left: 1px solid var(--color-border); }
    .cover-facts dt { font: 10px/1.4 var(--font-mono); text-transform: uppercase; }
    .cover-payout { padding: 12px; }
    .hero-example { position: relative; bottom: auto; left: auto; align-self: flex-start; margin-top: 20px; font-size: 9px; }
    .integrations { padding-bottom: 40px; display: flex; flex-direction: column; gap: 20px; }
    .integration-intro { border: 0; padding: 0; }
    .integration-intro > .micro { display: none; }
    .integration-intro p { margin: 0; font-size: 14px; }
    .venue-grid { grid-template-columns: repeat(3,1fr); gap: 8px; }
    .venue-grid > div { padding: 12px; min-height: 82px; }
    .venue-grid p { font-size: 16px; }
    .demo-venue { display: flex !important; }
    .section { padding-top: 56px; padding-bottom: 56px; }
    .section-header { display: flex; flex-direction: column; gap: 24px; align-items: stretch; margin-bottom: 24px; }
    h2 { font-size: 32px; line-height: 1.12; letter-spacing: -.8px; margin-top: 24px; }
    h2 > span { border: 0; padding: 0; }
    h3 { font-size: 20px; }
    .lead { font-size: 16px; }
    .steps { display: flex; flex-direction: column; gap: 0; }
    .steps li { display: grid; grid-template-columns: 36px 1fr; gap: 12px; padding: 20px 0; border-left: 0; border-top: 1px solid var(--color-border); }
    .step-number { margin: 0; }
    .steps h3 { margin-bottom: 8px; }
    .steps p { min-height: 0; margin-bottom: 16px; }
    .math-row { display: flex; flex-direction: column; gap: 24px; }
    .math-table th, .math-table td { padding: 14px 12px; }
    .math-table th:first-child { width: 52%; }
    .math-table thead th { font-size: 10px; }
    .math-table tbody th { font-size: 12px; line-height: 1.4; }
    .math-table td { font-size: 14px; padding-left: 4px; padding-right: 4px; }
    .math-highlight { padding: 24px 20px; gap: 32px; }
    blockquote { font-size: 24px; }
    .market-meta { flex-wrap: wrap; }
    .market-table, .market-table tbody { display: block; }
    .market-table thead { display: none; }
    .market-table tr { display: grid; grid-template-columns: repeat(3,minmax(0,1fr)); margin-top: 12px; background: var(--color-surface); position: relative; }
    .market-table .status { width: 104px; height: 24px; font-size: 9px; }
    .market-table tbody th { width: 100%; grid-column: 1/-1; padding: 12px; padding-right: 128px; }
    .market-table td { display: flex; flex-direction: column; gap: 8px; padding: 12px 8px; font-size: 14px; border: 0; }
    .market-table td[data-label]::before { content: attr(data-label); font-size: 9px; text-transform: uppercase; color: var(--color-muted); }
    .market-table td.cap-cell { display: none; }
    .market-table td.status-cell { position: absolute; top: 12px; right: 12px; padding: 0; }
    .market-table .unit { font-size: 9px; line-height: 1; }
    .market-table tbody th a { gap: 8px; }
    .market-note { padding-left: 0; }
    #markets { padding-bottom: 56px; }
    .demo-grid { display: flex; flex-direction: column; gap: 24px; }
    .demo-copy { display: contents; }
    .demo-copy h2 { margin-top: 0; }
    .demo-copy .lead { margin-top: 0; }
    .demo-panel { padding: 0; background: transparent; }
    .demo-panel-head { display: none; }
    .demo-chart { margin: 0; height: 180px; background: #232322; }
    .timeline { display: flex; flex-direction: column; margin-top: 24px; }
    .timeline li { flex-direction: row; align-items: center; justify-content: space-between; padding: 12px; }
    .demo-note { font-size: 9px; }
    .demo-buttons { order: 1; margin-top: 0; }
    .safety-grid { display: flex; flex-direction: column; gap: 24px; }
    .safety-sidebar { display: none; }
    .safety-detail { order: 1; width: 100%; }
    .safety-detail > h3, .safety-detail > p:first-of-type { display: none; }
    .rule-list { margin: 0; }
    .rule-list > div { grid-template-columns: 84px 1fr; }
    .rule-list dd { font-size: 14px; }
    .padlock-panel { height: 260px; width: 100%; }
    .padlock-panel figcaption { display: none; }
    .vault-grid { display: flex; flex-direction: column; gap: 24px; }
    .vault-figure { height: 240px; width: 100%; }
    .vault-figure figcaption { display: none; }
    .vault-data { width: 100%; }
    .vault-data .market-meta > .mono { font-size: 10px; }
    .vault-stats { gap: 8px; }
    .vault-stats > div { padding: 12px; min-height: 110px; gap: 16px; }
    .vault-stats dd { font-size: 24px; }
    .vault-stats small { display: block; margin: 0; }
    .exposure-head { font-size: 9px; }
    .exposure-row { grid-template-columns: 72px 1fr 46px; gap: 8px; }
    .exposure-row > .mono { font-size: 14px; }
    .faq-grid { display: flex; flex-direction: column; gap: 24px; }
    .questions { width: 100%; }
    .question { padding: 14px 0; }
    .question h3 { font-size: 16px; line-height: 1.4; letter-spacing: -.2px; }
    .question-heading { display: none; }
    .question button { display: grid; grid-template-columns: 28px 1fr 14px; gap: 10px; }
    .question-number { font-size: 10px; line-height: 22px; }
    .question p { margin: 10px 0 0; }
    .question p.collapsed { display: none; }
    .glossary { width: 100%; }
    .glossary > p, .glossary :global(a) { display: none; }
    .final-cta .micro { font-size: 9px; }
    .mobile-only { display: inline; }
    .desktop-only { display: none; }
  }
  @media (prefers-reduced-motion: reduce) { :global(html) { scroll-behavior: auto; } }
</style>
