import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./demo/calc",
  outputDir: "./demo-artifacts/calc/test-results",
  timeout: 60_000,
  use: {
    baseURL: "http://localhost:5200",
    viewport: { width: 1440, height: 1000 },
    deviceScaleFactor: 2,
    video: "on",
    recordVideo: { dir: "./demo-artifacts/calc/video", size: { width: 1440, height: 1000 } },
    trace: "on",
  },
  webServer: [
    {
      command: "node test-support/fake-local-model.mjs",
      url: "http://127.0.0.1:5301/health",
      reuseExistingServer: true,
      timeout: 30_000,
    },
    {
      command: "pnpm exec vite --port 5200 --strictPort",
      url: "http://localhost:5200/calc-receipt.html",
      reuseExistingServer: true,
      timeout: 120_000,
      env: { OPENWORK_DEV_MODE: "1" },
    },
  ],
});
