<script lang="ts">
  import { Button } from "$lib/components/ui/button";
  import { Card } from "$lib/components/ui/card";
  import * as Alert from "$lib/components/ui/alert";
  import { KeyValue } from "$lib/components/ui/key-value";
  import { Tag } from "$lib/components/ui/tag";
  import { getWalletContext } from "$lib/solana/wallet-context";

  const wallet = getWalletContext();
  const view = $derived(wallet.state);
  const phantom = $derived(
    wallet.wallets.find((available) => available.name.toLowerCase() === "phantom")
  );
  const otherWallets = $derived(wallet.wallets.filter((available) => available !== phantom));
  const burnerFunded = $derived(
    Boolean(view.address && view.faucetClaimedAddress === view.address)
  );
  const solFunded = $derived(view.solBalance !== "—" && view.solBalance !== "0.00000");
  const usdcFunded = $derived(view.usdcBalance !== "—" && view.usdcBalance !== "0.00");

  let exportedKey = $state("");
  let actionMessage = $state("");

  async function copyAddress() {
    if (!view.address) return;
    try {
      await navigator.clipboard.writeText(view.address);
      actionMessage = "Wallet address copied.";
    } catch {
      actionMessage = "Could not copy the wallet address.";
    }
  }

  function exportKey() {
    actionMessage = "";
    if (!window.confirm("Anyone with this key can spend its funds. Continue?")) return;
    try {
      exportedKey = wallet.exportBurnerKey();
    } catch {
      actionMessage = "The burner key is not available to export.";
    }
  }

  async function copyExportedKey() {
    try {
      await navigator.clipboard.writeText(exportedKey);
      actionMessage = "Burner key copied. Keep it private.";
    } catch {
      actionMessage = "Could not copy the burner key.";
    }
  }
</script>

<section class="py-8">
  <Tag>Wallet</Tag>
  <h1 class="headline-rule mt-4 text-3xl font-bold md:text-4xl">Burner wallet</h1>
  <p class="mt-4 max-w-xl text-muted">
    Your burner is created in this browser and funded automatically. Phantom and other wallets
    connect through Wallet Standard.
  </p>
</section>

<div class="grid gap-4 md:grid-cols-2">
  <Card title="Wallet" description={view.source === "burner" ? "Browser-only burner" : `Connected with ${view.walletName ?? "Wallet Standard"}`}>
    <KeyValue label="Address">
      <span>{view.address ? `${view.address.slice(0, 4)}…${view.address.slice(-4)}` : "Preparing…"}</span>
    </KeyValue>
    {#if view.address}
      <div class="flex justify-end">
        <Button variant="secondary" onclick={copyAddress}>Copy address</Button>
      </div>
    {/if}
    <KeyValue label="SOL">
      <span class="flex items-center gap-2">
        {view.solBalance}
        {#if solFunded}<Tag>FUNDED</Tag>{/if}
      </span>
    </KeyValue>
    <KeyValue label="aUSDC">
      <span class="flex items-center gap-2">
        {view.usdcBalance}
        {#if usdcFunded}<Tag>FUNDED</Tag>{/if}
      </span>
    </KeyValue>
    {#if view.balanceError}
      <p class="mt-2 text-sm text-danger" role="status">{view.balanceError}</p>
    {/if}
    <div class="mt-4 flex flex-col gap-3 md:flex-row">
      <Button
        variant="primary"
        disabled={!view.ready || view.faucetStatus === "claiming" || burnerFunded}
        onclick={wallet.claimFaucet}
      >
        {view.faucetStatus === "claiming"
          ? "Claiming…"
          : burnerFunded
            ? "Faucet claimed"
            : "Get 1,000 aUSDC"}
      </Button>
      <Button variant="secondary" onclick={exportKey}>Export key</Button>
    </div>
    {#if view.faucetError}
      <p class="mt-3 text-sm text-danger" role="status">{view.faucetError}</p>
    {/if}
  </Card>

  <Card title="Use a wallet" description="Connect through Wallet Standard.">
    {#if phantom}
      <Button
        variant={view.source === "wallet-standard" && view.walletName === phantom.name
          ? "gold"
          : "secondary"}
        disabled={view.connectionStatus === "connecting"}
        onclick={() => wallet.connect(phantom)}
      >
        {view.source === "wallet-standard" && view.walletName === phantom.name
          ? "Phantom connected"
          : "Use Phantom"}
      </Button>
    {:else}
      <p class="text-sm text-muted">Phantom is not available in this browser.</p>
    {/if}
    {#each otherWallets as available (available.name)}
      <Button
        class="mt-3"
        variant={view.source === "wallet-standard" && view.walletName === available.name
          ? "gold"
          : "secondary"}
        disabled={view.connectionStatus === "connecting"}
        onclick={() => wallet.connect(available)}
      >
        Use {available.name}
      </Button>
    {/each}
    {#if view.source === "wallet-standard"}
      <Button class="mt-3" variant="secondary" onclick={wallet.useBurner}>Use burner</Button>
    {/if}
    {#if view.connectError}
      <p class="mt-3 text-sm text-danger" role="status">{view.connectError}</p>
    {/if}
  </Card>
</div>

<Alert.Root class="mt-4">
  <Alert.Title>Keep your burner key safe</Alert.Title>
  <Alert.Description>
    The key is stored unencrypted in this browser's localStorage. Anyone with it can spend these
    funds. Never reuse this key on mainnet or share it.
  </Alert.Description>
</Alert.Root>

{#if exportedKey}
  <Card title="Exported burner key" description="This private key is visible only in this browser.">
    <code class="block break-all select-all font-mono text-sm">{exportedKey}</code>
    <div class="mt-3 flex flex-wrap gap-3">
      <Button variant="secondary" onclick={copyExportedKey}>Copy key</Button>
      <Button variant="secondary" onclick={() => (exportedKey = "")}>Hide key</Button>
    </div>
  </Card>
{/if}

{#if actionMessage}
  <p class="mt-3 text-sm text-muted" role="status">{actionMessage}</p>
{/if}

<p class="mt-4 text-xs text-muted">
  Test funds only. Balances refresh every 15 seconds while this tab is visible.
</p>
