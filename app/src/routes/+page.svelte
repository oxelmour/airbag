<script lang="ts">
  import { Button } from "$lib/components/ui/button";
  import { Card } from "$lib/components/ui/card";
  import { KeyValue } from "$lib/components/ui/key-value";
  import { Meter } from "$lib/components/ui/meter";
  import { Tag } from "$lib/components/ui/tag";
  import {
    Table,
    TableBody,
    TableCell,
    TableHead,
    TableHeader,
    TableRow,
  } from "$lib/components/ui/table";
</script>

<section class="py-10 md:py-16">
  <Tag variant="gold">Wick insurance</Tag>
  <h1 class="headline-rule mt-4 text-4xl leading-tight font-bold md:text-6xl">
    Simulate a wick.<br />Watch it pay.
  </h1>
  <p class="mt-4 max-w-xl text-lg text-muted">
    Airbag is wick insurance for Solana perp traders. If the oracle price touches
    your limit while your cover is active, the vault pays you. One Airbag for every
    perp on Solana.
  </p>
  <div class="mt-6 flex flex-col gap-3 md:flex-row">
    <Button href="/app/demo" variant="primary">Open DEMO-SOL</Button>
    <Button href="/app/protect" variant="secondary">Protect a position</Button>
  </div>
</section>

<section class="grid gap-4 md:grid-cols-2">
  <Card title="DEMO-SOL" description="Live demo market. Covers last 5 minutes.">
    <KeyValue label="Spot price"><span>$150.00</span></KeyValue>
    <KeyValue label="Limit"><span>$142.50</span></KeyValue>
    <KeyValue label="Touch"><span>T+2:10</span></KeyValue>
    <Meter label="Distance to limit" value={0.62} startLabel="$150.00" endLabel="$142.50" />
    <div class="mt-4">
      <Button href="/app/demo" variant="gold">Simulate wick</Button>
    </div>
  </Card>
  <Card title="How it works" description="Three steps, no trust in the team.">
    <ol class="flex flex-col gap-4">
      <li>
        <p class="font-mono text-xs text-muted">001</p>
        <p class="font-medium">Pick a limit and a window</p>
        <p class="text-sm text-muted">0.5% inside your liquidation price, 15 minutes to 7 days.</p>
      </li>
      <li>
        <p class="font-mono text-xs text-muted">002</p>
        <p class="font-medium">Pay the premium</p>
        <p class="text-sm text-muted">Priced on-chain from the chance of a touch. Minimum 0.10 aUSDC.</p>
      </li>
      <li>
        <p class="font-mono text-xs text-muted">003</p>
        <p class="font-medium">Get paid on a touch</p>
        <p class="text-sm text-muted">Anyone can trigger the claim; the payout goes straight to your wallet.</p>
      </li>
    </ol>
  </Card>
</section>

<section class="mt-12">
  <h2 class="headline-rule text-2xl font-bold">Markets</h2>
  <div class="mt-4 overflow-x-auto border border-border">
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>Market</TableHead>
          <TableHead numeric>Spot</TableHead>
          <TableHead numeric>24h vol</TableHead>
          <TableHead>Status</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        <TableRow>
          <TableCell>SOL-PERP</TableCell>
          <TableCell numeric>$150.00</TableCell>
          <TableCell numeric>$1.2B</TableCell>
          <TableCell>Live</TableCell>
        </TableRow>
        <TableRow>
          <TableCell>BTC-PERP</TableCell>
          <TableCell numeric>$90,000.00</TableCell>
          <TableCell numeric>$3.8B</TableCell>
          <TableCell>Live</TableCell>
        </TableRow>
        <TableRow>
          <TableCell>ETH-PERP</TableCell>
          <TableCell numeric>$3,000.00</TableCell>
          <TableCell numeric>$1.9B</TableCell>
          <TableCell>Live</TableCell>
        </TableRow>
        <TableRow>
          <TableCell>DEMO-SOL</TableCell>
          <TableCell numeric>$150.00</TableCell>
          <TableCell numeric>—</TableCell>
          <TableCell>Demo</TableCell>
        </TableRow>
      </TableBody>
    </Table>
  </div>
</section>

<section class="mt-12">
  <Card title="Vault" description="LPs earn the premiums and pay the claims.">
    <KeyValue label="Vault size"><span>100,000.00 aUSDC</span></KeyValue>
    <KeyValue label="Locked for covers"><span>0.00 aUSDC</span></KeyValue>
    <KeyValue label="Exposure cap"><span>25% per asset per side</span></KeyValue>
    <div class="mt-4">
      <Button href="/app/vault" variant="secondary">Open the vault</Button>
    </div>
  </Card>
</section>
