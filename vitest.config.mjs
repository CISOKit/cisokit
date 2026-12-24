// Use the same source suite for direct Vitest runs and npm test, plus the
// shared front end unit tests under src (components and pure helpers).
// Local packaging snapshots contain copies of these tests.
import { defineConfig, mergeConfig } from "vitest/config";
import base from "./selfhost/tests.config.mjs";

export default mergeConfig(
  base,
  defineConfig({
    esbuild: { jsx: "automatic" },
    test: { include: ["src/**/*.test.{ts,tsx}"], exclude: ["src/selfhost/**", "node_modules/**"] },
  }),
);
