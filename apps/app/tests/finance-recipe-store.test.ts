import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, test } from "bun:test";

import { FileRecipeStore } from "../src/finance/recipes/file-store";
import { MemoryRecipeStore } from "../src/finance/recipes/memory-store";
import type { Recipe } from "../src/finance/recipes";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function recipe(version: number): Recipe {
  return {
    schemaVersion: 1,
    id: "concentration",
    name: "Customer concentration",
    version,
    createdAt: "2026-10-31T00:00:00.000Z",
    inputSlots: [],
    steps: [{ id: "c", tool: "finance.analysis.concentration", input: { entities: [{ name: "A", value: 80 }, { name: "B", value: 20 }] } }],
  };
}

describe("recipe stores", () => {
  test("memory store returns the latest version", async () => {
    const store = new MemoryRecipeStore();
    await store.save(recipe(1));
    await store.save(recipe(2));
    expect((await store.get("concentration"))?.version).toBe(2);
    expect((await store.get("concentration", 1))?.version).toBe(1);
    expect(await store.list()).toHaveLength(1);
  });

  test("file store survives a new instance and keeps versions", async () => {
    const root = mkdtempSync(join(tmpdir(), "yoraito-recipes-"));
    dirs.push(root);
    const first = new FileRecipeStore(root);
    await first.save(recipe(1));
    await first.save(recipe(2));
    const second = new FileRecipeStore(root);
    expect((await second.get("concentration"))?.version).toBe(2);
    expect((await second.get("concentration", 1))?.version).toBe(1);
    expect((await second.list())[0]?.name).toBe("Customer concentration");
  });
});
