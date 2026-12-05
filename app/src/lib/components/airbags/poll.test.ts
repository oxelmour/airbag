import { afterEach, describe, expect, it, vi } from "vitest";
import { startPolling } from "./poll";
import { duration, formatPrice } from "./format";

function visibility(hidden = false) {
  const listeners = new Set<() => void>();
  return {
    hidden,
    addEventListener: (_: string, listener: () => void) => void listeners.add(listener),
    removeEventListener: (_: string, listener: () => void) => void listeners.delete(listener),
    show() {
      this.hidden = false;
      listeners.forEach((listener) => listener());
    },
  };
}

describe("polling", () => {
  afterEach(() => vi.useRealTimers());

  it("polls on an interval, pauses while hidden and stops on cleanup", async () => {
    vi.useFakeTimers();
    const doc = visibility();
    const refresh = vi.fn(async () => {});

    const stop = startPolling(refresh, 15_000, doc as never);
    expect(refresh).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(15_000);
    expect(refresh).toHaveBeenCalledTimes(2);

    doc.hidden = true;
    await vi.advanceTimersByTimeAsync(30_000);
    expect(refresh).toHaveBeenCalledTimes(2);

    doc.show();
    await vi.advanceTimersByTimeAsync(0);
    expect(refresh).toHaveBeenCalledTimes(3);

    stop();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(refresh).toHaveBeenCalledTimes(3);
  });

  it("does not start a run while the previous one is still going, and survives a failure", async () => {
    vi.useFakeTimers();
    let release = () => {};
    const refresh = vi
      .fn<() => Promise<void>>()
      .mockImplementationOnce(() => new Promise<void>((resolve) => (release = resolve)))
      .mockRejectedValueOnce(new Error("rpc down"))
      .mockResolvedValue(undefined);

    const stop = startPolling(refresh, 1_000, visibility() as never);
    await vi.advanceTimersByTimeAsync(3_000);
    expect(refresh).toHaveBeenCalledTimes(1);

    release();
    await vi.advanceTimersByTimeAsync(1_000);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(refresh).toHaveBeenCalledTimes(3);
    stop();
  });
});

describe("formatting", () => {
  it("formats 8-decimal USD prices", () => {
    expect(formatPrice(5_427_000_000n)).toBe("$54.27");
    expect(formatPrice(4_070_250_000_000n)).toBe("$40,702.50");
    expect(formatPrice(146_706_000n)).toBe("$1.46");
    expect(formatPrice(0n)).toBe("$0.00");
  });

  it("formats durations with the two largest units", () => {
    expect(duration(12)).toBe("12s");
    expect(duration(429)).toBe("7m 9s");
    expect(duration(4 * 3_600 + 5 * 60)).toBe("4h 5m");
    expect(duration(2 * 86_400 + 3 * 3_600 + 59)).toBe("2d 3h");
    expect(duration(-5)).toBe("0s");
  });
});
