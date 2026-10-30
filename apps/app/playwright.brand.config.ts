import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./demo",
  outputDir: "./demo-artifacts/brand/test-results",
  timeout: 60_000,
  use: {
    baseURL: "http://localhost:5199",
    viewport: { width: 1440, height: 1000 },
    deviceScaleFactor: 2,
    video: "on",
    recordVideo: { dir: "./demo-artifacts/brand/video", size: { width: 1440, height: 1000 } },
    trace: "on",
  },
  webServer: {
    command: "pnpm exec vite --port 5199 --strictPort",
    url: "http://localhost:5199/brand.html",
    reuseExistingServer: true,
    timeout: 120_000,
    env: { OPENWORK_DEV_MODE: "1" },
  },
});
