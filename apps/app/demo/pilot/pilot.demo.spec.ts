import { expect, test } from "@playwright/test";

test("read-only pilot — tasks, sample walkthrough, report export", async ({ page }) => {
  await page.goto("/pilot.html");

  await expect(page.getByTestId("pilot-preview")).toContainText("Read-only pilot");
  await expect(page.getByTestId("pilot-summary")).toContainText("0/5 done");

  await page.getByTestId("sample-walkthrough").click();
  await expect(page.getByTestId("pilot-summary")).toContainText("4/5 done");
  await page.getByTestId("mark-watch-me").click();
  await expect(page.getByTestId("pilot-summary")).toContainText("5/5 done");

  await page.getByTestId("pilot-feedback").fill("Pilot demo: the evidence panel and local explanation are the useful parts.");
  await page.screenshot({ path: "demo-artifacts/pilot/pilot.png", fullPage: true });

  const download = page.waitForEvent("download");
  await page.getByTestId("export-pilot-report").click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/^yoraito-pilot-\d{4}-\d{2}-\d{2}\.json$/);
  await page.waitForTimeout(1200);
});
