<script lang="ts">
  const COLUMNS: { heading: string; links: { label: string; href: string }[] }[] = [
    {
      heading: "Product",
      links: [
        { label: "Protect", href: "/app/protect" },
        { label: "My Airbags", href: "/app/airbags" },
        { label: "Vault", href: "/app/vault" },
        { label: "Demo", href: "/app/demo" },
      ],
    },
    {
      heading: "Markets",
      links: [
        { label: "SOL-PERP", href: "/app/protect" },
        { label: "BTC-PERP", href: "/app/protect" },
        { label: "ETH-PERP", href: "/app/protect" },
        { label: "DEMO-SOL", href: "/app/demo" },
      ],
    },
    {
      heading: "Developers",
      links: [
        { label: "Program", href: "https://github.com/oxelmour/airbag" },
        { label: "SDK", href: "https://github.com/oxelmour/airbag" },
        { label: "Keeper", href: "https://github.com/oxelmour/airbag" },
      ],
    },
  ];
</script>

<footer class="bg-black text-white">
  <div class="mx-auto max-w-[1440px] px-6 py-12">
    <div class="grid grid-cols-2 gap-8 md:grid-cols-4">
      <div>
        <p class="text-lg font-bold tracking-tight">AIRBAG</p>
        <p class="mt-2 max-w-56 text-sm text-white/60">
          Wick insurance for Solana perp traders. One Airbag for every perp on Solana.
        </p>
      </div>
      {#each COLUMNS as column (column.heading)}
        <div>
          <h3 class="font-mono text-xs uppercase tracking-wide text-white/60">
            {column.heading}
          </h3>
          <ul class="mt-3 flex flex-col gap-2">
            {#each column.links as link (link.label + link.href)}
              <li>
                <a href={link.href} class="text-sm text-white/80 hover:text-white">
                  {link.label}
                </a>
              </li>
            {/each}
          </ul>
        </div>
      {/each}
    </div>
    <p
      class="mt-12 text-center text-[18vw] leading-none font-bold tracking-tight text-white/10 select-none md:text-[10rem]"
      aria-hidden="true"
    >
      AIRBAG
    </p>
    <p class="mt-8 border-t border-white/15 pt-4 font-mono text-xs text-white/50">
      Devnet MVP. Test funds only — never reuse a burner key on mainnet.
    </p>
  </div>
</footer>
