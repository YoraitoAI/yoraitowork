import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, normalize } from "node:path";

import { createFinanceToolRegistry } from "../src/finance/tools";
import { resultsFolderFor, runFlow, type FlowDefinition } from "../src/finance/flows";

// A flow saves its results in an "output" slot. The person does not have to give one: each run gets a new folder.

const roots: string[] = [];
const saved = { dir: process.env.YORAITO_RESULTS_DIR, client: process.env.YORAITO_CLIENT_NAME };
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
  if (saved.dir === undefined) delete process.env.YORAITO_RESULTS_DIR; else process.env.YORAITO_RESULTS_DIR = saved.dir;
  if (saved.client === undefined) delete process.env.YORAITO_CLIENT_NAME; else process.env.YORAITO_CLIENT_NAME = saved.client;
});

function root(): string {
  const dir = mkdtempSync(join(tmpdir(), "yoraito-results-"));
  roots.push(dir);
  return dir;
}

const flow: FlowDefinition = {
  schemaVersion: 1,
  id: "monthly-note",
  name: "Monthly note: summary",
  version: 1,
  createdAt: "2026-12-01T00:00:00.000Z",
  inputSlots: [
    { name: "month", label: "Month", required: true, kind: "month" },
    { name: "results", label: "Folder for the results", required: true, kind: "output" },
  ],
  steps: [
    { id: "write", op: "artifact.write", input: { path: "{{inputs.results}}/Note {{inputs.month}}.txt", content: "Closed {{inputs.month}}" } },
  ],
  outputs: [{ name: "note", from: "steps.write" }],
};

describe("the results folder of a flow", () => {
  test("left empty, a run saves into a new folder: <results>/<client>/<flow name>/<date and time>", async () => {
    const dir = root();
    process.env.YORAITO_RESULTS_DIR = dir;
    process.env.YORAITO_CLIENT_NAME = "Example Traders: India";
    const at = new Date(2026, 11, 4, 9, 5, 7);
    const result = await runFlow(flow, { month: "2026-11" }, { tools: createFinanceToolRegistry(), now: () => at });
    expect(result.status).toBe("ok");
    const folder = join(dir, "Example Traders India", "Monthly note summary", "2026-12-04 09-05-07");
    expect(readFileSync(join(folder, "Note 2026-11.txt"), "utf8")).toBe("Closed 2026-11");
    // The run's results name the file in that folder, so the page can open it.
    expect(normalize((result.manifest?.outputs.note as { path: string }).path)).toBe(join(folder, "Note 2026-11.txt"));
  });

  test("a folder the person chose is used as it is", async () => {
    const chosen = root();
    process.env.YORAITO_RESULTS_DIR = root();
    const result = await runFlow(flow, { month: "2026-11", results: chosen }, { tools: createFinanceToolRegistry() });
    expect(result.status).toBe("ok");
    expect(existsSync(join(chosen, "Note 2026-11.txt"))).toBe(true);
  });

  test("other inputs are still required", async () => {
    process.env.YORAITO_RESULTS_DIR = root();
    const result = await runFlow(flow, {}, { tools: createFinanceToolRegistry() });
    expect(result.status).toBe("paused");
    expect(result.paused?.message).toBe("Missing required input: month.");
  });

  test("without a results setting the folder is in Documents, without a client when the app names none", async () => {
    const at = new Date(2026, 0, 2, 3, 4, 5);
    const folder = await resultsFolderFor({ name: "Payroll / bank" }, at, { YORAITO_RESULTS_DIR: undefined, YORAITO_CLIENT_NAME: undefined });
    expect(folder.endsWith(join("Documents", "YoraitoWork results", "Payroll bank", "2026-01-02 03-04-05"))).toBe(true);
  });
});
