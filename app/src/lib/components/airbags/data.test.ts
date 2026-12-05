import {
  AIRBAG_PROGRAM_ADDRESS,
  COVER_DISCRIMINATOR,
  PRICE_TAPE_DISCRIMINATOR,
  getCoverEncoder,
  type CoverArgs,
  localnetDeployment,
} from "@airbag/sdk";
import { address } from "@solana/kit";
import { describe, expect, it, vi } from "vitest";
import {
  addTapeState,
  decodeCoverAccount,
  decodeTape,
  fetchChainTime,
  fetchKeeperData,
  mergeCovers,
  summarize,
  type Cover,
  type KeeperCover,
} from "./data";

const owner = "3fFkxEvGUMBQs9G56AYpmf3yWgiNGAyfubfaAywazAvf";
const sol = localnetDeployment.assets[0]!;
const mainVault = localnetDeployment.vaults[0]!;

function base64(bytes: Uint8Array) {
  return btoa(String.fromCharCode(...bytes));
}

function tapeAccount(
  assetId: number,
  entries: { price: bigint; ts: number; source?: number }[],
  head = entries.length
) {
  const bytes = new Uint8Array(18 + 16 * 2_048);
  const view = new DataView(bytes.buffer);
  bytes[0] = PRICE_TAPE_DISCRIMINATOR;
  bytes[1] = assetId;
  view.setUint16(2, head, true);
  view.setUint16(4, entries.length, true);
  entries.forEach((entry, index) => {
    const offset = 18 + index * 16;
    view.setBigUint64(offset, entry.price, true);
    view.setUint32(offset + 8, entry.ts, true);
    bytes[offset + 12] = entry.source ?? 0;
  });
  return {
    owner: AIRBAG_PROGRAM_ADDRESS,
    executable: false,
    data: [base64(bytes), "base64"],
  };
}

const long = { side: "long" as const, limit: 14_000_000_000n, startTs: 100n, expiryTs: 200n };
const short = { ...long, side: "short" as const };

describe("price tape", () => {
  it("reads the latest price, not the highest or the first", () => {
    const tape = decodeTape(
      tapeAccount(0, [
        { price: 15_000_000_000n, ts: 100 },
        { price: 14_800_000_000n, ts: 110 },
      ]),
      0,
      120
    );
    expect(tape.currentPrice).toBe(14_800_000_000n);
    expect(tape.currentPriceTs).toBe(110);
  });

  it("has no price for an empty tape or a future-dated one", () => {
    expect(decodeTape(tapeAccount(0, []), 0, 120).currentPrice).toBeUndefined();
    expect(
      decodeTape(tapeAccount(0, [{ price: 14_000_000_000n, ts: 500 }]), 0, 120).currentPrice
    ).toBeUndefined();
  });

  it("matches the program's touch rule: long at or below the limit, short at or above", () => {
    const atLimit = decodeTape(tapeAccount(0, [{ price: 14_000_000_000n, ts: 150 }]), 0, 160);
    expect(atLimit.touches(long)).toBe(true);
    expect(atLimit.touches(short)).toBe(true);
    const above = decodeTape(tapeAccount(0, [{ price: 14_100_000_000n, ts: 150 }]), 0, 160);
    expect(above.touches(long)).toBe(false);
    expect(above.touches(short)).toBe(true);
    const below = decodeTape(tapeAccount(0, [{ price: 13_900_000_000n, ts: 150 }]), 0, 160);
    expect(below.touches(long)).toBe(true);
    expect(below.touches(short)).toBe(false);
  });

  it("ignores touches outside the cover window or after the chain clock", () => {
    const entry = (ts: number) => tapeAccount(0, [{ price: 13_000_000_000n, ts }]);
    expect(decodeTape(entry(99), 0, 300).touches(long)).toBe(false);
    expect(decodeTape(entry(201), 0, 300).touches(long)).toBe(false);
    expect(decodeTape(entry(200), 0, 300).touches(long)).toBe(true);
    expect(decodeTape(entry(150), 0, 140).touches(long)).toBe(false);
  });

  it("ignores entries with a source the program does not know", () => {
    const tape = decodeTape(
      tapeAccount(0, [{ price: 13_000_000_000n, ts: 150, source: 7 }]),
      0,
      160
    );
    expect(tape.touches(long)).toBe(false);
  });

  it("rejects an account of the wrong kind or asset", () => {
    expect(() => decodeTape(tapeAccount(1, []), 0, 1)).toThrow();
    expect(() => decodeTape({ owner, executable: false, data: ["", "base64"] }, 0, 1)).toThrow();
  });
});

function coverAccount(overrides: Partial<CoverArgs> = {}) {
  const args: CoverArgs = {
    owner: address(owner),
    assetId: 0,
    vault: address(mainVault.vault),
    side: 0,
    limit: 14_000_000_000n,
    payout: 60_000_000n,
    premium: 1_000_000n,
    startTs: 100n,
    expiryTs: 200n,
    state: 0,
    demoWickSimulated: false,
    bump: 255,
    ...overrides,
  };
  const bytes = getCoverEncoder().encode(args);
  expect(bytes[0]).toBe(COVER_DISCRIMINATOR);
  return {
    owner: AIRBAG_PROGRAM_ADDRESS,
    executable: false,
    data: [base64(bytes as Uint8Array), "base64"],
  };
}

describe("cover account", () => {
  it("decodes an owned cover with its vault and market", () => {
    const cover = decodeCoverAccount(sol.tape, coverAccount(), owner);
    expect(cover).toMatchObject({
      owner,
      vault: mainVault.vault,
      asset: "SOL",
      side: "long",
      payout: 60_000_000n,
    });
  });

  it("drops covers of another owner, an unknown vault or a zero payout", () => {
    expect(
      decodeCoverAccount(sol.tape, coverAccount({ owner: sol.asset as never }), owner)
    ).toBeUndefined();
    expect(
      decodeCoverAccount(sol.tape, coverAccount({ vault: sol.asset as never }), owner)
    ).toBeUndefined();
    expect(decodeCoverAccount(sol.tape, coverAccount({ payout: 0n }), owner)).toBeUndefined();
  });
});

function rpcReturning(result: unknown) {
  return vi.fn(async () => new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result })));
}

describe("chain time", () => {
  it("reads unix_timestamp from the Clock sysvar through the existing RPC allowlist", async () => {
    const bytes = new Uint8Array(40);
    new DataView(bytes.buffer).setBigInt64(32, 1_796_437_275n, true);
    const fetcher = rpcReturning({ value: { data: [base64(bytes), "base64"] } });

    expect(await fetchChainTime(fetcher as never)).toBe(1_796_437_275);
    const body = JSON.parse(
      (fetcher.mock.calls[0] as unknown as [string, RequestInit])[1].body as string
    );
    expect(body.method).toBe("getAccountInfo");
  });
});

describe("tape state on covers", () => {
  it("marks a touched open cover claimable and measures the distance of an untouched one", async () => {
    const open = decodeCoverAccount(sol.tape, coverAccount(), owner)!;
    const touched = addTapeState(
      [open],
      160,
      rpcReturning({ value: [tapeAccount(0, [{ price: 13_900_000_000n, ts: 150 }])] }) as never
    );
    expect((await touched)[0]).toMatchObject({ state: "claimable", distanceBps: 0 });

    const near = await addTapeState(
      [open],
      160,
      rpcReturning({ value: [tapeAccount(0, [{ price: 14_700_000_000n, ts: 150 }])] }) as never
    );
    expect(near[0]).toMatchObject({ state: "active", distanceBps: 500, distanceMeter: 0.5 });
  });

  it("keeps a cover visible without a price when its tape is unreadable", async () => {
    const open = decodeCoverAccount(sol.tape, coverAccount(), owner)!;
    const [cover] = await addTapeState([open], 160, rpcReturning({ value: [null] }) as never);
    expect(cover).toMatchObject({ state: "active" });
    expect(cover!.currentPrice).toBeUndefined();
  });
});

function keeperFetch(routes: Record<string, unknown>) {
  return vi.fn(async (url: string) => {
    const path = new URL(url).pathname;
    if (!(path in routes)) throw new TypeError("fetch failed");
    return new Response(JSON.stringify(routes[path]));
  });
}

const healthy = { feeds: [{ ageSeconds: null }, { ageSeconds: 12 }, { ageSeconds: 400 }] };

describe("keeper status", () => {
  it("is live when the newest observe is under 30 seconds old", async () => {
    const snapshot = await fetchKeeperData(
      owner,
      "http://keeper",
      keeperFetch({ "/health": healthy, "/covers": [], "/stats": { coversBought: 4 } }) as never
    );
    expect(snapshot).toMatchObject({
      offline: false,
      status: { live: true, newestAge: 12 },
      indexedCovers: 4,
    });
  });

  it("is idle, not live, at 30 seconds or when nothing was observed", async () => {
    const at30 = await fetchKeeperData(
      owner,
      "http://keeper",
      keeperFetch({ "/health": { feeds: [{ ageSeconds: 30 }] } }) as never
    );
    expect(at30.status).toEqual({ live: false, newestAge: 30 });
    const none = await fetchKeeperData(
      owner,
      "http://keeper",
      keeperFetch({ "/health": { feeds: [{ ageSeconds: null }] } }) as never
    );
    expect(none).toMatchObject({ offline: false, status: { live: false, newestAge: null } });
  });

  it("is offline when no keeper endpoint answers, or when no keeper is configured", async () => {
    expect((await fetchKeeperData(owner, "http://keeper", keeperFetch({}) as never)).offline).toBe(
      true
    );
    const unset = await fetchKeeperData(owner, "", vi.fn() as never);
    expect(unset).toMatchObject({ offline: true, covers: [] });
  });

  it("is reachable with unknown status when only /health fails or is malformed", async () => {
    const blocked = await fetchKeeperData(
      owner,
      "http://keeper",
      keeperFetch({ "/covers": [], "/stats": { coversBought: 1 } }) as never
    );
    expect(blocked).toMatchObject({ offline: false, status: null, indexedCovers: 1 });
    const malformed = await fetchKeeperData(
      owner,
      "http://keeper",
      keeperFetch({ "/health": { nope: true }, "/covers": [] }) as never
    );
    expect(malformed).toMatchObject({ offline: false, status: null });
  });

  it("reads the purchase nonce the keeper returns and drops anything that is not a u64", async () => {
    const record = (address: string, nonce: unknown) => ({
      address,
      owner,
      asset: sol.asset,
      side: 0,
      limit: "5427000000",
      payout: "60000000",
      premium: "41550228",
      startTs: "1796434898",
      expiryTs: "1796521298",
      state: "open",
      outcome: "pending",
      nonce,
    });
    const snapshot = await fetchKeeperData(
      owner,
      "http://keeper",
      keeperFetch({
        "/health": healthy,
        "/covers": [
          record("4UXc1sSe9YhfKijzYNeycSW8FoZFCjQApEWvGMoSqCr9", "16665808509990056133"),
          record("GnZ2N9QtbjWqzxk5YHw1ukJCni2bFuZk52fjnuNhryQT", null),
          record("6NTsnjhGv15v73ZmFnCEFNd763nszNEHMgGraycbh3kM", "18446744073709551616"),
        ],
      }) as never
    );
    expect(snapshot.covers.map((cover) => cover.nonce)).toEqual([
      "16665808509990056133",
      undefined,
      undefined,
    ]);
  });
  it("keeps the screen usable when only the history call fails", async () => {
    const snapshot = await fetchKeeperData(
      owner,
      "http://keeper",
      keeperFetch({ "/health": healthy }) as never
    );
    expect(snapshot).toMatchObject({ offline: false, covers: [], error: expect.any(String) });
  });
});

function liveCover(overrides: Partial<Cover> = {}): Cover {
  return {
    address: "6NTsnjhGv15v73ZmFnCEFNd763nszNEHMgGraycbh3kM",
    owner,
    vault: mainVault.vault,
    assetId: 0,
    asset: "SOL",
    side: "long",
    limit: 14_000_000_000n,
    payout: 60_000_000n,
    premium: 1_000_000n,
    startTs: 1_000n,
    expiryTs: 2_000n,
    onChainState: 0,
    touched: false,
    state: "active",
    ...overrides,
  };
}

function keeperRecord(overrides: Partial<KeeperCover> = {}): KeeperCover {
  return {
    address: "AnfpF76gYLsxT9LmX86YrQy2iUEtETpc3heimSiFnBwV",
    owner,
    asset: sol.asset,
    side: 0,
    limit: 14_700_000_000n,
    payout: 10_000_000n,
    premium: 100_000n,
    startTs: 500n,
    expiryTs: 800n,
    state: "triggered",
    outcome: "paid",
    triggeredAt: 507n,
    triggerPrice: 14_670_600_000n,
    ...overrides,
  };
}

describe("merging chain and keeper history", () => {
  it("adds settled keeper covers after the covers still on chain", () => {
    const paidEvents = new Map([
      [keeperRecord().address, { signature: "sig", price: 14_670_600_000n, ts: 507n }],
    ]);
    const merged = mergeCovers(
      [liveCover()],
      [
        keeperRecord(),
        keeperRecord({
          address: "6NTsnjhGv15v73ZmFnCEFNd763nszNEHMgGraycbh3kM",
          outcome: "pending",
          state: "open",
        }),
      ],
      paidEvents,
      1_500
    );

    expect(merged.map((cover) => [cover.address.slice(0, 4), cover.state])).toEqual([
      ["6NTs", "active"],
      ["Anfp", "paid"],
    ]);
    expect(merged[1]).toMatchObject({
      asset: "SOL",
      triggerPrice: 14_670_600_000n,
      signature: "sig",
    });
  });

  it("does not duplicate a cover that is on chain and in the keeper index", () => {
    const merged = mergeCovers(
      [liveCover()],
      [keeperRecord({ address: liveCover().address, outcome: "pending", state: "open" })],
      new Map(),
      1_500
    );
    expect(merged).toHaveLength(1);
  });

  it("carries the keeper nonce onto a cover that is still on chain", () => {
    const [cover] = mergeCovers(
      [liveCover()],
      [
        keeperRecord({
          address: liveCover().address,
          outcome: "pending",
          state: "open",
          nonce: "42",
        }),
      ],
      new Map(),
      1_500
    );
    expect(cover!.keeperNonce).toBe("42");
  });

  it("lets the keeper outcome win for a cover that settled after the chain read", () => {
    const [cover] = mergeCovers(
      [liveCover({ state: "claimable" })],
      [keeperRecord({ address: liveCover().address })],
      new Map(),
      1_500
    );
    expect(cover!.state).toBe("paid");
  });
});

describe("summary row", () => {
  const covers = [
    { state: "active" as const, payout: 60_000_000n, premium: 1_000_000n, startTs: 9_000_000n },
    { state: "pending" as const, payout: 10_000_000n, premium: 200_000n, startTs: 9_000_000n },
    { state: "claimable" as const, payout: 5_000_000n, premium: 300_000n, startTs: 9_000_000n },
    { state: "paid" as const, payout: 20_000_000n, premium: 400_000n, startTs: 9_000_000n },
    { state: "expired" as const, payout: 99_000_000n, premium: 500_000n, startTs: 9_000_000n },
    { state: "paid" as const, payout: 50_000_000n, premium: 600_000n, startTs: 1n },
  ];

  it("totals locked payout, 30-day premiums and payouts, and the net", () => {
    expect(summarize(covers, 9_000_100)).toEqual({
      locked: 75_000_000n,
      premiums: 2_400_000n,
      paidOut: 20_000_000n,
      net: 17_600_000n,
    });
  });

  it("goes negative when premiums exceed payouts", () => {
    expect(summarize(covers.slice(0, 2), 9_000_100).net).toBe(-1_200_000n);
  });
});
