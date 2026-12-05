<script lang="ts">
  import { createSolanaRpc, signature as solanaSignature } from "@solana/kit";
  import { env } from "$env/dynamic/public";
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
  import { checkClaimNonce, buildTriggerInstruction, readPendingClaim } from "$lib/components/airbags/claim";
  import { fetchKeeperData } from "$lib/components/airbags/data";
  import { freshPrice, pollMarket, type MarketSnapshot } from "$lib/protect/market";
  import {
    readPendingPurchase,
    submitPurchaseOnce,
    type PendingCoverPurchase,
  } from "$lib/protect/pending-purchase";
  import { DEFAULT_PARAMETERS, money, previewProtection, priceUnits, usd } from "$lib/protect/quote";
  import { readUsdcBalance } from "$lib/solana/balances";
  import { getWalletContext } from "$lib/solana/wallet-context";
  import DemoChart from "$lib/simulate/DemoChart.svelte";
  import StepsStrip from "$lib/simulate/StepsStrip.svelte";
  import { reconcileCoverAction, sendCoverAction } from "$lib/simulate/actions";
  import {
    broadcast,
    buildWickInstruction,
    describeProgramError,
    prepareTransaction,
    readChainTime,
    readCoverSnapshot,
    readDemoHistory,
    type PreparedTransaction,
  } from "$lib/simulate/chain";
  import {
    clearDemoRecord,
    demoRecordFromPurchase,
    readDemoRecord,
    writeDemoRecord,
    type DemoRecord,
  } from "$lib/simulate/demo-record";
  import { keeperEvidence, settleClosedCover } from "$lib/simulate/settlement";
  import { CLAIM_AFTER_SECS, deriveSteps, type CoverSnapshot } from "$lib/simulate/steps";
  import { findTouch, type TapePoint } from "$lib/simulate/tape";

  // Default demo cover: long, limit 2% below the demo price, 60 aUSDC payout, fixed 5-minute window.
  const PAYOUT = 60;
  const MARGIN = 100;
  const DEMO_WINDOW_SECS = 300;
  const LIMIT_PERCENT = 98n;
  const DEMO_ASSET_ID = 3;
  // Matches the Protect market poll. Slower than the 15 s app default so the keeper's payout shows within seconds.
  const POLL_MS = 5_000;

  const wallet = getWalletContext();
  const rpc = createSolanaRpc("/api/rpc");
  // The keeper API is public and read-only. Local dev defaults to `wrangler dev`.
  const keeperUrl = env.PUBLIC_KEEPER_URL ?? (import.meta.env.DEV ? "http://127.0.0.1:8787" : "");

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
  // Set only from evidence (see settlement.ts); never from a failed read.
  let outcome = $state<"paid" | "expired" | undefined>(undefined);
  // A sent wick or claim whose result is not known yet. Mirrors the saved record in localStorage.
  let pendingAction = $state<"wick" | "claim" | null>(null);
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
      outcome,
      pendingAction: pendingAction ?? undefined,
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

  // Load what this wallet saved: a pending purchase or a tracked demo cover. Switching wallet
  // resets the screen state, which has no $derived form because the data lives in localStorage.
  $effect(() => {
    const address = wallet.state.address;
    if (!address || address === owner) return;
    owner = address;
    pending = null;
    record = null;
    cover = undefined;
    lastLive = undefined;
    outcome = undefined;
    pendingAction = null;
    storageError = "";
    try {
      pending = readPendingPurchase(localStorage, address) ?? null;
      record = readDemoRecord(localStorage, address) ?? null;
      pendingAction = record ? savedAction(record) : null;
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
          await reconcileSaved(tracked, snapshot);
          if (snapshot === "gone" && outcome === undefined) await settle(tracked);
        }
      }
      // The balance is for display only; a failed read keeps the last value.
      try {
        usdc = await readUsdcBalance(rpc, address);
      } catch {
        // Retried on the next poll.
      }
    } catch {
      // A failed poll keeps the last good state; the next poll retries.
    } finally {
      refreshing = false;
    }
  }

  /**
   * A closed cover is Paid or Expired only on evidence: the keeper's recorded outcome, or the
   * owner's balance rising by the payout. Any failed read leaves the outcome unset, so the
   * screen says it is checking and the next poll tries again.
   */
  async function settle(tracked: DemoRecord) {
    const result = await settleClosedCover({
      payout: BigInt(tracked.payout),
      baseline: tracked.baseline === undefined ? undefined : BigInt(tracked.baseline),
      readBalance: () => readUsdcBalance(rpc, tracked.owner),
      readKeeper: async () =>
        keeperEvidence(await fetchKeeperData(tracked.owner, keeperUrl), tracked.cover),
    });
    if (result !== "checking" && record?.nonce === tracked.nonce) outcome = result;
  }

  function signatureReaders() {
    return {
      readStatus: async (signature: string) =>
        (await rpc.getSignatureStatuses([solanaSignature(signature)]).send()).value[0] ?? null,
      getBlockHeight: () => rpc.getBlockHeight({ commitment: "confirmed" }).send(),
    };
  }

  /** Which sent action, if any, still has an unresolved record saved for this cover. */
  function savedAction(tracked: DemoRecord): "wick" | "claim" | null {
    for (const action of ["wick", "claim"] as const) {
      try {
        if (readPendingClaim(localStorage, tracked.owner, tracked.cover, action)) return action;
      } catch {
        // An unreadable record is treated as unresolved: fail closed.
        return action;
      }
    }
    return null;
  }

  /** Decides saved wick and claim records from the signature status and the cover account. */
  async function reconcileSaved(tracked: DemoRecord, snapshot: CoverSnapshot | "gone") {
    for (const action of ["wick", "claim"] as const) {
      let saved;
      try {
        saved = readPendingClaim(localStorage, tracked.owner, tracked.cover, action);
      } catch (error) {
        actionError = error instanceof Error ? error.message : "A saved action could not be read.";
        continue;
      }
      if (!saved) continue;
      // The cover account is evidence too: a wick is recorded on it, and a claim closes it.
      const effectVisible =
        snapshot === "gone" || (action === "wick" && snapshot.wickSimulated);
      const result = await reconcileCoverAction(localStorage, saved, signatureReaders(), effectVisible);
      if (record?.nonce !== tracked.nonce) return;
      if (result === "landed" && action === "wick") markWickSent(tracked);
      if (result === "failed") actionError = `The last ${action} failed on chain. You can try again.`;
      if (result === "expired") {
        actionError = `The last ${action} was not included in a block. You can try again.`;
      }
    }
    pendingAction = savedAction(tracked);
  }

  function markWickSent(tracked: DemoRecord) {
    const current = record;
    if (!current || current.nonce !== tracked.nonce || current.wickSentAt !== undefined) return;
    const updated = { ...current, wickSentAt: now };
    writeDemoRecord(localStorage, updated);
    record = updated;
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
        // The balance right after buying is only one piece of payout evidence. If it cannot be
        // read, the record is saved without it and the balance is never used as evidence.
        const baseline = await readUsdcBalance(rpc, purchase.owner).catch(() => undefined);
        const saved = demoRecordFromPurchase(purchase, baseline);
        writeDemoRecord(localStorage, saved);
        record = saved;
        cover = undefined;
        lastLive = undefined;
        outcome = undefined;
        pendingAction = null;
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

  /** Wick and claim share one fail-closed path: the record is saved before the send. */
  async function sendAction(action: "wick" | "claim") {
    const signer = wallet.signer;
    const tracked = record;
    if (!signer || !tracked || busyNow || pendingAction) return;
    if (action === "wick" ? !view.canSimulateWick : !view.canClaim) return;
    busy = action;
    actionError = "";
    let prepared: PreparedTransaction | undefined;
    try {
      const result = await sendCoverAction({
        storage: localStorage,
        owner: tracked.owner,
        cover: tracked.cover,
        nonce: tracked.nonce,
        action,
        prepare: async () => {
          if (action === "claim") {
            // Only a nonce that derives this exact cover address is ever sent.
            const check = await checkClaimNonce(tracked.owner, tracked.cover, tracked.nonce);
            if (check.kind !== "ok") throw new Error("The saved cover details do not match.");
          }
          const instruction =
            action === "wick"
              ? buildWickInstruction(signer, tracked)
              : await buildTriggerInstruction({
                  caller: signer,
                  owner: tracked.owner,
                  cover: tracked.cover,
                  vault: tracked.vault,
                  assetId: DEMO_ASSET_ID,
                  nonce: BigInt(tracked.nonce),
                });
          prepared = await prepareTransaction(
            rpc,
            signer,
            [instruction],
            describeProgramError,
            action === "wick" ? "The wick could not be simulated." : "The claim could not be sent."
          );
          return prepared;
        },
        broadcast: async () => {
          if (!prepared) throw new Error("The signed transaction is unavailable.");
          lastSignature = prepared.signature;
          await broadcast(rpc, prepared);
        },
        readers: signatureReaders(),
      });
      if (result === "landed" && action === "wick") markWickSent(tracked);
      if (result === "blocked") {
        actionError = `An earlier ${action} is still being checked. Nothing was sent.`;
      }
    } catch (error) {
      // If the transaction was sent, its record stays and blocks another send until it resolves.
      actionError =
        error instanceof Error ? error.message : `The ${action} could not be sent.`;
    } finally {
      busy = "";
      pendingAction = savedAction(tracked);
    }
    await refresh();
  }

  const simulateWick = () => sendAction("wick");
  const claim = () => sendAction("claim");
  function reset() {
    const address = wallet.state.address;
    if (!address || !view.canReset || busyNow) return;
    clearDemoRecord(localStorage, address);
    storageError = "";
    record = null;
    cover = undefined;
    lastLive = undefined;
    outcome = undefined;
    pendingAction = null;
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
            Checking the payout…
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
      {:else if view.phase === "settling"}
        <p class="mt-3 text-xs text-muted" role="status">
          The cover is closed. Checking whether the payout arrived; this updates by itself and never
          settles on a failed read.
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

      {#if view.actionPending}
        <p class="mt-3 text-sm text-muted" role="status">
          Your {view.actionPending === "wick" ? "wick" : "claim"} was sent and its result is not known yet.
          Another one cannot be sent, and the demo cannot be reset, until it is checked.
        </p>
        <div class="mt-3">
          <Button variant="secondary" disabled={busyNow} onclick={() => void refresh()}>
            Check transaction
          </Button>
        </div>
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
