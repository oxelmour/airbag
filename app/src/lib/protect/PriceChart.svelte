<script lang="ts">
  import { Axis, Chart, Spline, Svg } from "layerchart";
  import * as ChartUI from "$lib/components/ui/chart";
  import { usd } from "./quote";

  let { history, current, liquidation, limit, onlimit }: {
    history: { time: number; price: number }[];
    current?: number;
    liquidation?: number;
    limit?: number;
    onlimit: (value: number) => void;
  } = $props();

  let drag = $state<{ startY: number; value: number; perPixel: number; low: number; high: number } | null>(null);
  const domain = $derived.by(() => {
    if (drag) return [drag.low, drag.high];
    const values = [...history.map((p) => p.price), current, liquidation, limit]
      .filter((v): v is number => v !== undefined && Number.isFinite(v) && v > 0);
    const low = Math.min(...values);
    const high = Math.max(...values);
    const padding = Math.max((high - low) * 0.25, high * 0.01);
    return [Math.max(0.00000001, low - padding), high + padding];
  });

  function startDrag(event: PointerEvent, height: number) {
    if (!limit || height <= 0) return;
    event.preventDefault();
    (event.currentTarget as SVGGElement).setPointerCapture(event.pointerId);
    drag = { startY: event.clientY, value: limit, perPixel: (domain[1] - domain[0]) / height, low: domain[0], high: domain[1] };
  }

  function moveDrag(event: PointerEvent) {
    if (!drag) return;
    onlimit(Math.round(Math.max(drag.low, Math.min(drag.high, drag.value - (event.clientY - drag.startY) * drag.perPixel)) * 1e8) / 1e8);
  }

  function keyboardLimit(event: KeyboardEvent) {
    if (!limit || !["ArrowUp", "ArrowRight", "ArrowDown", "ArrowLeft"].includes(event.key)) return;
    event.preventDefault();
    const direction = event.key === "ArrowUp" || event.key === "ArrowRight" ? 1 : -1;
    onlimit(Math.max(0.00000001, Math.round((limit + direction * (event.shiftKey ? 1 : 0.01)) * 1e8) / 1e8));
  }
</script>

<div class="price-chart bg-surface" aria-label="Observed oracle prices and protection levels">
  {#if history.length && current !== undefined}
    <ChartUI.Container config={{ price: { label: "Oracle price", color: "var(--color-text)" } }} class="h-full w-full aspect-auto">
      <Chart data={history} x="time" y="price" yDomain={domain} padding={{ top: 28, right: 64, bottom: 32, left: 16 }} tooltipContext={false}>
        {#snippet children({ context })}
          <Svg>
            <Axis placement="right" grid ticks={4} format={(value) => usd(Number(value))} />
            <Spline stroke="var(--color-text)" strokeWidth={1.5} />
            <line x1="0" x2={context.width} y1={context.yScale(current)} y2={context.yScale(current)} stroke="var(--color-muted)" stroke-dasharray="3 5" />
            <text x="6" y={context.yScale(current) - 8} fill="var(--color-muted)">CURRENT {usd(current)}</text>
            {#if liquidation}
              <line x1="0" x2={context.width} y1={context.yScale(liquidation)} y2={context.yScale(liquidation)} stroke="var(--color-danger)" stroke-dasharray="4 4" />
              <text x="6" y={context.yScale(liquidation) + 16} fill="var(--color-danger)">LIQ ≈ {usd(liquidation)}</text>
            {/if}
            {#if limit}
              <g role="slider" tabindex="0" aria-label="Cover limit" aria-orientation="vertical" aria-valuemin={domain[0]} aria-valuemax={domain[1]} aria-valuenow={limit} aria-valuetext={usd(limit)} class="limit-handle"
                onpointerdown={(event) => startDrag(event, context.height)} onpointermove={moveDrag}
                onpointerup={() => (drag = null)} onpointercancel={() => (drag = null)} onlostpointercapture={() => (drag = null)} onkeydown={keyboardLimit}>
                <rect x="0" y={context.yScale(limit) - 20} width={context.width} height="40" fill="transparent" />
                <line x1="0" x2={context.width} y1={context.yScale(limit)} y2={context.yScale(limit)} stroke="var(--color-gold)" stroke-width="2" />
                <text x="6" y={context.yScale(limit) - 9} fill="var(--color-text)">LIMIT {usd(limit)}</text>
                <rect x={Math.max(0, context.width - 105)} y={context.yScale(limit) - 12} width="105" height="24" fill="var(--color-gold)" />
                <text x={Math.max(0, context.width - 97)} y={context.yScale(limit) + 4} fill="var(--color-on-gold)">↕ DRAG LIMIT</text>
              </g>
            {/if}
          </Svg>
        {/snippet}
      </Chart>
    </ChartUI.Container>
  {:else}
    <div class="flex h-full flex-col items-center justify-center gap-3 px-6 text-center">
      <p class="font-mono text-xs text-muted">:: WAITING FOR ORACLE PRICES</p>
      <p class="max-w-sm text-sm text-muted">The chart starts with the first observed price. No simulated price history is shown.</p>
    </div>
  {/if}
</div>

<style>
  .price-chart { height: 320px; }
  .price-chart :global(text) { font-family: var(--font-mono); font-size: 10px; }
  .price-chart :global(.lc-axis-tick-label) { fill: var(--color-muted); }
  .limit-handle { cursor: ns-resize; touch-action: none; outline: none; }
  .limit-handle:focus-visible > rect:first-child { stroke: var(--color-text); stroke-dasharray: 3 3; }
  @media (min-width: 1024px) { .price-chart { height: 400px; } }
</style>
