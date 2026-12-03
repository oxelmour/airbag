import adapter from "@sveltejs/adapter-vercel";
import { vitePreprocess } from "@sveltejs/vite-plugin-svelte";

/** @type {import('@sveltejs/kit').Config} */
const config = {
  preprocess: vitePreprocess(),
  kit: {
    // Pin the Vercel runtime: adapter-vercel 5.10.3 rejects local builds on
    // Node 24, while the repo engines ask for Node >= 24.
    adapter: adapter({ runtime: "nodejs22.x" }),
  },
};

export default config;
