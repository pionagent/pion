import { defineConfig } from "vitest/config";

// Unit tests for pure logic (scoring rules). No browser environment is needed.
// tsconfigPaths resolves the "@/..." import alias from tsconfig.json.
export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    environment: "node",
    include: ["**/*.test.ts"],
    exclude: ["node_modules/**", ".next/**"],
    // The on-disk module cache (node_modules/.vitest-cache) went stale after source edits on this machine and
    // made every test file fail to start ("Cannot read properties of undefined (reading 'config')"). The test
    // suite is small, so transforming on each run costs little.
    fsModuleCache: false,
  },
});
