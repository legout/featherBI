import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "tests",
  testMatch: "*.spec.mjs", // *.test.mjs are node:test files run by npm test
  timeout: 120_000,
  expect: { timeout: 60_000 }, // the first open downloads the engine wasm (~45 MB) from the CDN
  use: { trace: process.env.CI ? "retain-on-failure" : "off" }, // kept under test-results/, which CI uploads on failure
  projects: [
    { name: "chromium", use: devices["Desktop Chrome"] },
    { name: "firefox", use: devices["Desktop Firefox"] },
  ],
});
