<script lang="ts">
  import { Button } from "$lib/components/ui/button";
  import { ThemeToggle } from "$lib/components/ui/theme-toggle";
  let menuOpen = $state(false);
  const links = [["how-it-works", "How it works"], ["markets", "Markets"], ["demo", "Demo"], ["safety", "Safety"], ["vault", "Vault"], ["faq", "FAQ"]];
</script>

<header class="landing-nav">
  <div class="nav-row">
    <a href="/" class="brand" aria-label="Airbag home"><span class="brand-pixel" aria-hidden="true"></span>airbag</a>
    <nav class="desktop-links" aria-label="Landing page">
      {#each links as [id, label] (id)}<a href={`#${id}`}>{label}</a>{/each}
    </nav>
    <div class="nav-actions">
      <span class="devnet">:: DEVNET</span>
      <ThemeToggle />
      <div class="launch"><Button href="/app/protect">Launch app</Button></div>
      <button class="menu-button" aria-label={menuOpen ? "Close menu" : "Open menu"} aria-expanded={menuOpen} aria-controls="landing-menu" onclick={() => menuOpen = !menuOpen}>
        <svg viewBox="0 0 24 24" width="20" height="20" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d={menuOpen ? "M5 5l14 14M5 19L19 5" : "M3 7h18M3 12h18M3 17h18"} /></svg>
      </button>
    </div>
  </div>
  {#if menuOpen}
    <nav id="landing-menu" class="mobile-links" aria-label="Mobile landing page">
      {#each links as [id, label] (id)}<a href={`#${id}`} onclick={() => menuOpen = false}>{label}</a>{/each}
      <Button href="/app/protect">Launch app</Button>
    </nav>
  {/if}
</header>

<style>
  .landing-nav { border-bottom: 1px solid var(--color-border); background: var(--color-nav); }
  .nav-row { max-width: 1440px; height: 72px; margin: auto; padding: 0 36px; display: flex; align-items: center; justify-content: space-between; gap: 20px; }
  .brand { display: inline-flex; align-items: center; gap: 10px; font-size: 24px; letter-spacing: -1px; }
  .brand-pixel { width: 20px; height: 20px; background: var(--color-gold); position: relative; }
  .brand-pixel::after { content: ""; position: absolute; inset: 5px; background: var(--color-on-gold); }
  .desktop-links, .nav-actions { display: flex; align-items: center; gap: 28px; }
  .desktop-links { flex: 0 0 456px; margin-left: auto; margin-right: auto; font-size: 16px; }
  .desktop-links a:nth-child(1) { width: 96px; }
  .desktop-links a:nth-child(2) { width: 60px; }
  .desktop-links a:nth-child(3) { width: 44px; }
  .desktop-links a:nth-child(4) { width: 48px; }
  .desktop-links a:nth-child(5) { width: 38px; }
  .desktop-links a:nth-child(6) { width: 30px; }
  .desktop-links a:hover, .mobile-links a:hover { text-decoration: underline; text-underline-offset: 5px; }
  .nav-actions { gap: 12px; }
  .devnet { font: 12px var(--font-mono); white-space: nowrap; }
  .launch { width: 140px; }
  .launch :global(a) { width: 100%; }
  .menu-button { display: none; }
  .mobile-links { padding: 18px; display: grid; gap: 18px; border-top: 1px solid var(--color-border); }
  @media (max-width: 1100px) { .desktop-links { gap: 16px; flex-basis: 396px; } .devnet { display: none; } }
  @media (max-width: 767px) { .nav-row { height: 64px; padding: 0 18px; gap: 8px; } .brand { font-size: 20px; } .brand-pixel { width: 18px; height: 18px; } .desktop-links, .launch { display: none; } .devnet { display: inline; font-size: 10px; } .nav-actions { gap: 10px; } .menu-button { display: grid; place-items: center; width: 36px; height: 36px; cursor: pointer; } }
</style>
