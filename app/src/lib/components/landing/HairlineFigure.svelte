<script lang="ts">
  import { onMount } from "svelte";
  import type { Figure } from "@lucasmarkes/hairline";

  let { kind, label }: { kind: "cushion" | "vault" | "padlock"; label: string } = $props();
  let frame = $state<HTMLIFrameElement>();
  let source = $state<string>();

  function syncPalette() {
    const root = frame?.contentDocument?.documentElement;
    if (!root || !frame) return;
    const palette = getComputedStyle(frame);
    for (const key of ["plate", "hi", "edge", "mid", "lo", "stroke"]) {
      root.style.setProperty(`--hairline-${key}`, palette.getPropertyValue(`--hairline-${key}`));
    }
    root.classList.toggle("dark", document.documentElement.classList.contains("dark"));
  }

  onMount(() => {
    if (kind !== "cushion") return;
    source = "/figures/cushion.html";
    const observer = new MutationObserver(syncPalette);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
    return () => observer.disconnect();
  });

  // The package's native { update, destroy } contract is a Svelte action.
  // Defer offscreen illustrations, and import only the two built-in figures.
  function mountFigure(node: HTMLElement) {
    let disposed = false;
    let handle: Figure | undefined;
    const touch = matchMedia("(hover: none)");
    const update = () => handle?.update({ play: touch.matches });
    const observer = new IntersectionObserver(async (entries) => {
      if (!entries.some((entry) => entry.isIntersecting)) return;
      observer.disconnect();
      const { vault, padlock } = await import("@lucasmarkes/hairline");
      if (disposed) return;
      handle = (kind === "vault" ? vault : padlock)(node, { label, play: touch.matches });
    }, { rootMargin: "200px" });
    observer.observe(node);
    touch.addEventListener("change", update);
    return { destroy() { disposed = true; observer.disconnect(); touch.removeEventListener("change", update); handle?.destroy(); } };
  }
</script>

<div class="hairline-figure" data-figure={kind}>
  {#if kind === "cushion"}
    <iframe bind:this={frame} src={source} title={label} onload={syncPalette} tabindex="-1"></iframe>
  {:else}
    <div class="builtin" use:mountFigure></div>
  {/if}
</div>

<style>
  .hairline-figure { width: 100%; height: 100%; }
  iframe, .builtin { display: block; width: 100%; height: 100%; border: 0; }
</style>
