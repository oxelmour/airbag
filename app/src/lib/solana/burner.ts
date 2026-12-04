import {
  createKeyPairSignerFromBytes,
  generateKeyPairSigner,
  getAddressEncoder,
  getBase58Codec,
  type KeyPairSigner,
} from "@solana/kit";

export const BURNER_STORAGE_KEY = "airbag:burner-key";

type BurnerStorage = Pick<Storage, "getItem" | "setItem">;

function isSecretKey(value: unknown): value is number[] {
  return (
    Array.isArray(value) &&
    value.length === 64 &&
    value.every((byte) => Number.isInteger(byte) && byte >= 0 && byte <= 255)
  );
}

function matchesPublicKey(secretKey: Uint8Array, signer: KeyPairSigner): boolean {
  const publicKey = getAddressEncoder().encode(signer.address);
  return publicKey.every((byte, index) => byte === secretKey[index + 32]);
}

export async function loadOrCreateBurner(storage: BurnerStorage): Promise<{
  signer: KeyPairSigner;
  secretKey: Uint8Array;
  created: boolean;
}> {
  const stored = storage.getItem(BURNER_STORAGE_KEY);
  if (stored !== null) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(stored);
    } catch {
      throw new Error("Stored burner key is invalid");
    }
    if (!isSecretKey(parsed)) throw new Error("Stored burner key is invalid");

    const secretKey = Uint8Array.from(parsed);
    let signer: KeyPairSigner;
    try {
      signer = await createKeyPairSignerFromBytes(secretKey);
    } catch {
      throw new Error("Stored burner key is invalid");
    }
    if (!matchesPublicKey(secretKey, signer)) throw new Error("Stored burner key is invalid");
    return { signer, secretKey, created: false };
  }

  const signer = await generateKeyPairSigner(true);
  const privateKey = new Uint8Array(
    await crypto.subtle.exportKey("pkcs8", signer.keyPair.privateKey)
  ).slice(-32);
  const secretKey = new Uint8Array(64);
  secretKey.set(privateKey);
  secretKey.set(getAddressEncoder().encode(signer.address), 32);
  storage.setItem(BURNER_STORAGE_KEY, JSON.stringify([...secretKey]));
  return { signer, secretKey, created: true };
}

export function toBase58SecretKey(secretKey: Uint8Array): string {
  if (secretKey.length !== 64) throw new Error("Invalid burner key");
  return getBase58Codec().decode(secretKey);
}
