/**
 * Runs `refresh` now and then every `intervalMs`, skipping ticks while the tab is hidden
 * or the previous run is still going. Returns a function that stops it.
 */
export function startPolling(
  refresh: () => Promise<void>,
  intervalMs: number,
  visibility: Pick<Document, "hidden" | "addEventListener" | "removeEventListener">
) {
  let stopped = false;
  let running = false;
  async function run() {
    if (stopped || running || visibility.hidden) return;
    running = true;
    try {
      await refresh();
    } catch {
      // The caller reports its own errors; a failed run must not stop the polling.
    } finally {
      running = false;
    }
  }
  void run();
  const timer = setInterval(() => void run(), intervalMs);
  visibility.addEventListener("visibilitychange", run);
  return () => {
    stopped = true;
    clearInterval(timer);
    visibility.removeEventListener("visibilitychange", run);
  };
}
