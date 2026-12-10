import { defineConfig } from "vitest/config";

// Unit tests for pure logic (scoring rules). No browser environment is needed.
// tsconfigPaths resolves the "@/..." import alias from tsconfig.json.
export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    environment: "node",
    include: ["**/*.test.ts"],
    exclude: ["node_modules/**", ".next/**"],
  },
});
