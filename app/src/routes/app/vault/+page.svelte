<script lang="ts">
  import { onMount } from "svelte";
  import { invalidate } from "$app/navigation";
  import { address, appendTransactionMessageInstructions, compileTransaction, createTransactionMessage, getBase64EncodedWireTransaction, getSignatureFromTransaction, pipe, setTransactionMessageFeePayerSigner, setTransactionMessageLifetimeUsingBlockhash, signTransactionMessageWithSigners, signature } from "@solana/kit";
  import { AIRBAG_PROGRAM_ADDRESS, TOKEN_PROGRAM_ADDRESS, localnetDeployment, getDepositInstruction, getWithdrawInstruction, getCreateAssociatedTokenIdempotentInstruction } from "@airbag/sdk";
  import { Button } from "$lib/components/ui/button";
  import { Card } from "$lib/components/ui/card";
  import { KeyValue } from "$lib/components/ui/key-value";
  import { Tag } from "$lib/components/ui/tag";
  import { Input } from "$lib/components/ui/input";
  import { Segmented } from "$lib/components/ui/segmented";
  import * as Field from "$lib/components/ui/field";
  import * as Alert from "$lib/components/ui/alert";
  import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "$lib/components/ui/table";
  import { getWalletContext } from "$lib/solana/wallet-context";
  import { formatBaseUnits } from "$lib/solana/balances";
  import { readVault, rpc, mainVault, type Snapshot } from "$lib/vault/chain";
  import { parseAmount, amountInput, vaultMath, previewAction, type Action } from "$lib/vault/vault";
  import { mapVaultRejection } from "$lib/vault/rejection";
  import { readPending, submitOnce, reconcile, type Pending } from "$lib/vault/pending";
  import type { PageData } from "./$types";

  let { data }: { data: PageData } = $props();
  const wallet = getWalletContext();
  let snapshot = $state.raw<Snapshot | null>(null);
  let action = $state<Action>("deposit");
  let amount = $state("");
  let busy = $state(false);
  let checking = $state(false);
  let error = $state("");
  let chainError = $state("");
  let storageError = $state("");
  let message = $state("");
  let pending = $state.raw<Pending | null>(null);
  const current = $derived(snapshot?.owner === wallet.state.address ? snapshot : null);
  const math = $derived(current ? vaultMath(current.total, current.vault.locked, current.vault.totalShares, current.owned) : null);
  const parsed = $derived(parseAmount(amount));
  const preview = $derived(current ? previewAction(action, parsed ?? 0n, current.total, current.vault.locked, current.vault.totalShares, current.owned, current.balance) : null);
  const unavailable = $derived(busy || checking || !!pending || !!storageError || !!chainError || !current || !wallet.state.ready || !wallet.signer || !preview || !!preview.error || parsed === null);
  const money = (value: bigint) => formatBaseUnits(value, 6, 6);

  async function refresh() {
    const owner = wallet.state.address;
    if (!owner) return;
    try {
      const next = await readVault(owner);
      if (wallet.state.address !== owner) return;
      snapshot = next;
      chainError = "";
    } catch (e) {
      if (wallet.state.address === owner) chainError = e instanceof Error ? e.message : "Vault RPC unavailable.";
    }
  }
  async function checkPending() {
    const saved = pending;
    if (!saved || checking) return;
    checking = true;
    try {
      let rejection: string | undefined;
      const outcome = await reconcile(localStorage, saved, async () => {
        const status = (await rpc.getSignatureStatuses([signature(saved.signature)], { searchTransactionHistory: true }).send({ abortSignal: AbortSignal.timeout(8000) })).value[0] ?? null;
        rejection = mapVaultRejection(status?.err, 1);
        return status;
      }, {
        getBlockHeight: () => rpc.getBlockHeight({ commitment: "finalized" }).send({ abortSignal: AbortSignal.timeout(8000) }),
        readShares: async () => (await readVault(saved.owner, "finalized")).owned,
      });
      if (saved.owner !== wallet.state.address) return;
      if (outcome !== "pending") {
        pending = null;
        message = outcome === "confirmed" ? `${saved.action === "deposit" ? "Deposit" : "Withdrawal"} confirmed · ${money(BigInt(saved.amount))} aUSDC · ${saved.signature}` : outcome === "expired" ? "Transaction expired with no LP share change. Review the quote before retrying." : rejection ?? "Transaction failed on chain. Review balances before retrying.";
        await refresh();
      } else message = "Outcome unknown. Sending stays blocked; check this signature again.";
    } finally { checking = false; }
  }
  $effect(() => {
    const owner = wallet.state.address;
    if (!owner) return;
    snapshot = null;
    try { pending = readPending(localStorage, owner); storageError = ""; }
    catch { storageError = "Cannot read pending transaction storage. Sending is blocked."; }
    void refresh();
  });
  onMount(() => {
    const tick = () => { if (!document.hidden && !busy) { void refresh(); void checkPending();
        void invalidate("app:vault-activity").catch(() => {}); } };
    const timer = setInterval(tick, 15000);
    document.addEventListener("visibilitychange", tick);
    return () => { clearInterval(timer); document.removeEventListener("visibilitychange", tick); };
  });
  function max() {
    if (current && math) amount = amountInput(action === "deposit" ? current.balance : math.maxWithdraw);
  }
  async function send() {
    const signer = wallet.signer;
    if (unavailable || !signer || !current || !preview || parsed === null) return;
    const chosenAction = action;
    const chosenAmount = parsed;
    const shownPreview = preview;
    busy = true;
    error = "";
    message = "";
    let transactionForError: { instructions: Record<number, { programAddress: ReturnType<typeof address> }> } | undefined;
    try {
      if (readPending(localStorage, signer.address)) { pending = readPending(localStorage, signer.address); return; }
      const fresh = await readVault(signer.address);
      const quote = previewAction(chosenAction, chosenAmount, fresh.total, fresh.vault.locked, fresh.vault.totalShares, fresh.owned, fresh.balance);
      if (quote.error) throw Error(quote.error);
      if (chosenAction === "withdraw" && (quote.transfer !== shownPreview.transfer || quote.shares !== shownPreview.shares)) {
        snapshot = fresh;
        throw Error("Vault value changed. Review the updated exact transfer before submitting again.");
      }
      const common = { owner: signer, vault: address(mainVault.vault), lpPosition: address(fresh.lp), ownerTokenAccount: address(fresh.ata), vaultTokenAccount: address(mainVault.tokenAccount), tokenProgram: TOKEN_PROGRAM_ADDRESS, eventAuthority: address(localnetDeployment.eventAuthority), airbagProgram: AIRBAG_PROGRAM_ADDRESS };
      const instructions = [getCreateAssociatedTokenIdempotentInstruction({ payer: signer, ata: address(fresh.ata), owner: signer.address, mint: address(localnetDeployment.mint) }), chosenAction === "deposit" ? getDepositInstruction({ ...common, systemProgram: address("11111111111111111111111111111111"), amount: chosenAmount }) : getWithdrawInstruction({ ...common, shares: quote.shares })];
      const { value: lifetime } = await rpc.getLatestBlockhash({ commitment: "confirmed" }).send();
      const transaction = pipe(createTransactionMessage({ version: 0 }), tx => setTransactionMessageFeePayerSigner(signer, tx), tx => setTransactionMessageLifetimeUsingBlockhash(lifetime, tx), tx => appendTransactionMessageInstructions(instructions, tx));
      transactionForError = transaction;
      const simulation = await rpc.simulateTransaction(getBase64EncodedWireTransaction(compileTransaction(transaction)), { encoding: "base64", sigVerify: false, replaceRecentBlockhash: true, commitment: "confirmed" }).send();
      if (simulation.value.err) throw Error(mapVaultRejection(simulation.value.err, 1) ?? "The program rejected the transaction. Refresh balances and review your amount.");
      const signed = await signTransactionMessageWithSigners(transaction);
      if (wallet.state.address !== signer.address) throw Error("Wallet changed. Review the transaction again.");
      const saved: Pending = { owner: signer.address, signature: getSignatureFromTransaction(signed), action: chosenAction, amount: quote.transfer.toString(), shares: quote.shares.toString(), lastValidBlockHeight: lifetime.lastValidBlockHeight.toString(), beforeShares: fresh.owned.toString() };
      await submitOnce(localStorage, saved, async () => {
        pending = saved;
        await rpc.sendTransaction(getBase64EncodedWireTransaction(signed), { encoding: "base64", preflightCommitment: "confirmed" }).send({ abortSignal: AbortSignal.timeout(15000) });
      });
      await checkPending();
    } catch (e) {
      error = mapVaultRejection(e, 1, transactionForError) ?? (e instanceof Error ? e.message : "Transaction unavailable.");
      try { pending = readPending(localStorage, signer.address); } catch { storageError = "Pending transaction storage unavailable. Sending is blocked."; }
    } finally { busy = false; }
  }
</script>

<svelte:head><title>Vault · Airbag</title></svelte:head>
<section class="py-8">
  <Tag>Vault · Main</Tag>
  <h1 class="headline-rule mt-4 text-3xl font-bold md:text-4xl">Earn premiums. Back the payout.</h1>
  <p class="mt-4 max-w-xl text-muted">Supply aUSDC for SOL, BTC and ETH protection. Every cover locks its full payout until it settles.</p>
</section>
{#if chainError}<Alert.Root><Alert.Title>Vault data unavailable</Alert.Title><Alert.Description>{chainError} Sending is disabled until chain reads recover.</Alert.Description></Alert.Root>{/if}
<div class="grid gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
  <div class="flex min-w-0 flex-col gap-4">
    <Card title="Vault overview" description="Live on-chain balances · aUSDC test funds">
      <KeyValue label="Total vault value">{current ? money(current.total) : "—"} aUSDC</KeyValue>
      <KeyValue label="Locked for claims">{current ? money(current.vault.locked) : "—"} aUSDC</KeyValue>
      <KeyValue label="Unlocked liquidity">{math ? money(math.unlocked) : "—"} aUSDC</KeyValue>
      <KeyValue label="LP share price">{math ? money(math.price) : "—"} aUSDC</KeyValue>
      <KeyValue label="Your shares">{current ? money(current.owned) : "—"}</KeyValue>
      <KeyValue label="Your share value">{math ? money(math.value) : "—"} aUSDC</KeyValue>
      <KeyValue label="Withdrawable now">{math ? money(math.maxWithdraw) : "—"} aUSDC</KeyValue>
      <KeyValue label="Your locked value">{math ? money(math.value - math.maxWithdraw) : "—"} aUSDC</KeyValue>
      <p class="mt-3 text-xs text-muted">Earned so far is unavailable: the keeper returns recent activity, not a complete LP cost basis. Shares live in a program account, not an SPL token.</p>
    </Card>
    <Card title="Locked funds & exposure" description="Full claim payouts reserved per asset and side. Each side is capped at 25% of vault value.">
      <Table><TableHeader><TableRow><TableHead>ASSET / SIDE</TableHead><TableHead>LOCKED aUSDC</TableHead><TableHead>EXPOSURE / CAP</TableHead></TableRow></TableHeader><TableBody>
        {#each ["SOL", "BTC", "ETH"] as asset, i (asset)}
          {#each ["Long", "Short"] as side, j (side)}
            {@const locked = current?.vault.lockedByAssetSide[i]?.[j] ?? 0n}
            <TableRow><TableCell>{asset} {side}</TableCell><TableCell class="font-mono">{current ? money(locked) : "—"}</TableCell><TableCell class="font-mono">{current ? `${current.total ? Number(locked * 10000n / current.total) / 100 : 0}% / 25%` : "—"}</TableCell></TableRow>
          {/each}
        {/each}
      </TableBody></Table>
    </Card>
    <Card title="Recent activity" description="Main vault · latest 100 indexed events">
      {#if data.activity === null}<p role="status">Keeper offline · activity is unavailable. On-chain balances and transactions remain available.</p>
      {:else if !data.activity.length}<p>No indexed activity yet.</p>
      {:else}<ul class="flex flex-col gap-3">{#each data.activity as row (`${row.signature}:${row.eventIndex}`)}<li class="border-b border-border pb-3 text-sm"><span class="font-mono">{row.type}{row.amount ? ` · ${money(BigInt(row.amount))} aUSDC` : ""}</span><p class="mt-1 break-all font-mono text-xs text-muted">{row.signature}</p></li>{/each}</ul>{/if}
    </Card>
  </div>
  <aside class="flex min-w-0 flex-col gap-4" aria-label="Manage liquidity">
    <Card title="Your liquidity" description="Uses your active burner or connected wallet.">
      <Segmented label="Action" value={action} options={[{ value: "deposit", label: "Deposit" }, { value: "withdraw", label: "Withdraw" }]} onselect={v => { action = v as Action; amount = ""; }} />
      <form class="mt-5" onsubmit={event => { event.preventDefault(); void send(); }}>
        <Field.FieldGroup><Field.Field data-invalid={!!amount && (parsed === null || !!preview?.error)}>
          <label for="vault-amount" class="text-eyebrow">Amount · aUSDC</label>
          <Input id="vault-amount" inputmode="decimal" bind:value={amount} aria-invalid={!!amount && (parsed === null || !!preview?.error)} aria-describedby="vault-validation" />
          <Button type="button" variant="secondary" onclick={max} disabled={!current}>MAX</Button>
          <p class="text-xs text-muted">Balance: {current ? money(current.balance) : "—"} aUSDC</p>
          <p id="vault-validation" class="text-xs text-danger">{amount && parsed === null ? "Use up to six decimal places." : amount ? preview?.error ?? "" : ""}</p>
        </Field.Field></Field.FieldGroup>
        <KeyValue label={action === "withdraw" ? "Exact withdrawal · aUSDC" : "Deposit · aUSDC"}>{preview && !preview.error ? money(preview.transfer) : "—"}</KeyValue>
        <KeyValue label="Shares after">{preview && !preview.error ? money(preview.afterShares) : "—"}</KeyValue>
        <KeyValue label="Shares to mint / burn">{preview && !preview.error ? money(preview.shares) : "—"}</KeyValue>
        <Button type="submit" variant="gold" class="mt-4 w-full md:w-full" disabled={unavailable}>{pending ? "Transaction pending" : busy ? "Checking transaction…" : action === "deposit" ? "Deposit aUSDC" : "Withdraw aUSDC"}</Button>
      </form>
      <p class="mt-3 break-all text-xs text-muted">{wallet.state.address ?? "Preparing wallet…"} · Simulated before signing.</p>
      {#if error}<p role="alert" class="mt-3 text-sm text-danger">{error}</p>{/if}
      {#if storageError}<p role="alert" class="mt-3 text-sm text-danger">{storageError}</p>{/if}
      {#if message}<p role="status" class="mt-3 break-all text-sm">{message}</p>{/if}
      {#if pending}<div class="mt-3 flex flex-col gap-3"><p class="break-all font-mono text-xs">{pending.action} · {money(BigInt(pending.amount))} aUSDC<br />Signature: {pending.signature}</p><p class="text-xs text-muted">No second send until this outcome is known, including after reload.</p><Button variant="secondary" disabled={checking || busy} onclick={checkPending}>Check outcome</Button></div>{/if}
    </Card>
    <Alert.Root><Alert.Title>How LPs earn and lose</Alert.Title><Alert.Description>Premiums increase share value. Claims reduce it, and you can lose deposited funds. Later depositors miss earlier premiums but share older claims. Only unlocked funds can be withdrawn, with no waiting period. The program remains upgradeable during the hackathon.</Alert.Description></Alert.Root>
  </aside>
</div>
