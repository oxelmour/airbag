<script lang="ts">
  import { cn } from "$lib/utils";
  import type { Snippet } from "svelte";

  type Props = {
    label: string;
    class?: string;
    children: Snippet;
  };

  let { label, class: className, children }: Props = $props();
</script>

<div class={cn("flex items-baseline justify-between gap-4 py-2", className)}>
  <span class="text-sm text-muted">{label}</span>
  <span class="font-mono text-sm">{@render children()}</span>
</div>
