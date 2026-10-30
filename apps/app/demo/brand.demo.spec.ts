import { expect, test } from "@playwright/test";

test("Yoraito brand system — light and dark", async ({ page }) => {
  await page.goto("/brand.html");

  await expect(page.getByTestId("brand-preview")).toBeVisible();
  await expect(page.getByText("Every number has a receipt.")).toBeVisible();
  await expect(page.getByTestId("brand-mark")).toContainText("Yoraito");
  await expect(page.getByTestId("money-current").first()).toContainText("1,240,500.00");
  await expect(page.getByTestId("money-current").nth(2)).toContainText("(184,900.00)");

  await page.screenshot({ path: "demo-artifacts/brand/light.png", fullPage: true });
  await page.waitForTimeout(1200);

  await page.getByTestId("theme-dark").click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await page.screenshot({ path: "demo-artifacts/brand/dark.png", fullPage: true });
  await page.waitForTimeout(1200);

  await page.getByTestId("theme-light").click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");

  await page.goto("/brand.html?scenario=failure");
  await expect(page.getByText("A blocked close still shows its work.")).toBeVisible();
  await expect(page.locator('[data-status="blocked"]').first()).toBeVisible();
  await expect(page.getByText("Mapping needed")).toBeVisible();
  await page.screenshot({ path: "demo-artifacts/brand/failure.png", fullPage: true });
  await page.waitForTimeout(1200);
});
