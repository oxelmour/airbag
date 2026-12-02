<script lang="ts">
  import { Footer } from "$lib/components/ui/footer";
  import { Nav } from "$lib/components/ui/nav";
  import { TabBar } from "$lib/components/ui/tab-bar";
  import { initTheme } from "$lib/theme.svelte";
  import "../app.css";

  let { children } = $props();

  $effect(() => {
    initTheme();
  });
</script>

<Nav />
<main class="mx-auto min-h-[60vh] w-full max-w-[1440px] px-4 pb-24 md:px-6 md:pb-12">
  {@render children()}
</main>
<Footer />
<TabBar />
