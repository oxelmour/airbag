import { expect, it } from "vitest";
import fixture from "./fixtures/local-events.json";
import { decodeEvents } from "./events.js";

it("decodes deposit, purchase, payout and expiry from recorded Surfpool transaction logs", () => {
  const events = fixture.transactions.flatMap((tx) => decodeEvents(tx.logs));
  expect(events.map((event) => event.type)).toEqual([
    "deposit",
    "coverBought",
    "coverTriggered",
    "coverExpired",
  ]);
  expect(events[0]).toMatchObject({ amount: 10000000000n });
  expect(events[1]).toMatchObject({
    owner: "5AsKtJr1RSZjcPZSSETYLnoRFrCNWy3gcJGzvra3xj7x",
    payout: 10000000n,
    premium: 100000n,
  });
  expect(events[2]).toMatchObject({ payout: 10000000n, source: 2 });
  expect(events[3]).toMatchObject({ owner: "5AsKtJr1RSZjcPZSSETYLnoRFrCNWy3gcJGzvra3xj7x" });
});
