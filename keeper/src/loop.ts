import {
  address,
  createSolanaRpc,
  getBase64Encoder,
  createTransactionMessage,
  setTransactionMessageFeePayerSigner,
  setTransactionMessageLifetimeUsingBlockhash,
  appendTransactionMessageInstructions,
  signTransactionMessageWithSigners,
  getBase64EncodedWireTransaction,
  pipe,
  type Address,
  type TransactionSigner,
  type Base58EncodedBytes,
  type Signature,
} from "@solana/kit";
import {
  devnetDeployment,
  localnetDeployment,
  findCoverPda,
  getSetVolatilityInstruction,
} from "@airbag/sdk";
import {
  decodeAsset,
  decodeTape,
  decodeCover,
  decodeFeed,
  samplePrice,
  type AccountBytes,
} from "./accounts.js";
import { decideTick } from "./decide-tick.js";
import { buildAction, purchaseNonce, type Deployment } from "./transactions.js";

export type FeedHealth = { assetId: number; source: string; lastObservedTimestamp: number | null };
export const deploymentFor = (cluster = "localnet"): Deployment => {
  if (cluster === "localnet") return localnetDeployment;
  if (cluster === "devnet") return devnetDeployment;
  throw new Error("No deployment file for cluster");
};

export async function runTick(
  rpcUrl: string,
  keeper: TransactionSigner,
  demoAuthority: TransactionSigner | undefined,
  deployment: Deployment,
  nonceCache: { get(key: string): string | undefined; put(key: string, nonce: string): void },
  recordHealth: (feeds: FeedHealth[], chainTime: number) => void,
  volatility?: {
    record(asset: ReturnType<typeof decodeAsset>, price: number | null, now: number): number | null;
    submitted(assetId: number, now: number): void;
  },
  // Some RPCs (OrbitFlare devnet) serve no transaction history; nonce recovery can read elsewhere.
  historyRpcUrl = rpcUrl
) {
  const rpc = createSolanaRpc(rpcUrl);
  const historyRpc = createSolanaRpc(historyRpcUrl);
  const program = address(deployment.program);
  if (keeper.address !== deployment.keeper) throw new Error("Keeper does not match deployment");
  const read = async (keys: Address[]) =>
    (
      await rpc.getMultipleAccounts(keys, { encoding: "base64", commitment: "confirmed" }).send()
    ).value.map((a): AccountBytes => {
      if (!a) throw new Error("Missing account");
      return { owner: a.owner, data: getBase64Encoder().encode(a.data[0]) };
    });
  const assets = (await read(deployment.assets.map((a) => address(a.asset)))).map((a) =>
    decodeAsset(a, program)
  );
  const keys = [
    ...deployment.assets.map((a) => address(a.tape)),
    ...assets.filter((a) => a.kind === 0).flatMap((a) => [a.pythAccount, a.chainlinkAccount]),
    address("SysvarC1ock11111111111111111111111111111111"),
  ];
  const accounts = await read(keys);
  const tapes = accounts.slice(0, assets.length).map((a) => decodeTape(a, program));
  const clock = accounts.at(-1)!.data;
  const now = new DataView(Uint8Array.from(clock).buffer).getBigInt64(32, true);
  const feeds = assets
    .filter((a) => a.kind === 0)
    .flatMap((a, i) =>
      (["pyth", "chainlink"] as const).flatMap((source, j) => {
        try {
          return [decodeFeed(accounts[assets.length + i * 2 + j], a, source)];
        } catch {
          console.warn(JSON.stringify({ event: "invalid_feed", assetId: a.assetId, source }));
          return [];
        }
      })
    );
  recordHealth(
    assets.flatMap((asset) => {
      const tape = tapes.find((t) => t.assetId === asset.assetId)!;
      return (
        asset.kind === 0
          ? [
              ["pyth", tape.lastTsPyth],
              ["chainlink", tape.lastTsChainlink],
            ]
          : [["demo", tape.lastTsDemo]]
      ).map(([source, ts]) => ({
        assetId: asset.assetId,
        source: String(source),
        lastObservedTimestamp: Number(ts) || null,
      }));
    }),
    Number(now)
  );
  const updates: { type: "setVolatility"; assetId: number; volBps: number }[] = [];
  for (const [i, asset] of assets.filter((a) => a.kind === 0).entries()) {
    let price: number | null = null;
    for (const [j, source] of (["pyth", "chainlink"] as const).entries()) {
      try {
        price = samplePrice(accounts[assets.length + i * 2 + j], asset, source, Number(now));
        if (price !== null) break;
      } catch {
        /* Invalid feeds are already reported above. */
      }
    }
    const volBps = volatility?.record(asset, price, Number(now));
    if (volBps != null) updates.push({ type: "setVolatility", assetId: asset.assetId, volBps });
  }
  const coverAccounts = await rpc
    .getProgramAccounts(program, {
      encoding: "base64",
      commitment: "confirmed",
      filters: [
        // Cover discriminator 6 as base58 "7". The production devnet RPC (OrbitFlare) never
        // answers base64 memcmp filters, so a base64 filter left the keeper blind to covers.
        { memcmp: { offset: 0n, bytes: "7" as Base58EncodedBytes, encoding: "base58" } },
      ],
    })
    .send();
  const covers = coverAccounts.map(({ pubkey, account }) => ({
    address: pubkey,
    value: decodeCover(
      { owner: account.owner, data: getBase64Encoder().encode(account.data[0]) },
      program
    ),
  }));
  const demoTape = tapes.find((tape) => tape.assetId === 3);
  const lastDemoEntry = demoTape?.entries
    .slice()
    .reverse()
    .find((entry) => entry.source === 2);
  const demo =
    demoAuthority && demoTape
      ? {
          price: lastDemoEntry?.price ?? 15_000_000_000n,
          lastUpdateTs: BigInt(demoTape.lastTsDemo),
          random: Math.random(),
        }
      : undefined;
  for (const action of [
    ...decideTick({ now, feeds, tapes, covers: covers.map((c) => c.value), demo }),
    ...updates,
  ]) {
    try {
      let settlement: { address: Address; nonce: bigint } | undefined;
      if (action.type === "trigger" || action.type === "expire") {
        const key = covers.find((c) => c.value === action.cover)!.address;
        let cached = nonceCache.get(key);
        if (cached === undefined) {
          // Cover omits its nonce; recover it from the successful purchase, including CPI buys.
          let before: Signature | undefined;
          search: for (;;) {
            const history = await historyRpc
              .getSignaturesForAddress(key, { before, limit: 100, commitment: "confirmed" })
              .send();
            if (!history.length) break;
            for (const item of history) {
              if (item.err) continue;
              const tx = await historyRpc
                .getTransaction(item.signature, {
                  encoding: "json",
                  maxSupportedTransactionVersion: 0,
                  commitment: "confirmed",
                })
                .send();
              if (!tx || tx.meta?.err) continue;
              const message = tx.transaction.message;
              const allKeys = [
                ...message.accountKeys,
                ...(tx.meta?.loadedAddresses?.writable ?? []),
                ...(tx.meta?.loadedAddresses?.readonly ?? []),
              ];
              for (const ix of [
                ...message.instructions,
                ...(tx.meta?.innerInstructions ?? []).flatMap((g) => g.instructions),
              ]) {
                if (allKeys[ix.programIdIndex] !== program || allKeys[ix.accounts[4]] !== key)
                  continue;
                const nonce = purchaseNonce(ix.data);
                if (nonce === null) continue;
                const [derived] = await findCoverPda({ owner: action.cover.owner, nonce });
                if (derived !== key) continue;
                cached = String(nonce);
                nonceCache.put(key, cached);
                break search;
              }
            }
            before = history.at(-1)!.signature;
          }
        }
        if (cached === undefined) throw new Error("Purchase history unavailable");
        settlement = { address: key, nonce: BigInt(cached) };
      }
      const instruction =
        action.type === "setVolatility"
          ? getSetVolatilityInstruction({
              keeper,
              config: address(deployment.config),
              asset: address(deployment.assets.find((a) => a.assetId === action.assetId)!.asset),
              volBps: action.volBps,
            })
          : await buildAction(action, keeper, deployment, assets, settlement, demoAuthority);
      const { value: lifetime } = await rpc.getLatestBlockhash({ commitment: "confirmed" }).send();
      // shortcut: v0 matches Surfpool and the smoke script; upgrade when the local runtime supports v1.
      const message = pipe(
        createTransactionMessage({ version: 0 }),
        (m) => setTransactionMessageFeePayerSigner(keeper, m),
        (m) => setTransactionMessageLifetimeUsingBlockhash(lifetime, m),
        (m) => appendTransactionMessageInstructions([instruction], m)
      );
      const wire = getBase64EncodedWireTransaction(
        await signTransactionMessageWithSigners(message)
      );
      const signature = await rpc
        .sendTransaction(wire, { encoding: "base64", preflightCommitment: "confirmed" })
        .send();
      if (action.type === "setVolatility") {
        const status = (await rpc.getSignatureStatuses([signature]).send()).value[0];
        if (
          !status?.err &&
          (status?.confirmationStatus === "confirmed" || status?.confirmationStatus === "finalized")
        )
          volatility?.submitted(action.assetId, Number(now));
      }
      console.log(JSON.stringify({ event: "submitted", action: action.type, signature }));
    } catch {
      // RPC errors can embed endpoints and credentials. Retry from chain state next tick.
      console.warn(JSON.stringify({ event: "action_failed", action: action.type }));
    }
  }
}
