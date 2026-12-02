<script lang="ts">
  import { cn } from "$lib/utils";
  import type { Snippet } from "svelte";

  type Props = { class?: string; children: Snippet };

  let { class: className, children }: Props = $props();
</script>

<table class={cn("w-full border-collapse", className)}>
  {@render children()}
</table>
