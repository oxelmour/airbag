import { AccountRole, createNoopSigner } from "@solana/kit";
import { describe, expect, it } from "vitest";
import {
  AIRBAG_PROGRAM_ADDRESS,
  buildObserveInstruction,
  findAssetPda,
  findConfigPda,
  findPriceTapePda,
  findVaultPda,
} from "./index.js";

describe("buildObserveInstruction", () => {
  it.each([2, 3])(
    "keeps %s asset groups in order with only their tapes writable",
    async (count) => {
      const keeper = createNoopSigner(AIRBAG_PROGRAM_ADDRESS);
      const groups = await Promise.all(
        Array.from({ length: count }, async (_, assetId) => {
          const [asset] = await findAssetPda({ assetId });
          const [tape] = await findPriceTapePda({ assetId });
          const [pyth] = await findVaultPda({ vaultId: assetId * 2 });
          const [chainlink] = await findVaultPda({ vaultId: assetId * 2 + 1 });
          return { asset, tape, pyth, chainlink };
        })
      );
      const instruction = await buildObserveInstruction({ keeper, groups });
      const [config] = await findConfigPda();
      expect(instruction.accounts.map((account) => account.address)).toEqual([
        keeper.address,
        config,
        ...groups.flatMap((group) => [group.asset, group.tape, group.pyth, group.chainlink]),
      ]);
      expect(instruction.accounts.map((account) => account.role)).toEqual([
        AccountRole.READONLY_SIGNER,
        AccountRole.READONLY,
        ...groups.flatMap(() => [
          AccountRole.READONLY,
          AccountRole.WRITABLE,
          AccountRole.READONLY,
          AccountRole.READONLY,
        ]),
      ]);
    }
  );
  it.each([0, 4])("rejects %s asset groups", async (count) => {
    const group = {
      asset: AIRBAG_PROGRAM_ADDRESS,
      tape: AIRBAG_PROGRAM_ADDRESS,
      pyth: AIRBAG_PROGRAM_ADDRESS,
      chainlink: AIRBAG_PROGRAM_ADDRESS,
    };
    await expect(
      buildObserveInstruction({
        keeper: createNoopSigner(AIRBAG_PROGRAM_ADDRESS),
        groups: Array.from({ length: count }, () => group),
      })
    ).rejects.toThrow(RangeError);
  });
  it("builds one observation with the keeper, Config and ordered feed group", async () => {
    const keeper = createNoopSigner(AIRBAG_PROGRAM_ADDRESS);
    const [asset] = await findAssetPda({ assetId: 0 });
    const [tape] = await findPriceTapePda({ assetId: 0 });
    const [pyth] = await findVaultPda({ vaultId: 0 });
    const [chainlink] = await findVaultPda({ vaultId: 1 });
    const [config] = await findConfigPda();
    const instruction = await buildObserveInstruction({
      keeper,
      groups: [{ asset, tape, pyth, chainlink }],
    });
    expect(instruction.programAddress).toBe(AIRBAG_PROGRAM_ADDRESS);
    expect([...instruction.data]).toEqual([12]);
    expect(instruction.accounts).toEqual([
      { address: keeper.address, role: AccountRole.READONLY_SIGNER, signer: keeper },
      { address: config, role: AccountRole.READONLY },
      { address: asset, role: AccountRole.READONLY },
      { address: tape, role: AccountRole.WRITABLE },
      { address: pyth, role: AccountRole.READONLY },
      { address: chainlink, role: AccountRole.READONLY },
    ]);
  });
});
