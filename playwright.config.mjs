import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "tests",
  testMatch: "*.spec.mjs", // *.test.mjs are node:test files run by npm test
  workers: process.env.CI ? 1 : undefined, // CI shards Chromium across runners; locally the 50%-of-cores default stays
  timeout: 120_000,
  expect: { timeout: 60_000 }, // the first open downloads the engine wasm (~45 MB) from the CDN
  use: { trace: process.env.CI ? "retain-on-failure" : "off" }, // kept under test-results/, which CI uploads on failure
  projects: [
    { name: "chromium", use: devices["Desktop Chrome"] },
    // Firefox is a smoke run (ADR 0008): the journeys where a browser can differ — file://, offline Wasm, remote data.
    { name: "firefox", use: devices["Desktop Firefox"], testMatch: /(journey|outputs|remote|open-data|report|explorer|live|gallery|query-panel)\.spec\.mjs$/, grep: /@firefox/ },
  ],
});
