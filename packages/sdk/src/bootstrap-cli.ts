import { mkdir, readFile, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  address,
  createSolanaRpc,
  createKeyPairSignerFromBytes,
  generateKeyPairSigner,
  getAddressEncoder,
  getBase64EncodedWireTransaction,
  getProgramDerivedAddress,
  getUtf8Encoder,
  createTransactionMessage,
  setTransactionMessageFeePayerSigner,
  setTransactionMessageLifetimeUsingBlockhash,
  appendTransactionMessageInstructions,
  signTransactionMessageWithSigners,
  pipe,
  isSome,
  type Address,
  type Instruction,
  type KeyPairSigner,
} from "@solana/kit";
import {
  getCreateAccountInstruction,
  getTransferSolInstruction,
  SYSTEM_PROGRAM_ADDRESS,
} from "@solana-program/system";
import {
  TOKEN_PROGRAM_ADDRESS,
  getInitializeMint2Instruction,
  getMintToInstruction,
  getCreateAssociatedTokenIdempotentInstruction,
  findAssociatedTokenPda,
  getMintDecoder,
} from "@solana-program/token";
import {
  getInitializeConfigInstruction,
  getAddAssetInstruction,
  getInitTapeInstruction,
  getGrowTapeInstruction,
  getInitializeVaultInstruction,
  getDepositInstruction,
  getSetVolatilityInstruction,
  findLpPositionPda,
  getConfigDecoder,
  getAssetDecoder,
  getVaultDecoder,
  getLpPositionDecoder,
  getPriceTapeDecoder,
} from "./generated/client/index.js";
import {
  deriveBootstrapAddresses,
  FAUCET_FLOAT_AMOUNT,
  FAUCET_LOCAL_SOL_TARGET,
  faucetFloatNeeded,
  faucetLocalSolNeeded,
  seedDepositNeeded,
  tapeGrowthRemaining,
  validateCluster,
} from "./bootstrap.js";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const cluster = process.env.AIRBAG_CLUSTER ?? "localnet";
let stage = "RPC and cluster validation";

async function loadSigner(path: string): Promise<KeyPairSigner> {
  const bytes: unknown = JSON.parse(await readFile(path, "utf8"));
  if (
    !Array.isArray(bytes) ||
    bytes.length !== 64 ||
    !bytes.every((n) => Number.isInteger(n) && n >= 0 && n <= 255)
  ) {
    throw new Error("Invalid keypair file");
  }
  return createKeyPairSignerFromBytes(new Uint8Array(bytes));
}

async function main() {
  const rpcUrl = process.env.SOLANA_RPC_URL ?? "http://127.0.0.1:8899";
  const endpoint = new URL(rpcUrl);
  if (cluster === "localnet" && !["localhost", "127.0.0.1", "[::1]"].includes(endpoint.hostname)) {
    throw new Error("Localnet requires a loopback endpoint");
  }
  const rpc = createSolanaRpc(rpcUrl);
  validateCluster(cluster, await rpc.getGenesisHash().send());
  const keyPath = (env: string, name: string) =>
    process.env[env] ?? resolve(homedir(), ".config/solana", name);
  stage = "loading authority keypairs";
  const admin = await loadSigner(keyPath("DEPLOYER_KEYPAIR_PATH", "id.json"));
  const keeper = await loadSigner(keyPath("AIRBAG_KEEPER_KEYPAIR_PATH", "airbag-keeper.json"));
  const demo = await loadSigner(keyPath("AIRBAG_DEMO_KEYPAIR_PATH", "airbag-demo.json"));
  const faucetPath = keyPath("FAUCET_KEYPAIR_PATH", "airbag-faucet.json");
  stage = "faucet keypair";
  try {
    await readFile(faucetPath);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    const generated = await generateKeyPairSigner(true);
    const privateBytes = new Uint8Array(
      await crypto.subtle.exportKey("pkcs8", generated.keyPair.privateKey)
    ).slice(-32);
    const bytes = [...privateBytes, ...getAddressEncoder().encode(generated.address)];
    await mkdir(dirname(faucetPath), { recursive: true });
    try {
      await writeFile(faucetPath, JSON.stringify(bytes), { flag: "wx", mode: 0o600 });
    } catch (writeError) {
      if ((writeError as NodeJS.ErrnoException).code !== "EEXIST") throw writeError;
    }
  }
  const faucet = await loadSigner(faucetPath);
  if (faucet.address === admin.address) throw new Error("Faucet key must be separate from admin");
  const before = (await rpc.getBalance(admin.address).send()).value;
  const addresses = await deriveBootstrapAddresses();
  const account = async (key: Address, owner: Address) => {
    const value = (
      await rpc.getAccountInfo(key, { encoding: "base64", commitment: "confirmed" }).send()
    ).value;
    if (!value) return null;
    if (value.owner !== owner) throw new Error("Unexpected account owner");
    return Buffer.from(value.data[0], "base64");
  };
  if (!(await account(addresses.program, address("BPFLoaderUpgradeab1e11111111111111111111111"))))
    throw new Error("Deploy program with surfpool-up.sh first");
  let changes = 0;
  const send = async (label: string, instructions: Instruction[]) => {
    stage = label;
    const { value: lifetime } = await rpc.getLatestBlockhash({ commitment: "confirmed" }).send();
    // shortcut: v0 matches the local Surfpool runtime; use v1 when the fork supports it.
    const message = pipe(
      createTransactionMessage({ version: 0 }),
      (m) => setTransactionMessageFeePayerSigner(admin, m),
      (m) => setTransactionMessageLifetimeUsingBlockhash(lifetime, m),
      (m) => appendTransactionMessageInstructions(instructions, m)
    );
    const wire = getBase64EncodedWireTransaction(await signTransactionMessageWithSigners(message));
    const simulation = await rpc
      .simulateTransaction(wire, { encoding: "base64", commitment: "confirmed", sigVerify: true })
      .send();
    if (simulation.value.err) {
      console.error("Simulation failed:", JSON.stringify(simulation.value.err));
      throw new Error("Simulation failed");
    }
    const signature = await rpc
      .sendTransaction(wire, { encoding: "base64", preflightCommitment: "confirmed" })
      .send();
    for (let attempt = 0; attempt < 120; attempt++) {
      const status = (await rpc.getSignatureStatuses([signature]).send()).value[0];
      if (status?.err) throw new Error("Transaction failed");
      if (
        status?.confirmationStatus === "confirmed" ||
        status?.confirmationStatus === "finalized"
      ) {
        changes++;
        console.log(label);
        return;
      }
      await new Promise((done) => setTimeout(done, 250));
    }
    throw new Error("Confirmation timed out; rerun to reconcile");
  };

  stage = "stable mint keypair";
  const mintPath = keyPath("AIRBAG_MINT_KEYPAIR_PATH", "airbag-ausdc-mint.json");
  try {
    await readFile(mintPath);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    const generated = await generateKeyPairSigner(true);
    const privateBytes = new Uint8Array(
      await crypto.subtle.exportKey("pkcs8", generated.keyPair.privateKey)
    ).slice(-32);
    const bytes = [...privateBytes, ...getAddressEncoder().encode(generated.address)];
    await mkdir(dirname(mintPath), { recursive: true });
    await writeFile(mintPath, JSON.stringify(bytes), { flag: "wx", mode: 0o600 });
  }
  const mint = await loadSigner(mintPath);
  stage = "mint validation";
  let mintData = await account(mint.address, TOKEN_PROGRAM_ADDRESS);
  if (!mintData) {
    await send("Create aUSDC mint", [
      getCreateAccountInstruction({
        payer: admin,
        newAccount: mint,
        lamports: await rpc.getMinimumBalanceForRentExemption(82n).send(),
        space: 82,
        programAddress: TOKEN_PROGRAM_ADDRESS,
      }),
      getInitializeMint2Instruction({
        mint: mint.address,
        decimals: 6,
        mintAuthority: admin.address,
      }),
    ]);
    mintData = (await account(mint.address, TOKEN_PROGRAM_ADDRESS))!;
  }
  const decodedMint = getMintDecoder().decode(mintData);
  if (
    mintData.length !== 82 ||
    !decodedMint.isInitialized ||
    decodedMint.decimals !== 6 ||
    !isSome(decodedMint.mintAuthority) ||
    decodedMint.mintAuthority.value !== admin.address
  )
    throw new Error("Mint configuration mismatch");
  const [faucetTokenAccount] = await findAssociatedTokenPda({
    owner: faucet.address,
    mint: mint.address,
    tokenProgram: TOKEN_PROGRAM_ADDRESS,
  });
  stage = "faucet token float";
  const existingFaucetTokenAccount = await account(faucetTokenAccount, TOKEN_PROGRAM_ADDRESS);
  const faucetBalance = existingFaucetTokenAccount
    ? BigInt((await rpc.getTokenAccountBalance(faucetTokenAccount).send()).value.amount)
    : 0n;
  const faucetFloat = faucetFloatNeeded(faucetBalance);
  if (!existingFaucetTokenAccount || faucetFloat > 0n) {
    await send("Fund faucet aUSDC float", [
      getCreateAssociatedTokenIdempotentInstruction({
        payer: admin,
        ata: faucetTokenAccount,
        owner: faucet.address,
        mint: mint.address,
      }),
      ...(faucetFloat > 0n
        ? [
            getMintToInstruction({
              mint: mint.address,
              token: faucetTokenAccount,
              mintAuthority: admin,
              amount: faucetFloat,
            }),
          ]
        : []),
    ]);
  }
  if (cluster === "localnet") {
    stage = "local faucet SOL float";
    const currentBalance = (await rpc.getBalance(faucet.address).send()).value;
    const solFloat = faucetLocalSolNeeded(cluster, currentBalance);
    if (solFloat > 0n)
      await send("Fund faucet local SOL", [
        getTransferSolInstruction({
          source: admin,
          destination: faucet.address,
          amount: solFloat,
        }),
      ]);
  }
  stage = "config";
  if (!(await account(addresses.config, addresses.program)))
    await send("Initialize config", [
      getInitializeConfigInstruction({
        payer: admin,
        config: addresses.config,
        systemProgram: SYSTEM_PROGRAM_ADDRESS,
        programData: addresses.programData,
        admin: admin.address,
        keeper: keeper.address,
        demoAuthority: demo.address,
      }),
    ]);
  const config = getConfigDecoder().decode((await account(addresses.config, addresses.program))!);
  if (
    config.discriminator !== 1 ||
    config.admin !== admin.address ||
    config.keeper !== keeper.address ||
    config.demoAuthority !== demo.address
  )
    throw new Error("Config authority mismatch");

  const pyth = [
    "7UVimffxr9ow1uXYxsr4LHAcV58mLzhmwaeKvJ1pjLiE",
    "APgzQGGdv2qCgBkX6aHVkrGePtBVDDg68GiqaM7rmtf5",
    "7odryi4WfoMFHtv2eubdMgP1pqQMmdiXSK1N2tqZ2nRH",
  ];
  const chainlink = [
    "99B2bTijsU6f1GCT73HmdR7HCFFjGMBcPZY6jZ96ynrR",
    "6PxBx93S8x3tno1TsFZwT5VqP8drrRCbCXygEXYNkFJe",
    "669U43LNHx7LsVj95uYksnhXUfWKDsdzVqev3V4Jpw3P",
  ];
  const feeds = [
    "ef0d8b6fda2ceba41da15d4095d1da392a0d2f8ed0c6c7bc0f4cfac8c280b56d",
    "e62df6c8b4a85fe1a67db44dc12de5db330f7ac66b72dc658afedf0f4a415b43",
    "ff61491a931112ddf1bd8147cd1b641375f79f5825126d665480874634fd0ace",
  ];
  for (const entry of addresses.assets) {
    stage = `asset ${entry.symbol}`;
    const { assetId, asset, tape } = entry;
    const vault = addresses.vaults[assetId === 3 ? 1 : 0]!.vault;
    const common = { admin, config: addresses.config, asset };
    const expectedAsset = {
      systemProgram: SYSTEM_PROGRAM_ADDRESS,
      assetId,
      kind: assetId === 3 ? 1 : 0,
      vault,
      tape,
      pythAccount: assetId === 3 ? SYSTEM_PROGRAM_ADDRESS : address(pyth[assetId]!),
      pythOwner:
        assetId === 3
          ? SYSTEM_PROGRAM_ADDRESS
          : address(
              assetId === 0
                ? "rec5EKMGg6MxZYaMdyBfgwp4d5rB9T1VQH5pJv5LtFJ"
                : "rec2HHDDnjLfj4kE7VyEtFA1HPGQLK33259532cRyHp"
            ),
      pythFeedId: assetId === 3 ? Array(32).fill(0) : [...Buffer.from(feeds[assetId]!, "hex")],
      chainlinkAccount: assetId === 3 ? SYSTEM_PROGRAM_ADDRESS : address(chainlink[assetId]!),
      chainlinkOwner:
        assetId === 3
          ? SYSTEM_PROGRAM_ADDRESS
          : address("HEvSKofvBgfaexv23kMabbYqxasxU3mQ4ibBMEmJWHny"),
    };
    if (!(await account(asset, addresses.program))) {
      await send(`Add ${entry.symbol} and volatility`, [
        getAddAssetInstruction({
          ...common,
          ...expectedAsset,
        }),
        getSetVolatilityInstruction({
          keeper,
          config: addresses.config,
          asset,
          volBps: [8000, 5000, 6500, 8000][assetId]!,
        }),
      ]);
    }
    const assetData = getAssetDecoder().decode((await account(asset, addresses.program))!);
    if (
      assetData.discriminator !== 2 ||
      assetData.assetId !== assetId ||
      assetData.vault !== vault ||
      assetData.tape !== tape ||
      assetData.kind !== expectedAsset.kind ||
      assetData.pythAccount !== expectedAsset.pythAccount ||
      assetData.pythOwner !== expectedAsset.pythOwner ||
      assetData.chainlinkAccount !== expectedAsset.chainlinkAccount ||
      assetData.chainlinkOwner !== expectedAsset.chainlinkOwner ||
      assetData.pythFeedId.some((byte, index) => byte !== expectedAsset.pythFeedId[index])
    )
      throw new Error("Asset mismatch");
    if (!(await account(tape, addresses.program)))
      await send(`Initialize ${entry.symbol} tape`, [
        getInitTapeInstruction({ ...common, tape, systemProgram: SYSTEM_PROGRAM_ADDRESS }),
      ]);
    const tapeData = (await account(tape, addresses.program))!;
    const decoded = getPriceTapeDecoder().decode(tapeData);
    if (decoded.discriminator !== 5 || decoded.assetId !== assetId)
      throw new Error("Tape mismatch");
    for (let remaining = tapeGrowthRemaining(tapeData.length); remaining > 0; remaining--)
      await send(`Grow ${entry.symbol} tape`, [getGrowTapeInstruction({ ...common, tape })]);
  }
  const [ownerTokenAccount] = await findAssociatedTokenPda({
    owner: admin.address,
    mint: mint.address,
    tokenProgram: TOKEN_PROGRAM_ADDRESS,
  });
  for (const { vaultId, vault, tokenAccount } of addresses.vaults) {
    stage = `vault ${vaultId}`;
    if (!(await account(vault, addresses.program)))
      await send(`Initialize vault ${vaultId}`, [
        getInitializeVaultInstruction({
          admin,
          config: addresses.config,
          vault,
          mintAccount: mint.address,
          tokenAccount,
          systemProgram: SYSTEM_PROGRAM_ADDRESS,
          tokenProgram: TOKEN_PROGRAM_ADDRESS,
          vaultId,
          mint: mint.address,
        }),
      ]);
    const value = getVaultDecoder().decode((await account(vault, addresses.program))!);
    if (
      value.discriminator !== 3 ||
      value.vaultId !== vaultId ||
      value.mint !== mint.address ||
      value.tokenAccount !== tokenAccount
    )
      throw new Error("Vault mismatch");
    const [lpPosition] = await findLpPositionPda({ vault, owner: admin.address });
    const lp = await account(lpPosition, addresses.program);
    if (lp) {
      const position = getLpPositionDecoder().decode(lp);
      if (
        position.discriminator !== 4 ||
        position.vault !== vault ||
        position.owner !== admin.address
      )
        throw new Error("LP mismatch");
    }
    if (seedDepositNeeded(lp !== null)) {
      const amount = vaultId === 0 ? 100_000_000_000n : 10_000_000_000n;
      // Mint and deposit together: an interrupted run cannot leave an unrecorded mint.
      await send(`Seed vault ${vaultId}`, [
        getCreateAssociatedTokenIdempotentInstruction({
          payer: admin,
          ata: ownerTokenAccount,
          owner: admin.address,
          mint: mint.address,
        }),
        getMintToInstruction({
          mint: mint.address,
          token: ownerTokenAccount,
          mintAuthority: admin,
          amount,
        }),
        getDepositInstruction({
          owner: admin,
          vault,
          lpPosition,
          ownerTokenAccount,
          vaultTokenAccount: tokenAccount,
          systemProgram: SYSTEM_PROGRAM_ADDRESS,
          tokenProgram: TOKEN_PROGRAM_ADDRESS,
          eventAuthority: addresses.eventAuthority,
          airbagProgram: addresses.program,
          amount,
        }),
      ]);
    }
  }
  stage = "deployment manifest";
  const manifest = {
    cluster,
    ...addresses,
    mint: mint.address,
    keeper: keeper.address,
    demoAuthority: demo.address,
    faucet: faucet.address,
  };
  const output = resolve(root, "deployments", `${cluster}.json`);
  const contents = `${JSON.stringify(manifest, null, 2)}\n`;
  await mkdir(dirname(output), { recursive: true });
  let previous: string | undefined;
  try {
    previous = await readFile(output, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  if (previous !== contents) await writeFile(output, contents);
  console.log(
    JSON.stringify(
      {
        config,
        vaults: await Promise.all(
          addresses.vaults.map(async (v) => ({
            ...getVaultDecoder().decode((await account(v.vault, addresses.program))!),
            balance: (await rpc.getTokenAccountBalance(v.tokenAccount).send()).value.amount,
          }))
        ),
        tapes: await Promise.all(
          addresses.assets.map(async (a) => {
            const data = (await account(a.tape, addresses.program))!;
            return { symbol: a.symbol, bytes: data.length, ...getPriceTapeDecoder().decode(data) };
          })
        ),
        faucet: {
          address: faucet.address,
          tokenBalance: (await rpc.getTokenAccountBalance(faucetTokenAccount).send()).value.amount,
          solBalance: (await rpc.getBalance(faucet.address).send()).value.toString(),
          targetTokenBalance: FAUCET_FLOAT_AMOUNT.toString(),
          localSolTarget: FAUCET_LOCAL_SOL_TARGET.toString(),
        },
      },
      (_, value) => (typeof value === "bigint" ? value.toString() : value),
      2
    )
  );
  const spent = before - (await rpc.getBalance(admin.address).send()).value;
  console.log(
    `${changes === 0 ? "No changes" : `${changes} transactions`}; SOL spent: ${Number(spent) / 1e9}; deployments/${cluster}.json`
  );
}

main().catch(() => {
  // RPC/library errors can contain credential-bearing URLs or keypair input.
  console.error(
    `Bootstrap failed at ${stage}. Check cluster, keypair paths, account state and local RPC availability; no endpoint or key data logged.`
  );
  process.exitCode = 1;
});
