import { defineConfig } from "@playwright/test";
export default defineConfig({
  testDir: "tests/e2e",
  timeout: 30000,
  workers: 1,
  reporter: [
    ["list"],
    ["json", { outputFile: "artifacts/qa/playwright.json" }],
  ],
  use: {
    baseURL: "http://127.0.0.1:4318",
    viewport: { width: 1440, height: 940 },
    launchOptions: {
      executablePath:
        process.env.BRANCHLINE_BROWSER ||
        "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
    },
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
});
