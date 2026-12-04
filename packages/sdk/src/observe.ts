import { AccountRole, type Address, type TransactionSigner } from "@solana/kit";
import {
  AIRBAG_PROGRAM_ADDRESS,
  findConfigPda,
  getObserveInstructionDataEncoder,
} from "./generated/client/index.js";

export type ObserveGroup = Readonly<{
  asset: Address;
  tape: Address;
  pyth: Address;
  chainlink: Address;
}>;

/** Build the runtime account list independently of the generated builder's fixed accounts. */
export async function buildObserveInstruction({
  keeper,
  groups,
}: {
  keeper: TransactionSigner;
  groups: readonly ObserveGroup[];
}) {
  if (groups.length < 1 || groups.length > 3) {
    throw new RangeError("observe requires between 1 and 3 asset groups");
  }
  const [config] = await findConfigPda();
  return {
    programAddress: AIRBAG_PROGRAM_ADDRESS,
    data: getObserveInstructionDataEncoder().encode({}),
    accounts: [
      { address: keeper.address, role: AccountRole.READONLY_SIGNER, signer: keeper },
      { address: config, role: AccountRole.READONLY },
      ...groups.flatMap(({ asset, tape, pyth, chainlink }) => [
        { address: asset, role: AccountRole.READONLY },
        { address: tape, role: AccountRole.WRITABLE },
        { address: pyth, role: AccountRole.READONLY },
        { address: chainlink, role: AccountRole.READONLY },
      ]),
    ],
  };
}
