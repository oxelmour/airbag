<script lang="ts">
  import {
    address,
    appendTransactionMessageInstructions,
    compileTransaction,
    createSolanaRpc,
    createTransactionMessage,
    getBase64EncodedWireTransaction,
    getSignatureFromTransaction,
    isAddress,
    pipe,
    signature as solanaSignature,
    setTransactionMessageFeePayerSigner,
    setTransactionMessageLifetimeUsingBlockhash,
    signTransactionMessageWithSigners,
  } from "@solana/kit";
  import {
    AIRBAG_PROGRAM_ADDRESS,
    COVER_DISCRIMINATOR,
    TOKEN_PROGRAM_ADDRESS,
    findCoverPda,
    findAssociatedTokenPda,
    getBuyCoverInstruction,
    getCoverDecoder,
    getCreateAssociatedTokenIdempotentInstruction,
    localnetDeployment,
  } from "@airbag/sdk";
  import { onMount } from "svelte";
  import {
    defaultLimit,
    PACIFICA_WALLET_HINT,
    PHOENIX_WALLET_HINT,
    type Position,
    type PositionSide,
    type Venue,
  } from "@airbag/sdk";
  import { Button } from "$lib/components/ui/button";
  import { Card } from "$lib/components/ui/card";
  import { Chip } from "$lib/components/ui/chip";
  import * as Field from "$lib/components/ui/field";
  import { Input } from "$lib/components/ui/input";
  import { KeyValue } from "$lib/components/ui/key-value";
  import { PixelIcon } from "$lib/components/ui/pixel-icon";
  import { Segmented } from "$lib/components/ui/segmented";
  import { Separator } from "$lib/components/ui/separator";
  import { Slider } from "$lib/components/ui/slider";
  import { Tag } from "$lib/components/ui/tag";
  import * as Alert from "$lib/components/ui/alert";
  import * as Select from "$lib/components/ui/select";
  import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "$lib/components/ui/table";
  import PriceChart from "$lib/protect/PriceChart.svelte";
  import { mapBuyCoverRejection } from "$lib/protect/buy-cover";
  import {
    clearPendingPurchase,
    readPendingPurchase,
    reconcilePendingPurchase,
    submitPurchaseOnce,
    type PendingCoverPurchase,
  } from "$lib/protect/pending-purchase";
  import { getWalletContext } from "$lib/solana/wallet-context";
  import { MARKETS, freshPrice, pollMarket, type Market, type MarketSnapshot } from "$lib/protect/market";
  import { DEFAULT_PARAMETERS, WINDOWS, manualPosition, money, previewProtection, priceUnits, usd } from "$lib/protect/quote";

  let asset = $state<Market>("SOL");
  let side = $state<PositionSide>("long");
  let entry = $state<number | undefined>(150);
  let leverage = $state<number | undefined>(10);
  let margin = $state<number | undefined>(100);
  let limitOverride = $state<number | undefined>();
  let windowSecs = $state("86400");
  let payoutPercent = $state(60);
  let entryMode = $state<"manual" | "import">("manual");
  let walletInput = $state("");
  let importedPositions = $state.raw<Position[]>([]);
  let venueErrors = $state.raw<{ venue: Venue; error: string }[]>([]);
  let selectedPosition = $state.raw<Position | null>(null);
  let importError = $state("");
  let walletError = $state("");
  let completedLookupWallet = $state("");
  let importing = $state(false);
  let snapshot = $state.raw<MarketSnapshot | null>(null);
  let pollingError = $state("");
  let buying = $state(false);
  let checkingPending = $state(false);
  let buyError = $state("");
  let pendingError = $state("");
  let pendingStorageError = $state("");
  let pendingOwner = "";
  let pendingPurchase = $state.raw<PendingCoverPurchase | null>(null);
  let coverReceipt = $state<{
    address: string;
    signature: string;
    asset: Market;
    side: PositionSide;
    premium: bigint;
    payout: bigint;
    expiryTs: bigint;
  } | null>(null);
  let history = $state.raw<{ time: number; price: number }[]>([]);
  let now = $state(0);
  const wallet = getWalletContext();
  const rpc = createSolanaRpc("/api/rpc");
  const systemProgram = address("11111111111111111111111111111111");

  const position = $derived(manualPosition(entry, leverage, side));
  const liquidation = $derived(selectedPosition?.liqPrice ?? position?.liquidation);
  const limit = $derived(
    limitOverride ?? (selectedPosition ? defaultLimit(selectedPosition.liqPrice, side) : position?.limit)
  );
  const isDemo = $derived(asset === "DEMO-SOL");
  const parameters = $derived(snapshot?.parameters ?? DEFAULT_PARAMETERS);
  const selectedPrice = $derived(freshPrice(snapshot?.prices ?? [], now, parameters.maxStalenessSecs));
  const current = $derived(selectedPrice ? Number(selectedPrice.value) / 1e8 : undefined);
  const payoutMax = $derived(Math.max(0, Math.min(margin ?? 0, Number(parameters.maxPayout) / 1e6, 1_000)));
  const payout = $derived(Math.round(payoutMax * payoutPercent / 100 * 1e6) / 1e6);
  const selectedWindow = $derived(isDemo ? "300" : windowSecs);
  const preview = $derived(previewProtection({
    spot: selectedPrice?.value,
    limit,
    side,
    windowSecs: Number(selectedWindow),
    payout,
    margin,
    isDemo,
    parameters,
    capacity: snapshot?.capacity ? {
      vaultValue: snapshot.capacity.vaultValue,
      locked: snapshot.capacity.locked,
      assetSideLocked: snapshot.capacity.lockedBySide[side === "long" ? 0 : 1],
    } : undefined,
  }));
  const expiry = $derived(now ? new Date((now + parameters.activationDelaySecs + Number(selectedWindow)) * 1_000).toLocaleString("en-US", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "UTC", hour12: false }) : "—");
  const premium = $derived(preview.quote ? `${money(preview.quote.premium)} aUSDC` : "—");
  const walletInvalid = $derived(
    Boolean(walletError) || (walletInput.trim() !== "" && !isAddress(walletInput.trim()))
  );
  const buyUnavailable = $derived.by(() => {
    if (pendingStorageError) return pendingStorageError;
    if (pendingPurchase) return "Purchase pending, checking…";
    if (checkingPending) return "Checking purchase status…";
    if (!wallet.state.ready) return "Preparing the active wallet.";
    if (!wallet.signer) return "The active wallet signer is unavailable.";
    if (buying) return "Checking the transaction.";
    if (!snapshot?.purchase) return "Validated on-chain program accounts are unavailable.";
    if (!preview.quote || preview.errors.length) return "Resolve the quote requirements before buying.";
    return "";
  });
  const canBuy = $derived(buyUnavailable === "");

  function changeAsset(value: string) {
    if (!(value in MARKETS)) return;
    asset = value as Market;
    coverReceipt = null;
    buyError = "";
    selectedPosition = null;
    entry = MARKETS[asset].entry;
    limitOverride = undefined;
    snapshot = null;
    pollingError = "";
    history = [];
  }

  function changeEntryMode(value: string) {
    if (value !== "manual" && value !== "import") return;
    entryMode = value;
    if (value === "manual") {
      selectedPosition = null;
      limitOverride = undefined;
    }
  }

  function isPosition(value: unknown): value is Position {
    if (typeof value !== "object" || value === null) return false;
    const item = value as Record<string, unknown>;
    return (
      (item.venue === "jupiter" || item.venue === "pacifica" || item.venue === "phoenix") &&
      typeof item.asset === "string" &&
      (item.side === "long" || item.side === "short") &&
      typeof item.size === "number" &&
      Number.isFinite(item.size) &&
      typeof item.entry === "number" &&
      Number.isFinite(item.entry) &&
      (item.margin === null || (typeof item.margin === "number" && Number.isFinite(item.margin))) &&
      typeof item.liqPrice === "number" &&
      Number.isFinite(item.liqPrice) &&
      (item.marginMode === "cross" || item.marginMode === "isolated") &&
      typeof item.liqPriceSource === "string" &&
      typeof item.covered === "boolean"
    );
  }

  function isVenueError(value: unknown): value is { venue: Venue; error: string } {
    if (typeof value !== "object" || value === null) return false;
    const item = value as Record<string, unknown>;
    return (
      (item.venue === "jupiter" || item.venue === "pacifica" || item.venue === "phoenix") &&
      typeof item.error === "string"
    );
  }

  function isPositionsResponse(
    value: unknown
  ): value is { positions: Position[]; errors: { venue: Venue; error: string }[] } {
    if (typeof value !== "object" || value === null) return false;
    const result = value as Record<string, unknown>;
    return (
      Array.isArray(result.positions) &&
      result.positions.every(isPosition) &&
      Array.isArray(result.errors) &&
      result.errors.every(isVenueError)
    );
  }

  function canSelectPosition(imported: Position) {
    return (
      imported.covered &&
      ["SOL", "BTC", "ETH"].includes(imported.asset) &&
      imported.liqPrice > 0 &&
      Number.isFinite(defaultLimit(imported.liqPrice, imported.side))
    );
  }

  async function importWallet(event: SubmitEvent) {
    event.preventDefault();
    importError = "";
    walletError = "";
    importedPositions = [];
    venueErrors = [];
    selectedPosition = null;
    limitOverride = undefined;
    completedLookupWallet = "";
    const wallet = walletInput.trim();
    if (!wallet) {
      walletError = "Enter a Solana wallet address.";
      return;
    }
    if (!isAddress(wallet)) {
      walletError = "Enter a valid Solana wallet address.";
      return;
    }

    importing = true;
    try {
      const response = await fetch(`/api/positions?wallet=${encodeURIComponent(wallet)}`);
      const body: unknown = await response.json();
      if (!response.ok) {
        const message =
          typeof body === "object" &&
          body !== null &&
          "error" in body &&
          typeof body.error === "string"
            ? body.error
            : "Position import failed.";
        throw new Error(message);
      }
      if (!isPositionsResponse(body)) throw new Error("Position service returned invalid data.");
      importedPositions = body.positions;
      venueErrors = body.errors;
      completedLookupWallet = wallet;
    } catch (error) {
      importError = error instanceof Error ? error.message : "Position import failed.";
    } finally {
      importing = false;
    }
  }

  function selectPosition(imported: Position) {
    if (!canSelectPosition(imported)) return;
    changeAsset(imported.asset);
    selectedPosition = imported;
    side = imported.side;
    entry = imported.entry;
    margin = imported.margin !== null && imported.margin > 0 ? imported.margin : undefined;
    if (imported.margin !== null && imported.margin > 0) {
      const importedLeverage = imported.size / imported.margin;
      leverage = Number.isFinite(importedLeverage) ? importedLeverage : undefined;
    } else {
      leverage = undefined;
    }
    limitOverride = defaultLimit(imported.liqPrice, imported.side);
    entryMode = "manual";
  }

  $effect(() => {
    return pollMarket({
      market: asset,
      visibility: document,
      onUpdate: (value) => {
        snapshot = value;
        pollingError = "";
        const price = freshPrice(value.prices, Math.floor(Date.now() / 1_000), value.parameters.maxStalenessSecs);
        if (price && history.at(-1)?.time !== price.publishTime) {
          history = [...history, { time: price.publishTime, price: Number(price.value) / 1e8 }].slice(-720);
        }
      },
      onError: (message) => (pollingError = message),
    });
  });

  $effect(() => {
    const owner = wallet.state.address;
    if (!owner || owner === pendingOwner) return;
    pendingOwner = owner;
    try {
      pendingPurchase = readPendingPurchase(localStorage, owner) ?? null;
      pendingStorageError = "";
      pendingError = "";
      if (pendingPurchase) void checkPendingPurchase();
    } catch (error) {
      pendingPurchase = null;
      pendingStorageError =
        error instanceof Error ? error.message : "A pending purchase could not be read.";
    }
  });

  onMount(() => {
    now = Math.floor(Date.now() / 1_000);
    const timer = setInterval(() => (now = Math.floor(Date.now() / 1_000)), 1_000);
    return () => clearInterval(timer);
  });

  function age(published: number) {
    const seconds = now - published;
    return seconds < 0 ? "future-dated · invalid" : `${seconds}s ago${seconds > parameters.maxStalenessSecs ? " · stale" : ""}`;
  }

  function randomNonce() {
    const words = crypto.getRandomValues(new Uint32Array(2));
    return (BigInt(words[0]!) << 32n) | BigInt(words[1]!);
  }

  async function readPendingCover(purchase: PendingCoverPurchase) {
    const [expectedCover] = await findCoverPda({
      owner: address(purchase.owner),
      nonce: BigInt(purchase.nonce),
    });
    if (expectedCover !== purchase.cover) {
      throw new Error("Pending cover address does not match the saved nonce.");
    }
    const account = (
      await rpc
        .getAccountInfo(address(purchase.cover), { encoding: "base64", commitment: "confirmed" })
        .send()
    ).value;
    if (!account) return undefined;
    if (account.owner !== localnetDeployment.program || account.executable) {
      throw new Error("Pending cover account has an unexpected owner.");
    }
    const coverState = getCoverDecoder().decode(
      Uint8Array.from(atob(account.data[0]), (character) => character.charCodeAt(0))
    );
    if (
      coverState.discriminator !== COVER_DISCRIMINATOR ||
      coverState.owner !== purchase.owner ||
      coverState.assetId !== MARKETS[purchase.asset].id ||
      coverState.vault !== purchase.vault ||
      coverState.side !== (purchase.side === "long" ? 0 : 1) ||
      coverState.limit !== BigInt(purchase.limit) ||
      coverState.payout !== BigInt(purchase.payout)
    ) {
      throw new Error("Pending cover account does not match the saved purchase.");
    }
    return coverState;
  }

  async function reconcilePurchase(purchase: PendingCoverPurchase) {
    return reconcilePendingPurchase(localStorage, purchase, {
      readCover: readPendingCover,
      readStatus: async (signature) => {
        const status = (await rpc.getSignatureStatuses([solanaSignature(signature)]).send()).value[0];
        return status
          ? {
              err: status.err,
              confirmationStatus: status.confirmationStatus,
            }
          : null;
      },
      getBlockHeight: () => rpc.getBlockHeight({ commitment: "confirmed" }).send(),
    });
  }

  function applyPurchaseResolution(
    purchase: PendingCoverPurchase,
    result: Awaited<ReturnType<typeof reconcilePurchase>>
  ) {
    const isCurrentPurchase =
      pendingPurchase?.owner === purchase.owner && pendingPurchase.nonce === purchase.nonce;
    if (result.kind === "pending") {
      if (isCurrentPurchase) pendingError = "Purchase pending, checking…";
      return false;
    }
    if (isCurrentPurchase) {
      pendingPurchase = null;
      pendingError = "";
    }
    if (result.kind === "confirmed") {
      coverReceipt = {
        address: purchase.cover,
        signature: purchase.signature,
        asset: purchase.asset,
        side: purchase.side,
        premium: result.cover.premium,
        payout: result.cover.payout,
        expiryTs: result.cover.expiryTs,
      };
      return true;
    }
    buyError =
      result.kind === "failed"
        ? (mapBuyCoverRejection(result.error, 1) ??
          "The transaction failed. Review the quote and try again.")
        : "The transaction expired without creating a cover. You can try again.";
    return true;
  }

  async function resolvePendingPurchase(purchase: PendingCoverPurchase) {
    if (checkingPending) return false;
    checkingPending = true;
    pendingError = "";
    try {
      return applyPurchaseResolution(purchase, await reconcilePurchase(purchase));
    } catch {
      if (
        pendingPurchase?.owner === purchase.owner &&
        pendingPurchase.nonce === purchase.nonce
      ) {
        pendingError = "Purchase status is unavailable; check again before retrying.";
      }
      return false;
    } finally {
      checkingPending = false;
    }
  }

  async function checkPendingPurchase() {
    const purchase = pendingPurchase;
    if (!purchase || purchase.owner !== wallet.state.address) return;
    await resolvePendingPurchase(purchase);
  }

  async function buyAirbag() {
    const signer = wallet.signer;
    const purchase = snapshot?.purchase;
    const price = selectedPrice;
    const quote = preview.quote;
    if (
      !signer ||
      !purchase ||
      !price ||
      !quote ||
      preview.errors.length ||
      buying ||
      pendingPurchase ||
      pendingStorageError
    ) {
      return;
    }
    const purchaseMarket = asset;
    const purchaseIsDemo = isDemo;
    const purchaseSide = side;
    const purchaseLimit = limit;
    const purchaseWindow = Number(selectedWindow);
    const purchasePayout = BigInt(Math.round(payout * 1e6));

    buying = true;
    buyError = "";
    coverReceipt = null;
    try {
      if (
        purchase.asset.assetId !== MARKETS[purchaseMarket].id ||
        purchase.vault.mint !== localnetDeployment.mint
      ) {
        throw new Error("The on-chain asset configuration does not match this market.");
      }

      let signed: Awaited<ReturnType<typeof signTransactionMessageWithSigners>> | undefined;
      let buyInstructionIndex = 0;
      const submitted = await submitPurchaseOnce(
        localStorage,
        signer.address,
        async () => {
          const nonce = randomNonce();
          const [cover] = await findCoverPda({ owner: signer.address, nonce });
          const mint = address(purchase.vault.mint);
          const [buyerTokenAccount] = await findAssociatedTokenPda({
            owner: signer.address,
            mint,
            tokenProgram: TOKEN_PROGRAM_ADDRESS,
          });
          const vault = localnetDeployment.vaults.find(
            (configured) => configured.vaultId === purchase.vault.vaultId
          );
          if (!vault || vault.vault !== purchase.vaultAddress) {
            throw new Error("The on-chain vault configuration is unavailable.");
          }

          const instructions = [
            getCreateAssociatedTokenIdempotentInstruction({
              payer: signer,
              ata: buyerTokenAccount,
              owner: signer.address,
              mint,
            }),
            getBuyCoverInstruction({
              buyer: signer,
              config: address(purchase.configAddress),
              asset: address(purchase.assetAddress),
              vault: address(purchase.vaultAddress),
              cover,
              buyerTokenAccount,
              vaultTokenAccount: address(purchase.vault.tokenAccount),
              pythAccount: purchaseIsDemo ? systemProgram : address(purchase.asset.pythAccount),
              chainlinkAccount: purchaseIsDemo
                ? systemProgram
                : address(purchase.asset.chainlinkAccount),
              priceTape: address(purchase.asset.tape),
              systemProgram,
              tokenProgram: TOKEN_PROGRAM_ADDRESS,
              eventAuthority: address(localnetDeployment.eventAuthority),
              airbagProgram: address(AIRBAG_PROGRAM_ADDRESS),
              nonce,
              side: purchaseSide === "long" ? 0 : 1,
              limit: priceUnits(purchaseLimit ?? 0),
              windowSecs: BigInt(purchaseWindow),
              payout: purchasePayout,
              maxPremium: (quote.premium * 101n + 99n) / 100n,
            }),
          ];
          buyInstructionIndex = instructions.length - 1;
          const { value: lifetime } = await rpc
            .getLatestBlockhash({ commitment: "confirmed" })
            .send();
          const message = pipe(
            createTransactionMessage({ version: 0 }),
            (transaction) => setTransactionMessageFeePayerSigner(signer, transaction),
            (transaction) => setTransactionMessageLifetimeUsingBlockhash(lifetime, transaction),
            (transaction) => appendTransactionMessageInstructions(instructions, transaction)
          );

          const simulation = await rpc
            .simulateTransaction(getBase64EncodedWireTransaction(compileTransaction(message)), {
              encoding: "base64",
              commitment: "confirmed",
              sigVerify: false,
              replaceRecentBlockhash: true,
            })
            .send();
          if (simulation.value.err) {
            throw new Error(
              mapBuyCoverRejection(simulation.value.err, buyInstructionIndex) ??
                "The program rejected this cover. Check the price, limit, payout, and window."
            );
          }

          signed = await signTransactionMessageWithSigners(message);
          return {
            version: 1,
            owner: signer.address,
            cover,
            vault: purchase.vaultAddress,
            nonce: nonce.toString(),
            signature: getSignatureFromTransaction(signed),
            asset: purchaseMarket,
            side: purchaseSide,
            limit: priceUnits(purchaseLimit ?? 0).toString(),
            windowSecs: String(purchaseWindow),
            payout: purchasePayout.toString(),
            premium: quote.premium.toString(),
            lastValidBlockHeight: lifetime.lastValidBlockHeight.toString(),
          };
        },
        async (pending) => {
          if (!signed) throw new Error("Signed transaction is unavailable.");
          await rpc
            .sendTransaction(getBase64EncodedWireTransaction(signed), {
              encoding: "base64",
              preflightCommitment: "confirmed",
            })
            .send();
          for (let attempt = 0; attempt < 120; attempt++) {
            const status = (
              await rpc.getSignatureStatuses([solanaSignature(pending.signature)]).send()
            ).value[0];
            if (
              status?.err &&
              (status.confirmationStatus === "confirmed" ||
                status.confirmationStatus === "finalized")
            ) {
              if (await resolvePendingPurchase(pending)) return;
            }
            if (
              status?.confirmationStatus === "confirmed" ||
              status?.confirmationStatus === "finalized"
            ) {
              if (await resolvePendingPurchase(pending)) return;
            }
            await new Promise((resolve) => window.setTimeout(resolve, 500));
          }
          throw new Error(`Purchase pending, checking… Signature ${pending.signature}`);
        },
        (pending) => {
          if (wallet.state.address === pending.owner) {
            pendingPurchase = pending;
            pendingError = "Purchase pending, checking…";
          }
          buying = false;
        }
      );
      if (!submitted) {
        if (wallet.state.address === signer.address) {
          pendingPurchase = readPendingPurchase(localStorage, signer.address) ?? null;
        }
      }
    } catch (error) {
      if (pendingPurchase) {
        pendingError = error instanceof Error ? error.message : "Purchase status is unavailable.";
        buyError = "";
      } else {
        buyError = error instanceof Error ? error.message : "Cover purchase failed.";
      }
    } finally {
      buying = false;
    }
  }
</script>

<svelte:head>
  <title>Protect a position — Airbag</title>
  <meta name="description" content="Enter a perp position, set a protection limit and preview the exact Airbag premium on Solana devnet." />
</svelte:head>

<section class="flex flex-col gap-8 pt-8 pb-10 lg:pt-10">
  <header class="flex flex-col justify-between gap-5 lg:flex-row lg:items-end">
    <div>
      <Tag>Protect a position</Tag>
      <h1 class="mt-4 text-4xl leading-[1.1] tracking-tight lg:text-5xl">Pick a limit.<br />See the price.</h1>
    </div>
    <p class="max-w-[420px] text-base leading-relaxed text-muted">Enter a position. Drag the limit on the chart and watch the premium change before you pay.</p>
  </header>

  <div class="grid min-w-0 items-start gap-6 lg:grid-cols-[minmax(0,1.9fr)_minmax(0,1fr)]">
    <div class="flex min-w-0 flex-col gap-5">
      <Card>
        <Segmented
          label="Position input"
          value={entryMode}
          options={[
            { value: "manual", label: "Manual" },
            { value: "import", label: "Import wallet" },
          ]}
          onselect={changeEntryMode}
        />
        {#if entryMode === "import"}
          <div class="mt-5 flex flex-col gap-5">
            <form class="flex flex-col gap-3 sm:flex-row sm:items-end" onsubmit={importWallet}>
              <Field.FieldGroup class="sm:flex-row sm:items-end">
                <Field.Field data-invalid={walletInvalid} class="min-w-0 flex-1">
                  <label for="import-wallet" class="text-eyebrow">Solana wallet address</label>
                  <Input
                    id="import-wallet"
                    type="text"
                    bind:value={walletInput}
                    autocomplete="off"
                    autocapitalize="off"
                    spellcheck="false"
                    placeholder="Paste a wallet address"
                    aria-invalid={walletInvalid}
                    aria-describedby={walletInvalid ? "import-wallet-error" : undefined}
                    oninput={() => (walletError = "")}
                  />
                  {#if walletInvalid}
                    <p id="import-wallet-error" class="text-sm text-danger" role="alert">
                      {walletError || "Enter a valid Solana wallet address."}
                    </p>
                  {/if}
                </Field.Field>
                <Button type="submit" variant="outline" disabled={importing}>
                  {importing ? "Loading venues…" : "Load positions"}
                </Button>
              </Field.FieldGroup>
            </form>
            <div class="flex flex-col gap-1 text-xs leading-relaxed text-muted">
              <p>Pacifica: {PACIFICA_WALLET_HINT}</p>
              <p>Phoenix: {PHOENIX_WALLET_HINT}</p>
            </div>
            {#if importError}
              <p class="text-sm text-danger" role="alert">{importError}</p>
            {/if}
            {#each venueErrors as venueError (venueError.venue)}
              <p class="text-sm text-danger" role="status">
                {venueError.venue}: {venueError.error}
              </p>
            {/each}
            {#if importedPositions.length}
              <div class="flex flex-col gap-3" aria-label="Imported positions">
                {#each importedPositions as imported (imported)}
                  <Card class="p-4">
                    <div class="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <h3 class="font-mono text-sm uppercase">
                          {imported.venue} · {imported.asset} · {imported.side}
                        </h3>
                        <p class="mt-1 text-xs text-muted">
                          {imported.marginMode} margin · {imported.liqPriceSource}
                        </p>
                      </div>
                      {#if canSelectPosition(imported)}
                        <Button
                          variant="outline"
                          onclick={() => selectPosition(imported)}
                        >
                          {selectedPosition === imported ? "Selected" : "Use position"}
                        </Button>
                      {:else}
                        <Tag variant="light">
                          {imported.covered ? "Liquidation unavailable" : "Coverage coming soon"}
                        </Tag>
                      {/if}
                    </div>
                    <div class="mt-4 grid grid-cols-2 gap-x-4">
                      <KeyValue label="Leverage">
                        {#if imported.margin !== null && imported.margin > 0 && Number.isFinite(imported.size / imported.margin)}
                          {(imported.size / imported.margin).toFixed(2)}×
                        {:else}
                          —
                        {/if}
                      </KeyValue>
                      <KeyValue label="Entry">{usd(imported.entry)}</KeyValue>
                      <KeyValue label="Size">{usd(imported.size)}</KeyValue>
                      <KeyValue label="Margin">
                        {imported.margin === null ? "Enter margin after selecting" : usd(imported.margin)}
                      </KeyValue>
                      <KeyValue label="Liquidation price">{usd(imported.liqPrice)}</KeyValue>
                      <KeyValue label="Liquidates on">{imported.liqPriceSource}</KeyValue>
                    </div>
                  </Card>
                {/each}
              </div>
            {:else if completedLookupWallet && completedLookupWallet === walletInput.trim() && !importError && !venueErrors.length && !importing}
              <p class="text-sm text-muted" role="status">No open positions found for this wallet.</p>
            {/if}
          </div>
        {:else}
        <div class="flex flex-wrap items-center justify-between gap-3">
          <h2 class="font-mono text-xs uppercase">
            {selectedPosition ? "Imported position" : "Enter manually"}
          </h2>
          <span class="text-xs text-muted">
            {selectedPosition ? `${selectedPosition.venue} position selected` : "No perp position needed"}
          </span>
        </div>
        <fieldset class="mt-5 grid min-w-0 grid-cols-2 gap-4 sm:grid-cols-3">
          <legend class="sr-only">Manual isolated position</legend>
          <div class="flex min-w-0 flex-col gap-2">
            <label for="asset" class="text-eyebrow">Asset</label>
            <Select.Root type="single" value={asset} onValueChange={changeAsset}>
              <Select.Trigger id="asset" class="w-full"><Select.Value /></Select.Trigger>
              <Select.Content><Select.Group>
                {#each Object.keys(MARKETS) as market (market)}<Select.Item value={market}>{market}</Select.Item>{/each}
              </Select.Group></Select.Content>
            </Select.Root>
          </div>
          <div class="flex min-w-0 flex-col gap-2">
            <label for="entry" class="text-eyebrow">Entry price · USD</label>
            <Input id="entry" type="number" min="0.00000001" step="0.01" bind:value={entry} oninput={() => { selectedPosition = null; limitOverride = undefined; }} aria-invalid={!entry || entry <= 0} />
          </div>
          <div class="flex min-w-0 flex-col gap-2">
            <label for="leverage" class="text-eyebrow">Leverage · ×</label>
            <Input id="leverage" type="number" min="1.01" step="1" bind:value={leverage} oninput={() => { selectedPosition = null; limitOverride = undefined; }} aria-invalid={!leverage || leverage <= 1} />
          </div>
          <div class="flex min-w-0 flex-col gap-2">
            <label for="margin" class="text-eyebrow">
              Margin · {selectedPosition ? "USD" : "aUSDC"}
            </label>
            <Input id="margin" type="number" min="0.01" step="0.01" bind:value={margin} aria-invalid={!margin || margin <= 0} />
            {#if selectedPosition && (selectedPosition.margin === null || selectedPosition.margin <= 0)}
              <p class="text-xs text-muted" role="status">
                {#if margin && margin > 0}
                  Using the margin you entered for this position.
                {:else if selectedPosition.venue === "phoenix" && selectedPosition.marginMode === "cross"}
                  Phoenix cross-margin is shared across positions. Enter the margin to quote this
                  cover.
                {:else}
                  Margin was unavailable from this venue. Enter the margin to quote this cover.
                {/if}
              </p>
            {/if}
          </div>
          <div class="col-span-2 sm:col-span-2">
            <Segmented label="Side" value={side} options={[{ value: "long", label: "Long" }, { value: "short", label: "Short" }]} onselect={(value) => { side = value as PositionSide; selectedPosition = null; limitOverride = undefined; }} />
          </div>
        </fieldset>
        {#if !position && !selectedPosition}<p class="mt-3 text-sm text-danger" role="alert">Enter a positive entry price and leverage greater than 1×.</p>{/if}
        <Separator class="my-5" />
        <div class="flex flex-wrap items-center justify-between gap-4">
          <div class="flex items-center gap-3"><PixelIcon hue="#ffbe4d" /><div><h3 class="text-lg">{asset} · {side.toUpperCase()} {leverage ?? "—"}×</h3><p class="text-eyebrow">{selectedPosition ? `${selectedPosition.venue} · ${selectedPosition.marginMode}` : "Manual · isolated"}</p></div></div>
          <div class="text-right"><p class="text-eyebrow">{selectedPosition ? "Venue liquidation" : "Approx. liquidation"}</p><p class="font-mono text-lg">{usd(liquidation)}</p></div>
        </div>
        <p class="mt-4 text-xs leading-relaxed text-muted">
          {#if selectedPosition}
            Liquidation from {selectedPosition.liqPriceSource}. Default limit is 0.5% inside this
            price toward the current market.
          {:else}
            Approximation: entry × (1 {side === "long" ? "−" : "+"} 1 / leverage). Excludes
            maintenance margin and fees. Size: {usd((margin ?? 0) * (leverage ?? 0))}. Default
            limit is 0.5% toward the current price from liquidation.
          {/if}
        </p>
        {/if}
      </Card>

      <section class="min-w-0 border border-border" aria-label="Live price chart">
        <div class="flex flex-wrap items-baseline justify-between gap-2 border-b border-border px-4 py-3">
          <p class="font-mono text-sm">{asset} <span class="ml-2 text-lg">{usd(current)}</span></p>
          <Chip variant={selectedPrice ? "success" : "default"}>{selectedPrice ? `${selectedPrice.source} · ${age(selectedPrice.publishTime)}` : "No fresh price"}</Chip>
        </div>
        <PriceChart {history} {current} {liquidation} {limit} onlimit={(value) => (limitOverride = value)} />
        <div class="flex flex-wrap gap-x-5 gap-y-1 border-t border-border px-4 py-3 font-mono text-[10px] text-muted">
          {#each (isDemo ? ["Demo tape"] : ["Pyth", "Chainlink"]) as source (source)}
            {@const price = snapshot?.prices.find((p) => p.source === source)}
            <span>{source.toUpperCase()} {price ? age(price.publishTime) : "unavailable"}</span>
          {/each}
          <span>5S POLLING · SESSION HISTORY</span>
        </div>
      </section>

      <div class="flex flex-col gap-5">
        <div class="flex flex-wrap items-end justify-between gap-4">
          <div class="flex min-w-0 flex-col gap-2">
            <label for="limit" class="text-eyebrow">Limit · USD</label>
            <Input id="limit" type="number" min="0.00000001" step="0.01" value={limit} oninput={(event) => (limitOverride = event.currentTarget.value === "" ? 0 : Number(event.currentTarget.value))} aria-invalid={preview.errors.some((e) => e.code.includes("Limit"))} aria-describedby="limit-help" />
          </div>
          <p id="limit-help" class="text-xs text-muted">↕ Drag the gold line or type a limit.<br />Arrow keys adjust by $0.01; Shift by $1.</p>
        </div>
        <div class="window-options min-w-0">
          <Segmented label="Window" value={selectedWindow} options={isDemo ? [{ value: "300", label: "5M · DEMO" }] : WINDOWS} onselect={(value) => (windowSecs = value)} />
        </div>
        <div class="border-t border-border pt-5">
          <div class="mb-5 flex items-center justify-between gap-3"><label for="payout" class="text-eyebrow">Payout if touched</label><output for="payout" class="font-mono text-sm">{money(BigInt(Math.round(payout * 1e6)))} aUSDC</output></div>
          <Slider id="payout" type="single" min={0} max={100} step={1} bind:value={payoutPercent} aria-label="Payout percentage" aria-valuetext={`${payoutPercent}% of available margin, ${payout} aUSDC`} />
          <div class="mt-3 flex justify-between gap-2 font-mono text-[10px] text-muted"><span>0</span><span>{margin ? Math.round(payout / margin * 100) : 0}% OF MARGIN</span><span>MAX {money(BigInt(Math.round(payoutMax * 1e6)))}</span></div>
        </div>
      </div>
    </div>

    <aside class="flex min-w-0 flex-col gap-4" aria-label="Protection quote">
      <section class="border border-foreground" aria-labelledby="quote-heading">
        <div class="flex items-center justify-between gap-3 border-b border-border p-[18px]"><h2 id="quote-heading" class="font-mono text-xs">{asset} · {side.toUpperCase()} {leverage ?? "—"}× · {selectedPosition ? selectedPosition.venue.toUpperCase() : "MANUAL"}</h2><Tag variant="light">Quote</Tag></div>
        <div class="flex items-center justify-between gap-3 p-[18px]"><span class="text-eyebrow">Distance to limit</span><span class="font-mono text-2xl">{preview.distance === undefined ? "—" : `${side === "long" ? "−" : "+"}${(preview.distance / 100).toFixed(2)}%`}</span></div>
        <div class="px-[18px]">
          <KeyValue label="Limit">{usd(limit)}</KeyValue>
          <KeyValue label="Starts">in {parameters.activationDelaySecs / 60} min</KeyValue>
          <KeyValue label="Expires">{expiry} UTC</KeyValue>
          <KeyValue label="Premium margin">{parameters.marginBps / 100}% to LPs</KeyValue>
          <KeyValue label="Protocol fee">0%</KeyValue>
          <Separator class="my-2" />
          <div class="flex items-baseline justify-between gap-2 py-3"><span>Premium</span><output data-testid="premium" class="font-mono text-xl" aria-live="polite">{premium}</output></div>
        </div>
        <div class="flex flex-col gap-3 p-[18px]">
          <Button
            data-testid="buy-cover"
            variant="gold"
            disabled={!canBuy}
            class="w-full md:w-full"
            onclick={buyAirbag}
          >
            {pendingPurchase
              ? "Purchase pending, checking…"
              : buying
                ? "Checking and buying…"
                : `Buy Airbag · ${premium}`}
          </Button>
          {#if buyUnavailable && !buying}
            <p class="text-xs text-muted" role="status">{buyUnavailable}</p>
          {/if}
          {#if buyError}
            <p class="text-sm text-danger" role="alert">{buyError}</p>
          {/if}
          {#if pendingPurchase}
            <div class="flex flex-col gap-2 border border-border p-3" role="status">
              <p class="font-mono text-xs">Purchase pending, checking…</p>
              <KeyValue label="Signature">
                <span class="break-all font-mono text-xs">{pendingPurchase.signature}</span>
              </KeyValue>
              <KeyValue label="Cover account">
                <span class="break-all font-mono text-xs">{pendingPurchase.cover}</span>
              </KeyValue>
              <KeyValue label="Terms">
                {pendingPurchase.asset} {pendingPurchase.side} · limit
                {usd(Number(BigInt(pendingPurchase.limit)) / 1e8)} · payout
                {money(BigInt(pendingPurchase.payout))} aUSDC · premium
                {money(BigInt(pendingPurchase.premium))} aUSDC · {pendingPurchase.windowSecs}s
              </KeyValue>
              {#if pendingError}
                <p class="text-sm text-muted">{pendingError}</p>
              {/if}
              <Button
                variant="outline"
                disabled={checkingPending || buying}
                onclick={checkPendingPurchase}
              >
                {checkingPending ? "Checking…" : "Check again"}
              </Button>
            </div>
          {/if}
          {#if coverReceipt}
            <div class="flex flex-col gap-2 border border-border p-3" role="status">
              <p class="font-mono text-xs uppercase">
                Cover confirmed · {coverReceipt.asset} {coverReceipt.side}
              </p>
              <KeyValue label="Cover account">
                <span class="break-all font-mono text-xs">{coverReceipt.address}</span>
              </KeyValue>
              <KeyValue label="Premium paid">{money(coverReceipt.premium)} aUSDC</KeyValue>
              <KeyValue label="Payout">{money(coverReceipt.payout)} aUSDC</KeyValue>
              <KeyValue label="Expires">
                {new Date(Number(coverReceipt.expiryTs) * 1_000).toLocaleString("en-US", {
                  month: "short",
                  day: "numeric",
                  hour: "2-digit",
                  minute: "2-digit",
                  timeZone: "UTC",
                  hour12: false,
                })} UTC
              </KeyValue>
              <a class="text-sm underline" href="/app/airbags">View My Airbags</a>
              <a
                class="text-sm underline"
                href={`https://solscan.io/account/${coverReceipt.address}?cluster=devnet`}
                target="_blank"
                rel="noreferrer"
              >View on Solscan</a>
              <a
                class="break-all text-xs text-muted underline"
                href={`https://solscan.io/tx/${coverReceipt.signature}?cluster=devnet`}
                target="_blank"
                rel="noreferrer"
              >Transaction {coverReceipt.signature}</a>
            </div>
          {/if}
          <p class="text-xs leading-relaxed text-muted">Pays {money(BigInt(Math.round(payout * 1e6)))} aUSDC if {asset} touches {usd(limit)} during the {isDemo ? "5M" : WINDOWS.find((w) => w.value === selectedWindow)?.label} active window.</p>
          <p class="text-xs text-muted">
            {wallet.state.address
              ? `Paying from ${wallet.state.address.slice(0, 4)}…${wallet.state.address.slice(-4)}.`
              : "Preparing the active wallet."}
            The transaction is simulated before it is sent.
          </p>
        </div>
      </section>

      {#if preview.errors.length}
        <Alert.Root><Alert.Title>Check your cover</Alert.Title><Alert.Description><ul class="flex list-disc flex-col gap-2 pl-4">{#each preview.errors as error (error.code)}<li data-error={error.code}>{error.message}</li>{/each}</ul></Alert.Description></Alert.Root>
      {/if}
      {#if pollingError}<p role="status" class="text-xs text-muted">{pollingError}</p>{/if}

      <section class="border border-border" aria-label="Outcome table">
        <h2 class="border-b border-border p-4 font-mono text-xs">WHAT IT MEANS FOR YOU</h2>
        <Table><TableHeader><TableRow><TableHead>OUTCOME</TableHead><TableHead class="text-right">NET aUSDC</TableHead></TableRow></TableHeader><TableBody>
          <TableRow><TableCell>No touch · {asset} stays {side === "long" ? "above" : "below"} {usd(limit)}</TableCell><TableCell class="text-right font-mono">{preview.quote ? `−${money(preview.quote.premium)}` : "—"}</TableCell></TableRow>
          <TableRow><TableCell>Touch · payout − premium</TableCell><TableCell class="text-right font-mono">{preview.quote ? money(BigInt(Math.round(payout * 1e6)) - preview.quote.premium) : "—"}</TableCell></TableRow>
        </TableBody></Table>
      </section>

      <div class="border-t border-border pt-4">
        <h2 class="text-eyebrow">Liquidates on</h2>
        <p class="mt-2 text-sm leading-relaxed text-muted">
          {#if selectedPosition}
            {selectedPosition.liqPriceSource}. Airbag triggers on Pyth or Chainlink, so basis risk
            remains between the venue and Airbag prices.
          {:else}
            Your exchange’s own oracle and margin rules. Airbag triggers on {isDemo
              ? "the controlled DEMO-SOL tape"
              : "Pyth or Chainlink"}, so the exchange can liquidate you without a payout. The limit
            starts 0.5% inside your approximate liquidation price to lower that risk.
          {/if}
        </p>
      </div>
      <p class="font-mono text-[10px] leading-relaxed text-muted">VOLATILITY {parameters.volBps / 100}% · {snapshot?.volatilityOnChain ? "ON-CHAIN ASSET" : "DEFAULT (40% INITIAL VOLATILITY)"}<br />MARGIN {parameters.marginBps / 100}% · {snapshot?.configOnChain ? "ON-CHAIN CONFIG" : "DOCUMENTED DEFAULT"}<br />{snapshot?.capacity ? "VAULT CAPACITY CHECKED" : "VAULT CAPACITY UNAVAILABLE · RECHECK BEFORE BUYING"}<br />Minimum premium 0.10 aUSDC · Devnet test funds only</p>
    </aside>
  </div>
</section>

<style>
  .window-options :global([role="group"]) { flex-wrap: wrap; }
  .window-options :global(button) { padding-inline: 14px; }
  @media (max-width: 420px) { .window-options :global(button) { padding-inline: 12px; } }
</style>
