import { describe, expect, test } from "bun:test";

import { hashFlow, validateNewFlow } from "../src/finance/flows/runner";
import { flowDefinitionSchema, type FlowDefinition, type FlowException } from "../src/finance/flows/schema";
import { dataContractOperations } from "../src/finance/operations/data-contract";
import { dataIngestOperations } from "../src/finance/operations/data-ingest";
import { duckdbQueryOperations } from "../src/finance/operations/duckdb-query";

// An exception is an explicit, recorded override for one rule on one step. It excuses nothing else.
const operations = [...dataIngestOperations, ...dataContractOperations, ...duckdbQueryOperations];
const lookup = { get: (name: string) => operations.find((operation) => operation.name === name) };

const pinned = "snap_20261110111758991_20f02e";

function flow(overrides: { table?: string; snapshotId?: string; sql?: string; headerRow?: number | string; exceptions?: FlowException[] }): FlowDefinition {
  return {
    schemaVersion: 1,
    id: "monthly-check",
    name: "Monthly check",
    version: 1,
    createdAt: "2026-01-01T00:00:00Z",
    inputSlots: [{ name: "bank", label: "Bank statement" }],
    steps: [
      { id: "load", op: "data.ingest", input: { sources: [{ path: "{{inputs.bank}}", table: overrides.table ?? "bank_statement", headerRow: overrides.headerRow ?? 1 }] } },
      { id: "check", op: "data.contract", input: { snapshotId: "{{steps.load.snapshotId}}", table: "bank_statement", columns: [{ name: "Amount" }] } },
      { id: "total", op: "query.duckdb", input: { snapshotId: overrides.snapshotId ?? "{{steps.load.snapshotId}}", sql: overrides.sql ?? "select sum(Amount) as total from bank_statement" } },
    ],
    ...(overrides.exceptions ? { exceptions: overrides.exceptions } : {}),
  };
}

function exception(rule: FlowException["rule"], stepId: string): FlowException {
  return { rule, stepId, reason: "Prior-year comparison is deliberate", approvedBy: "Dana Controller" };
}

describe("an exception excuses its rule on its step", () => {
  test("a pinned snapshot", () => {
    expect(validateNewFlow(flow({ snapshotId: pinned, exceptions: [exception("snapshot_literal", "total")] }), lookup)).toEqual([]);
  });

  test("a year and month in a table field", () => {
    expect(validateNewFlow(flow({ table: "ledger_2025_12", exceptions: [exception("period_in_table_name", "load")] }), lookup)).toEqual([]);
  });

  test("a year and month table name inside SQL", () => {
    expect(validateNewFlow(flow({ sql: "select sum(Amount) from ledger_2025_12", exceptions: [exception("period_in_sql", "total")] }), lookup)).toEqual([]);
  });
});

describe("an exception excuses nothing else", () => {
  test("the same exception on another step still errors", () => {
    const errors = validateNewFlow(flow({ snapshotId: pinned, exceptions: [exception("snapshot_literal", "check")] }), lookup);
    expect(errors.some((error) => error.includes("total: snapshotId"))).toBe(true);
    expect(errors.some((error) => error.includes('"snapshot_literal" on step check excuses nothing'))).toBe(true);
  });

  test("a different rule still errors", () => {
    const errors = validateNewFlow(flow({ snapshotId: pinned, exceptions: [exception("period_in_sql", "total")] }), lookup);
    expect(errors.some((error) => error.includes("total: snapshotId"))).toBe(true);
  });

  test("headerRow auto is not excused by any exception", () => {
    const all = [exception("snapshot_literal", "load"), exception("period_in_table_name", "load"), exception("period_in_sql", "load")];
    const errors = validateNewFlow(flow({ headerRow: "auto", exceptions: all }), lookup);
    expect(errors.some((error) => error.includes('headerRow "auto"'))).toBe(true);
  });
});

describe("exceptions are checked", () => {
  test("an unknown step id", () => {
    const errors = validateNewFlow(flow({ exceptions: [exception("snapshot_literal", "nope")] }), lookup);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain('"snapshot_literal" names step "nope", which is not a step of this flow');
  });

  test("an unused exception", () => {
    const errors = validateNewFlow(flow({ exceptions: [exception("snapshot_literal", "total")] }), lookup);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain('"snapshot_literal" on step total excuses nothing');
  });

  test("a duplicate exception", () => {
    const errors = validateNewFlow(flow({ snapshotId: pinned, exceptions: [exception("snapshot_literal", "total"), exception("snapshot_literal", "total")] }), lookup);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain('"snapshot_literal" on step total is listed more than once');
  });

  test("the schema rejects a short reason, a missing approver and an unknown rule", () => {
    const base = flow({});
    expect(flowDefinitionSchema.safeParse({ ...base, exceptions: [{ ...exception("snapshot_literal", "total"), reason: "too short" }] }).success).toBe(false);
    expect(flowDefinitionSchema.safeParse({ ...base, exceptions: [{ rule: "snapshot_literal", stepId: "total", reason: "A long enough reason" }] }).success).toBe(false);
    expect(flowDefinitionSchema.safeParse({ ...base, exceptions: [{ ...exception("snapshot_literal", "total"), rule: "write_approval" }] }).success).toBe(false);
    expect(flowDefinitionSchema.safeParse({ ...base, exceptions: [exception("snapshot_literal", "total")] }).success).toBe(true);
  });
});

describe("exceptions are part of the saved flow", () => {
  test("two flows that differ only in exceptions hash differently", async () => {
    const plain = flow({ snapshotId: pinned });
    const excused = flow({ snapshotId: pinned, exceptions: [exception("snapshot_literal", "total")] });
    expect(await hashFlow(plain)).not.toBe(await hashFlow(excused));
  });

  test("a flow with no exceptions behaves as before", () => {
    expect(validateNewFlow(flow({}), lookup)).toEqual([]);
    expect(validateNewFlow(flow({ snapshotId: pinned }), lookup)).toHaveLength(1);
  });
});
