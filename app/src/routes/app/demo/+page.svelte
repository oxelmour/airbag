<script lang="ts">
  import { createSolanaRpc } from "@solana/kit";
  import { onMount } from "svelte";
  import { Button } from "$lib/components/ui/button";
  import { Card } from "$lib/components/ui/card";
  import { KeyValue } from "$lib/components/ui/key-value";
  import { Tag } from "$lib/components/ui/tag";
  import {
    BUY_COVER_INSTRUCTION_INDEX,
    prepareCoverPurchase,
    reconcilePurchase,
    sendPurchase,
  } from "$lib/protect/buy-transaction";
  import type { SignedPurchase } from "$lib/protect/buy-transaction";
  import { mapBuyCoverRejection } from "$lib/protect/buy-cover";
  import { freshPrice, pollMarket, type MarketSnapshot } from "$lib/protect/market";
  import {
    readPendingPurchase,
    submitPurchaseOnce,
    type PendingCoverPurchase,
  } from "$lib/protect/pending-purchase";
  import { DEFAULT_PARAMETERS, money, previewProtection, priceUnits, usd } from "$lib/protect/quote";
  import { getWalletContext } from "$lib/solana/wallet-context";
  import DemoChart from "$lib/simulate/DemoChart.svelte";
  import StepsStrip from "$lib/simulate/StepsStrip.svelte";
  import {
    buildClaimInstruction,
    buildWickInstruction,
    readChainTime,
    readCoverSnapshot,
    readDemoHistory,
    readUsdc,
    sendInstructions,
  } from "$lib/simulate/chain";
  import {
    clearDemoRecord,
    demoRecordFromPurchase,
    readDemoRecord,
    writeDemoRecord,
    type DemoRecord,
  } from "$lib/simulate/demo-record";
  import { CLAIM_AFTER_SECS, deriveSteps, type CoverSnapshot } from "$lib/simulate/steps";
  import { findTouch, type TapePoint } from "$lib/simulate/tape";

  // Default demo cover: long, limit 2% below the demo price, 60 aUSDC payout, fixed 5-minute window.
  const PAYOUT = 60;
  const MARGIN = 100;
  const DEMO_WINDOW_SECS = 300;
  const LIMIT_PERCENT = 98n;
  // Matches the Protect market poll. Slower than the 15 s app default so the keeper's payout shows within seconds.
  const POLL_MS = 5_000;

  const wallet = getWalletContext();
  const rpc = createSolanaRpc("/api/rpc");

  // Wall-clock seconds plus the measured offset to the chain clock, which can drift from wall time.
  let wall = $state(0);
  let clockOffset = $state(0);
  const now = $derived(wall + clockOffset);
  let market = $state.raw<MarketSnapshot | null>(null);
  let marketError = $state("");
  let history = $state.raw<TapePoint[]>([]);
  let record = $state.raw<DemoRecord | null>(null);
  let cover = $state.raw<CoverSnapshot | "gone" | undefined>(undefined);
  let lastLive = $state.raw<CoverSnapshot | undefined>(undefined);
  let usdc = $state<bigint | undefined>(undefined);
  let received = $state<bigint | undefined>(undefined);
  let pending = $state.raw<PendingCoverPurchase | null>(null);
  let storageError = $state("");
  let pendingNote = $state("");
  let buyError = $state("");
  let actionError = $state("");
  let busy = $state<"" | "buying" | "checking" | "wick" | "claim">("");
  let owner = "";
  let lastSignature = $state("");

  const parameters = $derived(market?.parameters ?? DEFAULT_PARAMETERS);
  const spot = $derived(freshPrice(market?.prices ?? [], now, parameters.maxStalenessSecs));
  const spotUsd = $derived(spot ? Number(spot.value) / 1e8 : undefined);
  const limitUsd = $derived(spot ? Number((spot.value * LIMIT_PERCENT) / 100n) / 1e8 : undefined);
  const preview = $derived(
    previewProtection({
      spot: spot?.value,
      limit: limitUsd,
      side: "long",
      windowSecs: DEMO_WINDOW_SECS,
      payout: PAYOUT,
      margin: MARGIN,
      isDemo: true,
      parameters,
      capacity: market?.capacity
        ? {
            vaultValue: market.capacity.vaultValue,
            locked: market.capacity.locked,
            assetSideLocked: market.capacity.lockedBySide[0],
          }
        : undefined,
    })
  );
  const payoutUnits = $derived(record ? BigInt(record.payout) : BigInt(PAYOUT) * 1_000_000n);
  const coverLimit = $derived(record ? Number(BigInt(record.limit)) / 1e8 : limitUsd);
  const touch = $derived.by(() => {
    const live = typeof cover === "object" ? cover : lastLive;
    if (!record || !live) return undefined;
    return findTouch(history, {
      side: 0,
      limit: BigInt(record.limit),
      startTs: live.startTs,
      expiryTs: live.expiryTs,
    });
  });
  const view = $derived(
    deriveSteps({
      now,
      purchasePending: pending !== null || busy === "buying",
      tracked: record !== null,
      cover,
      wickSentAt: record?.wickSentAt ?? touch?.time,
      payout: payoutUnits,
      received,
    })
  );
  const busyNow = $derived(busy !== "");
  const buyBlocked = $derived.by(() => {
    if (storageError) return storageError;
    if (pending && pending.asset !== "DEMO-SOL") {
      return "Another purchase is pending. Finish it on the Protect page first.";
    }
    if (!wallet.state.ready) return "Preparing the active wallet.";
    if (!wallet.signer) return "The active wallet signer is unavailable.";
    if (!market?.purchase) return "Validated on-chain program accounts are unavailable.";
    if (!preview.quote || preview.errors.length) {
      return preview.errors[0]?.message ?? "Waiting for a fresh DEMO-SOL price.";
    }
    return "";
  });
  const detail = $derived({
    active:
      view.phase === "activating"
        ? `${clock(view.activationRemaining)} until active`
        : view.steps.active === "done"
          ? "Wick allowed"
          : undefined,
    wick:
      view.phase === "ready"
        ? `${clock(view.windowRemaining)} left in window`
        : view.phase === "waiting-keeper"
          ? "Tape touched"
          : undefined,
    paid:
      view.phase === "waiting-keeper"
        ? view.claimIn > 0
          ? `Keeper triggers, Claim in ${view.claimIn}s`
          : "Waiting for the keeper, or Claim"
        : view.phase === "paid"
          ? `+${money(payoutUnits)} aUSDC`
          : undefined,
  });

  function clock(seconds: number) {
    const safe = Math.max(0, seconds);
    return `${Math.floor(safe / 60)}:${String(safe % 60).padStart(2, "0")}`;
  }

  function nowSecs() {
    return Math.floor(Date.now() / 1_000);
  }

  onMount(() => {
    wall = nowSecs();
    const timer = setInterval(() => (wall = nowSecs()), 1_000);
    return () => clearInterval(timer);
  });

  $effect(() =>
    pollMarket({
      market: "DEMO-SOL",
      visibility: document,
      onUpdate: (snapshot) => {
        market = snapshot;
        marketError = "";
      },
      onError: (message) => (marketError = message),
    })
  );

  // Load what this wallet saved: a pending purchase or a tracked demo cover. Switching wallet\n  // resets the screen state, which has no $derived form because the data lives in localStorage.
  $effect(() => {
    const address = wallet.state.address;
    if (!address || address === owner) return;
    owner = address;
    pending = null;
    record = null;
    cover = undefined;
    lastLive = undefined;
    received = undefined;
    storageError = "";
    try {
      pending = readPendingPurchase(localStorage, address) ?? null;
      record = readDemoRecord(localStorage, address) ?? null;
    } catch (error) {
      storageError = error instanceof Error ? error.message : "Saved data could not be read.";
      return;
    }
    if (pending?.asset === "DEMO-SOL") void resolvePending(pending);
    void refresh();
  });

  // Poll the tape, the cover account and the balance; pause while the tab is hidden.
  $effect(() => {
    void refresh();
    const timer = setInterval(() => {
      if (!document.hidden) void refresh();
    }, POLL_MS);
    return () => clearInterval(timer);
  });

  let refreshing = false;
  async function refresh() {
    if (refreshing) return;
    refreshing = true;
    try {
      clockOffset = (await readChainTime(rpc)) - nowSecs();
      history = await readDemoHistory(rpc);
      const address = wallet.state.address;
      if (!address) return;
      const tracked = record;
      if (tracked && tracked.owner === address) {
        const snapshot = await readCoverSnapshot(rpc, tracked);
        if (record?.nonce === tracked.nonce) {
          cover = snapshot;
          if (typeof snapshot === "object") lastLive = snapshot;
          // Read the balance only after the account is seen closed: trigger moves the payout and
          // closes the cover in one transaction, so this read already includes any payout.
          const balance = await readUsdc(rpc, address);
          usdc = balance;
          if (snapshot === "gone" && received === undefined) {
            const gained = balance - BigInt(tracked.baseline);
            received = gained > 0n ? gained : 0n;
          }
        }
      } else {
        usdc = await readUsdc(rpc, address);
      }
    } catch {
      // A failed poll keeps the last good state; the next poll retries.
    } finally {
      refreshing = false;
    }
  }

  async function resolvePending(purchase: PendingCoverPurchase) {
    if (busy === "checking") return false;
    busy = "checking";
    try {
      const result = await reconcilePurchase(rpc, localStorage, purchase);
      if (result.kind === "pending") {
        pendingNote = "Purchase pending, checking…";
        return false;
      }
      pending = null;
      pendingNote = "";
      if (result.kind === "confirmed") {
        const baseline = await readUsdc(rpc, purchase.owner);
        const saved = demoRecordFromPurchase(purchase, baseline);
        writeDemoRecord(localStorage, saved);
        record = saved;
        cover = undefined;
        lastLive = undefined;
        received = undefined;
        await refresh();
      } else {
        buyError =
          result.kind === "failed"
            ? (mapBuyCoverRejection(result.error, BUY_COVER_INSTRUCTION_INDEX) ??
              "The transaction failed. Check your aUSDC balance and try again.")
            : "The transaction expired without creating a cover. You can try again.";
      }
      return true;
    } catch {
      pendingNote = "Purchase status is unavailable; check again before retrying.";
      return false;
    } finally {
      busy = "";
    }
  }

  async function buy() {
    const signer = wallet.signer;
    const accounts = market?.purchase;
    const quote = preview.quote;
    if (!signer || !accounts || !quote || limitUsd === undefined || busyNow || pending) return;
    busy = "buying";
    buyError = "";
    actionError = "";
    try {
      let signed: SignedPurchase | undefined;
      const submitted = await submitPurchaseOnce(
        localStorage,
        signer.address,
        async () => {
          const prepared = await prepareCoverPurchase({
            rpc,
            signer,
            purchase: accounts,
            market: "DEMO-SOL",
            side: "long",
            limit: priceUnits(limitUsd),
            windowSecs: DEMO_WINDOW_SECS,
            payout: BigInt(PAYOUT) * 1_000_000n,
            premium: quote.premium,
          });
          signed = prepared.signed;
          return prepared.pending;
        },
        async (saved) => {
          if (!signed) throw new Error("Signed transaction is unavailable.");
          busy = "";
          await sendPurchase(rpc, signed, saved, resolvePending);
        },
        (saved) => {
          if (wallet.state.address === saved.owner) pending = saved;
        }
      );
      if (!submitted && wallet.state.address === signer.address) {
        pending = readPendingPurchase(localStorage, signer.address) ?? null;
        if (pending) pendingNote = "A purchase is already pending, checking…";
      }
    } catch (error) {
      if (pending) pendingNote = error instanceof Error ? error.message : "Purchase is pending.";
      else buyError = error instanceof Error ? error.message : "Cover purchase failed.";
    } finally {
      if (busy === "buying") busy = "";
    }
  }

  async function simulateWick() {
    const signer = wallet.signer;
    const tracked = record;
    if (!signer || !tracked || !view.canSimulateWick || busyNow) return;
    busy = "wick";
    actionError = "";
    try {
      lastSignature = await sendInstructions(
        rpc,
        signer,
        [buildWickInstruction(signer, tracked)],
        "The wick could not be simulated."
      );
      const updated = { ...tracked, wickSentAt: now };
      writeDemoRecord(localStorage, updated);
      record = updated;
      await refresh();
    } catch (error) {
      actionError = error instanceof Error ? error.message : "The wick could not be simulated.";
    } finally {
      busy = "";
    }
  }

  async function claim() {
    const signer = wallet.signer;
    const tracked = record;
    if (!signer || !tracked || !view.canClaim || busyNow) return;
    busy = "claim";
    actionError = "";
    try {
      lastSignature = await sendInstructions(
        rpc,
        signer,
        [await buildClaimInstruction(signer, tracked)],
        "The claim could not be sent."
      );
      await refresh();
    } catch (error) {
      actionError = error instanceof Error ? error.message : "The claim could not be sent.";
      await refresh();
    } finally {
      busy = "";
    }
  }

  function reset() {
    const address = wallet.state.address;
    if (!address || !view.canReset || busyNow) return;
    clearDemoRecord(localStorage, address);
    storageError = "";
    record = null;
    cover = undefined;
    lastLive = undefined;
    received = undefined;
    buyError = "";
    actionError = "";
    lastSignature = "";
  }

  // A corrupt saved record cannot be repaired; Reset demo clears it (never touches pending purchases).
  function forgetBrokenRecord() {
    const address = wallet.state.address;
    if (!address) return;
    clearDemoRecord(localStorage, address);
    storageError = "";
    owner = "";
  }

</script>

<svelte:head>
  <title>Simulate a wick - Airbag</title>
  <meta
    name="description"
    content="Buy a 5-minute DEMO-SOL cover, simulate a wick and watch the payout arrive."
  />
</svelte:head>

<section class="py-8">
  <Tag variant="gold">Demo</Tag>
  <h1 class="headline-rule mt-4 text-3xl font-bold md:text-4xl">DEMO-SOL</h1>
  <p class="mt-4 max-w-xl text-muted">
    A market with a price we control and its own vault. Buy a 5-minute cover, wait for the 2-minute
    activation, press "Simulate wick" and watch the claim pay out. Only the DEMO vault is affected.
  </p>
</section>

<div class="flex flex-col gap-4">
  <Card title="Steps" description="Buy, Active, Wick, Paid.">
    <StepsStrip steps={view.steps} {detail} />
  </Card>

  <div class="grid min-w-0 gap-4 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
    <Card title="DEMO-SOL tape" description="Oracle prices from the demo tape.">
      <DemoChart
        {history}
        current={spotUsd}
        limit={record || view.phase === "idle" ? coverLimit : undefined}
        touch={touch ? { time: touch.time, price: touch.price } : undefined}
      />
      {#if marketError}
        <p class="mt-3 text-sm text-danger" role="status">{marketError}</p>
      {/if}
    </Card>

    <Card title="Demo cover" description="Long, limit 2% below the demo price, 5-minute window.">
      <KeyValue label="Spot price"><span>{usd(spotUsd)}</span></KeyValue>
      <KeyValue label="Limit"><span>{usd(coverLimit)}</span></KeyValue>
      <KeyValue label="Payout"><span>{money(payoutUnits)} aUSDC</span></KeyValue>
      <KeyValue label="Premium">
        <span>
          {record
            ? `${money(BigInt(record.premium))} aUSDC`
            : preview.quote
              ? `${money(preview.quote.premium)} aUSDC`
              : "-"}
        </span>
      </KeyValue>
      <KeyValue label="Your aUSDC"><span>{usdc === undefined ? "-" : money(usdc)}</span></KeyValue>
      <KeyValue label="Status">
        <span>
          {#if pending && pending.asset !== "DEMO-SOL"}
            Other purchase pending
          {:else if view.phase === "activating"}
            Active in {clock(view.activationRemaining)}
          {:else if view.phase === "ready"}
            Active, {clock(view.windowRemaining)} left
          {:else if view.phase === "waiting-keeper"}
            Wick sent, waiting for payout
          {:else if view.phase === "paid"}
            Paid
          {:else if view.phase === "expired"}
            Expired
          {:else if view.phase === "settling"}
            Settling…
          {:else if view.phase === "buying"}
            Buying…
          {:else if view.phase === "loading"}
            Loading…
          {:else}
            No cover yet
          {/if}
        </span>
      </KeyValue>

      {#if view.phase === "activating"}
        <p class="mt-3 text-xs text-muted">
          Activation takes 2 real minutes on the shared chain. The wick button unlocks when the
          countdown ends.
        </p>
      {:else if view.phase === "waiting-keeper"}
        <p class="mt-3 text-xs text-muted">
          The keeper triggers covers it sees touched. If it has not paid {CLAIM_AFTER_SECS} seconds
          after the wick, use Claim.
        </p>
      {:else if view.phase === "paid"}
        <p class="mt-3 text-sm" role="status">
          Paid {money(payoutUnits)} aUSDC to your wallet. Reset the demo to run it again.
        </p>
      {:else if view.phase === "expired"}
        <p class="mt-3 text-sm" role="status">
          This cover ended without a payout. Reset the demo and buy a new one.
        </p>
      {/if}

      {#if pending && pending.asset === "DEMO-SOL"}
        {@const saved = pending}
        <p class="mt-3 text-sm text-muted" role="status">{pendingNote || "Purchase pending, checking…"}</p>
        <div class="mt-3">
          <Button variant="secondary" disabled={busyNow} onclick={() => resolvePending(saved)}>
            Check purchase
          </Button>
        </div>
      {/if}
      {#if pending && pending.asset !== "DEMO-SOL"}
        <p class="mt-3 text-sm text-muted" role="status">
          Another purchase is pending. Finish it on the <a class="underline" href="/app/protect">Protect</a> page first.
        </p>
      {/if}
      {#if buyError}
        <p class="mt-3 text-sm text-danger" role="alert">{buyError}</p>
      {/if}
      {#if actionError}
        <p class="mt-3 text-sm text-danger" role="alert">{actionError}</p>
      {/if}
      {#if storageError}
        <p class="mt-3 text-sm text-danger" role="alert">{storageError}</p>
        <div class="mt-3">
          <Button variant="secondary" onclick={forgetBrokenRecord}>Clear saved demo cover</Button>
        </div>
      {/if}
      {#if lastSignature}
        <p class="mt-3 break-all font-mono text-xs text-muted">Last transaction {lastSignature}</p>
      {/if}

      <div class="mt-6 flex flex-col gap-3 md:flex-row md:flex-wrap">
        {#if view.canBuy}
          <Button variant="primary" disabled={buyBlocked !== "" || busyNow} onclick={buy}>
            {busy === "buying" ? "Buying…" : "Buy demo cover"}
          </Button>
        {/if}
        <Button variant="gold" disabled={!view.canSimulateWick || busyNow} onclick={simulateWick}>
          {busy === "wick" ? "Sending wick…" : "Simulate wick"}
        </Button>
        {#if view.phase === "waiting-keeper"}
          <Button variant="outline" disabled={!view.canClaim || busyNow} onclick={claim}>
            {busy === "claim"
              ? "Claiming…"
              : view.claimIn > 0
                ? `Claim in ${view.claimIn}s`
                : "Claim"}
          </Button>
        {/if}
        <Button variant="secondary" disabled={!view.canReset || busyNow} onclick={reset}>
          Reset demo
        </Button>
      </div>
      {#if view.canBuy && buyBlocked}
        <p class="mt-3 text-xs text-muted" role="status">{buyBlocked}</p>
      {/if}
      {#if view.canBuy}
        <p class="mt-3 text-xs text-muted">
          Need aUSDC or SOL? Use the faucet on the <a class="underline" href="/app/wallet">Wallet</a> page.
        </p>
      {/if}
    </Card>
  </div>
</div>
