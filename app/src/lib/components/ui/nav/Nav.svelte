<script context="module" lang="ts">
  export type NavLink = {
    href: string;
    label: string;
    hue: string;
  };

  export const NAV_LINKS: NavLink[] = [
    { href: "/app/protect", label: "Protect", hue: "#ffbe4d" },
    { href: "/app/airbags", label: "My Airbags", hue: "#19e76e" },
    { href: "/app/vault", label: "Vault", hue: "#7dd3fc" },
    { href: "/app/demo", label: "Demo", hue: "#f472b6" },
    { href: "/app/wallet", label: "Wallet", hue: "#a78bfa" },
  ];
</script>

<script lang="ts">
  import { page } from "$app/state";
  import { PixelIcon } from "$lib/components/ui/pixel-icon";
  import { ThemeToggle } from "$lib/components/ui/theme-toggle";
  import { cn } from "$lib/utils";

  function isActive(href: string): boolean {
    return page.url.pathname === href || page.url.pathname.startsWith(`${href}/`);
  }
</script>

<header class="hidden h-[72px] border-b border-border bg-nav md:block">
  <div class="mx-auto flex h-full max-w-[1440px] items-center gap-8 px-6">
    <a href="/" class="flex items-center gap-2" aria-label="Airbag home">
      <PixelIcon hue="#ffbe4d" cell={4} label="Airbag logo" />
      <span class="text-lg font-bold tracking-tight">AIRBAG</span>
    </a>
    <nav class="flex flex-1 items-center gap-6" aria-label="App">
      {#each NAV_LINKS as link (link.href)}
        <a
          href={link.href}
          aria-current={isActive(link.href) ? "page" : undefined}
          class={cn(
            "flex items-center gap-2 border-b py-1 text-base",
            isActive(link.href)
              ? "border-primary font-medium text-foreground"
              : "border-transparent text-muted hover:text-foreground",
          )}
        >
          <PixelIcon hue={link.hue} active={isActive(link.href)} />
          {link.label}
        </a>
      {/each}
    </nav>
    <ThemeToggle />
  </div>
</header>
