<script lang="ts">
  import { cn } from "$lib/utils";
  import type { Snippet } from "svelte";

  export type TagVariant = "dark" | "light" | "gold" | "success";

  type Props = {
    variant?: TagVariant;
    class?: string;
    children: Snippet;
  };

  let { variant = "dark", class: className, children }: Props = $props();

  const styles = {
    dark: "bg-primary text-on-primary",
    light: "bg-surface text-foreground",
    gold: "bg-gold text-on-gold",
    success: "bg-success text-on-success",
  } as const;
</script>

<span
  class={cn(
    "inline-flex items-center px-2 py-1 font-mono text-xs uppercase tracking-wide",
    styles[variant],
    className,
  )}
>
  ::&nbsp;{@render children()}
</span>
