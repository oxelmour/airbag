<script lang="ts">
  import { cn } from "$lib/utils";

  type Props = {
    /** Distance covered, 0 (at the current price) to 1 (at the limit). */
    value: number;
    label?: string;
    startLabel?: string;
    endLabel?: string;
    tone?: "gold" | "success" | "danger";
    class?: string;
  };

  let {
    value,
    label,
    startLabel = "Price",
    endLabel = "Limit",
    tone = "gold",
    class: className,
  }: Props = $props();

  let clamped = $derived(Math.min(1, Math.max(0, value)));

  const tones = {
    gold: "bg-gold",
    success: "bg-success",
    danger: "bg-danger",
  } as const;
</script>

<div class={cn("flex flex-col gap-2", className)}>
  {#if label}
    <div class="flex items-baseline justify-between">
      <span class="text-sm text-muted">{label}</span>
      <span class="font-mono text-sm">{Math.round(clamped * 100)}%</span>
    </div>
  {/if}
  <div
    class="h-2 w-full bg-surface-2"
    role="meter"
    aria-valuenow={Math.round(clamped * 100)}
    aria-valuemin={0}
    aria-valuemax={100}
  >
    <div class={cn("h-full", tones[tone])} style:width={`${clamped * 100}%`}></div>
  </div>
  <div class="flex justify-between font-mono text-xs text-muted">
    <span>{startLabel}</span>
    <span>{endLabel}</span>
  </div>
</div>
