import { createContext } from "svelte";
import type { TransactionSigner } from "@solana/kit";
import type { WalletState } from "@solana/kit-plugin-wallet";

export type WalletView = {
  address: string | null;
  source: "burner" | "wallet-standard";
  walletName: string | null;
  ready: boolean;
  connectionStatus: WalletState["status"];
  solBalance: string;
  usdcBalance: string;
  balanceError: string;
  faucetStatus: "idle" | "claiming" | "claimed" | "error";
  faucetClaimedAddress: string | null;
  faucetError: string;
  connectError: string;
};

export type AirbagWalletContext = {
  readonly state: WalletView;
  readonly signer: TransactionSigner | null;
  readonly wallets: WalletState["wallets"];
  connect(wallet: WalletState["wallets"][number]): Promise<void>;
  useBurner(): void;
  claimFaucet(): Promise<void>;
  exportBurnerKey(): string;
};

export const [getWalletContext, setWalletContext] = createContext<AirbagWalletContext>();
