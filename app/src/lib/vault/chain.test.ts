import { beforeEach, expect, it, vi } from "vitest";
import {
  getVaultEncoder,
  getLpPositionEncoder,
  localnetDeployment,
  AIRBAG_PROGRAM_ADDRESS,
  TOKEN_PROGRAM_ADDRESS,
} from "@airbag/sdk";
import { address, getAddressEncoder } from "@solana/kit";
const { send } = vi.hoisted(() => ({ send: vi.fn() }));
vi.mock("@solana/kit", async (original) => ({
  ...(await original<typeof import("@solana/kit")>()),
  createSolanaRpc: () => ({ getMultipleAccounts: () => ({ send }) }),
}));
import { readVault, mainVault } from "./chain";
const owner = address(localnetDeployment.faucet);
const raw = (data: Iterable<number>, program: string = AIRBAG_PROGRAM_ADDRESS) => ({
  owner: program,
  executable: false,
  data: [btoa(String.fromCharCode(...data)), "base64"],
});
function token(amount: bigint, authority: string) {
  const data = new Uint8Array(165);
  data.set(getAddressEncoder().encode(address(localnetDeployment.mint)));
  data.set(getAddressEncoder().encode(address(authority)), 32);
  new DataView(data.buffer).setBigUint64(64, amount, true);
  data[108] = 1;
  return raw(data, TOKEN_PROGRAM_ADDRESS);
}
function accounts() {
  return [
    raw(
      getVaultEncoder().encode({
        vaultId: 0,
        mint: address(localnetDeployment.mint),
        tokenAccount: address(mainVault.tokenAccount),
        totalShares: 100n,
        locked: 20n,
        lockedByAssetSide: [
          [20n, 0n],
          [0n, 0n],
          [0n, 0n],
          [0n, 0n],
        ],
        bump: 1,
      })
    ),
    token(120n, mainVault.vault),
    raw(
      getLpPositionEncoder().encode({
        owner,
        vault: address(mainVault.vault),
        shares: 10n,
        bump: 1,
      })
    ),
    token(50n, owner),
  ];
}
beforeEach(() => send.mockReset());
it("reads custody, LP shares and spendable ATA in one chain snapshot", async () => {
  send.mockResolvedValue({ value: accounts() });
  expect(await readVault(owner)).toMatchObject({ total: 120n, owned: 10n, balance: 50n });
});
it("accepts a wallet with no position or token account", async () => {
  send.mockResolvedValue({ value: [...accounts().slice(0, 2), null, null] });
  expect(await readVault(owner)).toMatchObject({ owned: 0n, balance: 0n });
});
it.each([0, 1, 2, 3])("rejects unexpected owners at account %i", async (index) => {
  const values = accounts();
  values[index] = { ...values[index]!, owner: address("11111111111111111111111111111111") };
  send.mockResolvedValue({ value: values });
  await expect(readVault(owner)).rejects.toThrow();
});
it("rejects mismatched custody authority", async () => {
  const values = accounts();
  values[1] = token(120n, owner);
  send.mockResolvedValue({ value: values });
  await expect(readVault(owner)).rejects.toThrow("Invalid Vault token account");
});
