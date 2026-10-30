import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./demo/bank-rec",
  outputDir: "./demo-artifacts/bank-rec/test-results",
  timeout: 120_000,
  use: {
    baseURL: "http://localhost:5202",
    viewport: { width: 1440, height: 1000 },
    deviceScaleFactor: 2,
    video: "on",
    recordVideo: { dir: "./demo-artifacts/bank-rec/video", size: { width: 1440, height: 1000 } },
    trace: "on",
  },
  webServer: [
    {
      command: "node test-support/fake-local-model.mjs",
      url: "http://127.0.0.1:5303/health",
      reuseExistingServer: true,
      timeout: 30_000,
      env: { FAKE_LOCAL_MODEL_PORT: "5303" },
    },
    {
      command: "pnpm exec vite --port 5202 --strictPort",
      url: "http://localhost:5202/bank-rec.html",
      reuseExistingServer: true,
      timeout: 120_000,
      env: { OPENWORK_DEV_MODE: "1" },
    },
  ],
});
