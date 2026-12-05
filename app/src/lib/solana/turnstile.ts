export type TurnstileWidgetOptions = {
  sitekey: string;
  execution: "execute";
  appearance: "interaction-only";
  callback: (token: string) => void;
  "error-callback": (errorCode: string) => void;
  "expired-callback": () => void;
  "timeout-callback": () => void;
};

export type TurnstileApi = {
  ready(callback: () => void): void;
  render(container: string, options: TurnstileWidgetOptions): string;
  execute(container: string): void;
  reset(widgetId: string): void;
  remove(widgetId: string): void;
};

declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

const DEV_SITE_KEY = "1x00000000000000000000BB";
const SCRIPT_LOAD_TIMEOUT_MS = 15_000;
const TOKEN_TIMEOUT_MS = 30_000;
let scriptPromise: Promise<TurnstileApi> | undefined;

export function resolveTurnstileSiteKey(isDevelopment: boolean, publicSiteKey?: string) {
  if (isDevelopment) return DEV_SITE_KEY;
  const siteKey = publicSiteKey?.trim();
  if (!siteKey) throw new Error("Faucet unavailable: Cloudflare Turnstile is not configured.");
  return siteKey;
}

export async function loadTurnstile(): Promise<TurnstileApi> {
  const existing = window.turnstile;
  if (existing) return existing;
  if (!scriptPromise) {
    scriptPromise = new Promise<TurnstileApi>((resolve, reject) => {
      const script = document.createElement("script");
      script.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
      const timeout = setTimeout(
        () => reject(new Error("Faucet unavailable: Cloudflare Turnstile did not load in time.")),
        SCRIPT_LOAD_TIMEOUT_MS
      );
      script.addEventListener(
        "load",
        () => {
          clearTimeout(timeout);
          const api = window.turnstile;
          if (!api) {
            reject(new Error("Faucet unavailable: Cloudflare Turnstile could not load."));
            return;
          }
          resolve(api);
        },
        { once: true }
      );
      script.addEventListener(
        "error",
        () => {
          clearTimeout(timeout);
          reject(new Error("Faucet unavailable: Cloudflare Turnstile could not load."));
        },
        { once: true }
      );
      document.head.append(script);
    });
  }
  try {
    return await scriptPromise;
  } catch (error) {
    scriptPromise = undefined;
    throw error;
  }
}

export function createTurnstileWidget(api: TurnstileApi, container: string, siteKey: string) {
  let widgetId: string | undefined;
  let pending:
    | {
        resolve: (token: string) => void;
        reject: (error: Error) => void;
        timeout: ReturnType<typeof setTimeout>;
      }
    | undefined;

  function rejectPending(error: Error) {
    const request = pending;
    pending = undefined;
    if (request) clearTimeout(request.timeout);
    request?.reject(error);
  }

  const options: TurnstileWidgetOptions = {
    sitekey: siteKey,
    execution: "execute",
    appearance: "interaction-only",
    callback: (token) => {
      if (!token) {
        rejectPending(new Error("Turnstile did not provide a verification token."));
        return;
      }
      const request = pending;
      pending = undefined;
      if (request) clearTimeout(request.timeout);
      request?.resolve(token);
      if (widgetId) api.reset(widgetId);
    },
    "error-callback": () => {
      rejectPending(new Error("Turnstile verification failed. Please try again."));
    },
    "expired-callback": () => {
      if (widgetId) api.reset(widgetId);
      rejectPending(new Error("Turnstile verification expired. Please try again."));
    },
    "timeout-callback": () => {
      if (widgetId) api.reset(widgetId);
      rejectPending(new Error("Turnstile verification timed out. Please try again."));
    },
  };

  return {
    getToken() {
      if (pending) {
        return Promise.reject(new Error("Turnstile verification is already in progress."));
      }
      return new Promise<string>((resolve, reject) => {
        pending = {
          resolve,
          reject,
          timeout: setTimeout(
            () => rejectPending(new Error("Turnstile verification did not respond in time.")),
            TOKEN_TIMEOUT_MS
          ),
        };
        try {
          if (widgetId) api.reset(widgetId);
          else widgetId = api.render(container, options);
          api.execute(container);
        } catch {
          rejectPending(new Error("Turnstile verification is unavailable. Please try again."));
        }
      });
    },
    dispose() {
      rejectPending(new Error("Turnstile verification was cancelled."));
      if (widgetId) api.remove(widgetId);
      widgetId = undefined;
    },
  };
}
