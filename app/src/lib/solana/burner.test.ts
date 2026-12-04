import { describe, expect, it, vi } from "vitest";

import { BURNER_STORAGE_KEY, loadOrCreateBurner, toBase58SecretKey } from "./burner.js";

function createStorage(initial: Record<string, string> = {}) {
  const values = new Map(Object.entries(initial));
  return {
    getItem: vi.fn((key: string) => values.get(key) ?? null),
    setItem: vi.fn((key: string, value: string) => values.set(key, value)),
    values,
  };
}

describe("burner wallet storage", () => {
  it("persists a new key and restores the same signer", async () => {
    const storage = createStorage();
    const created = await loadOrCreateBurner(storage);
    const restored = await loadOrCreateBurner(storage);

    expect(created.created).toBe(true);
    expect(restored.created).toBe(false);
    expect(restored.signer.address).toBe(created.signer.address);
    expect(storage.getItem).toHaveBeenCalledWith(BURNER_STORAGE_KEY);
  });

  it("rejects malformed stored key material without replacing it", async () => {
    const storage = createStorage({ [BURNER_STORAGE_KEY]: "not a keypair" });

    await expect(loadOrCreateBurner(storage)).rejects.toThrow("Stored burner key is invalid");

    expect(storage.setItem).not.toHaveBeenCalled();
  });

  it("exports the stored 64-byte secret as base58", async () => {
    const storage = createStorage();
    const { secretKey } = await loadOrCreateBurner(storage);

    expect(toBase58SecretKey(secretKey)).toMatch(/^[1-9A-HJ-NP-Za-km-z]+$/);
  });
});
