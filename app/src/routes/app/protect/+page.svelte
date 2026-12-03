<script lang="ts">
  import { AIRBAG_PROGRAM_ADDRESS } from "@airbag/sdk";
  import { Button } from "$lib/components/ui/button";
  import { Card } from "$lib/components/ui/card";
  import { Meter } from "$lib/components/ui/meter";
  import { Segmented } from "$lib/components/ui/segmented";
  import { Tag } from "$lib/components/ui/tag";

  let window = $state("1H");
  let side = $state("long");
</script>

<section class="py-8">
  <Tag>Protect</Tag>
  <h1 class="headline-rule mt-4 text-3xl font-bold md:text-4xl">Protect a position</h1>
  <p class="mt-4 max-w-xl text-muted">
    Pick a market, a limit and a window. Airbag quotes the premium on-chain; buying
    a cover is a later ticket. This page is a scaffold.
  </p>
  <a
    class="mt-3 inline-flex text-sm underline"
    href={`https://explorer.solana.com/address/${AIRBAG_PROGRAM_ADDRESS}?cluster=devnet`}
    target="_blank"
    rel="noreferrer"
  >
    View Airbag program on Devnet
  </a>
</section>

<div class="grid gap-4 md:grid-cols-2">
  <Card title="Quote" description="Premium preview (static in this scaffold).">
    <Segmented
      label="Window"
      options={[
        { value: "15M", label: "15M" },
        { value: "1H", label: "1H" },
        { value: "4H", label: "4H" },
        { value: "24H", label: "24H" },
        { value: "3D", label: "3D" },
        { value: "7D", label: "7D" },
      ]}
      value={window}
      onselect={(v) => (window = v)}
    />
    <div class="mt-4">
      <Segmented
        label="Side"
        options={[
          { value: "long", label: "Long" },
          { value: "short", label: "Short" },
        ]}
        value={side}
        onselect={(v) => (side = v)}
      />
    </div>
    <div class="mt-4">
      <Meter label="Distance to limit" value={0.35} startLabel="$150.00" endLabel="$142.50" />
    </div>
    <div class="mt-6">
      <Button variant="primary">Buy cover — coming soon</Button>
    </div>
  </Card>
  <Card title="Your positions" description="Import from Jupiter, Pacifica and Phoenix.">
    <p class="text-sm text-muted">
      Position import lands in a later ticket. Paste a wallet or enter a position by
      hand to see it here.
    </p>
  </Card>
</div>
