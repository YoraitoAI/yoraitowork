import { expect, test } from "@playwright/test";

const BASE = "http://127.0.0.1:11500";
const MODEL = "mlx-community/Qwen3.5-4B-MLX-4bit";

test("real MLX local model explains a stale receipt", async ({ page }) => {
  test.setTimeout(180_000);

  await page.goto(
    `/calc-receipt.html?scenario=stale&modelBaseUrl=${encodeURIComponent(BASE)}&model=${encodeURIComponent(MODEL)}`,
  );

  await expect(page.getByTestId("receipt-panel")).toContainText("Mismatch");
  await expect(page.getByTestId("local-model-base")).toHaveValue(BASE);
  await expect(page.getByTestId("local-model-name")).toHaveValue(MODEL);

  await page.getByTestId("test-local-model").click();
  await expect(page.getByTestId("local-model-status")).toContainText("Connected", { timeout: 30_000 });

  await page.getByTestId("explain-local-model").click();
  const answer = page.getByTestId("local-model-answer");
  await expect(answer).toBeVisible({ timeout: 90_000 });
  await expect(answer).toContainText(/1,?200,?000/);
  await expect(answer).toContainText(/1,?240,?500/);

  await page.screenshot({ path: "demo-artifacts/local-model/real.png", fullPage: true });
  await page.waitForTimeout(1500);
});
