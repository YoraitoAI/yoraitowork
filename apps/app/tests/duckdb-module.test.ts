import { describe, expect, test } from "bun:test";
import { resolve } from "node:path";

import { duckdbModuleSpecifier } from "../src/finance/operations/duckdb-module";

describe("duckdbModuleSpecifier", () => {
  test("no setting means the normal package", async () => {
    expect(await duckdbModuleSpecifier(undefined)).toBe("@duckdb/node-api");
    expect(await duckdbModuleSpecifier("   ")).toBe("@duckdb/node-api");
  });

  test("an absolute file path becomes a file URL, which is what import() needs on Windows", async () => {
    const path = resolve("runtime", "node_modules", "node-api", "index.js");
    const specifier = await duckdbModuleSpecifier(path);
    expect(specifier.startsWith("file://")).toBe(true);
    expect(decodeURIComponent(new URL(specifier).pathname)).toContain("node-api/index.js");
  });

  test("a package name or an existing URL is passed through untouched", async () => {
    expect(await duckdbModuleSpecifier("some-package")).toBe("some-package");
    expect(await duckdbModuleSpecifier("file:///opt/duck/index.js")).toBe("file:///opt/duck/index.js");
  });
});
