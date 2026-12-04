<script lang="ts">
  import type { Snippet } from "svelte";
  import type { HTMLAttributes } from "svelte/elements";

  import { cn } from "$lib/utils.js";

  let {
    class: className,
    children,
    ...restProps
  }: HTMLAttributes<HTMLDivElement> & { children?: Snippet } = $props();
</script>

<div
  role="group"
  data-slot="field"
  class={cn("group/field flex w-full flex-col gap-2 data-[invalid=true]:text-danger", className)}
  {...restProps}
>
  {@render children?.()}
</div>
