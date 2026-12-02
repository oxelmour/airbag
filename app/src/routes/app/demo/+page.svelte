<script lang="ts">
  import { Button } from "$lib/components/ui/button";
  import { Card } from "$lib/components/ui/card";
  import { KeyValue } from "$lib/components/ui/key-value";
  import { Meter } from "$lib/components/ui/meter";
  import { Tag } from "$lib/components/ui/tag";
</script>

<section class="py-8">
  <Tag variant="gold">Demo</Tag>
  <h1 class="headline-rule mt-4 text-3xl font-bold md:text-4xl">DEMO-SOL</h1>
  <p class="mt-4 max-w-xl text-muted">
    A market with a price we control and its own vault. Buy a 5-minute cover, press
    “Simulate wick”, and watch the claim pay out — then reset and run it again.
  </p>
</section>

<div class="grid gap-4 md:grid-cols-2">
  <Card title="Demo cover" description="5-minute cover on DEMO-SOL.">
    <KeyValue label="Spot price"><span>$150.00</span></KeyValue>
    <KeyValue label="Limit"><span>$142.50</span></KeyValue>
    <KeyValue label="Window"><span>5 minutes</span></KeyValue>
    <Meter label="Distance to limit" value={0.62} startLabel="$150.00" endLabel="$142.50" />
    <div class="mt-6 flex flex-col gap-3 md:flex-row">
      <Button variant="gold">Simulate wick</Button>
      <Button variant="secondary">Reset demo</Button>
    </div>
  </Card>
  <Card title="Steps" description="Buy, Active, Wick, Paid.">
    <ol class="flex flex-col gap-3">
      <li><p class="font-mono text-xs text-muted">001 — Buy</p></li>
      <li><p class="font-mono text-xs text-muted">002 — Active</p></li>
      <li><p class="font-mono text-xs text-muted">003 — Wick</p></li>
      <li><p class="font-mono text-xs text-muted">004 — Paid</p></li>
    </ol>
  </Card>
</div>
