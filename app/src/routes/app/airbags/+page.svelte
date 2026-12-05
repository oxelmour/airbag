<script lang="ts">
  import { env } from "$env/dynamic/public";
  import { untrack } from "svelte";
  import {
    appendTransactionMessageInstruction,
    compileTransaction,
    createSolanaRpc,
    createTransactionMessage,
    getBase64EncodedWireTransaction,
    getSignatureFromTransaction,
    pipe,
    setTransactionMessageFeePayerSigner,
    setTransactionMessageLifetimeUsingBlockhash,
    signature as solanaSignature,
    signTransactionMessageWithSigners,
  } from "@solana/kit";
  import * as Alert from "$lib/components/ui/alert";
  import { Button } from "$lib/components/ui/button";
  import { Card } from "$lib/components/ui/card";
  import { Chip } from "$lib/components/ui/chip";
  import { MarketAllocationPie } from "$lib/components/ui/market-allocation";
  import { Tag } from "$lib/components/ui/tag";
  import CoverCard, { type ClaimMode } from "$lib/components/airbags/CoverCard.svelte";
  import {
    buildTriggerInstruction,
    resolveClaimNonce,
    mapClaimRejection,
    readPendingClaim,
    reconcilePendingClaim,
    submitClaimOnce,
    type PendingClaim,
  } from "$lib/components/airbags/claim";
  import {
    addTapeState,
    fetchChainTime,
    fetchKeeperData,
    fetchOpenCovers,
    mergeCovers,
    summarize,
    type Cover,
    type KeeperSnapshot,
  } from "$lib/components/airbags/data";
  import { duration } from "$lib/components/airbags/format";
  import { groupCovers } from "$lib/components/airbags/model";
  import { startPolling } from "$lib/components/airbags/poll";
  import { checkPosition } from "$lib/components/airbags/position-check";
  import { readPositionLink, reCoverHref } from "$lib/protect/position-link";
  import { readCoverNonce } from "$lib/protect/pending-purchase";
  import { formatBaseUnits } from "$lib/solana/balances";
  import { getWalletContext } from "$lib/solana/wallet-context";

  const POLL_MS = 15_000;
  const MARKET_COLORS: Record<string, string> = {
    SOL: "#19e76e",
    BTC: "#7dd3fc",
    ETH: "#f472b6",
    "DEMO-SOL": "#ffbe4d",
  };

  const wallet = getWalletContext();
  const rpc = createSolanaRpc("/api/rpc");
  // The keeper API is public and read-only. Local dev defaults to `wrangler dev`.
  const keeperUrl = env.PUBLIC_KEEPER_URL ?? (import.meta.env.DEV ? "http://127.0.0.1:8787" : "");

  let covers = $state.raw<Cover[]>([]);
  let keeper = $state.raw<KeeperSnapshot | null>(null);
  let chain = $state.raw<{ unix: number; readAt: number } | null>(null);
  let clock = $state(Date.now());
  let loaded = $state(false);
  let loadError = $state("");
  let claimModes = $state.raw<Record<string, ClaimMode>>({});
  let claimErrors = $state.raw<Record<string, string>>({});
  let positionChecks = $state.raw<Record<string, { kind: string; href: string }>>({});

  // Countdowns follow the chain clock read with each poll, not this device's clock.
  const now = $derived(chain ? chain.unix + Math.floor((clock - chain.readAt) / 1_000) : 0);
  const groups = $derived(groupCovers(covers));
  const summary = $derived(summarize(covers, now));
  const open = $derived([...groups.claimable, ...groups.active, ...groups.pending]);
  const openAddresses = $derived(open.map((cover) => cover.address).sort().join(","));
  $effect(() => {
    const owner = wallet.state.address;
    const addresses = openAddresses;
    positionChecks = {};
    if (!owner || !addresses) return;
    let stopped = false;
    const stop = untrack(() => startPolling(async () => {
      const linked = untrack(() => open).flatMap((cover) => {
        const link = readPositionLink(localStorage, owner, cover.address);
        return link && link.asset === cover.asset && link.side === cover.side ? [{ cover, link }] : [];
      });
      const responses = new Map<string, unknown>();
      await Promise.all([...new Set(linked.map(({ link }) => link.wallet))].map(async (wallet) => {
        try {
          const response = await fetch(`/api/positions?wallet=${encodeURIComponent(wallet)}`, { signal: AbortSignal.timeout(10_000) });
          responses.set(wallet, response.ok ? await response.json() : null);
        } catch {
          responses.set(wallet, null);
        }
      }));
      if (stopped) return;
      positionChecks = Object.fromEntries(linked.map(({ cover, link }) => [cover.address, {
        kind: checkPosition(link, cover.limit, responses.get(link.wallet)).kind,
        href: reCoverHref(link),
      }]));
    }, 60_000, document));
    return () => { stopped = true; stop(); };
  });
  const allocations = $derived.by(() => {
    const payouts = new Map<string, bigint>();
    for (const cover of open) payouts.set(cover.asset, (payouts.get(cover.asset) ?? 0n) + cover.payout);
    return [...payouts].map(([market, payout]) => ({
      market,
      value: Number(payout) / 1e6,
      color: MARKET_COLORS[market] ?? "#999999",
    }));
  });
  const keeperView = $derived.by(() => {
    if (!keeper) return { kind: "checking", chip: "Checking", line: "Checking the keeper." } as const;
    if (keeper.offline) return { kind: "offline", chip: "Offline", line: "Keeper offline" } as const;
    if (!keeper.status) {
      return { kind: "unknown", chip: "Unknown", line: "Keeper reachable, status unavailable" } as const;
    }
    const age = keeper.status.newestAge;
    if (keeper.status.live) {
      return { kind: "live", chip: "Live", line: `Keeper live · last observe ${duration(age ?? 0)} ago` } as const;
    }
    return {
      kind: "idle",
      chip: "Idle",
      line: age === null ? "Keeper idle · nothing observed yet" : `Keeper idle · last observe ${duration(age)} ago`,
    } as const;
  });
  const keeperChip = { checking: "default", offline: "danger", unknown: "default", live: "success", idle: "gold" } as const;
  $effect(() => {
    const timer = setInterval(() => (clock = Date.now()), 1_000);
    return () => clearInterval(timer);
  });

  let generation = 0;
  $effect(() => {
    const owner = wallet.state.address;
    const current = ++generation;
    covers = [];
    keeper = null;
    chain = null;
    loaded = false;
    loadError = "";
    claimModes = {};
    claimErrors = {};
    if (!owner) return;
    return untrack(() => startPolling(() => refresh(owner, current), POLL_MS, document));
  });

  async function refresh(owner: string, current: number) {
    let next: Cover[];
    let snapshot: KeeperSnapshot;
    let unix: number;
    try {
      const [time, onChain, keeperData] = await Promise.all([
        fetchChainTime(),
        fetchOpenCovers(owner),
        fetchKeeperData(owner, keeperUrl),
      ]);
      unix = time;
      snapshot = keeperData;
      next = mergeCovers(
        await addTapeState(onChain.covers, time),
        keeperData.covers,
        keeperData.paidEvents,
        time
      );
    } catch (error) {
      if (current === generation) {
        loadError = error instanceof Error ? error.message : "Covers could not be loaded.";
        loaded = true;
      }
      return;
    }
    if (current !== generation) return;
    const modes = await claimModesFor(owner, next);
    if (current !== generation) return;
    chain = { unix, readAt: Date.now() };
    keeper = snapshot;
    covers = next;
    claimModes = modes.modes;
    claimErrors = { ...claimErrors, ...modes.errors };
    loadError = "";
    loaded = true;
  }

  /** Decides, for each claimable cover, whether this browser may send the trigger. */
  async function claimModesFor(owner: string, list: Cover[]) {
    const modes: Record<string, ClaimMode> = {};
    const errors: Record<string, string> = {};
    for (const cover of list.filter((entry) => entry.state === "claimable")) {
      try {
        const pending = readPendingClaim(localStorage, owner, cover.address);
        if (pending) {
          const outcome = await reconcilePendingClaim(localStorage, pending, claimReaders());
          if (outcome.kind === "pending" || outcome.kind === "paid") {
            modes[cover.address] = "sending";
            continue;
          }
          if (outcome.kind === "failed") errors[cover.address] = "The last claim failed on chain.";
        }
        const nonce = savedNonce(owner, cover.address);
        const check = await resolveClaimNonce(owner, cover.address, [nonce, cover.keeperNonce]);
        modes[cover.address] = check.kind === "ok" ? "ready" : "keeper";
        if (check.kind === "mismatch") {
          errors[cover.address] =
            "The saved purchase details do not match this cover, so it cannot be claimed here.";
        }
      } catch (error) {
        modes[cover.address] = "keeper";
        errors[cover.address] = error instanceof Error ? error.message : "Claim state is unavailable.";
      }
    }
    return { modes, errors };
  }

  function savedNonce(owner: string, cover: string) {
    try {
      return readCoverNonce(localStorage, owner, cover);
    } catch {
      return undefined;
    }
  }

  function claimReaders() {
    return {
      readStatus: async (signature: string) =>
        (await rpc.getSignatureStatuses([solanaSignature(signature)]).send()).value[0] ?? null,
      getBlockHeight: () => rpc.getBlockHeight({ commitment: "confirmed" }).send(),
    };
  }

  function setClaim(address: string, mode: ClaimMode, error = "") {
    claimModes = { ...claimModes, [address]: mode };
    claimErrors = { ...claimErrors, [address]: error };
  }

  async function claim(cover: Cover) {
    const owner = wallet.state.address;
    const signer = wallet.signer;
    if (!owner || !signer || signer.address !== owner || cover.owner !== owner) {
      setClaim(cover.address, "ready", "The active wallet cannot sign for this cover.");
      return;
    }
    if (claimModes[cover.address] !== "ready") return;
    setClaim(cover.address, "sending");

    try {
      // Only a nonce that derives this exact cover address is ever sent.
      const check = await resolveClaimNonce(owner, cover.address, [
        savedNonce(owner, cover.address),
        cover.keeperNonce,
      ]);
      if (check.kind !== "ok") {
        setClaim(cover.address, "keeper", "This cover cannot be claimed from this browser.");
        return;
      }

      let signed: Awaited<ReturnType<typeof signTransactionMessageWithSigners>> | undefined;
      const sent = await submitClaimOnce(
        localStorage,
        owner,
        cover.address,
        async () => {
          const instruction = await buildTriggerInstruction({
            caller: signer,
            owner,
            cover: cover.address,
            vault: cover.vault,
            assetId: cover.assetId,
            nonce: check.nonce,
          });
          const { value: lifetime } = await rpc.getLatestBlockhash({ commitment: "confirmed" }).send();
          const message = pipe(
            createTransactionMessage({ version: 0 }),
            (transaction) => setTransactionMessageFeePayerSigner(signer, transaction),
            (transaction) => setTransactionMessageLifetimeUsingBlockhash(lifetime, transaction),
            (transaction) => appendTransactionMessageInstruction(instruction, transaction)
          );
          const simulation = await rpc
            .simulateTransaction(getBase64EncodedWireTransaction(compileTransaction(message)), {
              encoding: "base64",
              commitment: "confirmed",
              sigVerify: false,
              replaceRecentBlockhash: true,
            })
            .send();
          if (simulation.value.err) throw new Error(mapClaimRejection(simulation.value.err));
          signed = await signTransactionMessageWithSigners(message);
          return {
            version: 1,
            owner,
            cover: cover.address,
            nonce: check.nonce.toString(),
            signature: getSignatureFromTransaction(signed),
            lastValidBlockHeight: lifetime.lastValidBlockHeight.toString(),
          } satisfies PendingClaim;
        },
        async (pending) => {
          if (!signed) throw new Error("Signed claim is unavailable.");
          await rpc
            .sendTransaction(getBase64EncodedWireTransaction(signed), {
              encoding: "base64",
              preflightCommitment: "confirmed",
            })
            .send();
          for (let attempt = 0; attempt < 30; attempt++) {
            const outcome = await reconcilePendingClaim(localStorage, pending, claimReaders());
            if (outcome.kind === "paid") return;
            if (outcome.kind === "failed") throw new Error("The claim failed on chain.");
            if (outcome.kind === "expired") throw new Error("The claim was not included in a block.");
            await new Promise((resolve) => setTimeout(resolve, 1_000));
          }
        }
      );
      if (!sent) {
        setClaim(cover.address, "sending", "A claim for this cover is still waiting for confirmation.");
        return;
      }
      setClaim(cover.address, "ready");
    } catch (error) {
      // If the trigger was sent, its record stays and blocks another send until it resolves.
      const stillPending = (() => {
        try {
          return Boolean(readPendingClaim(localStorage, owner, cover.address));
        } catch {
          return true;
        }
      })();
      const reason = error instanceof Error ? error.message : "The claim could not be sent.";
      setClaim(
        cover.address,
        stillPending ? "sending" : "ready",
        stillPending ? `${reason} Checking the transaction before another claim is allowed.` : reason
      );
    }
    void refresh(owner, generation);
  }
</script>

<section class="py-8">
  <Tag>My Airbags</Tag>
  <h1 class="headline-rule mt-4 text-3xl font-bold md:text-4xl">My Airbags</h1>
  <p class="mt-4 max-w-xl text-muted">
    Your covers, what is ready to claim, and your history. Settled covers pay out
    to your wallet.
  </p>
</section>

<div class="flex flex-col gap-6">
  <Card>
    <div class="flex flex-wrap items-center justify-between gap-3" data-keeper={keeperView.kind}>
      <div class="flex items-center gap-3">
        <Chip variant={keeperChip[keeperView.kind]}>{keeperView.chip}</Chip>
        <span class="text-sm">{keeperView.line}</span>
      </div>
      {#if keeper?.indexedCovers != null}
        <span class="font-mono text-xs text-muted">{keeper.indexedCovers} covers indexed</span>
      {/if}
    </div>
    {#if keeper?.offline}
      <p class="mt-3 text-sm text-muted" role="alert">
        The keeper cannot be reached. Covers still load from the chain, but settled history is
        unavailable and nothing is settling covers automatically.
      </p>
    {:else if keeper?.error}
      <p class="mt-3 text-sm text-muted" role="status">{keeper.error}</p>
    {/if}
  </Card>
  {#if !wallet.state.address}
    <p class="text-sm text-muted" role="status">Preparing the active wallet.</p>
  {:else if !loaded}
    <p class="text-sm text-muted" role="status">Loading your covers.</p>
  {:else}
    {#if loadError}
      <Alert.Root variant="destructive">
        <Alert.Title>Covers could not be loaded</Alert.Title>
        <Alert.Description>{loadError} Retrying every 15 seconds.</Alert.Description>
      </Alert.Root>
    {/if}

    <dl class="grid grid-cols-2 gap-3 md:grid-cols-4" aria-label="Summary">
      <Card>
        <dt class="text-sm text-muted">Locked payout</dt>
        <dd class="mt-1 font-mono text-lg">{formatBaseUnits(summary.locked, 6, 2)} aUSDC</dd>
      </Card>
      <Card>
        <dt class="text-sm text-muted">Premiums, 30 days</dt>
        <dd class="mt-1 font-mono text-lg">{formatBaseUnits(summary.premiums, 6, 2)} aUSDC</dd>
      </Card>
      <Card>
        <dt class="text-sm text-muted">Paid out, 30 days</dt>
        <dd class="mt-1 font-mono text-lg">{formatBaseUnits(summary.paidOut, 6, 2)} aUSDC</dd>
      </Card>
      <Card>
        <dt class="text-sm text-muted">Net, 30 days</dt>
        <dd class="mt-1 font-mono text-lg">
          {summary.net < 0n ? "-" : "+"}{formatBaseUnits(summary.net < 0n ? -summary.net : summary.net, 6, 2)} aUSDC
        </dd>
      </Card>
    </dl>

    {#if covers.length === 0 && !loadError}
      <Card title="No covers yet" description="Covers you buy show up here.">
        <Button variant="primary" href="/app/protect">Protect a position</Button>
      </Card>
    {/if}

    {#if groups.claimable.length > 0}
      <section class="flex flex-col gap-4" aria-label="Ready to claim">
        <h2 class="text-xl font-bold">Ready to claim</h2>
        {#each groups.claimable as cover (cover.address)}
          <CoverCard
            positionCheck={positionChecks[cover.address]}
            {cover}
            {now}
            claimMode={claimModes[cover.address] ?? "keeper"}
            claimError={claimErrors[cover.address] ?? ""}
            onClaim={() => void claim(cover)}
          />
        {/each}
      </section>
    {/if}

    {#if groups.active.length > 0}
      <section class="flex flex-col gap-4" aria-label="Active covers">
        <h2 class="text-xl font-bold">Active</h2>
        {#each groups.active as cover (cover.address)}
          <CoverCard {cover} {now} positionCheck={positionChecks[cover.address]} />
        {/each}
      </section>
    {/if}

    {#if groups.pending.length > 0}
      <section class="flex flex-col gap-4" aria-label="Pending covers">
        <h2 class="text-xl font-bold">Pending</h2>
        {#each groups.pending as cover (cover.address)}
          <CoverCard {cover} {now} positionCheck={positionChecks[cover.address]} />
        {/each}
      </section>
    {/if}

    {#if allocations.length > 0}
      <Card>
        <MarketAllocationPie
          {allocations}
          title="Payout by market"
          note="Locked payout of your open covers, in aUSDC."
        />
      </Card>
    {/if}

    {#if groups.history.length > 0}
      <section class="flex flex-col gap-4" aria-label="History">
        <h2 class="text-xl font-bold">History</h2>
        {#each groups.history as cover (cover.address)}
          <CoverCard {cover} {now} />
        {/each}
      </section>
    {:else if keeper && !keeper.offline && covers.length > 0}
      <p class="text-sm text-muted">No settled covers yet.</p>
    {/if}
  {/if}
</div>
