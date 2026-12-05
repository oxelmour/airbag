import { describe, expect, it, vi } from "vitest";
vi.mock("$app/environment", () => ({ dev: true }));
vi.mock("$env/dynamic/private", () => ({ env: {} }));
import { load } from "./+page.server";
const read = (fetch: unknown) => load({ fetch, depends: vi.fn() } as Parameters<typeof load>[0]);
describe("Vault keeper activity", () => {
  it("returns validated activity without leaking endpoint configuration", async () => {
    const fetch = vi
      .fn()
      .mockResolvedValue(
        Response.json([
          {
            signature: "sig",
            eventIndex: 0,
            event: { type: "deposit", amount: "100000000", owner: "owner" },
          },
        ])
      );
    expect(await read(fetch)).toEqual({
      activity: [
        { signature: "sig", eventIndex: 0, type: "deposit", amount: "100000000", owner: "owner" },
      ],
    });
    expect(fetch.mock.calls[0][0].pathname).toBe("/vault/0/activity");
  });
  it("shows keeper offline on network failure", async () => {
    expect(await read(vi.fn().mockRejectedValue(Error("offline")))).toEqual({ activity: null });
  });
  it.each([{}, [{ signature: "sig", eventIndex: 0, event: { type: "deposit", amount: "NaN" } }]])(
    "rejects malformed activity",
    async (body) => {
      expect(await read(vi.fn().mockResolvedValue(Response.json(body)))).toEqual({
        activity: null,
      });
    }
  );
});
