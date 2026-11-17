import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createSourceTools } from "../src/finance/operations/source";
import { MemorySourceSyncStore } from "../src/finance/sources";
import { FinanceToolRegistry } from "../src/finance/tools/registry";

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function registry() {
  const tools = new FinanceToolRegistry();
  const store = new MemorySourceSyncStore();
  for (const tool of createSourceTools(tools, { store })) tools.register(tool);
  return tools;
}

describe("source sync", () => {
  test("finds files, hashes them, and skips unchanged files on the next run", async () => {
    const root = mkdtempSync(join(tmpdir(), "yoraito-source-"));
    roots.push(root);
    mkdirSync(join(root, "nested"));
    writeFileSync(join(root, "a.csv"), "a,b\n1,2\n");
    writeFileSync(join(root, "nested", "b.pdf"), "%PDF-1.4\n");
    writeFileSync(join(root, "notes.tmp"), "ignore me");
    const tools = registry();
    const first = await tools.call("source.sync", { path: root, extensions: ["csv", "pdf"] }) as { added: unknown[]; unchanged: number; items: unknown[] };
    expect(first.items).toHaveLength(2);
    expect(first.added).toHaveLength(2);
    expect(first.unchanged).toBe(0);
    const second = await tools.call("source.sync", { path: root, extensions: ["csv", "pdf"] }) as { added: unknown[]; unchanged: number };
    expect(second.added).toHaveLength(0);
    expect(second.unchanged).toBe(2);
  });

  test("reports a changed file and a removed file", async () => {
    const root = mkdtempSync(join(tmpdir(), "yoraito-source-"));
    roots.push(root);
    writeFileSync(join(root, "a.csv"), "a,b\n1,2\n");
    writeFileSync(join(root, "b.csv"), "a,b\n3,4\n");
    const tools = registry();
    await tools.call("source.sync", { path: root });
    writeFileSync(join(root, "a.csv"), "a,b\n1,9\n");
    rmSync(join(root, "b.csv"));
    const next = await tools.call("source.sync", { path: root }) as { changed: Array<{ itemId: string }>; removed: Array<{ itemId: string }> };
    expect(next.changed.map((item) => item.itemId)).toEqual(["a.csv"]);
    expect(next.removed.map((item) => item.itemId)).toEqual(["b.csv"]);
  });

  test("lists saved source states with item counts", async () => {
    const root = mkdtempSync(join(tmpdir(), "yoraito-source-"));
    roots.push(root);
    writeFileSync(join(root, "a.csv"), "a,b\n1,2\n");
    const tools = registry();
    await tools.call("source.sync", { path: root });
    const states = await tools.call("source.list", {}) as Array<{ itemCount: number; scopeId: string }>;
    expect(states).toHaveLength(1);
    expect(states[0]!.itemCount).toBe(1);
  });
});
