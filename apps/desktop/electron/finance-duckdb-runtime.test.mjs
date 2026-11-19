import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { duckdbRuntimeEnv } from "./finance-duckdb-runtime.mjs";

function serverDir(withRuntime) {
  const root = mkdtempSync(join(tmpdir(), "yoraito-duckdb-"));
  const server = join(root, "server.mjs");
  writeFileSync(server, "");
  const runtime = join(root, "duckdb-runtime");
  const modulePath = join(runtime, "node_modules", "@duckdb", "node-api", "lib", "index.js");
  if (withRuntime) {
    mkdirSync(join(modulePath, ".."), { recursive: true });
    writeFileSync(modulePath, "");
  }
  return { root, server, runtime, modulePath };
}

test("points the server at the DuckDB shipped beside it", () => {
  const { root, server, runtime, modulePath } = serverDir(true);
  try {
    assert.deepEqual(duckdbRuntimeEnv(server, {}), { NODE_PATH: runtime, YORAITO_DUCKDB_MODULE_PATH: modulePath });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("keeps an existing NODE_PATH after the runtime folder", () => {
  const { root, server, runtime } = serverDir(true);
  try {
    assert.equal(duckdbRuntimeEnv(server, { NODE_PATH: "/somewhere" }).NODE_PATH, [runtime, "/somewhere"].join(delimiter));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("adds nothing without a shipped runtime (a dev checkout or a command override)", () => {
  const { root, server } = serverDir(false);
  try {
    assert.deepEqual(duckdbRuntimeEnv(server, { NODE_PATH: "/somewhere" }), {});
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
