import { createSolanaRpc } from "@solana/kit";

/** Browser-safe Kit RPC client; the server selects the configured devnet endpoint. */
export const rpc = createSolanaRpc("/api/rpc");
