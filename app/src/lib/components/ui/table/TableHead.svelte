<script lang="ts">
  import { cn } from "$lib/utils";
  import type { Snippet } from "svelte";

  type Props = { numeric?: boolean; class?: string; children: Snippet };

  let { numeric = false, class: className, children }: Props = $props();
</script>

<th
  class={cn(
    "px-3 py-2 font-mono text-xs font-medium uppercase tracking-wide text-muted",
    numeric ? "text-right" : "text-left",
    className,
  )}
>
  {@render children()}
</th>
