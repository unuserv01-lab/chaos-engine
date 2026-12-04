import { defineConfig } from "vitest/config";

export default defineConfig({
  // Relative asset paths so the production build works from any subpath
  // (e.g. GitHub Pages project site /chaos-engine/), not just domain root.
  base: "./",
  server: { host: "0.0.0.0" },
  test: { environment: "node" }
});
