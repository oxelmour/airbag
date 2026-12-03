<script lang="ts">
  import { AIRBAG_PROGRAM_ADDRESS } from "@airbag/sdk";
  import { docsUrl, githubUrl } from "./content";
  const columns = [
    { heading: "Product", links: [["Protect", "/app/protect"], ["My Airbags", "/app/airbags"], ["Vault", "/app/vault"], ["Simulate a wick", "/app/demo"]] },
    { heading: "Build", links: [["Docs", docsUrl], ["GitHub", githubUrl], ["Program on Solscan", `https://solscan.io/account/${AIRBAG_PROGRAM_ADDRESS}?cluster=devnet`], ["Keeper status", "/app/airbags"]] },
    { heading: "Markets", links: [["SOL-PERP", "/app/protect"], ["BTC-PERP", "/app/protect"], ["ETH-PERP", "/app/protect"], ["DEMO-SOL", "/app/demo"]] },
  ];
</script>

<footer class="landing-footer">
  <div class="footer-inner">
    <div class="columns">
      <div class="footer-brand"><a href="/" class="brand"><span aria-hidden="true"></span>airbag</a><p>Wick insurance for Solana perp traders.<br />Devnet only, test money.</p></div>
      {#each columns as column (column.heading)}
        <div><h2>{column.heading}</h2><ul>{#each column.links as [label, href] (label)}<li><a {href}>{label}</a></li>{/each}</ul></div>
      {/each}
      <div><h2>Hackathon</h2><p class="hackathon">Solana Perps and<br />Prediction Markets<br />December 2026</p></div>
    </div>
    <div class="meta"><span>© 2026 Airbag</span><span>Solana devnet · Test aUSDC only</span><span>Not financial advice</span></div>
    <div class="wordmark" aria-hidden="true">airbag</div>
  </div>
</footer>

<style>
  .landing-footer { background: #000; color: #fff; overflow: hidden; }
  .footer-inner { max-width: 1440px; margin: auto; padding: 72px 36px 0; }
  .columns { display: grid; grid-template-columns: 2fr repeat(4, 1fr); gap: 12px; }
  .brand { display: inline-flex; align-items: center; gap: 10px; font-size: 24px; letter-spacing: -1px; }
  .brand span { width: 20px; height: 20px; background: var(--color-gold); box-shadow: inset 0 0 0 5px var(--color-gold); position: relative; }
  .brand span::after { content: ""; position: absolute; inset: 5px; background: #2e261e; }
  .footer-brand p { margin-top: 16px; font-size: 14px; line-height: 1.4; color: #aaa; }
  h2 { font: 12px/1.2 var(--font-mono); text-transform: uppercase; color: #aaa; margin-bottom: 10px; }
  li, .hackathon { font-size: 14px; line-height: 30px; }
  li a:hover { text-decoration: underline; text-underline-offset: 4px; }
  .meta { margin-top: 72px; border-top: 1px solid #323432; padding-top: 16px; display: flex; justify-content: space-between; gap: 16px; font: 10px/1.4 var(--font-mono); text-transform: uppercase; color: #aaa; }
  .wordmark { margin-top: 60px; height: 434px; font-size: clamp(150px, 33.4vw, 481px); line-height: 1; letter-spacing: -.07em; margin-left: -.04em; user-select: none; }
  @media (max-width: 767px) { .footer-inner { padding: 40px 18px 0; } .columns { grid-template-columns: 1fr 1fr; gap: 32px 12px; } .footer-brand { grid-column: 1/-1; } .brand { font-size: 20px; } .meta { margin-top: 32px; flex-direction: column; gap: 10px; } .wordmark { height: 132px; margin-top: 32px; font-size: 34vw; } }
</style>
