<script lang="ts">
  import { Button } from "$lib/components/ui/button";
  import { Card } from "$lib/components/ui/card";
  import { KeyValue } from "$lib/components/ui/key-value";
  import { Tag } from "$lib/components/ui/tag";
</script>

<section class="py-8">
  <Tag>Vault</Tag>
  <h1 class="headline-rule mt-4 text-3xl font-bold md:text-4xl">Vault</h1>
  <p class="mt-4 max-w-xl text-muted">
    Deposit aUSDC, earn the premiums, pay the claims. Every cover locks its full
    payout at purchase, so the vault can always pay.
  </p>
</section>

<div class="grid gap-4 md:grid-cols-2">
  <Card title="Vault overview" description="Main vault, SOL / BTC / ETH.">
    <KeyValue label="Vault size"><span>100,000.00 aUSDC</span></KeyValue>
    <KeyValue label="Locked for covers"><span>0.00 aUSDC</span></KeyValue>
    <KeyValue label="Your share"><span>0.00%</span></KeyValue>
    <KeyValue label="Earned"><span>0.00 aUSDC</span></KeyValue>
    <div class="mt-4">
      <Button variant="primary">Deposit — coming soon</Button>
    </div>
  </Card>
  <Card
    title="Late depositors"
    description="Depositing later misses premiums already earned but shares older claims."
  >
    <p class="text-sm text-muted">
      Exposure is capped at 25% of vault funds per asset per side. Withdrawals of
      unlocked funds have no waiting period.
    </p>
  </Card>
</div>
