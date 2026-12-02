<script lang="ts">
  import { cn } from "$lib/utils";
  import type { Snippet } from "svelte";

  type Props = { numeric?: boolean; class?: string; children: Snippet };

  let { numeric = false, class: className, children }: Props = $props();
</script>

<td
  class={cn(
    "px-3 py-2 text-sm",
    numeric ? "text-right font-mono" : "text-left",
    className,
  )}
>
  {@render children()}
</td>
