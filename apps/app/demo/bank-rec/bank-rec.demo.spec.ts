import { expect, test } from "@playwright/test";

test("bank reconciliation — scenario, exception, local explanation", async ({ page }) => {
  await page.goto("/bank-rec.html");

  await page.getByTestId("scenario-timing").click();
  await page.getByTestId("run-bank-rec").click();
  await expect(page.getByTestId("stat-matched")).toContainText("7");
  await expect(page.getByTestId("exception-row").first()).toContainText("timing difference");

  await page.getByTestId("exception-row").first().click();
  await expect(page.getByTestId("evidence-panel")).toContainText("Exception evidence");

  await page.getByTestId("local-model-base").fill("http://127.0.0.1:5303");
  await page.getByTestId("local-model-name").fill("yoraito-essential-v1");
  await page.getByTestId("test-local-model").click();
  await expect(page.getByTestId("local-model-status")).toContainText("Connected");
  await page.getByTestId("explain-selection").click();
  await expect(page.getByTestId("local-model-answer")).toBeVisible({ timeout: 30_000 });
  await page.screenshot({ path: "demo-artifacts/bank-rec/timing.png", fullPage: true });

  await page.getByTestId("scenario-ambiguous").click();
  await page.getByTestId("run-bank-rec").click();
  await expect(page.getByTestId("exception-row").first()).toContainText("ambiguous");
  await page.getByTestId("exception-row").first().click();
  await expect(page.getByTestId("evidence-panel")).toContainText("Candidates");
  await page.screenshot({ path: "demo-artifacts/bank-rec/ambiguous.png", fullPage: true });
});

test("bank reconciliation — upload XLSX bank and ledger", async ({ page }) => {
  await page.goto("/bank-rec.html");

  await page.getByTestId("bank-file").setInputFiles("test-fixtures/bank-rec/bank-chase-sep-2026.xlsx");
  await page.getByTestId("ledger-file").setInputFiles("test-fixtures/bank-rec/gl-qbo-sep-2026.xlsx");
  await page.getByTestId("date-format").selectOption("MDY");
  await page.getByTestId("run-bank-rec").click();

  await expect(page.getByTestId("stat-matched")).toContainText("21");
  await expect(page.getByTestId("exception-row")).toHaveCount(6);
  await expect(page.getByTestId("match-row")).toHaveCount(21);
  await page.screenshot({ path: "demo-artifacts/bank-rec/xlsx.png", fullPage: true });
});
