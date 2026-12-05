<script lang="ts">
  import { env } from "$env/dynamic/public";
  import { onMount } from "svelte";
  import { address, createClient, createSolanaRpc, type TransactionSigner } from "@solana/kit";
  import { walletSigner } from "@solana/kit-plugin-wallet";
  import { localnetDeployment } from "@airbag/sdk";
  import type { Snippet } from "svelte";
  import { formatBaseUnits, parseUsdcBalance } from "$lib/solana/balances";
  import { loadOrCreateBurner, toBase58SecretKey } from "$lib/solana/burner";
  import {
    createTurnstileWidget,
    loadTurnstile,
    resolveTurnstileSiteKey,
  } from "$lib/solana/turnstile";
  import { setWalletContext, type WalletView } from "$lib/solana/wallet-context";

  type Props = { children: Snippet };
  type WalletClient = ReturnType<typeof createWalletClient>;

  const CLAIMED_STORAGE_KEY = "airbag:faucet-claimed-wallet";
  const TURNSTILE_CONTAINER = "#airbag-turnstile";
  const rpc = createSolanaRpc("/api/rpc");
  let walletView = $state<WalletView>({
    address: null,
    source: "burner",
    walletName: null,
    ready: false,
    connectionStatus: "pending",
    solBalance: "—",
    usdcBalance: "—",
    balanceError: "",
    faucetStatus: "idle",
    faucetClaimedAddress: null,
    faucetError: "",
    connectError: "",
  });
  let selectedSigner = $state.raw<TransactionSigner | null>(null);
  let wallets = $state.raw<ReturnType<WalletClient["wallet"]["getState"]>["wallets"]>([]);
  let client: WalletClient | undefined;
  let burnerSecretKey: Uint8Array | undefined;
  let burnerAddress: string | undefined;
  let preferWallet = false;
  let balanceRequest = 0;
  let balanceInterval: number | undefined;
  let unsubscribe: (() => void) | undefined;
  let turnstileWidget: ReturnType<typeof createTurnstileWidget> | undefined;

  let { children }: Props = $props();

  function createWalletClient() {
    return createClient().use(
      walletSigner({ chain: "solana:devnet", storageKey: "airbag-wallet-standard" })
    );
  }

  function syncWallet() {
    if (!client) return;
    const walletState = client.wallet.getState();
    wallets = walletState.wallets;
    walletView.connectionStatus = walletState.status;
    const connected = walletState.connected;

    if (preferWallet && connected?.signer) {
      walletView.address = connected.account.address;
      walletView.source = "wallet-standard";
      walletView.walletName = connected.wallet.name;
      selectedSigner = connected.signer;
    } else if (burnerAddress && burnerSigner) {
      walletView.address = burnerAddress;
      walletView.source = "burner";
      walletView.walletName = null;
      selectedSigner = burnerSigner;
    }
    pollBalances();
  }

  async function refreshBalances() {
    const walletAddress = walletView.address;
    if (!walletAddress) return;
    const request = ++balanceRequest;
    walletView.balanceError = "";
    try {
      const owner = address(walletAddress);
      const [sol, tokenAccounts] = await Promise.all([
        rpc.getBalance(owner, { commitment: "confirmed" }).send(),
        rpc
          .getTokenAccountsByOwner(
            owner,
            { mint: address(localnetDeployment.mint) },
            { encoding: "jsonParsed", commitment: "confirmed" }
          )
          .send(),
      ]);
      const usdc = parseUsdcBalance(tokenAccounts, localnetDeployment.mint);
      if (request !== balanceRequest || walletAddress !== walletView.address) return;
      walletView.solBalance = formatBaseUnits(sol.value, 9, 5);
      walletView.usdcBalance = formatBaseUnits(usdc, 6, 2);
    } catch {
      if (request === balanceRequest && walletAddress === walletView.address) {
        walletView.balanceError = "Balances are unavailable from the local Solana RPC.";
      }
    }
  }

  function pollBalances() {
    balanceRequest++;
    if (balanceInterval !== undefined) window.clearInterval(balanceInterval);
    balanceInterval = undefined;
    if (!walletView.ready || document.hidden || !walletView.address) return;
    void refreshBalances();
    balanceInterval = window.setInterval(() => void refreshBalances(), 15_000);
  }

  async function sendFaucetClaim(walletAddress: string) {
    walletView.faucetStatus = "claiming";
    walletView.faucetError = "";
    try {
      const turnstileToken = await getTurnstileToken();
      const response = await fetch("/api/faucet", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          wallet: walletAddress,
          turnstileToken,
        }),
      });
      let result: unknown;
      try {
        result = await response.json();
      } catch {
        result = null;
      }
      if (!response.ok) {
        const message =
          typeof result === "object" &&
          result !== null &&
          "error" in result &&
          typeof result.error === "string"
            ? result.error
            : "Faucet claim failed.";
        throw new Error(message);
      }
      walletView.faucetStatus = "claimed";
      walletView.faucetClaimedAddress = walletAddress;
      if (walletAddress === burnerAddress) {
        try {
          localStorage.setItem(CLAIMED_STORAGE_KEY, walletAddress);
        } catch {
          walletView.faucetError = "Claim succeeded, but this browser could not save the claim status.";
        }
      }
      await refreshBalances();
    } catch (error) {
      walletView.faucetStatus = "error";
      walletView.faucetError = error instanceof Error ? error.message : "Faucet claim failed.";
    }
  }

  async function connect(wallet: ReturnType<WalletClient["wallet"]["getState"]>["wallets"][number]) {
    if (!client) return;
    walletView.connectError = "";
    const previousPreference = preferWallet;
    try {
      await client.wallet.connect(wallet);
      const connected = client.wallet.getState().connected;
      if (!connected?.signer) throw new Error("This wallet does not support signing.");
      preferWallet = true;
      syncWallet();
    } catch (error) {
      walletView.connectError =
        error instanceof Error ? error.message : "Wallet connection failed.";
      preferWallet = previousPreference;
      syncWallet();
    }
  }

  function useBurner() {
    preferWallet = false;
    if (burnerAddress && burnerSigner && client) {
      walletView.address = burnerAddress;
      walletView.source = "burner";
      walletView.walletName = null;
      selectedSigner = burnerSigner;
      pollBalances();
    }
  }

  async function claimFaucet() {
    if (walletView.address && walletView.faucetStatus !== "claiming") {
      await sendFaucetClaim(walletView.address);
    }
  }

  async function getTurnstileToken() {
    // Feature flag (owner, 5 Dec): Turnstile is off for the devnet demo unless set to "true".
    if (env.PUBLIC_TURNSTILE_ENABLED !== "true") return "";
    const siteKey = resolveTurnstileSiteKey(
      import.meta.env.DEV,
      env.PUBLIC_TURNSTILE_SITE_KEY
    );
    const api = await loadTurnstile();
    turnstileWidget ??= createTurnstileWidget(api, TURNSTILE_CONTAINER, siteKey);
    return turnstileWidget.getToken();
  }

  function exportBurnerKey() {
    if (!burnerSecretKey) throw new Error("Burner key is not ready");
    return toBase58SecretKey(burnerSecretKey);
  }

  let burnerSigner: Awaited<ReturnType<typeof loadOrCreateBurner>>["signer"] | undefined;

  setWalletContext({
    get state() {
      return walletView;
    },
    get signer() {
      return selectedSigner;
    },
    get wallets() {
      return wallets;
    },
    connect,
    useBurner,
    claimFaucet,
    exportBurnerKey,
  });

  onMount(() => {
    let disposed = false;
    const onVisibilityChange = () => {
      pollBalances();
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    client = createWalletClient();
    unsubscribe = client.wallet.subscribe(syncWallet);
    void (async () => {
      try {
        const burner = await loadOrCreateBurner(localStorage);
        if (disposed) return;
        burnerSigner = burner.signer;
        burnerSecretKey = burner.secretKey;
        burnerAddress = burner.signer.address;
        selectedSigner = burner.signer;
        walletView.address = burnerAddress;
        walletView.ready = true;
        pollBalances();

        if (localStorage.getItem(CLAIMED_STORAGE_KEY) !== burnerAddress) {
          await sendFaucetClaim(burnerAddress);
        } else {
          walletView.faucetStatus = "claimed";
          walletView.faucetClaimedAddress = burnerAddress;
        }

        await client?.wallet.whenReady();
        if (disposed) return;
        if (client?.wallet.getState().connected?.signer) preferWallet = true;
        syncWallet();
      } catch (error) {
        walletView.ready = true;
        walletView.faucetStatus = "error";
        walletView.faucetError =
          error instanceof Error ? error.message : "Burner wallet initialization failed.";
      }
    })();

    return () => {
      disposed = true;
      document.removeEventListener("visibilitychange", onVisibilityChange);
      if (balanceInterval !== undefined) window.clearInterval(balanceInterval);
      unsubscribe?.();
      turnstileWidget?.dispose();
    };
  });
</script>

<div id="airbag-turnstile" class="fixed bottom-4 right-4"></div>
{@render children()}
