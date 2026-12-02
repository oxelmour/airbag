<script lang="ts">
  import { Card } from "$lib/components/ui/card";
  import {
    Table,
    TableBody,
    TableCell,
    TableHead,
    TableHeader,
    TableRow,
  } from "$lib/components/ui/table";
  import { Tag } from "$lib/components/ui/tag";
  import { Chip } from "$lib/components/ui/chip";
</script>

<section class="py-8">
  <Tag>My Airbags</Tag>
  <h1 class="headline-rule mt-4 text-3xl font-bold md:text-4xl">My Airbags</h1>
  <p class="mt-4 max-w-xl text-muted">
    Active and pending covers with a distance-to-limit meter and countdown. Covers
    land here once buying is implemented.
  </p>
</section>

<Card title="Covers" description="No covers yet.">
  <div class="overflow-x-auto">
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>Market</TableHead>
          <TableHead numeric>Limit</TableHead>
          <TableHead numeric>Payout</TableHead>
          <TableHead>Status</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        <TableRow>
          <TableCell>DEMO-SOL</TableCell>
          <TableCell numeric>$142.50</TableCell>
          <TableCell numeric>100.00 aUSDC</TableCell>
          <TableCell><Chip variant="gold">Example</Chip></TableCell>
        </TableRow>
      </TableBody>
    </Table>
  </div>
</Card>
