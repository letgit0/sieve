import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["tests/properties/**/*.test.ts"],
    globals: true
  }
});
