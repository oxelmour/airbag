// Generator for the premium golden vectors in `../src/golden-vectors.json`.
//
// Run from the repo root of the sdk package:
//   node scripts/generate-golden-vectors.mjs
//
// It is deterministic: same input, same output, byte for byte. It uses only
// Node builtins, no dependencies, no clock, no randomness.
//
// Formula (spec #1, issue #17):
//   T       = window_secs / 31_536_000            (years)
//   sigma   = vol_bps / 10_000                    (annual volatility)
//   d       = |ln(spot / limit)| / (sigma * sqrt(T))
//   P       = 2 * (1 - Phi(d)), clamped to [0, 1] (touch probability)
//   premium = ceil(P * payout * (10_000 + margin_bps) / 10_000)
//   premium = max(premium, MIN_PREMIUM)
//
// Units:
//   spot, limit: USD x 1e8 (e.g. SOL $150 -> 15_000_000_000)
//   payout, premium: aUSDC base units, 6 decimals (1 aUSDC = 1_000_000)
//   vol_bps: annual volatility in basis points (40% -> 4000, 200% -> 20000)
//   margin_bps: premium margin in basis points (25% -> 2500)
//   MIN_PREMIUM = 100_000 base units = 0.10 aUSDC (spec #1, user story 26)
//
// Phi is the standard normal CDF, computed with the Abramowitz-Stegun
// erf approximation (7.1.26, |error| <= 1.5e-7). The on-chain program uses
// fixed point and must match these premiums within 0.01 aUSDC (spec #1).
// The `probability` field is reference only; `premium` is the value both
// the Rust and TypeScript premium functions must match.

import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const SECONDS_PER_YEAR = 31_536_000;
const MIN_PREMIUM = 100_000; // 0.10 aUSDC in base units

// Spot prices, USD x 1e8. Round reference prices, not live oracle data.
const SPOTS = {
  SOL: 15_000_000_000, // $150
  BTC: 9_000_000_000_000, // $90,000
  ETH: 300_000_000_000, // $3,000
};

// Preset windows from spec #1 (15M, 1H, 4H, 24H, 3D, 7D), in seconds.
const WINDOWS = {
  "15M": 900,
  "1H": 3600,
  "4H": 14400,
  "24H": 86400,
  "3D": 259200,
  "7D": 604800,
};

const AUSDC = 1_000_000; // base units per aUSDC

// Abramowitz-Stegun 7.1.26.
function erf(x) {
  const sign = x < 0 ? -1 : 1;
  const ax = Math.abs(x);
  const t = 1 / (1 + 0.3275911 * ax);
  const y =
    1 -
    (((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) *
      t +
      0.254829592) *
      t *
      Math.exp(-ax * ax));
  return sign * y;
}

function normCdf(x) {
  return 0.5 * (1 + erf(x / Math.SQRT2));
}

function premiumFor(input) {
  const { spot, limit, window_secs, payout, vol_bps, margin_bps } = input;
  const years = window_secs / SECONDS_PER_YEAR;
  const sigma = vol_bps / 10_000;
  const d = Math.abs(Math.log(spot / limit)) / (sigma * Math.sqrt(years));
  const probability = Math.min(1, Math.max(0, 2 * (1 - normCdf(d))));
  const raw = Math.ceil(
    (probability * payout * (10_000 + margin_bps)) / 10_000,
  );
  const premium = Math.max(raw, MIN_PREMIUM);
  return { probability, premium };
}

// Limit from a distance in whole percent. Long covers sit below spot,
// short covers sit above spot, so the limit is always that far away.
function limitFor(spot, side, distancePct) {
  const factor = side === "long" ? 100 - distancePct : 100 + distancePct;
  return Math.round((spot * factor) / 100);
}

function makeVector(id, asset, side, window, distancePct, payoutAusdc, volBps, marginBps) {
  const spot = SPOTS[asset];
  const input = {
    id,
    asset,
    spot,
    limit: limitFor(spot, side, distancePct),
    side,
    window_secs: WINDOWS[window],
    payout: payoutAusdc * AUSDC,
    vol_bps: volBps,
    margin_bps: marginBps,
  };
  const { probability, premium } = premiumFor(input);
  return { ...input, premium, probability };
}

function buildVectors() {
  const vectors = [];

  // A. Typical cases: every asset, both sides, every preset window.
  //    5% distance, 100% vol, 100 aUSDC payout, 25% margin. (36)
  for (const asset of ["SOL", "BTC", "ETH"]) {
    for (const side of ["long", "short"]) {
      for (const window of ["15M", "1H", "4H", "24H", "3D", "7D"]) {
        vectors.push(
          makeVector(
            `${asset.toLowerCase()}-${side}-${window.toLowerCase()}-5pct`,
            asset,
            side,
            window,
            5,
            100,
            10_000,
            2500,
          ),
        );
      }
    }
  }

  // B. Distances 1% to 30%: SOL, both sides, 4H, 10 aUSDC payout. (10)
  for (const side of ["long", "short"]) {
    for (const distancePct of [1, 2, 10, 20, 30]) {
      vectors.push(
        makeVector(
          `sol-${side}-4h-${distancePct}pct`,
          "SOL",
          side,
          "4H",
          distancePct,
          10,
          10_000,
          2500,
        ),
      );
    }
  }

  // C. Volatility bounds 40% and 200%: every asset, long, 24H. (6)
  for (const asset of ["SOL", "BTC", "ETH"]) {
    for (const volBps of [4000, 20_000]) {
      vectors.push(
        makeVector(
          `${asset.toLowerCase()}-long-24h-5pct-vol${volBps / 100}pct`,
          asset,
          "long",
          "24H",
          5,
          100,
          volBps,
          2500,
        ),
      );
    }
  }

  // D. Payouts 1 to 1,000 aUSDC: SOL, long, 24H. (3)
  for (const payoutAusdc of [1, 10, 1000]) {
    vectors.push(
      makeVector(
        `sol-long-24h-5pct-payout${payoutAusdc}`,
        "SOL",
        "long",
        "24H",
        5,
        payoutAusdc,
        10_000,
        2500,
      ),
    );
  }

  // E. Minimum-premium floor: far limit, short window, low vol, tiny
  //    payout. All of these must price at exactly MIN_PREMIUM. (6)
  for (const asset of ["SOL", "BTC", "ETH"]) {
    for (const side of ["long", "short"]) {
      vectors.push(
        makeVector(
          `${asset.toLowerCase()}-${side}-15m-30pct-floor`,
          asset,
          side,
          "15M",
          30,
          1,
          4000,
          2500,
        ),
      );
    }
  }

  // F. Near-limit, long window, high vol, max payout. (6)
  for (const asset of ["SOL", "BTC", "ETH"]) {
    for (const side of ["long", "short"]) {
      vectors.push(
        makeVector(
          `${asset.toLowerCase()}-${side}-7d-1pct-payout1000`,
          asset,
          side,
          "7D",
          1,
          1000,
          20_000,
          2500,
        ),
      );
    }
  }

  // G. Margin bounds 10% and 50% (default 25% is covered in section A). (2)
  for (const marginBps of [1000, 5000]) {
    vectors.push(
      makeVector(
        `sol-long-24h-5pct-margin${marginBps / 100}pct`,
        "SOL",
        "long",
        "24H",
        5,
        100,
        10_000,
        marginBps,
      ),
    );
  }

  return vectors;
}

const vectors = buildVectors();
const ids = new Set(vectors.map((v) => v.id));
if (ids.size !== vectors.length) {
  throw new Error("duplicate vector id");
}

const doc = {
  $schema: "https://json.schemastore.org/json",
  description:
    "Premium golden vectors. One shared file of input/expected-premium pairs that both the Rust and TypeScript premium functions must match (spec #1, issue #17). Generated by scripts/generate-golden-vectors.mjs; do not edit by hand, re-run the generator.",
  formula:
    "T = window_secs / 31536000; sigma = vol_bps / 10000; d = |ln(spot/limit)| / (sigma * sqrt(T)); P = 2 * (1 - Phi(d)) clamped to [0, 1]; premium = max(ceil(P * payout * (10000 + margin_bps) / 10000), 100000)",
  units: {
    spot: "USD x 1e8",
    limit: "USD x 1e8",
    payout: "aUSDC base units (6 decimals, 1 aUSDC = 1000000)",
    premium: "aUSDC base units (6 decimals)",
    vol_bps: "annual volatility in basis points (4000 = 40%)",
    margin_bps: "premium margin in basis points (2500 = 25%)",
  },
  min_premium: MIN_PREMIUM,
  generator: "scripts/generate-golden-vectors.mjs",
  vectors,
};

const outPath = join(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "src",
  "golden-vectors.json",
);
writeFileSync(outPath, `${JSON.stringify(doc, null, 2)}\n`);
console.log(`wrote ${vectors.length} vectors to ${outPath}`);
