import { expect, test } from "@playwright/test";

test("calculation receipt — match, stale, engine switch, verify", async ({ page }) => {
  await page.goto("/calc-receipt.html?modelBaseUrl=http://127.0.0.1:5301&model=yoraito-essential-v1");

  await expect(page.getByTestId("calc-preview")).toBeVisible();
  await expect(page.getByTestId("receipt-panel")).toContainText("Matched");
  await expect(page.getByTestId("receipt-formula")).toHaveText("=SUM(D4:D8)");
  await expect(page.getByTestId("receipt-sources")).toHaveText("D4, D5, D6, D7, D8");
  await expect(page.getByTestId("receipt-cached")).toContainText("1,240,500.00");
  await expect(page.getByTestId("receipt-recalculated")).toContainText("1,240,500.00");
  await page.screenshot({ path: "demo-artifacts/calc/matched.png", fullPage: true });

  await page.getByTestId("scenario-stale").click();
  await expect(page.getByTestId("receipt-panel")).toContainText("Mismatch");
  await expect(page.getByTestId("receipt-cached")).toContainText("1,200,000.00");
  await expect(page.getByTestId("receipt-recalculated")).toContainText("1,240,500.00");
  await expect(page.getByTestId("receipt-difference")).toContainText("40,500.00");
  await page.screenshot({ path: "demo-artifacts/calc/stale.png", fullPage: true });

  await page.getByTestId("test-local-model").click();
  await expect(page.getByTestId("local-model-status")).toContainText("Connected");
  await page.getByTestId("explain-local-model").click();
  await expect(page.getByTestId("local-model-answer")).toContainText("1,200,000.00");
  await expect(page.getByTestId("local-model-answer")).toContainText("1,240,500.00");
  await page.screenshot({ path: "demo-artifacts/calc/local-model.png", fullPage: true });

  await page.getByTestId("engine-select").selectOption("libreoffice");
  await expect(page.getByTestId("receipt-panel")).toContainText("LibreOffice headless");
  await page.getByTestId("verify-receipt").click();
  await expect(page.getByTestId("verify-result")).toHaveText("Receipt verified");
  await page.screenshot({ path: "demo-artifacts/calc/verified.png", fullPage: true });

  await page.getByTestId("cell-E9").click();
  await expect(page.getByTestId("receipt-formula")).toHaveText("=SUM(E4:E8)");
  await page.waitForTimeout(1200);
});
