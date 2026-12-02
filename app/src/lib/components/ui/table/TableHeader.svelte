<script lang="ts">
  import type { Snippet } from "svelte";

  type Props = { children: Snippet };

  let { children }: Props = $props();
</script>

<thead class="bg-surface-2">
  {@render children()}
</thead>
