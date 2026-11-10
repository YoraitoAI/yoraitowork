import { describe, expect, test } from "bun:test";

import { validateNewFlow } from "../src/finance/flows/runner";
import type { FlowDefinition } from "../src/finance/flows/schema";
import { dataContractOperations } from "../src/finance/operations/data-contract";
import { dataIngestOperations } from "../src/finance/operations/data-ingest";
import { duckdbQueryOperations } from "../src/finance/operations/duckdb-query";

// The rules a repeating flow has to follow are checked when a flow is written, so the person asking for it never
// has to spell them out in a request. Each rule below says what is wrong and how to fix it, and nothing is changed
// silently.
const operations = [...dataIngestOperations, ...dataContractOperations, ...duckdbQueryOperations];
const lookup = { get: (name: string) => operations.find((operation) => operation.name === name) };

function flow(overrides: { table?: string; snapshotId?: string; sql?: string }): FlowDefinition {
  return {
    schemaVersion: 1,
    id: "monthly-check",
    name: "Monthly check",
    version: 1,
    createdAt: "2026-01-01T00:00:00Z",
    inputSlots: [{ name: "bank", label: "Bank statement" }],
    steps: [
      { id: "load", op: "data.ingest", input: { sources: [{ path: "{{inputs.bank}}", table: overrides.table ?? "bank_statement", headerRow: 0 }] } },
      { id: "check", op: "data.contract", input: { snapshotId: "{{steps.load.snapshotId}}", table: "bank_statement", columns: [{ name: "Amount" }] } },
      { id: "total", op: "query.duckdb", input: { snapshotId: overrides.snapshotId ?? "{{steps.load.snapshotId}}", sql: overrides.sql ?? "select sum(Amount) as total from bank_statement" } },
    ],
  };
}

describe("a flow that follows the rules is accepted", () => {
  test("neutral table names and the snapshot from the loading step", () => {
    expect(validateNewFlow(flow({}), lookup)).toEqual([]);
  });

  test("a date inside quotes in the SQL is not mistaken for a table name", () => {
    expect(validateNewFlow(flow({ sql: "select sum(Amount) from bank_statement where Date >= '2026-01-01'" }), lookup)).toEqual([]);
  });
});

describe("a snapshot id cannot be written into a flow", () => {
  test("a fixed snapshot id is rejected with the way to fix it", () => {
    const errors = validateNewFlow(flow({ snapshotId: "snap_20261110111758991_20f02e" }), lookup);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain("total: snapshotId \"snap_20261110111758991_20f02e\" is written into the flow");
    expect(errors[0]).toContain("{{steps.<loadStepId>.snapshotId}}");
  });
});

describe("a year and month cannot be written into a table name", () => {
  test.each(["bank_2026_09", "bank_2026-09", "bank202609", "2026_09_bank"])("the table name %s is rejected", (table) => {
    const errors = validateNewFlow(flow({ table }), lookup);
    expect(errors.some((error) => error.includes(`table name "${table}" has a year and month in it`))).toBe(true);
  });

  test("the SQL naming such a table is rejected too", () => {
    const errors = validateNewFlow(flow({ sql: "select sum(Amount) from bank_2026_09" }), lookup);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain("the SQL names a table with a year and month in it (bank_2026_09)");
  });

  test("a table name that only contains digits for another reason is accepted", () => {
    expect(validateNewFlow(flow({ table: "statement_1234" }), lookup)).toEqual([]);
    expect(validateNewFlow(flow({ table: "bank_2026_13" }), lookup)).toEqual([]);
  });
});
