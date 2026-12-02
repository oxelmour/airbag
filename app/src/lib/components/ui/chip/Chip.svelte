<script lang="ts">
  import { cn } from "$lib/utils";
  import type { Snippet } from "svelte";

  export type ChipVariant = "default" | "gold" | "success" | "danger";

  type Props = {
    variant?: ChipVariant;
    class?: string;
    children: Snippet;
  };

  let { variant = "default", class: className, children }: Props = $props();

  const styles = {
    default: "border-border bg-background text-muted",
    gold: "border-gold bg-gold/15 text-foreground",
    success: "border-success bg-success/15 text-foreground",
    danger: "border-danger bg-danger/10 text-foreground",
  } as const;
</script>

<span
  class={cn(
    "inline-flex items-center border px-2 py-0.5 font-mono text-xs",
    styles[variant],
    className,
  )}
>
  {@render children()}
</span>
