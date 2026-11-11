import { describe, expect, test } from "bun:test";

import { validateNewFlow } from "../src/finance/flows/runner";
import type { FlowDefinition } from "../src/finance/flows/schema";
import { dataContractOperations } from "../src/finance/operations/data-contract";
import { dataIngestOperations } from "../src/finance/operations/data-ingest";
import { duckdbQueryOperations } from "../src/finance/operations/duckdb-query";

// A step whose input has the wrong shape used to be accepted when the flow was saved and only failed when it ran,
// often the following month. It is now refused when saved, with the operation's own message.
const operations = [...dataIngestOperations, ...dataContractOperations, ...duckdbQueryOperations];
const lookup = { get: (name: string) => operations.find((operation) => operation.name === name) };

function flow(contractInput: Record<string, unknown>): FlowDefinition {
  return {
    schemaVersion: 1,
    id: "monthly-check",
    name: "Monthly check",
    version: 1,
    createdAt: "2026-01-01T00:00:00Z",
    inputSlots: [{ name: "bank", label: "Bank statement" }, { name: "columns", label: "Columns" }, { name: "table", label: "Table" }],
    steps: [
      { id: "load", op: "data.ingest", input: { sources: [{ path: "{{inputs.bank}}", table: "bank_statement", headerRow: 1 }] } },
      { id: "check", op: "data.contract", needs: ["load"], input: contractInput },
    ],
  };
}

const good = { snapshotId: "{{steps.load.snapshotId}}", table: "bank_statement", columns: [{ name: "Amount" }] };

describe("step inputs are checked when a flow is saved", () => {
  test("a step with the right shape is accepted", () => {
    expect(validateNewFlow(flow(good), lookup)).toEqual([]);
  });

  test("columns written as plain names instead of objects are refused, naming the step and the field", () => {
    const errors = validateNewFlow(flow({ ...good, columns: ["Date", "Amount"] }), lookup);
    expect(errors.length).toBeGreaterThan(0);
    expect(errors[0]).toContain("check (data.contract): columns.0:");
    expect(errors[0]).toContain("would fail when the flow runs");
  });

  test("a missing required field is refused", () => {
    const { columns: _omitted, ...withoutColumns } = good;
    const errors = validateNewFlow(flow(withoutColumns), lookup);
    expect(errors.some((error) => error.startsWith("check (data.contract): columns:"))).toBe(true);
  });

  test("a value that is filled in when the flow runs is not checked now", () => {
    expect(validateNewFlow(flow({ ...good, columns: "{{inputs.columns}}" }), lookup)).toEqual([]);
    expect(validateNewFlow(flow({ ...good, table: "{{inputs.table}}" }), lookup)).toEqual([]);
  });

  test("an operation the registry does not know is reported once, not twice", () => {
    const unknown = { ...flow(good), steps: [{ id: "x", op: "no.such.op", input: {} }] };
    const errors = validateNewFlow(unknown, lookup);
    expect(errors.filter((error) => error.includes("Unknown operation"))).toHaveLength(1);
  });
});
