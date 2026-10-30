import { defineConfig } from "@playwright/test";

// Real local-model demo. Requires the MLX server on :11500.
// This is deliberately separate from the deterministic fake-model demo.
export default defineConfig({
  testDir: "./demo/local-model",
  outputDir: "./demo-artifacts/local-model/test-results",
  timeout: 180_000,
  use: {
    baseURL: "http://localhost:5201",
    viewport: { width: 1440, height: 1000 },
    deviceScaleFactor: 2,
    video: "on",
    recordVideo: { dir: "./demo-artifacts/local-model/video", size: { width: 1440, height: 1000 } },
    trace: "on",
  },
  webServer: {
    command: "pnpm exec vite --port 5201 --strictPort",
    url: "http://localhost:5201/calc-receipt.html",
    reuseExistingServer: true,
    timeout: 120_000,
    env: { OPENWORK_DEV_MODE: "1" },
  },
});
