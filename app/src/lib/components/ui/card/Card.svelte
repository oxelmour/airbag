<script lang="ts">
  import { cn } from "$lib/utils";
  import type { Snippet } from "svelte";

  type Props = {
    title?: string;
    description?: string;
    highlight?: boolean;
    class?: string;
    children: Snippet;
  };

  let {
    title,
    description,
    highlight = false,
    class: className,
    children,
  }: Props = $props();
</script>

<section
  class={cn(
    "border border-border p-4 md:p-6",
    highlight ? "bg-success text-on-success" : "bg-surface",
    className,
  )}
>
  {#if title}
    <h3 class="text-lg font-medium">{title}</h3>
  {/if}
  {#if description}
    <p class={cn("mt-1 text-sm", highlight ? "text-on-success/80" : "text-muted")}>
      {description}
    </p>
  {/if}
  <div class={cn(title || description ? "mt-4" : "")}>
    {@render children()}
  </div>
</section>
