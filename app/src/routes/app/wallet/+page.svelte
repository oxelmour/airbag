<script lang="ts">
  import { Button } from "$lib/components/ui/button";
  import { Card } from "$lib/components/ui/card";
  import { KeyValue } from "$lib/components/ui/key-value";
  import { Tag } from "$lib/components/ui/tag";
</script>

<section class="py-8">
  <Tag>Wallet</Tag>
  <h1 class="headline-rule mt-4 text-3xl font-bold md:text-4xl">Wallet</h1>
  <p class="mt-4 max-w-xl text-muted">
    A burner wallet is created in this browser and funded from the faucet. Phantom
    and other wallets connect through Wallet Standard.
  </p>
</section>

<div class="grid gap-4 md:grid-cols-2">
  <Card title="Burner wallet" description="Test funds only.">
    <KeyValue label="Address"><span>—</span></KeyValue>
    <KeyValue label="aUSDC"><span>0.00</span></KeyValue>
    <KeyValue label="SOL"><span>0.00</span></KeyValue>
    <div class="mt-4 flex flex-col gap-3 md:flex-row">
      <Button variant="primary">Claim faucet — coming soon</Button>
      <Button variant="secondary">Export key</Button>
    </div>
  </Card>
  <Card
    title="Warning"
    description="The burner key lives only in this browser. Never reuse it on mainnet."
  >
    <p class="text-sm text-muted">
      The faucet gives 1,000 aUSDC and 0.01 SOL per burner, with per-IP and
      per-wallet limits. Connect Phantom instead to keep one wallet.
    </p>
  </Card>
</div>
