<script lang="ts">
  import { getTheme, toggleTheme } from "$lib/theme.svelte";
  import { cn } from "$lib/utils";

  type Props = { class?: string };

  let { class: className }: Props = $props();
</script>

<button
  type="button"
  onclick={toggleTheme}
  aria-label={getTheme() === "dark" ? "Switch to light theme" : "Switch to dark theme"}
  class={cn(
    "inline-flex size-9 cursor-pointer items-center justify-center border border-border bg-background text-foreground hover:bg-surface",
    className,
  )}
>
  {#if getTheme() === "dark"}
    <!-- Sun: light theme is one click away. -->
    <svg class="size-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
    </svg>
  {:else}
    <!-- Moon: dark theme is one click away. -->
    <svg class="size-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
      <path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8Z" />
    </svg>
  {/if}
</button>
