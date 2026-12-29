import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
  },
  test: {
    // The metrics and import code is plain TypeScript, so no fake browser is
    // needed here. Real browser behaviour is covered by tests/e2e.
    environment: "node",
    include: ["tests/unit/**/*.test.ts"],
  },
});
