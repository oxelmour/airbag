<script lang="ts">
  import * as Chart from "$lib/components/ui/chart/index.js";
  import { PieChart } from "layerchart";

  export type MarketAllocation = {
    market: string;
    value: number;
    color: string;
  };

  let {
    allocations,
    title = "Allocation by market",
    note = "Example data, replaced by live positions once buying is implemented.",
  }: {
    allocations: MarketAllocation[];
    title?: string;
    note?: string;
  } = $props();

  const chartConfig = {
    value: { label: "Payout" },
    ...Object.fromEntries(
      allocations.map((a) => [
        a.market.toLowerCase().replace(/[^a-z0-9]+/g, "-"),
        { label: a.market, color: a.color },
      ]),
    ),
  } satisfies Chart.ChartConfig;

  const total = $derived(allocations.reduce((sum, a) => sum + a.value, 0));
</script>

<div>
  <h2 class="text-lg font-bold">{title}</h2>
  <p class="mt-1 text-sm text-muted">{note}</p>
  <Chart.Container config={chartConfig} class="mx-auto mt-4 aspect-square max-h-[280px]">
    <PieChart
      data={allocations}
      key="market"
      value="value"
      innerRadius={64}
      padding={2}
      props={{
        pie: { fill: (d: MarketAllocation) => d.color },
      }}
    >
      {#snippet tooltip()}
        <Chart.Tooltip hideLabel />
      {/snippet}
    </PieChart>
  </Chart.Container>
  <ul class="mt-4 flex flex-col gap-2">
    {#each allocations as a (a.market)}
      <li class="flex items-center gap-2 text-sm">
        <span class="size-3 shrink-0" style="background: {a.color}"></span>
        <span class="flex-1">{a.market}</span>
        <span class="font-mono">{total > 0 ? Math.round((a.value / total) * 100) : 0}%</span>
        <span class="font-mono text-muted">{a.value.toFixed(2)} aUSDC</span>
      </li>
    {/each}
  </ul>
</div>
