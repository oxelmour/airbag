// Theme state (Svelte 5 runes). Light by default, follows the system
// until the user picks otherwise; the choice is stored in localStorage
// and applied before first paint by the inline script in app.html.

export type Theme = "light" | "dark";

const STORAGE_KEY = "airbag-theme";

let current = $state<Theme>("light");

function apply(theme: Theme): void {
  if (typeof document === "undefined") return;
  document.documentElement.classList.toggle("dark", theme === "dark");
  try {
    localStorage.setItem(STORAGE_KEY, theme);
  } catch {
    /* storage unavailable: theme still applies for this visit */
  }
}

export function getTheme(): Theme {
  return current;
}

export function setTheme(theme: Theme): void {
  current = theme;
  apply(theme);
}

export function toggleTheme(): void {
  setTheme(current === "dark" ? "light" : "dark");
}

/** Read the saved theme (or the system preference) and apply it. Call from an $effect in the root layout. */
export function initTheme(): void {
  if (typeof window === "undefined") return;
  let saved: string | null = null;
  try {
    saved = localStorage.getItem(STORAGE_KEY);
  } catch {
    saved = null;
  }
  const dark =
    saved === "dark" ||
    (saved !== "light" &&
      window.matchMedia("(prefers-color-scheme: dark)").matches);
  current = dark ? "dark" : "light";
  apply(current);
}
