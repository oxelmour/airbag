<script lang="ts">
  import { getWalletContext } from "$lib/solana/wallet-context";
  import { cn } from "$lib/utils";

  const wallet = getWalletContext();
  const view = $derived(wallet.state);
  const shortAddress = $derived(
    view.address ? `${view.address.slice(0, 4)}…${view.address.slice(-4)}` : "Preparing wallet"
  );
</script>

<div class="mx-auto flex w-full max-w-[1440px] justify-end px-4 py-2 md:px-6">
  <a
    href="/app/wallet"
    class="inline-flex items-center gap-2 text-xs text-muted hover:text-foreground"
    aria-label={`Wallet ${shortAddress}, ${view.usdcBalance} aUSDC`}
  >
    <span
      class={cn("size-2", view.ready ? "bg-success" : "bg-faint")}
      aria-hidden="true"
    ></span>
    <span class="sr-only">{view.ready ? "Wallet ready" : "Wallet loading"}</span>
    <span class="font-mono">{shortAddress}</span>
    <span aria-hidden="true">·</span>
    <span class="font-mono">{view.usdcBalance} aUSDC</span>
  </a>
</div>
