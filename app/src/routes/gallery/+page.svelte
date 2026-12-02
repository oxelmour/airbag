<script lang="ts">
  import { Button } from "$lib/components/ui/button";
  import { Card } from "$lib/components/ui/card";
  import { Chip } from "$lib/components/ui/chip";
  import { Footer } from "$lib/components/ui/footer";
  import { KeyValue } from "$lib/components/ui/key-value";
  import { Meter } from "$lib/components/ui/meter";
  import { Nav } from "$lib/components/ui/nav";
  import { PixelIcon } from "$lib/components/ui/pixel-icon";
  import { Segmented } from "$lib/components/ui/segmented";
  import { Tag } from "$lib/components/ui/tag";
  import {
    Table,
    TableBody,
    TableCell,
    TableHead,
    TableHeader,
    TableRow,
  } from "$lib/components/ui/table";
  import { ThemeToggle } from "$lib/components/ui/theme-toggle";

  let window = $state("1H");

  const demoTable = [
    { market: "SOL-PERP", spot: "$150.00", status: "Live" },
    { market: "BTC-PERP", spot: "$90,000.00", status: "Live" },
    { market: "ETH-PERP", spot: "$3,000.00", status: "Live" },
  ];
</script>

<section class="py-8">
  <Tag>Gallery</Tag>
  <h1 class="headline-rule mt-4 text-3xl font-bold md:text-4xl">Component gallery</h1>
  <p class="mt-4 max-w-xl text-muted">
    Every base component, in light and in dark. Use the theme toggle in the nav to
    switch the whole page; the dark panels below preview the dark theme inline.
  </p>
</section>

{#snippet tableDemo()}
  <Table>
    <TableHeader>
      <TableRow>
        <TableHead>Market</TableHead>
        <TableHead numeric>Spot</TableHead>
        <TableHead>Status</TableHead>
      </TableRow>
    </TableHeader>
    <TableBody>
      {#each demoTable as row (row.market)}
        <TableRow>
          <TableCell>{row.market}</TableCell>
          <TableCell numeric>{row.spot}</TableCell>
          <TableCell>{row.status}</TableCell>
        </TableRow>
      {/each}
    </TableBody>
  </Table>
{/snippet}

{#snippet componentGrid(dark: boolean)}
  <div class={dark ? "dark bg-[#0b0b0a] text-[#f5f5f2]" : "bg-white text-[#111110]"}>
    <div class="flex flex-col gap-6 border border-border bg-background p-4 text-foreground">
      <div>
        <p class="text-eyebrow">Buttons</p>
        <div class="mt-2 flex flex-wrap gap-3">
          <Button variant="primary">Primary</Button>
          <Button variant="secondary">Secondary</Button>
          <Button variant="gold">Gold</Button>
        </div>
      </div>
      <div>
        <p class="text-eyebrow">Tags</p>
        <div class="mt-2 flex flex-wrap gap-2">
          <Tag variant="dark">Dark</Tag>
          <Tag variant="light">Light</Tag>
          <Tag variant="gold">Gold</Tag>
          <Tag variant="success">Success</Tag>
        </div>
      </div>
      <div>
        <p class="text-eyebrow">Chips</p>
        <div class="mt-2 flex flex-wrap gap-2">
          <Chip>Default</Chip>
          <Chip variant="gold">Gold</Chip>
          <Chip variant="success">Success</Chip>
          <Chip variant="danger">Danger</Chip>
        </div>
      </div>
      <div>
        <p class="text-eyebrow">Segmented</p>
        <div class="mt-2">
          <Segmented
            label="Window"
            options={[
              { value: "15M", label: "15M" },
              { value: "1H", label: "1H" },
              { value: "4H", label: "4H" },
              { value: "24H", label: "24H" },
            ]}
            value={window}
            onselect={(v) => (window = v)}
          />
        </div>
      </div>
      <div>
        <p class="text-eyebrow">Meter</p>
        <div class="mt-2 max-w-md">
          <Meter label="Distance to limit" value={0.62} startLabel="$150.00" endLabel="$142.50" />
        </div>
      </div>
      <div>
        <p class="text-eyebrow">Pixel icons</p>
        <div class="mt-2 flex gap-3">
          <PixelIcon hue="#ffbe4d" label="SOL" />
          <PixelIcon hue="#19e76e" label="BTC" />
          <PixelIcon hue="#7dd3fc" label="ETH" />
          <PixelIcon hue="#ffbe4d" active={false} label="Inactive" />
        </div>
      </div>
      <div>
        <p class="text-eyebrow">KeyValue</p>
        <div class="mt-2 max-w-md">
          <KeyValue label="Spot price"><span>$150.00</span></KeyValue>
          <KeyValue label="Limit"><span>$142.50</span></KeyValue>
          <KeyValue label="Premium"><span>2.40 aUSDC</span></KeyValue>
        </div>
      </div>
      <div>
        <p class="text-eyebrow">Card</p>
        <div class="mt-2 max-w-md">
          <Card title="Example card" description="Cards hold one idea each.">
            <p class="text-sm text-muted">Square corners, 1px border, grey fill.</p>
          </Card>
        </div>
      </div>
      <div>
        <p class="text-eyebrow">Table</p>
        <div class="mt-2 overflow-x-auto border border-border">
          {@render tableDemo()}
        </div>
      </div>
      <div>
        <p class="text-eyebrow">Theme toggle</p>
        <div class="mt-2">
          <ThemeToggle />
        </div>
      </div>
    </div>
  </div>
{/snippet}

<section class="mt-4">
  <h2 class="text-xl font-bold">Light</h2>
  <div class="mt-3">{@render componentGrid(false)}</div>
</section>

<section class="mt-8">
  <h2 class="text-xl font-bold">Dark</h2>
  <div class="mt-3">{@render componentGrid(true)}</div>
</section>

<section class="mt-8">
  <h2 class="text-xl font-bold">Nav, Tab bar, Footer</h2>
  <p class="mt-2 text-sm text-muted">
    The desktop nav lives at the top of every page and the mobile tab bar at the
    bottom; the footer closes the page. They are shown live here for reference.
  </p>
  <div class="mt-3 border border-border">
    <Nav />
    <div class="bg-background p-4 text-foreground">
      <p class="text-sm text-muted">Page content sits between the nav and the footer.</p>
    </div>
    <Footer />
  </div>
  <p class="mt-3 text-sm text-muted">
    The tab bar only appears below the md breakpoint; it is already live at the
    bottom of this page on a 390px viewport.
  </p>
</section>
