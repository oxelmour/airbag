<script lang="ts">
  import { page } from "$app/state";
  import { NAV_LINKS } from "$lib/components/ui/nav";
  import { PixelIcon } from "$lib/components/ui/pixel-icon";
  import { cn } from "$lib/utils";

  function isActive(href: string): boolean {
    return page.url.pathname === href || page.url.pathname.startsWith(`${href}/`);
  }
</script>

<nav
  class="fixed inset-x-0 bottom-0 z-10 flex h-16 items-stretch border-t border-border bg-nav md:hidden"
  aria-label="App"
>
  {#each NAV_LINKS as link (link.href)}
    <a
      href={link.href}
      aria-current={isActive(link.href) ? "page" : undefined}
      class={cn(
        "flex flex-1 flex-col items-center justify-center gap-1 text-xs",
        isActive(link.href) ? "font-medium text-foreground" : "text-muted",
      )}
    >
      <PixelIcon hue={link.hue} active={isActive(link.href)} />
      {link.label}
    </a>
  {/each}
</nav>
