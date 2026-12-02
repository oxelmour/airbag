<script lang="ts">
  import type { Snippet } from "svelte";

  type Props = { children: Snippet };

  let { children }: Props = $props();
</script>

<tr class="h-[55px] border-b border-border last:border-b-0">
  {@render children()}
</tr>
