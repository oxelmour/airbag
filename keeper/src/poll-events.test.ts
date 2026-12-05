import { afterEach, expect, it, vi } from "vitest";
import { localnetDeployment, getBuyCoverInstructionDataEncoder } from "@airbag/sdk";
import { getBase58Decoder } from "@solana/kit";
import { applyEvents, emptyIndexState, getCoversByOwner } from "./indexer.js";
import { pollEvents } from "./poll-events.js";
import fixture from "./fixtures/local-events.json";

afterEach(() => vi.unstubAllGlobals());

it.each([
  { label: "top-level purchase", nonce: 1n, inner: false, loaded: false, expected: "1" },
  {
    label: "CPI purchase with loaded addresses",
    nonce: 1n,
    inner: true,
    loaded: true,
    expected: "1",
  },
  {
    label: "nonce with a mismatched PDA",
    nonce: 991337n,
    inner: false,
    loaded: false,
    expected: null,
  },
  {
    label: "missing purchase instruction",
    nonce: 1n,
    inner: false,
    loaded: false,
    expected: null,
    missing: true,
  },
  {
    label: "another program's instruction",
    nonce: 1n,
    inner: false,
    loaded: false,
    expected: null,
    wrongProgram: true,
  },
])(
  "indexes $label with nonce $expected",
  async ({ nonce, inner, loaded, expected, missing, wrongProgram }) => {
    const tx = fixture.transactions[1]!;
    const owner = "5AsKtJr1RSZjcPZSSETYLnoRFrCNWy3gcJGzvra3xj7x";
    const cover = "6NTsnjhGv15v73ZmFnCEFNd763nszNEHMgGraycbh3kM";
    const data = getBase58Decoder().decode(
      getBuyCoverInstructionDataEncoder().encode({
        nonce,
        side: 0,
        limit: 147000000n,
        windowSecs: 300n,
        payout: 10000000n,
        maxPremium: 1000000n,
      })
    );
    const instruction = { programIdIndex: 0, accounts: [1, 0, 0, 0, 2], data };
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, options: RequestInit) => {
        const req = JSON.parse(String(options.body));
        const result =
          req.method === "getSignaturesForAddress"
            ? [
                {
                  signature: tx.signature,
                  slot: 1,
                  err: null,
                  memo: null,
                  blockTime: 1,
                  confirmationStatus: "confirmed",
                },
              ]
            : {
                slot: 1,
                blockTime: 1,
                version: 0,
                transaction: {
                  signatures: [tx.signature],
                  message: {
                    accountKeys: [
                      wrongProgram ? owner : localnetDeployment.program,
                      owner,
                      ...(loaded ? [] : [cover]),
                    ],
                    header: {
                      numRequiredSignatures: 1,
                      numReadonlySignedAccounts: 0,
                      numReadonlyUnsignedAccounts: 1,
                    },
                    instructions: inner || missing ? [] : [instruction],
                    recentBlockhash: "1".repeat(32),
                  },
                },
                meta: {
                  err: null,
                  fee: 0,
                  preBalances: [],
                  postBalances: [],
                  logMessages: tx.logs,
                  loadedAddresses: { writable: loaded ? [cover] : [], readonly: [] },
                  innerInstructions: inner ? [{ index: 0, instructions: [instruction] }] : [],
                },
              };
        return Response.json({ jsonrpc: "2.0", id: req.id, result });
      })
    );
    let state = emptyIndexState();
    await pollEvents("http://localhost:8899", localnetDeployment.program, {
      cursor: () => undefined,
      apply: (signature, events) => {
        state = applyEvents(state, signature, events);
      },
    });
    expect(getCoversByOwner(state, owner)[0]).toMatchObject({ address: cover, nonce: expected });
  }
);

it("replays signatures oldest first, ignores failed transactions and retries missing ones", async () => {
  const signatures = ["3".repeat(88), "2".repeat(88), "1".repeat(88)];
  const applied: string[] = [];
  let missing = true;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: string, options: RequestInit) => {
      const req = JSON.parse(String(options.body));
      const result =
        req.method === "getSignaturesForAddress"
          ? req.params[1].before
            ? []
            : signatures.map((signature) => ({
                signature,
                slot: 1,
                err: null,
                memo: null,
                blockTime: 1,
                confirmationStatus: "confirmed",
              }))
          : req.params[0] === signatures[1] && missing
            ? null
            : {
                slot: 1,
                blockTime: 1,
                version: 0,
                transaction: {
                  signatures: [req.params[0]],
                  message: {
                    accountKeys: [],
                    header: {
                      numRequiredSignatures: 0,
                      numReadonlySignedAccounts: 0,
                      numReadonlyUnsignedAccounts: 0,
                    },
                    instructions: [],
                    recentBlockhash: "1".repeat(32),
                  },
                },
                meta: {
                  err:
                    req.params[0] === signatures[0]
                      ? { InstructionError: [0, "InvalidArgument"] }
                      : null,
                  fee: 0,
                  preBalances: [],
                  postBalances: [],
                  logMessages: req.params[0] === signatures[0] ? fixture.transactions[0]!.logs : [],
                },
              };
      return Response.json({ jsonrpc: "2.0", id: req.id, result });
    })
  );
  const store = {
    cursor: () => undefined,
    apply: vi.fn((signature: string) => {
      applied.push(signature);
    }),
  };
  await expect(
    pollEvents("http://localhost:19999", localnetDeployment.program, store)
  ).rejects.toThrow("unavailable");
  expect(applied).toEqual([signatures[2]]);
  missing = false;
  await pollEvents("http://localhost:19999", localnetDeployment.program, store);
  expect(applied.slice(-3)).toEqual([...signatures].reverse());
  expect(store.apply).toHaveBeenLastCalledWith(signatures[0], []);
});

it("paginates beyond 100 signatures using the durable cursor before processing oldest first", async () => {
  const newest = fixture.transactions[0]!.signature;
  const oldest = fixture.transactions[1]!.signature;
  const cursor = fixture.transactions[2]!.signature;
  const requests: { method: string; params: unknown[] }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: string, options: RequestInit) => {
      const req = JSON.parse(String(options.body));
      requests.push(req);
      const row = (signature: string) => ({
        signature,
        slot: 1,
        err: null,
        memo: null,
        blockTime: 1,
        confirmationStatus: "confirmed",
      });
      const result =
        req.method === "getTransaction"
          ? null
          : req.params[1].before
            ? [row(oldest)]
            : Array.from({ length: 100 }, () => row(newest));
      return Response.json({ jsonrpc: "2.0", id: req.id, result });
    })
  );
  await expect(
    pollEvents("http://localhost:19999", localnetDeployment.program, {
      cursor: () => cursor,
      apply: vi.fn(),
    })
  ).rejects.toThrow("unavailable");
  expect(requests[1]?.params[1]).toMatchObject({ before: newest, until: cursor });
  expect(requests[2]?.params[0]).toBe(oldest);
});
