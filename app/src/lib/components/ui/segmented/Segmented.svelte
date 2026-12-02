<script lang="ts">
  import { cn } from "$lib/utils";

  export type SegmentedOption<T extends string = string> = {
    value: T;
    label: string;
  };

  type Props<T extends string = string> = {
    options: SegmentedOption<T>[];
    value: T;
    onselect?: (value: T) => void;
    label?: string;
    class?: string;
  };

  let { options, value, onselect, label, class: className }: Props = $props();
</script>

<div class={cn("inline-flex flex-col gap-2", className)}>
  {#if label}
    <span class="text-eyebrow">{label}</span>
  {/if}
  <div class="inline-flex border border-border" role="group" aria-label={label ?? "Options"}>
    {#each options as option (option.value)}
      <button
        type="button"
        onclick={() => onselect?.(option.value)}
        aria-pressed={value === option.value}
        class={cn(
          "h-9 cursor-pointer px-4 text-sm font-medium transition-colors",
          value === option.value
            ? "bg-primary text-on-primary"
            : "bg-background text-muted hover:text-foreground",
        )}
      >
        {option.label}
      </button>
    {/each}
  </div>
</div>
