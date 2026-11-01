import { describe, expect, test } from "bun:test";

import { recordFlow } from "../src/finance/flows/recorder";
import { validateFlowDefinition } from "../src/finance/flows/runner";
import { createFinanceToolRegistry } from "../src/finance/tools";

describe("flow recorder", () => {
  test("turns observed calls and explicit bindings into a valid draft flow", () => {
    const flow = recordFlow({
      id: "recorded-revenue",
      name: "Recorded revenue",
      inputSlots: [
        { name: "orders", label: "Orders", required: true },
        { name: "outputPath", label: "Workbook", required: true },
      ],
      calls: [
        { id: "read", op: "table.read", input: { content: "CAPTURED CSV", headerRow: 3 } },
        { id: "mapped", op: "table.map", needs: ["read"], input: { table: "{{steps.read}}", mapping: { order_id: "order_id" } } },
        { id: "sheet", op: "table.to_rows", needs: ["mapped"], input: { table: "{{steps.mapped}}" } },
        { id: "write", op: "workbook.write", needs: ["sheet"], input: { path: "CAPTURED PATH", sheets: [{ name: "Revenue", rows: "{{steps.sheet.rows}}" }] } },
      ],
      bindings: [
        { slot: "orders", stepId: "read", path: "content" },
        { slot: "outputPath", stepId: "write", path: "path" },
      ],
      outputs: [{ name: "workbook", from: "steps.write" }],
    });
    expect(flow.steps[0]?.input.content).toBe("{{inputs.orders}}");
    expect(flow.steps[3]?.input.path).toBe("{{inputs.outputPath}}");
    const registry = createFinanceToolRegistry();
    expect(validateFlowDefinition(flow, registry)).toEqual([]);
  });
});

import { patchStepInput, removeMapping, setMapping } from "../src/finance/flows/authoring";

describe("flow authoring edits", () => {
  test("edits mapped columns without changing the rest of the flow", () => {
    const flow = { schemaVersion: 1 as const, id: "edit", name: "Edit", version: 1, createdAt: "2026-10-31T00:00:00.000Z", inputSlots: [], steps: [{ id: "map", op: "table.map", input: { mapping: { amount: "amount" }, strict: true } }] };
    const changed = setMapping(flow, "map", "paid_at", "date");
    expect((changed.steps[0]?.input.mapping as Record<string, unknown>).paid_at).toBe("date");
    expect((changed.steps[0]?.input as Record<string, unknown>).strict).toBe(true);
    const removed = removeMapping(changed, "map", "amount");
    expect((removed.steps[0]?.input.mapping as Record<string, unknown>).amount).toBeUndefined();
    expect(patchStepInput(removed, "map", { strict: false }).steps[0]?.input.strict).toBe(false);
  });
});
