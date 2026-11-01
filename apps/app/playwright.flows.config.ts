import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./demo/flows",
  timeout: 240_000,
  fullyParallel: false,
  workers: 1,
  use: { trace: "on", video: "on" },
});
