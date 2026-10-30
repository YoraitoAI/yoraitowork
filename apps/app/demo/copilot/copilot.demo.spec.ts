import { expect, test } from "@playwright/test";

test("finance copilot — ask, route, result, hash", async ({ page }) => {
  await page.goto("/finance-copilot.html");

  await expect(page.getByTestId("copilot-preview")).toBeVisible();
  await expect(page.getByText("The answer comes with the tool.")).toBeVisible();

  await page.getByTestId("suggest-working-capital").click();
  await expect(page.getByTestId("copilot-result")).toContainText("finance.analysis.working_capital");
  await expect(page.getByTestId("copilot-result")).toContainText("CCC");
  await expect(page.getByTestId("copilot-raw")).toContainText("cash_conversion_cycle");
  await page.screenshot({ path: "demo-artifacts/copilot/working-capital.png", fullPage: true });
  await page.waitForTimeout(800);

  await page.getByTestId("suggest-valuation").click();
  await expect(page.getByTestId("copilot-result")).toContainText("finance.analysis.valuation");
  await expect(page.getByTestId("copilot-result")).toContainText("EV mid");
  await page.screenshot({ path: "demo-artifacts/copilot/valuation.png", fullPage: true });
  await page.waitForTimeout(800);

  await page.getByTestId("copilot-input").fill("How concentrated are our customers?");
  await page.getByTestId("copilot-submit").click();
  await expect(page.getByTestId("copilot-result")).toContainText("finance.analysis.concentration");
  await expect(page.getByTestId("copilot-result")).toContainText("HHI");
  await page.screenshot({ path: "demo-artifacts/copilot/concentration.png", fullPage: true });
});
