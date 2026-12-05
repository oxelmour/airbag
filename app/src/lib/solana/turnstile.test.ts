import { describe, expect, it, vi } from "vitest";
import {
  createTurnstileWidget,
  loadTurnstile,
  resolveTurnstileSiteKey,
  type TurnstileApi,
  type TurnstileWidgetOptions,
} from "./turnstile.js";

describe("resolveTurnstileSiteKey", () => {
  it("uses Cloudflare's invisible test site key in development", () => {
    expect(resolveTurnstileSiteKey(true)).toBe("1x00000000000000000000BB");
  });

  it("requires a public site key in production", () => {
    expect(() => resolveTurnstileSiteKey(false)).toThrow("Faucet unavailable");
    expect(resolveTurnstileSiteKey(false, " production-key ")).toBe("production-key");
  });
});

describe("createTurnstileWidget", () => {
  function setup() {
    let options: TurnstileWidgetOptions | undefined;
    const api: TurnstileApi = {
      ready: vi.fn((callback) => callback()),
      render: vi.fn((_container, config) => {
        options = config;
        return "widget-id";
      }),
      execute: vi.fn(),
      reset: vi.fn(),
      remove: vi.fn(),
    };
    const widget = createTurnstileWidget(api, "#airbag-turnstile", "site-key");
    return { api, widget, options: () => options };
  }

  it("uses each token once and resets before requesting another", async () => {
    const { api, widget, options } = setup();
    const first = widget.getToken();

    expect(api.render).toHaveBeenCalledWith(
      "#airbag-turnstile",
      expect.objectContaining({
        sitekey: "site-key",
        execution: "execute",
        appearance: "interaction-only",
      })
    );
    expect(api.execute).toHaveBeenCalledWith("#airbag-turnstile");
    options()?.callback("first-token");
    await expect(first).resolves.toBe("first-token");

    const second = widget.getToken();
    expect(api.reset).toHaveBeenCalledWith("widget-id");
    expect(api.execute).toHaveBeenCalledTimes(2);
    options()?.callback("second-token");
    await expect(second).resolves.toBe("second-token");
  });

  it("resets an expired widget and rejects its pending token request", async () => {
    const { api, widget, options } = setup();
    const pending = widget.getToken();
    options()?.["expired-callback"]();

    expect(api.reset).toHaveBeenCalledWith("widget-id");
    await expect(pending).rejects.toThrow("expired");
  });

  it("resets a timed-out widget and rejects its pending token request", async () => {
    const { api, widget, options } = setup();
    const pending = widget.getToken();
    options()?.["timeout-callback"]();

    expect(api.reset).toHaveBeenCalledWith("widget-id");
    await expect(pending).rejects.toThrow("timed out");
  });

  it("surfaces widget errors without leaking the callback payload", async () => {
    const { widget, options } = setup();
    const pending = widget.getToken();
    options()?.["error-callback"]("internal-error");

    await expect(pending).rejects.toThrow("Turnstile verification failed");
  });

  it("does not pass through an empty widget token", async () => {
    const { widget, options } = setup();
    const pending = widget.getToken();
    options()?.callback("");

    await expect(pending).rejects.toThrow("did not provide a verification token");
  });

  it("rejects a token request when Turnstile never calls back", async () => {
    vi.useFakeTimers();
    try {
      const { widget } = setup();
      const pending = widget.getToken();
      const onReject = vi.fn();
      pending.catch(onReject);
      await vi.advanceTimersByTimeAsync(30_000);
      expect(onReject).toHaveBeenCalledWith(
        expect.objectContaining({ message: "Turnstile verification did not respond in time." })
      );
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("loadTurnstile", () => {
  it("rejects when the Turnstile script never loads", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("window", {});
    vi.stubGlobal("document", {
      createElement: () => ({ addEventListener: vi.fn() }),
      head: { append: vi.fn() },
    });
    try {
      let result: string | undefined;
      void loadTurnstile().then(
        () => {
          result = "resolved";
        },
        (error: Error) => {
          result = error.message;
        }
      );
      await vi.advanceTimersByTimeAsync(15_000);

      expect(result).toBe("Faucet unavailable: Cloudflare Turnstile did not load in time.");
    } finally {
      vi.unstubAllGlobals();
      vi.useRealTimers();
    }
  });

  it("loads an async script without calling ready and allows token rendering", async () => {
    const listeners = new Map<string, () => void>();
    const script = {
      src: "",
      async: true,
      defer: true,
      addEventListener: (event: string, callback: () => void) => listeners.set(event, callback),
    };
    const api: TurnstileApi = {
      ready: vi.fn(() => {
        throw new Error("Remove async/defer before using turnstile.ready()");
      }),
      render: vi.fn((_container, options) => {
        queueMicrotask(() => options.callback("valid-token"));
        return "widget-id";
      }),
      execute: vi.fn(),
      reset: vi.fn(),
      remove: vi.fn(),
    };
    const browserWindow: { turnstile?: TurnstileApi } = {};
    vi.stubGlobal("window", browserWindow);
    vi.stubGlobal("document", {
      createElement: vi.fn(() => script),
      head: {
        append: () =>
          queueMicrotask(() => {
            browserWindow.turnstile = api;
            try {
              listeners.get("load")?.();
            } catch {
              // Browser event dispatch does not reject the script-load promise.
            }
          }),
      },
    });

    try {
      const loaded = await Promise.race([
        loadTurnstile(),
        new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error("loadTurnstile did not resolve")), 50)
        ),
      ]);
      const token = await createTurnstileWidget(loaded, "#turnstile", "site-key").getToken();

      expect(loaded).toBe(api);
      expect(api.ready).not.toHaveBeenCalled();
      expect(token).toBe("valid-token");
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
