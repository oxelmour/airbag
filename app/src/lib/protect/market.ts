import {
  AIRBAG_PROGRAM_ADDRESS,
  ASSET_DISCRIMINATOR,
  CONFIG_DISCRIMINATOR,
  PRICE_TAPE_DISCRIMINATOR,
  VAULT_DISCRIMINATOR,
  findAssetPda,
  findConfigPda,
  findPriceTapePda,
  findVaultPda,
  getAssetDecoder,
  getConfigDecoder,
  getPriceTapeDecoder,
  getVaultDecoder,
  localnetDeployment,
} from "@airbag/sdk";
import { getAddressDecoder } from "@solana/kit";
import { DEFAULT_PARAMETERS, type Parameters } from "./quote";

const LEGACY_PYTH = "rec5EKMGg6MxZYaMdyBfgwp4d5rB9T1VQH5pJv5LtFJ";
const CORE_PYTH = "rec2HHDDnjLfj4kE7VyEtFA1HPGQLK33259532cRyHp";
const CHAINLINK = "HEvSKofvBgfaexv23kMabbYqxasxU3mQ4ibBMEmJWHny";
const TOKEN_PROGRAM = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";

// Verified devnet accounts in docs/airbag-decisions.md; feed IDs also in T12 fixtures.
export const MARKETS = {
  SOL: {
    id: 0,
    entry: 150,
    pythAccount: "7UVimffxr9ow1uXYxsr4LHAcV58mLzhmwaeKvJ1pjLiE",
    pythOwner: LEGACY_PYTH,
    feedId: "ef0d8b6fda2ceba41da15d4095d1da392a0d2f8ed0c6c7bc0f4cfac8c280b56d",
    chainlinkAccount: "99B2bTijsU6f1GCT73HmdR7HCFFjGMBcPZY6jZ96ynrR",
  },
  BTC: {
    id: 1,
    entry: 100_000,
    pythAccount: "APgzQGGdv2qCgBkX6aHVkrGePtBVDDg68GiqaM7rmtf5",
    pythOwner: CORE_PYTH,
    feedId: "e62df6c8b4a85fe1a67db44dc12de5db330f7ac66b72dc658afedf0f4a415b43",
    chainlinkAccount: "6PxBx93S8x3tno1TsFZwT5VqP8drrRCbCXygEXYNkFJe",
  },
  ETH: {
    id: 2,
    entry: 3_000,
    pythAccount: "7odryi4WfoMFHtv2eubdMgP1pqQMmdiXSK1N2tqZ2nRH",
    pythOwner: CORE_PYTH,
    feedId: "ff61491a931112ddf1bd8147cd1b641375f79f5825126d665480874634fd0ace",
    chainlinkAccount: "669U43LNHx7LsVj95uYksnhXUfWKDsdzVqev3V4Jpw3P",
  },
  "DEMO-SOL": {
    id: 3,
    entry: 150,
    pythAccount: "",
    pythOwner: "",
    feedId: "",
    chainlinkAccount: "",
  },
} as const;
export type Market = keyof typeof MARKETS;
export type OraclePrice = {
  source: "Pyth" | "Chainlink" | "Demo tape";
  value: bigint;
  publishTime: number;
};
type RpcAccount = { owner: string; data: [string, "base64"]; executable: boolean };
export type MarketSnapshot = {
  prices: OraclePrice[];
  parameters: Parameters;
  volatilityOnChain: boolean;
  configOnChain: boolean;
  capacity?: { vaultValue: bigint; locked: bigint; lockedBySide: bigint[] };
  purchase?: {
    configAddress: string;
    assetAddress: string;
    asset: {
      assetId: number;
      kind: number;
      vault: string;
      pythAccount: string;
      chainlinkAccount: string;
      tape: string;
    };
    vaultAddress: string;
    vault: { vaultId: number; mint: string; tokenAccount: string };
  };
};

function bytes(
  account: RpcAccount | null | undefined,
  owner: string,
  discriminator?: number,
  length?: number
) {
  if (
    !account ||
    account.owner !== owner ||
    account.executable ||
    !Array.isArray(account.data) ||
    account.data[1] !== "base64"
  )
    throw new Error("Invalid account");
  const result = Uint8Array.from(atob(account.data[0]), (c) => c.charCodeAt(0));
  if (
    (discriminator !== undefined && result[0] !== discriminator) ||
    (length !== undefined && result.length !== length)
  )
    throw new Error("Invalid account data");
  return result;
}

function optional<T>(read: () => T): T | undefined {
  try {
    return read();
  } catch {
    return undefined;
  }
}

async function accounts(
  addresses: string[],
  fetcher: typeof fetch,
  signal: AbortSignal
): Promise<(RpcAccount | null)[]> {
  const response = await fetcher("/api/rpc", {
    method: "POST",
    headers: { "content-type": "application/json" },
    signal,
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "getMultipleAccounts",
      params: [addresses, { encoding: "base64", commitment: "confirmed" }],
    }),
  });
  if (!response.ok) throw new Error("Price polling unavailable. Retrying every 5 seconds.");
  const body = await response.json();
  if (
    body.error ||
    !Array.isArray(body.result?.value) ||
    body.result.value.length !== addresses.length
  )
    throw new Error("RPC did not return the requested accounts.");
  return body.result.value;
}

function normalize(value: bigint, shift: number) {
  if (!Number.isInteger(shift) || Math.abs(shift) > 38 || value <= 0n)
    throw new Error("Invalid price");
  const result = shift >= 0 ? value * 10n ** BigInt(shift) : value / 10n ** BigInt(-shift);
  if (result <= 0n || result > (1n << 64n) - 1n) throw new Error("Invalid price");
  return result;
}

function parseOracle(
  account: RpcAccount | null,
  source: "Pyth" | "Chainlink",
  owner: string,
  feedId: readonly number[]
): OraclePrice {
  const data = bytes(account, owner);
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const signature =
    source === "Pyth"
      ? [34, 241, 35, 99, 157, 126, 244, 205]
      : [96, 179, 69, 66, 128, 129, 73, 117];
  if (signature.some((v, i) => data[i] !== v)) throw new Error("Invalid oracle discriminator");
  if (source === "Pyth") {
    if (data.length < 133 || data[40] !== 1 || feedId.some((v, i) => data[i + 41] !== v))
      throw new Error("Invalid Pyth feed");
    return {
      source,
      value: normalize(view.getBigInt64(73, true), view.getInt32(89, true) + 8),
      publishTime: Number(view.getBigInt64(93, true)),
    };
  }
  if (data.length < 248) throw new Error("Truncated Chainlink feed");
  const answer = view.getBigUint64(216, true) + (view.getBigInt64(224, true) << 64n);
  return {
    source,
    value: normalize(answer, 8 - data[138]),
    publishTime: Number(view.getBigInt64(208, true)),
  };
}

function parseConfig(configAccount: RpcAccount | null | undefined) {
  const c = getConfigDecoder().decode(
    bytes(configAccount, AIRBAG_PROGRAM_ADDRESS, CONFIG_DISCRIMINATOR, getConfigDecoder().fixedSize)
  );
  if (
    c.premiumMarginBps < 1_000 ||
    c.premiumMarginBps > 5_000 ||
    c.exposureCapBps < 1_000 ||
    c.exposureCapBps > 5_000
  )
    throw new Error("Invalid parameters");
  return c;
}

function parseAsset(
  assetAccount: RpcAccount | null | undefined,
  market: Market,
  vaultAddress: string,
  tapeAddress: string
) {
  const definition = MARKETS[market];
  const isDemo = market === "DEMO-SOL";
  const a = getAssetDecoder().decode(
    bytes(assetAccount, AIRBAG_PROGRAM_ADDRESS, ASSET_DISCRIMINATOR, getAssetDecoder().fixedSize)
  );
  if (
    a.assetId !== definition.id ||
    a.kind !== (isDemo ? 1 : 0) ||
    a.vault !== vaultAddress ||
    a.tape !== tapeAddress ||
    a.volatilityBps < 4_000 ||
    a.volatilityBps > 20_000
  )
    throw new Error("Invalid asset");
  return a;
}

function parseDemoPrice(account: RpcAccount | null) {
  const data = bytes(account, AIRBAG_PROGRAM_ADDRESS, PRICE_TAPE_DISCRIMINATOR, 18 + 2_048 * 16);
  const tape = getPriceTapeDecoder().decode(data);
  if (tape.assetId !== 3 || tape.count === 0 || tape.count > 2_048 || tape.head >= 2_048)
    throw new Error("Invalid demo tape");
  const offset = 18 + ((tape.head + 2_047) % 2_048) * 16;
  const view = new DataView(data.buffer);
  const value = view.getBigUint64(offset, true);
  if (data[offset + 12] !== 2 || value === 0n) throw new Error("Invalid demo price");
  return { source: "Demo tape" as const, value, publishTime: view.getUint32(offset + 8, true) };
}

export async function readMarket(
  market: Market,
  fetcher: typeof fetch = fetch,
  signal = AbortSignal.timeout(4_000)
): Promise<MarketSnapshot> {
  const definition = MARKETS[market];
  const isDemo = market === "DEMO-SOL";
  const [[configAddress], [assetAddress], [vaultAddress], [tapeAddress]] = await Promise.all([
    findConfigPda(),
    findAssetPda({ assetId: definition.id }),
    findVaultPda({ vaultId: isDemo ? 1 : 0 }),
    findPriceTapePda({ assetId: definition.id }),
  ]);
  const [configAccount, assetAccount, vaultAccount] = await accounts(
    [configAddress, assetAddress, vaultAddress],
    fetcher,
    signal
  );
  const config = optional(() => parseConfig(configAccount));
  const asset = optional(() => parseAsset(assetAccount, market, vaultAddress, tapeAddress));
  const parameters: Parameters = {
    ...DEFAULT_PARAMETERS,
    ...(config
      ? {
          marginBps: config.premiumMarginBps,
          exposureCapBps: config.exposureCapBps,
          minDistanceBps: config.minDistanceBps,
          maxStalenessSecs: Number(config.maxStalenessSecs),
          activationDelaySecs: Number(config.activationDelaySecs),
          maxPayout: config.maxPayout,
          minPremium: config.minPremium,
          minWindowSecs: Number(config.minWindowSecs),
          maxWindowSecs: Number(config.maxWindowSecs),
          demoWindowSecs: Number(config.demoWindowSecs),
          paused: config.paused,
        }
      : {}),
    volBps: asset?.volatilityBps ?? DEFAULT_PARAMETERS.volBps,
  };
  const vault = optional(() => {
    const v = getVaultDecoder().decode(
      bytes(vaultAccount, AIRBAG_PROGRAM_ADDRESS, VAULT_DISCRIMINATOR, getVaultDecoder().fixedSize)
    );
    if (v.vaultId !== (isDemo ? 1 : 0)) throw new Error("Invalid vault");
    return v;
  });
  const feedAddresses = isDemo
    ? [tapeAddress]
    : [
        asset?.pythAccount ?? definition.pythAccount,
        asset?.chainlinkAccount ?? definition.chainlinkAccount,
      ];
  const values = await accounts(
    [...feedAddresses, ...(vault ? [vault.tokenAccount] : [])],
    fetcher,
    signal
  );
  const prices: OraclePrice[] = [];
  if (isDemo) {
    const price = optional(() => parseDemoPrice(values[0]));
    if (price) prices.push(price);
  } else {
    const feedId =
      asset?.pythFeedId ?? (definition.feedId.match(/../g) ?? []).map((v) => parseInt(v, 16));
    const pyth = optional(() =>
      parseOracle(values[0], "Pyth", asset?.pythOwner ?? definition.pythOwner, feedId)
    );
    const chainlink = optional(() =>
      parseOracle(values[1], "Chainlink", asset?.chainlinkOwner ?? CHAINLINK, [])
    );
    if (pyth) prices.push(pyth);
    if (chainlink) prices.push(chainlink);
  }
  const capacity =
    vault &&
    optional(() => {
      const data = bytes(values[feedAddresses.length], TOKEN_PROGRAM, undefined, 165);
      const decodeAddress = getAddressDecoder();
      if (
        decodeAddress.decode(data.subarray(0, 32)) !== vault.mint ||
        decodeAddress.decode(data.subarray(32, 64)) !== vaultAddress
      )
        throw new Error("Invalid custody account");
      return {
        vaultValue: new DataView(data.buffer).getBigUint64(64, true),
        locked: vault.locked,
        lockedBySide: vault.lockedByAssetSide[definition.id],
      };
    });
  const purchase =
    config && asset && vault && capacity && vault.mint === localnetDeployment.mint
      ? {
          configAddress,
          assetAddress,
          asset: {
            assetId: asset.assetId,
            kind: asset.kind,
            vault: asset.vault,
            pythAccount: asset.pythAccount,
            chainlinkAccount: asset.chainlinkAccount,
            tape: asset.tape,
          },
          vaultAddress,
          vault: {
            vaultId: vault.vaultId,
            mint: vault.mint,
            tokenAccount: vault.tokenAccount,
          },
        }
      : undefined;
  return {
    prices,
    parameters,
    volatilityOnChain: !!asset,
    configOnChain: !!config,
    capacity,
    purchase,
  };
}

// Same freshness and tie-break rules as buy_cover::oracle_spot. Future prices are invalid.
export function freshPrice(
  prices: OraclePrice[],
  now: number,
  maxAge = 120
): OraclePrice | undefined {
  return prices
    .filter((p) => p.publishTime >= 0 && p.publishTime <= now && now - p.publishTime <= maxAge)
    .reduce<OraclePrice | undefined>(
      (latest, p) => (!latest || p.publishTime > latest.publishTime ? p : latest),
      undefined
    );
}

/** Landing reads all feeds, asset volatility and config in one request. */
export async function readLandingMarkets(fetcher: typeof fetch = fetch) {
  const markets = Object.keys(MARKETS) as Market[];
  const definitions = await Promise.all(
    markets.map(async (market) => {
      const id = MARKETS[market].id;
      const [[asset], [vault], [tape]] = await Promise.all([
        findAssetPda({ assetId: id }),
        findVaultPda({ vaultId: market === "DEMO-SOL" ? 1 : 0 }),
        findPriceTapePda({ assetId: id }),
      ]);
      return { market, asset, vault, tape };
    })
  );
  const [configAddress] = await findConfigPda();
  const feeds = markets
    .filter((market) => market !== "DEMO-SOL")
    .flatMap((market) => [MARKETS[market].pythAccount, MARKETS[market].chainlinkAccount]);
  const values = await accounts(
    [...feeds, ...definitions.map((d) => d.asset), configAddress, definitions[3].tape],
    fetcher,
    AbortSignal.timeout(8_000)
  );
  const config = optional(() => parseConfig(values[10]));
  return Object.fromEntries(
    definitions.map((definition, index) => {
      const { market, vault, tape } = definition;
      const asset = optional(() => parseAsset(values[6 + index], market, vault, tape));
      const prices: OraclePrice[] = [];
      if (market === "DEMO-SOL") {
        const price = optional(() => parseDemoPrice(values[11]));
        if (price) prices.push(price);
      } else {
        const definition = MARKETS[market];
        const feedId = (definition.feedId.match(/../g) ?? []).map((v) => parseInt(v, 16));
        const pyth = optional(() =>
          parseOracle(values[index * 2], "Pyth", definition.pythOwner, feedId)
        );
        const chainlink = optional(() =>
          parseOracle(values[index * 2 + 1], "Chainlink", CHAINLINK, [])
        );
        if (pyth) prices.push(pyth);
        if (chainlink) prices.push(chainlink);
      }
      return [
        market,
        {
          prices,
          volatilityOnChain: !!asset,
          parameters: {
            ...DEFAULT_PARAMETERS,
            volBps: asset?.volatilityBps ?? DEFAULT_PARAMETERS.volBps,
            marginBps: config?.premiumMarginBps ?? DEFAULT_PARAMETERS.marginBps,
            minPremium: config?.minPremium ?? DEFAULT_PARAMETERS.minPremium,
          },
        },
      ];
    })
  ) as Record<Market, Pick<MarketSnapshot, "prices" | "parameters" | "volatilityOnChain">>;
}

export function pollMarket(options: {
  market: Market;
  onUpdate: (snapshot: MarketSnapshot) => void;
  onError: (message: string) => void;
  fetcher?: typeof fetch;
  visibility: Pick<Document, "hidden" | "addEventListener" | "removeEventListener">;
}) {
  const controller = new AbortController();
  let inFlight = false;
  async function refresh() {
    if (controller.signal.aborted || options.visibility.hidden || inFlight) return;
    inFlight = true;
    try {
      const snapshot = await readMarket(
        options.market,
        options.fetcher,
        AbortSignal.any([controller.signal, AbortSignal.timeout(4_000)])
      );
      if (!controller.signal.aborted) options.onUpdate(snapshot);
    } catch {
      if (!controller.signal.aborted)
        options.onError("Price polling unavailable. Retrying every 5 seconds.");
    } finally {
      inFlight = false;
    }
  }
  void refresh();
  const timer = setInterval(() => void refresh(), 5_000);
  options.visibility.addEventListener("visibilitychange", refresh);
  return () => {
    controller.abort();
    clearInterval(timer);
    options.visibility.removeEventListener("visibilitychange", refresh);
  };
}
