import { PRICE_TAPE_DISCRIMINATOR, getPriceTapeDecoder } from "@airbag/sdk";

export const TAPE_CAPACITY = 2_048;
const HEADER = 18;
const ENTRY = 16;
const DEMO_ASSET_ID = 3;

export type TapePoint = {
  /** Unix seconds. */
  time: number;
  /** USD. */
  price: number;
  /** USD x 1e8. */
  units: bigint;
};

/** Decode the DEMO-SOL price tape ring into points, oldest first, keeping the newest `max`. */
export function parseDemoTape(data: Uint8Array, max = 240): TapePoint[] {
  if (data.length !== HEADER + TAPE_CAPACITY * ENTRY || data[0] !== PRICE_TAPE_DISCRIMINATOR) {
    throw new Error("Invalid demo tape account.");
  }
  const tape = getPriceTapeDecoder().decode(data);
  if (tape.assetId !== DEMO_ASSET_ID || tape.count > TAPE_CAPACITY || tape.head >= TAPE_CAPACITY) {
    throw new Error("Invalid demo tape account.");
  }
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const wanted = Math.min(max, tape.count);
  const points: TapePoint[] = [];
  // head is the next slot to write, so the newest entry sits just before it.
  for (let back = wanted; back >= 1; back--) {
    const slot = (tape.head - back + TAPE_CAPACITY * 2) % TAPE_CAPACITY;
    const offset = HEADER + slot * ENTRY;
    const units = view.getBigUint64(offset, true);
    if (units === 0n) continue;
    points.push({ time: view.getUint32(offset + 8, true), price: Number(units) / 1e8, units });
  }
  return points;
}

/** First tape entry inside the cover window that crosses its limit; same rule as the program. */
export function findTouch(
  points: readonly TapePoint[],
  cover: { side: number; limit: bigint; startTs: number; expiryTs: number }
): TapePoint | undefined {
  return points.find(
    (point) =>
      point.time >= cover.startTs &&
      point.time <= cover.expiryTs &&
      (cover.side === 0 ? point.units <= cover.limit : point.units >= cover.limit)
  );
}
