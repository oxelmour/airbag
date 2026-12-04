<script lang="ts">
  import { onMount } from "svelte";
  import { page } from "$app/state";
  import { Footer } from "$lib/components/ui/footer";
  import { Nav } from "$lib/components/ui/nav";
  import { TabBar } from "$lib/components/ui/tab-bar";
  import WalletProvider from "$lib/solana/WalletProvider.svelte";
  import WalletStatus from "$lib/solana/WalletStatus.svelte";
  import { initTheme } from "$lib/theme.svelte";
  import "../app.css";

  let { children } = $props();
  const landing = $derived(page.url.pathname === "/");

  onMount(() => {
    if (import.meta.env.AIRBAG_VERCEL) {
      void import("@vercel/analytics").then(({ inject }) => inject({ mode: "production" }));
    }
  });

  $effect(() => {
    initTheme();
  });
</script>

{#if landing}
  {@render children()}
{:else}
  <WalletProvider>
    <Nav />
    <WalletStatus />
    <main class="mx-auto min-h-[60vh] w-full max-w-[1440px] px-4 pb-24 md:px-6 md:pb-12">
      {@render children()}
    </main>
    <Footer />
    <TabBar />
  </WalletProvider>
{/if}
