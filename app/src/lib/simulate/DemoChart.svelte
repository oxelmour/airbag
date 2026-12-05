<script lang="ts">
  import { Axis, Chart, Spline, Svg } from "layerchart";
  import * as ChartUI from "$lib/components/ui/chart";
  import { usd } from "$lib/protect/quote";

  let { history, limit, touch, current }: {
    history: { time: number; price: number }[];
    limit?: number;
    touch?: { time: number; price: number };
    current?: number;
  } = $props();

  const domain = $derived.by(() => {
    const values = [...history.map((p) => p.price), current, limit, touch?.price]
      .filter((v): v is number => v !== undefined && Number.isFinite(v) && v > 0);
    const low = Math.min(...values);
    const high = Math.max(...values);
    const padding = Math.max((high - low) * 0.25, high * 0.01);
    return [Math.max(0.00000001, low - padding), high + padding];
  });
</script>

<div class="price-chart bg-surface" aria-label="Demo oracle prices, cover limit and wick touch">
  {#if history.length && current !== undefined}
    <ChartUI.Container config={{ price: { label: "Demo price", color: "var(--color-text)" } }} class="h-full w-full aspect-auto">
      <Chart data={history} x="time" y="price" yDomain={domain} padding={{ top: 28, right: 64, bottom: 32, left: 16 }} tooltipContext={false}>
        {#snippet children({ context })}
          {@const touchX = touch ? Number(context.xScale(touch.time)) : 0}
          {@const touchY = touch ? Number(context.yScale(touch.price)) : 0}
          {@const flip = touch ? touchX > context.width * 0.7 : false}
          <Svg>
            <Axis placement="right" grid ticks={4} format={(value) => usd(Number(value))} />
            <Spline stroke="var(--color-text)" strokeWidth={1.5} />
            <line x1="0" x2={context.width} y1={context.yScale(current)} y2={context.yScale(current)} stroke="var(--color-muted)" stroke-dasharray="3 5" />
            <text x="6" y={context.yScale(current) - 8} fill="var(--color-muted)">CURRENT {usd(current)}</text>
            {#if limit}
              <line x1="0" x2={context.width} y1={context.yScale(limit)} y2={context.yScale(limit)} stroke="var(--color-gold)" stroke-width="2" />
              <text x="6" y={context.yScale(limit) - 9} fill="var(--color-text)">LIMIT {usd(limit)}</text>
            {/if}
            {#if touch}
              <circle cx={touchX} cy={touchY} r="6" fill="var(--color-gold)" stroke="var(--color-text)" stroke-width="1" />
              <text x={flip ? touchX - 12 : touchX + 12} y={touchY + 4} text-anchor={flip ? "end" : "start"} fill="var(--color-text)">TOUCH {usd(touch.price)}</text>
            {/if}
          </Svg>
        {/snippet}
      </Chart>
    </ChartUI.Container>
  {:else}
    <div class="flex h-full flex-col items-center justify-center gap-3 px-6 text-center">
      <p class="font-mono text-xs text-muted">:: WAITING FOR DEMO PRICES</p>
      <p class="max-w-sm text-sm text-muted">The chart starts with the first observed price. No simulated price history is shown.</p>
    </div>
  {/if}
</div>

<style>
  .price-chart { height: 320px; }
  .price-chart :global(text) { font-family: var(--font-mono); font-size: 10px; }
  .price-chart :global(.lc-axis-tick-label) { fill: var(--color-muted); }
  @media (min-width: 1024px) { .price-chart { height: 400px; } }
</style>
