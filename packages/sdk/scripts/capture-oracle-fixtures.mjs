// Capture real Pyth and Chainlink devnet oracle accounts as test fixtures.
// Usage: SOLANA_RPC_URL=https://api.devnet.solana.com node scripts/capture-oracle-fixtures.mjs
// Rerunning overwrites the fixtures with fresh data.
// Layouts below were verified against live devnet accounts on 2026-12-03:
// - Pyth PriceUpdateV2: discriminator(8) + write_authority(32) +
//   verification_level(1) + feed_id(32) + price(i64) + conf(u64) +
//   exponent(i32) + publish_time(i64) + prev_publish_time(i64) +
//   ema_price(i64) + ema_conf(u64) + posted_slot(u64). The SOL account's
//   feed_id matches the documented SOL/USD feed id.
// - Chainlink feed: discriminator(8) + version(1) + state(1) + owner(32) +
//   proposed_owner(32) + writer(32) + description(32, ASCII) + decimals(1) +
//   flagging_threshold(u32) + latest_round(u32) + latest_aggregator_round_id(u32)
//   + reserved(49) + slot(u64) + timestamp(i64) + answer(i128). The SOL
//   account decodes to ~$70.93 at capture time, matching Pyth.
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const RPC_URL = process.env.SOLANA_RPC_URL ?? "https://api.devnet.solana.com";
const OUT_DIR = join(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  "..",
  "programs",
  "airbag",
  "tests",
  "fixtures"
);

const PYTH_LEGACY_OWNER = "rec5EKMGg6MxZYaMdyBfgwp4d5rB9T1VQH5pJv5LtFJ";
const PYTH_CORE_OWNER = "rec2HHDDnjLfj4kE7VyEtFA1HPGQLK33259532cRyHp";
const CHAINLINK_OWNER = "HEvSKofvBgfaexv23kMabbYqxasxU3mQ4ibBMEmJWHny";

const ACCOUNTS = [
  {
    oracle: "pyth",
    asset: "SOL",
    address: "7UVimffxr9ow1uXYxsr4LHAcV58mLzhmwaeKvJ1pjLiE",
    owner: PYTH_LEGACY_OWNER,
  },
  {
    oracle: "pyth",
    asset: "BTC",
    address: "APgzQGGdv2qCgBkX6aHVkrGePtBVDDg68GiqaM7rmtf5",
    owner: PYTH_CORE_OWNER,
  },
  {
    oracle: "pyth",
    asset: "ETH",
    address: "7odryi4WfoMFHtv2eubdMgP1pqQMmdiXSK1N2tqZ2nRH",
    owner: PYTH_CORE_OWNER,
  },
  {
    oracle: "chainlink",
    asset: "SOL",
    address: "99B2bTijsU6f1GCT73HmdR7HCFFjGMBcPZY6jZ96ynrR",
    owner: CHAINLINK_OWNER,
  },
  {
    oracle: "chainlink",
    asset: "BTC",
    address: "6PxBx93S8x3tno1TsFZwT5VqP8drrRCbCXygEXYNkFJe",
    owner: CHAINLINK_OWNER,
  },
  {
    oracle: "chainlink",
    asset: "ETH",
    address: "669U43LNHx7LsVj95uYksnhXUfWKDsdzVqev3V4Jpw3P",
    owner: CHAINLINK_OWNER,
  },
];

// Plausible price bands (USD) used as a sanity check on the decoded reference.
const BANDS = { SOL: [10, 1000], BTC: [10000, 500000], ETH: [500, 50000] };

// Same owner/discriminator and minimum serialized lengths as the program parser.
const LAYOUTS = {
  pyth: {
    discriminator: Buffer.from([34, 241, 35, 99, 157, 126, 244, 205]),
    minimumLength: 133,
  },
  chainlink: {
    discriminator: Buffer.from([0x60, 0xb3, 0x45, 0x42, 0x80, 0x81, 0x49, 0x75]),
    minimumLength: 248,
  },
};

// Format a scaled integer as a decimal string: value * 10^exponent.
function toDecimalString(value, exponent) {
  const negative = value < 0n;
  const digits = (negative ? -value : value).toString();
  if (exponent >= 0) return (negative ? "-" : "") + digits + "0".repeat(exponent);
  const point = digits.length + exponent;
  if (point > 0) {
    return (negative ? "-" : "") + digits.slice(0, point) + "." + digits.slice(point);
  }
  return (negative ? "-" : "") + "0." + "0".repeat(-point) + digits;
}

function readI64(view, offset) {
  return view.getBigInt64(offset, true);
}

function readU64(view, offset) {
  return view.getBigUint64(offset, true);
}

function readI128(view, offset) {
  const low = view.getBigUint64(offset, true);
  const high = view.getBigInt64(offset + 8, true);
  return (high << 64n) | low;
}

function decodePyth(data) {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const feedId = Buffer.from(data.subarray(41, 73)).toString("hex");
  const price = readI64(view, 73);
  const conf = readU64(view, 81);
  const exponent = view.getInt32(89, true);
  const publishTime = readI64(view, 93);
  const emaPrice = readI64(view, 109);
  return {
    feed_id: `0x${feedId}`,
    price: price.toString(),
    conf: conf.toString(),
    exponent,
    publish_time: Number(publishTime),
    ema_price: emaPrice.toString(),
    price_decimal: toDecimalString(price, exponent),
  };
}

function decodeChainlink(data) {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const description = Buffer.from(data.subarray(106, 138))
    .toString("utf8")
    .replaceAll("\0", "")
    .trim();
  const decimals = data[138];
  const latestRound = view.getUint32(143, true);
  const latestAggregatorRoundId = view.getUint32(147, true);
  const slot = readU64(view, 200);
  const timestamp = readI64(view, 208);
  const answer = readI128(view, 216);
  return {
    description,
    decimals,
    latest_round: latestRound,
    latest_aggregator_round_id: latestAggregatorRoundId,
    slot: slot.toString(),
    timestamp: Number(timestamp),
    answer: answer.toString(),
    price_decimal: toDecimalString(answer, -decimals),
  };
}

async function fetchAccount(address) {
  const res = await fetch(RPC_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "getAccountInfo",
      params: [address, { encoding: "base64" }],
    }),
  });
  if (!res.ok) throw new Error(`RPC HTTP ${res.status} for ${address}`);
  const json = await res.json();
  if (json.error) throw new Error(`RPC error for ${address}: ${json.error.message}`);
  const value = json.result?.value;
  if (!value) throw new Error(`Account not found: ${address}`);
  return value;
}

async function main() {
  await mkdir(OUT_DIR, { recursive: true });
  for (const account of ACCOUNTS) {
    const value = await fetchAccount(account.address);
    const data = Buffer.from(value.data[0], "base64");
    const layout = LAYOUTS[account.oracle];
    if (value.owner !== account.owner) throw new Error(`Invalid ${account.oracle} owner`);
    if (!data.subarray(0, 8).equals(layout.discriminator)) {
      throw new Error(`Invalid ${account.oracle} discriminator`);
    }
    if (data.length < layout.minimumLength) throw new Error(`Truncated ${account.oracle} account`);
    if (account.oracle === "pyth" && data[40] !== 1) {
      throw new Error("Pyth account is not fully verified");
    }
    const reference = account.oracle === "pyth" ? decodePyth(data) : decodeChainlink(data);
    const price = Number(reference.price_decimal);
    const [low, high] = BANDS[account.asset];
    if (!Number.isFinite(price) || price < low || price > high) {
      throw new Error(
        `Implausible ${account.oracle} ${account.asset} price: ${reference.price_decimal}`
      );
    }
    const fixture = {
      oracle: account.oracle,
      asset: account.asset,
      address: account.address,
      owner: value.owner,
      lamports: value.lamports,
      data_base64: value.data[0],
      captured_at: new Date().toISOString(),
      reference,
    };
    const name = `${account.oracle}-${account.asset.toLowerCase()}.json`;
    await writeFile(join(OUT_DIR, name), JSON.stringify(fixture, null, 2) + "\n");
    console.log(`${name}: ${account.asset} $${reference.price_decimal}`);
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
