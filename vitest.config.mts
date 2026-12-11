import { defineConfig } from "vitest/config";

// Unit tests for pure logic (scoring rules). No browser environment is needed.
// tsconfigPaths resolves the "@/..." import alias from tsconfig.json.
export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    environment: "node",
    include: ["**/*.test.ts"],
    exclude: ["node_modules/**", ".next/**"],
    // No on-disk module cache (node_modules/.vitest-cache): the suite is small, so transforming on each run
    // costs little, and one less cache means one less thing that can go stale.
    fsModuleCache: false,
    // Start tests with "npm test" (scripts/run-vitest.mjs), not "npx vitest". On Windows, a run started from a
    // lowercase drive path ("c:\\...", as VS Code terminals do) loads two copies of the vitest runner, and
    // every file fails with "Cannot read properties of undefined (reading 'config')". The script starts
    // vitest from the uppercase drive path.
  },
});
