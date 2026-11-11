import { describe, expect, test } from "bun:test";

import { validateNewFlow } from "../src/finance/flows/runner";
import type { FlowDefinition } from "../src/finance/flows/schema";
import { dataContractOperations } from "../src/finance/operations/data-contract";
import { dataIngestOperations } from "../src/finance/operations/data-ingest";

// A table loaded without a name is named after the file, and the file's name changes every period. The flow
// the assistant wrote in the demo loaded bank-2026-09.csv without a name and then checked a table called
// bank_statement: it passed for September and stopped in October with a missing file. It is now refused when saved.
const operations = [...dataIngestOperations, ...dataContractOperations];
const lookup = { get: (name: string) => operations.find((operation) => operation.name === name) };

function flow(source: Record<string, unknown>): FlowDefinition {
  return {
    schemaVersion: 1,
    id: "monthly-check",
    name: "Monthly check",
    version: 1,
    createdAt: "2026-01-01T00:00:00Z",
    inputSlots: [{ name: "bank", label: "Bank statement" }],
    steps: [
      { id: "load", op: "data.ingest", input: { sources: [{ path: "{{inputs.bank}}", headerRow: 1, ...source }] } },
      { id: "check", op: "data.contract", needs: ["load"], input: { snapshotId: "{{steps.load.snapshotId}}", table: "bank_statement", columns: [{ name: "Amount" }] } },
    ],
  };
}

describe("a loaded table has to be named", () => {
  test("a source with a table name is accepted", () => {
    expect(validateNewFlow(flow({ table: "bank_statement" }), lookup)).toEqual([]);
  });

  test("a source without one is refused, naming the step and the source, with the way to fix it", () => {
    const errors = validateNewFlow(flow({}), lookup);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain("load (data.ingest): sources.0 has no table name");
    expect(errors[0]).toContain('Add "table" with a neutral name');
  });

  test("an empty name does not count", () => {
    const errors = validateNewFlow(flow({ table: "  " }), lookup);
    expect(errors.some((error) => error.includes("sources.0 has no table name"))).toBe(true);
  });

  test("a name that is filled in when the flow runs counts", () => {
    const withInput = { ...flow({ table: "{{inputs.table}}" }), inputSlots: [{ name: "bank", label: "Bank statement" }, { name: "table", label: "Table" }] };
    expect(validateNewFlow(withInput, lookup)).toEqual([]);
  });

  test("each unnamed source in a step is reported separately", () => {
    const two: FlowDefinition = {
      ...flow({ table: "bank_statement" }),
      steps: [
        { id: "load", op: "data.ingest", input: { sources: [{ path: "{{inputs.bank}}", headerRow: 1 }, { path: "{{inputs.bank}}", headerRow: 1, table: "ledger" }, { path: "{{inputs.bank}}", headerRow: 1 }] } },
      ],
    };
    const errors = validateNewFlow(two, lookup);
    expect(errors.map((error) => /sources\.(\d)/.exec(error)?.[1])).toEqual(["0", "2"]);
  });
});
