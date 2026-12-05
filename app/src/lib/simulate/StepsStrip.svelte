<script lang="ts">
  import { cn } from "$lib/utils";
  import type { StepId, StepStatus } from "./steps";

  let { steps, detail = {} }: {
    steps: Record<StepId, StepStatus>;
    detail?: Partial<Record<StepId, string>>;
  } = $props();

  const items: { id: StepId; label: string }[] = [
    { id: "buy", label: "001 Buy" },
    { id: "active", label: "002 Active" },
    { id: "wick", label: "003 Wick" },
    { id: "paid", label: "004 Paid" },
  ];

  const statusWord: Record<StepStatus, string> = {
    todo: "not started",
    current: "in progress",
    done: "done",
    failed: "failed",
  };

  const tone: Record<StepStatus, string> = {
    todo: "text-muted border-border",
    current: "text-foreground border-gold",
    done: "text-foreground border-foreground",
    failed: "text-danger border-danger",
  };
</script>

<ol class="grid grid-cols-1 gap-2 sm:grid-cols-4" aria-label="Demo progress">
  {#each items as item (item.id)}
    {@const status = steps[item.id]}
    <li
      class={cn("flex items-start gap-2 border-l-2 bg-surface px-3 py-2 font-mono text-xs uppercase tracking-wide sm:border-l-0 sm:border-t-2", tone[status])}
      aria-current={status === "current" ? "step" : undefined}
    >
      <span class="mt-0.5 flex size-3 shrink-0 items-center justify-center leading-none" aria-hidden="true">
        {#if status === "done"}
          ✓
        {:else if status === "failed"}
          ✕
        {:else if status === "current"}
          <span class="size-2 bg-gold"></span>
        {:else}
          <span class="size-2 border border-current"></span>
        {/if}
      </span>
      <span class="flex min-w-0 flex-col gap-1">
        <span class={status === "current" ? "font-medium" : undefined}>
          {item.label}<span class="sr-only"> ({statusWord[status]})</span>
        </span>
        {#if detail[item.id]}
          <span class="text-[11px] normal-case tracking-normal text-muted">{detail[item.id]}</span>
        {/if}
      </span>
    </li>
  {/each}
</ol>
