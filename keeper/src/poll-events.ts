import { address, createSolanaRpc, signature, type Signature } from "@solana/kit";
import { decodeEvents, type KeeperEvent } from "./events.js";
import { findCoverPda } from "@airbag/sdk";
import { purchaseNonce } from "./transactions.js";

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
    const events = tx.meta.err ? [] : decodeEvents(tx.meta.logMessages!);
    const message = tx.transaction.message;
    const keys = [
      ...message.accountKeys,
      ...(tx.meta.loadedAddresses?.writable ?? []),
      ...(tx.meta.loadedAddresses?.readonly ?? []),
    ];
    for (const event of events) {
      if (event.type !== "coverBought") continue;
      event.nonce = null;
      for (const ix of [
        ...message.instructions,
        ...(tx.meta.innerInstructions ?? []).flatMap((group) => group.instructions),
      ]) {
        if (keys[ix.programIdIndex] !== program || keys[ix.accounts[4]] !== event.cover) continue;
        const nonce = purchaseNonce(ix.data);
        if (nonce === null) continue;
        const [derived] = await findCoverPda({ owner: address(event.owner), nonce });
        if (derived !== event.cover) continue;
        event.nonce = String(nonce);
        break;
      }
    }
    store.apply(sig, events);
  }
}
