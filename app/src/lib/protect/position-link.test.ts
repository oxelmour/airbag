import { expect, it } from "vitest";
import { isPositionLink, readPositionLink, reCoverHref } from "./position-link";

const link = {
  wallet: "11111111111111111111111111111111",
  venue: "phoenix",
  asset: "ETH",
  side: "short",
} as const;

it("round-trips the linked wallet, venue, asset and side through the Protect URL", () => {
  const url = new URL(reCoverHref(link), "https://airbag.example");
  expect(url.pathname).toBe("/app/protect");
  const prefill = Object.fromEntries(url.searchParams);
  expect(prefill).toEqual(link);
  expect(isPositionLink(prefill)).toBe(true);
});

it("ignores malformed local links and invalid prefill parameters", () => {
  for (const value of [
    null,
    {},
    { ...link, wallet: "bad" },
    { ...link, venue: "unknown" },
    { ...link, asset: "DOGE" },
    { ...link, side: "other" },
  ]) {
    expect(isPositionLink(value)).toBe(false);
    expect(
      readPositionLink(
        { getItem: () => JSON.stringify(value), setItem: () => {} },
        "owner",
        "cover"
      )
    ).toBeUndefined();
  }
  expect(
    readPositionLink({ getItem: () => "{broken", setItem: () => {} }, "owner", "cover")
  ).toBeUndefined();
});
