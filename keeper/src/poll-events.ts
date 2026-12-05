import { address, createSolanaRpc, signature, type Signature } from "@solana/kit";
import { decodeEvents, type KeeperEvent } from "./events.js";

export async function pollEvents(
  rpcUrl: string,
  program: string,
  store: {
    cursor(): string | undefined;
    apply(signature: string, events: readonly KeeperEvent[]): void;
  }
) {
  const rpc = createSolanaRpc(rpcUrl);
  const cursor = store.cursor();
  const pending: Signature[] = [];
  let before: Signature | undefined;
  for (;;) {
    const page = await rpc
      .getSignaturesForAddress(address(program), {
        commitment: "confirmed",
        limit: 100,
        before,
        until: cursor ? signature(cursor) : undefined,
      })
      .send();
    pending.push(...page.map((item) => item.signature));
    if (page.length < 100) break;
    before = page.at(-1)!.signature;
  }
  for (const sig of pending.reverse()) {
    const tx = await rpc
      .getTransaction(sig, {
        commitment: "confirmed",
        encoding: "json",
        maxSupportedTransactionVersion: 1,
      })
      .send();
    if (!tx?.meta || (!tx.meta.err && !tx.meta.logMessages))
      throw new Error("Transaction logs unavailable");
    store.apply(sig, tx.meta.err ? [] : decodeEvents(tx.meta.logMessages!));
  }
}
