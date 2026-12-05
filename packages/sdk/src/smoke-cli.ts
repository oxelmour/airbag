import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { resolve } from "node:path";
import {
  address,
  createSolanaRpc,
  createKeyPairSignerFromBytes,
  generateKeyPairSigner,
  getBase64EncodedWireTransaction,
  createTransactionMessage,
  setTransactionMessageFeePayerSigner,
  setTransactionMessageLifetimeUsingBlockhash,
  appendTransactionMessageInstructions,
  signTransactionMessageWithSigners,
  pipe,
  isSome,
  lamports,
  type Address,
  type Instruction,
} from "@solana/kit";
import { SYSTEM_PROGRAM_ADDRESS } from "@solana-program/system";
import {
  TOKEN_PROGRAM_ADDRESS,
  getMintToInstruction,
  getTransferInstruction,
  getCreateAssociatedTokenIdempotentInstruction,
  findAssociatedTokenPda,
  getMintDecoder,
} from "@solana-program/token";
import {
  localnetDeployment,
  findCoverPda,
  getBuyCoverInstruction,
  getSetDemoPriceInstruction,
  getSimulateWickInstruction,
  getTriggerInstruction,
  getExpireInstruction,
  getCoverDecoder,
  getVaultDecoder,
} from "./index.js";
import { validateCluster } from "./bootstrap.js";

let stage = "local RPC validation";

async function loadSigner(path: string) {
  const bytes: unknown = JSON.parse(await readFile(path, "utf8"));
  assert(
    Array.isArray(bytes) &&
      bytes.length === 64 &&
      bytes.every((n) => Number.isInteger(n) && n >= 0 && n <= 255),
    "Invalid keypair file"
  );
  return createKeyPairSignerFromBytes(new Uint8Array(bytes));
}

async function main() {
  const rpcUrl = process.env.SOLANA_RPC_URL;
  assert(rpcUrl, "Run pnpm smoke to start an isolated Surfpool");
  assert(new URL(rpcUrl).port !== "8899", "Time travel on shared port 8899 is forbidden");
  assert(["localhost", "127.0.0.1", "[::1]"].includes(new URL(rpcUrl).hostname));
  const rpc = createSolanaRpc(rpcUrl);
  validateCluster("localnet", await rpc.getGenesisHash().send());
  const keyPath = (env: string, name: string) =>
    process.env[env] ?? resolve(homedir(), ".config/solana", name);
  stage = "loading local signers";
  const funder = await loadSigner(keyPath("DEPLOYER_KEYPAIR_PATH", "id.json"));
  const demoAuthority = await loadSigner(keyPath("AIRBAG_DEMO_KEYPAIR_PATH", "airbag-demo.json"));
  const buyer = await generateKeyPairSigner();
  const deployment = localnetDeployment;
  const program = address(deployment.program);
  const mint = address(deployment.mint);
  const demo = deployment.assets.find((a) => a.assetId === 3)!;
  const demoVault = deployment.vaults.find((v) => v.vaultId === 1)!;
  const mainVault = deployment.vaults.find((v) => v.vaultId === 0)!;
  const vault = address(demoVault.vault);
  const vaultTokenAccount = address(demoVault.tokenAccount);
  const event = { eventAuthority: address(deployment.eventAuthority), airbagProgram: program };
  const market = {
    config: address(deployment.config),
    asset: address(demo.asset),
    priceTape: address(demo.tape),
    ...event,
  };
  const account = async (key: Address) =>
    (await rpc.getAccountInfo(key, { encoding: "base64", commitment: "confirmed" }).send()).value;
  const data = async (key: Address, owner = program) => {
    const value = await account(key);
    assert(value, "Account missing");
    assert.equal(value.owner, owner, "Unexpected account owner");
    return Buffer.from(value.data[0], "base64");
  };
  const tokens = async (key: Address) =>
    BigInt(
      (await rpc.getTokenAccountBalance(key, { commitment: "confirmed" }).send()).value.amount
    );
  const vaultState = async (key: Address) => {
    const bytes = await data(key);
    const decoded = getVaultDecoder().decode(bytes);
    assert.equal(decoded.discriminator, 3);
    return {
      bytes: bytes.toString("base64"),
      ...decoded,
      balance: await tokens(decoded.tokenAccount),
    };
  };
  const signatures: Record<string, string> = {};
  const send = async (label: string, instructions: Instruction[]) => {
    stage = label;
    const { value: lifetime } = await rpc.getLatestBlockhash({ commitment: "confirmed" }).send();
    // shortcut: v0 matches the local Surfpool runtime; use v1 when the fork supports it.
    const message = pipe(
      createTransactionMessage({ version: 0 }),
      (m) => setTransactionMessageFeePayerSigner(funder, m),
      (m) => setTransactionMessageLifetimeUsingBlockhash(lifetime, m),
      (m) => appendTransactionMessageInstructions(instructions, m)
    );
    stage = `${label} signing`;
    const wire = getBase64EncodedWireTransaction(await signTransactionMessageWithSigners(message));
    stage = `${label} simulation`;
    const simulation = await rpc
      .simulateTransaction(wire, { encoding: "base64", commitment: "confirmed", sigVerify: true })
      .send();
    if (simulation.value.err) {
      console.error(
        "Simulation error:",
        JSON.stringify(simulation.value.err, (_, value) =>
          typeof value === "bigint" ? value.toString() : value
        )
      );
      throw new Error("Simulation failed");
    }
    stage = `${label} submission`;
    const signature = await rpc
      .sendTransaction(wire, { encoding: "base64", preflightCommitment: "confirmed" })
      .send();
    for (let attempt = 0; attempt < 120; attempt++) {
      const status = (await rpc.getSignatureStatuses([signature]).send()).value[0];
      assert(!status?.err, "Transaction failed");
      if (
        status?.confirmationStatus === "confirmed" ||
        status?.confirmationStatus === "finalized"
      ) {
        signatures[label] = signature;
        console.log(`${label}: ${signature}`);
        return;
      }
      await new Promise((done) => setTimeout(done, 250));
    }
    throw new Error("Confirmation timed out");
  };
  const timeTravel = async (timestamp: bigint) => {
    stage = "Surfpool time travel";
    const response = await fetch(rpcUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "surfnet_timeTravel",
        // Surfpool takes milliseconds; cover timestamps are Clock sysvar seconds.
        params: [{ absoluteTimestamp: Number(timestamp * 1000n) }],
      }),
    });
    assert(response.ok);
    const result = await response.json();
    assert(!result.error, "Time travel failed");
  };

  stage = "fund buyer";
  signatures.airdrop = await rpc.requestAirdrop(buyer.address, lamports(100_000_000n)).send();
  const [buyerTokenAccount] = await findAssociatedTokenPda({
    owner: buyer.address,
    mint,
    tokenProgram: TOKEN_PROGRAM_ADDRESS,
  });
  const [source] = await findAssociatedTokenPda({
    owner: funder.address,
    mint,
    tokenProgram: TOKEN_PROGRAM_ADDRESS,
  });
  const funding = 100_000_000n;
  const sourceBalance = (await account(source)) ? await tokens(source) : 0n;
  let fundInstruction: Instruction;
  if (sourceBalance >= funding) {
    fundInstruction = getTransferInstruction({
      source,
      destination: buyerTokenAccount,
      authority: funder,
      amount: funding,
    });
  } else {
    const loadedAuthority = await loadSigner(keyPath("MINT_AUTHORITY_KEYPAIR", "id.json"));
    const authority = loadedAuthority.address === funder.address ? funder : loadedAuthority;
    const decoded = getMintDecoder().decode(await data(mint, TOKEN_PROGRAM_ADDRESS));
    assert.equal(decoded.decimals, 6);
    assert(
      isSome(decoded.mintAuthority) && decoded.mintAuthority.value === authority.address,
      "Mint authority mismatch"
    );
    fundInstruction = getMintToInstruction({
      mint,
      token: buyerTokenAccount,
      mintAuthority: authority,
      amount: funding,
    });
  }
  await send("fund-aUSDC", [
    getCreateAssociatedTokenIdempotentInstruction({
      payer: funder,
      ata: buyerTokenAccount,
      owner: buyer.address,
      mint,
    }),
    fundInstruction,
  ]);
  assert.equal(await tokens(buyerTokenAccount), funding);
  assert((await rpc.getBalance(buyer.address).send()).value > 0n);

  const mainBefore = await vaultState(address(mainVault.vault));
  const demoBefore = await vaultState(vault);
  const payout = 10_000_000n;
  const price = 150_000_000n;
  const limit = (price * 98n) / 100n;
  const buy = async (nonce: bigint) => {
    const [cover] = await findCoverPda({ owner: buyer.address, nonce });
    await send(`price-${nonce}`, [getSetDemoPriceInstruction({ ...market, demoAuthority, price })]);
    await send(`buy-${nonce}`, [
      getBuyCoverInstruction({
        ...market,
        buyer,
        vault,
        cover,
        buyerTokenAccount,
        vaultTokenAccount,
        pythAccount: SYSTEM_PROGRAM_ADDRESS,
        chainlinkAccount: SYSTEM_PROGRAM_ADDRESS,
        systemProgram: SYSTEM_PROGRAM_ADDRESS,
        tokenProgram: TOKEN_PROGRAM_ADDRESS,
        nonce,
        side: 0,
        limit,
        windowSecs: 300n,
        payout,
        maxPremium: funding,
      }),
    ]);
    const value = getCoverDecoder().decode(await data(cover));
    assert.equal(value.discriminator, 6);
    assert.equal(value.owner, buyer.address);
    assert.equal(value.assetId, 3);
    assert.equal(value.payout, payout);
    assert.equal(value.expiryTs - value.startTs, 300n);
    assert.equal((await vaultState(vault)).locked, demoBefore.locked + payout);
    return { cover, value };
  };

  const paid = await buy(0n);
  await timeTravel(paid.value.startTs + 1n);
  await send("wick", [
    getSimulateWickInstruction({ ...market, caller: funder, cover: paid.cover, nonce: 0n }),
  ]);
  const buyerBeforePayout = await tokens(buyerTokenAccount);
  await send("trigger", [
    getTriggerInstruction({
      ...market,
      caller: funder,
      cover: paid.cover,
      vault,
      owner: buyer.address,
      ownerTokenAccount: buyerTokenAccount,
      vaultTokenAccount,
      tokenProgram: TOKEN_PROGRAM_ADDRESS,
      nonce: 0n,
    }),
  ]);
  stage = "payout assertions";
  assert.equal(await tokens(buyerTokenAccount), buyerBeforePayout + payout);
  assert.equal(await account(paid.cover), null, "Paid cover still open");
  assert.equal((await vaultState(vault)).locked, demoBefore.locked);
  assert.equal(await tokens(vaultTokenAccount), demoBefore.balance + paid.value.premium - payout);
  assert.deepEqual(await vaultState(address(mainVault.vault)), mainBefore);

  const expired = await buy(1n);
  const rent = (await account(expired.cover))!.lamports;
  const buyerSolBefore = (await rpc.getBalance(buyer.address).send()).value;
  const buyerTokensBeforeExpiry = await tokens(buyerTokenAccount);
  const demoBalanceBeforeExpiry = await tokens(vaultTokenAccount);
  await timeTravel(expired.value.expiryTs + 1n);
  await send("expire", [
    getExpireInstruction({
      ...market,
      caller: funder,
      cover: expired.cover,
      vault,
      owner: buyer.address,
      nonce: 1n,
    }),
  ]);
  stage = "expiry assertions";
  assert.equal(await account(expired.cover), null, "Expired cover still open");
  assert.equal((await rpc.getBalance(buyer.address).send()).value, buyerSolBefore + rent);
  assert.equal(await tokens(buyerTokenAccount), buyerTokensBeforeExpiry);
  assert.equal(await tokens(vaultTokenAccount), demoBalanceBeforeExpiry);
  const demoAfter = await vaultState(vault);
  assert.equal(demoAfter.locked, demoBefore.locked);
  assert.equal(
    demoAfter.balance,
    demoBefore.balance + paid.value.premium + expired.value.premium - payout
  );
  assert.deepEqual(await vaultState(address(mainVault.vault)), mainBefore);
  console.log(
    JSON.stringify(
      {
        buyer: buyer.address,
        signatures,
        payout,
        premiums: [paid.value.premium, expired.value.premium],
        buyerBalance: await tokens(buyerTokenAccount),
        rentReturned: rent,
        demoBefore: demoBefore.balance,
        demoAfter: demoAfter.balance,
        lockedBefore: demoBefore.locked,
        lockedAfter: demoAfter.locked,
        mainBalance: mainBefore.balance,
        mainUnchanged: true,
      },
      (_, value) => (typeof value === "bigint" ? value.toString() : value)
    )
  );
}

main().catch((error: unknown) => {
  // RPC/library errors may contain credentials or keypair input.
  console.error(`Smoke failed at ${stage}; no endpoint or key data logged.`);
  if (error && typeof error === "object" && "context" in error) {
    const context = error.context as { __code?: number };
    console.error("Error code:", context.__code);
  }
  process.exitCode = 1;
});
