<script lang="ts">
  import { cn } from "$lib/utils";

  // Pixel-grid product icon: tiny squares-in-squares, one hue per market.
  // 7x7 grid, a diamond spark pattern; cells outside the pattern stay empty.
  const PATTERN = [
    "0011100",
    "0111110",
    "1111111",
    "1111111",
    "1111111",
    "0111110",
    "0011100",
  ];

  type Props = {
    /** Any CSS colour, e.g. the market hue. */
    hue?: string;
    /** Pixel size of one cell. */
    cell?: number;
    active?: boolean;
    label?: string;
    class?: string;
  };

  let {
    hue = "#ffbe4d",
    cell = 3,
    active = true,
    label,
    class: className,
  }: Props = $props();
</script>

<span
  class={cn("inline-grid shrink-0 grid-cols-7 gap-px", className)}
  style:grid-template-columns={`repeat(7, ${cell}px)`}
  role="img"
  aria-label={label ?? "Pixel icon"}
>
  {#each PATTERN as row}
    {#each row.split("") as filled}
      <span
        class="block"
        style:width={`${cell}px`}
        style:height={`${cell}px`}
        style:background-color={filled === "1" ? (active ? hue : "#a2ae9d") : "transparent"}
      ></span>
    {/each}
  {/each}
</span>
