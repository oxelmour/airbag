import tailwindcss from "@tailwindcss/vite";
import { sveltekit } from "@sveltejs/kit/vite";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [tailwindcss(), sveltekit()],
  define: {
    // The Codama-generated SDK client reads process.env.NODE_ENV, which does
    // not exist in the browser. Replace it at build time; the generated file
    // itself stays untouched so `pnpm gen` can regenerate it.
    "process.env.NODE_ENV": JSON.stringify(process.env.NODE_ENV ?? "development"),
  },
});
