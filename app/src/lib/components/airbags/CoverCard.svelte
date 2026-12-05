<script lang="ts">
  import { formatBaseUnits } from "$lib/solana/balances";
  import * as Alert from "$lib/components/ui/alert";
  import { Button } from "$lib/components/ui/button";
  import { Card } from "$lib/components/ui/card";
  import { Chip } from "$lib/components/ui/chip";
  import { Meter } from "$lib/components/ui/meter";
  import { duration, formatPrice } from "./format";
  import type { Cover } from "./data";

  /**
   * How a claimable cover is settled from this screen:
   * - ready: the saved purchase nonce checks out, so the trader can send trigger
   * - sending: a trigger was sent and its outcome is not known yet
   * - keeper: no usable nonce here, the keeper settles it
   */
  export type ClaimMode = "ready" | "sending" | "keeper";

  type Props = {
    cover: Cover;
    positionCheck?: { kind: string; href: string };
    /** Chain unix time in seconds. */
    now: number;
    claimMode?: ClaimMode;
    claimError?: string;
    onClaim?: () => void;
  };

  let { cover, positionCheck, now, claimMode = "keeper", claimError = "", onClaim }: Props = $props();

  const statusVariants = {
    claimable: "gold",
    active: "success",
    pending: "default",
    paid: "success",
    expired: "default",
    unknown: "danger",
  } as const;

  const statusLabels = {
    claimable: "Ready to claim",
    active: "Active",
    pending: "Pending",
    paid: "Paid",
    expired: "Expired",
    unknown: "Unknown",
  } as const;

  function countdown(timestamp: bigint) {
    const seconds = Number(timestamp) - now;
    return seconds <= 0 ? "Ended" : duration(seconds);
  }

  const live = $derived(cover.state === "active" || cover.state === "claimable");
  // A pending cover is not active yet, but its distance to the limit is already useful.
  const showsMeter = $derived(live || cover.state === "pending");
  const priceAge = $derived(
    cover.currentPriceTs === undefined ? undefined : Math.max(0, now - cover.currentPriceTs)
  );
  const payout = $derived(`${formatBaseUnits(cover.payout, 6, 2)} aUSDC`);
</script>

<article data-cover={cover.address} data-state={cover.state}>
<Card>
<div class="flex flex-col gap-4">
  <div class="flex flex-wrap items-start justify-between gap-3">
    <div>
      <h3 class="text-lg font-bold">{cover.asset} · {cover.side}</h3>
      {#if cover.venue}<p class="mt-1 font-mono text-sm text-muted">{cover.venue}</p>{/if}
    </div>
    <Chip variant={statusVariants[cover.state]}>{statusLabels[cover.state]}</Chip>
  </div>

  {#if showsMeter}
    {#if cover.currentPrice !== undefined && cover.distanceBps !== undefined}
      <div>
        <div class="mb-1 flex justify-between gap-2 font-mono text-xs text-muted">
          <span>
            Price {formatPrice(cover.currentPrice)}
            {#if priceAge !== undefined && priceAge > 120}(updated {duration(priceAge)} ago){/if}
          </span>
          <span>{(cover.distanceBps / 100).toFixed(2)}% from limit</span>
        </div>
        <Meter
          label={cover.state === "pending" ? "Distance to limit (not active yet)" : undefined}
          value={cover.distanceMeter ?? 0}
          startLabel="10%+ away"
          endLabel="Limit"
          tone={cover.state === "claimable" || cover.distanceBps <= 100 ? "danger" : "gold"}
        />
      </div>
    {:else}
      <p class="text-sm text-muted">No recent price on the tape, so the distance meter is paused.</p>
    {/if}
  {/if}

  {#if showsMeter && positionCheck?.kind === "warning"}
    <Alert.Root variant="destructive">
      <Alert.Title>Liquidation price moved past your Airbag limit</Alert.Title>
      <Alert.Description>The exchange could liquidate this position before your Airbag triggers. Your existing cover stays unchanged.</Alert.Description>
      <Button href={positionCheck.href} variant="outline">Re-cover</Button>
    </Alert.Root>
  {:else if showsMeter && (positionCheck?.kind === "unavailable" || positionCheck?.kind === "missing")}
    <p class="text-sm text-muted" role="status">Position check unavailable</p>
  {/if}

  <dl class="grid grid-cols-2 gap-3 text-sm md:grid-cols-4">
    <div>
      <dt class="text-muted">Limit</dt>
      <dd class="font-mono">{formatPrice(cover.limit)}</dd>
    </div>
    <div>
      <dt class="text-muted">Payout</dt>
      <dd class="font-mono">{payout}</dd>
    </div>
    <div>
      <dt class="text-muted">Premium</dt>
      <dd class="font-mono">{formatBaseUnits(cover.premium, 6, 2)} aUSDC</dd>
    </div>
    {#if cover.state === "pending"}
      <div>
        <dt class="text-muted">Starts in</dt>
        <dd class="font-mono">{countdown(cover.startTs)}</dd>
      </div>
    {:else if live}
      <div>
        <dt class="text-muted">{cover.state === "claimable" ? "Window" : "Ends in"}</dt>
        <dd class="font-mono">{countdown(cover.expiryTs)}</dd>
      </div>
    {/if}
  </dl>

  {#if cover.state === "claimable"}
    {#if claimMode === "keeper"}
      <p class="text-sm text-muted">Keeper settles this automatically.</p>
    {:else}
      <Button variant="gold" disabled={claimMode === "sending"} onclick={onClaim}>
        {claimMode === "sending" ? "Claim sent, waiting for confirmation" : `Claim ${payout}`}
      </Button>
    {/if}
    {#if claimError}<p class="text-sm text-danger" role="alert">{claimError}</p>{/if}
  {/if}

  {#if cover.state === "paid" || cover.state === "expired"}
    <details class="border-t border-border pt-3 text-sm">
      <summary class="cursor-pointer font-medium">Details</summary>
      <dl class="mt-3 grid gap-2">
        {#if cover.triggerPrice !== undefined}
          <div class="flex justify-between gap-3">
            <dt class="text-muted">Touching price</dt>
            <dd class="font-mono">{formatPrice(cover.triggerPrice)}</dd>
          </div>
        {/if}
        {#if cover.signature}
          <div class="flex justify-between gap-3">
            <dt class="text-muted">Payout transaction</dt>
            <dd>
              <a
                class="font-mono underline"
                href={`https://explorer.solana.com/tx/${cover.signature}?cluster=devnet`}
                target="_blank"
                rel="noreferrer">{cover.signature.slice(0, 8)}…</a
              >
            </dd>
          </div>
        {/if}
        <div class="flex justify-between gap-3">
          <dt class="text-muted">Cover</dt>
          <dd class="break-all text-right font-mono text-xs">{cover.address}</dd>
        </div>
      </dl>
    </details>
  {/if}
</div>
</Card>
</article>
