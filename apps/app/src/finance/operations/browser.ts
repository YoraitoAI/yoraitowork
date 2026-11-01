import { z } from "zod";
import { defineFinanceTool, type FinanceTool } from "../tools/registry";

const targetSchema = z.object({ role: z.string().optional(), name: z.string().optional(), tag: z.string().optional() });
const stepSchema = z.object({
  id: z.number().int().positive(),
  kind: z.enum(["navigate", "click", "fill", "select", "key", "extract"]),
  target: targetSchema.optional(),
  parameter: z.string().optional(),
  field: z.string().optional(),
  key: z.enum(["Enter", "Tab", "Escape"]).optional(),
});

export const browserRunTool = defineFinanceTool({
  name: "browser.run",
  title: "Replay a browser workflow",
  description: "Replay a recorded browser workflow with Playwright. Navigation addresses and field values come only from explicit run inputs; screenshots are written as artifacts.",
  category: "workflow",
  sideEffect: "network",
  inputSchema: z.object({
    steps: z.array(stepSchema).min(1),
    inputs: z.record(z.string(), z.string()).default({}),
    parametersJson: z.string().optional(),
    startUrl: z.string().url().optional(),
    headless: z.boolean().optional(),
    screenshotDir: z.string().min(1).optional(),
  }),
  outputSchema: z.object({
    fields: z.record(z.string(), z.string()),
    screenshots: z.array(z.string()),
    steps: z.number().int().nonnegative(),
  }),
  async run(input) {
    if (input.steps.some((step) => step.kind === "navigate") && !input.startUrl) {
      throw new Error("A start URL is required for a recorded navigation.");
    }
    const playwrightModule = "playwright";
    const { chromium } = await import(playwrightModule);
    const browser = await chromium.launch({ headless: input.headless !== false });
    const page = await browser.newPage();
    const fields: Record<string, string> = {};
    const screenshots: string[] = [];
    const inputs = input.parametersJson ? JSON.parse(input.parametersJson) as Record<string, string> : input.inputs;
    try {
      const { mkdir } = await import("node:fs/promises");
      const { join } = await import("node:path");
      if (input.screenshotDir) await mkdir(input.screenshotDir, { recursive: true });
      let navigated = false;
      for (const step of input.steps) {
        if (step.kind === "navigate") {
          if (!navigated) { await page.goto(input.startUrl!, { waitUntil: "domcontentloaded" }); navigated = true; }
        } else {
          const locator = (() => {
            const role = step.target?.role;
            const name = step.target?.name;
            if (role && name && ["button", "link", "textbox", "combobox", "checkbox", "radio", "heading"].includes(role)) {
              return page.getByRole(role as "button", { name, exact: false }).first();
            }
            if (name) return page.getByText(name, { exact: false }).first();
            throw new Error(`Browser step ${step.id} has no usable target.`);
          })();
          if (step.kind === "click") await locator.click();
          else if (step.kind === "fill") await locator.fill(inputs[step.parameter ?? ""] ?? "");
          else if (step.kind === "select") await locator.selectOption(inputs[step.parameter ?? ""] ?? "");
          else if (step.kind === "key") await locator.press(step.key ?? "Enter");
          else if (step.kind === "extract") {
            const value = await locator.inputValue().catch(async () => await locator.innerText());
            fields[step.field ?? `field_${step.id}`] = value;
          }
        }
        if (input.screenshotDir) {
          const path = join(input.screenshotDir, `step-${step.id}.png`);
          await page.screenshot({ path, fullPage: true });
          screenshots.push(path);
        }
      }
      return { fields, screenshots, steps: input.steps.length };
    } finally {
      await browser.close();
    }
  },
});

export const browserOperations: FinanceTool[] = [browserRunTool];
