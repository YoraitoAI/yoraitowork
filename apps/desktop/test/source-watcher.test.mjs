import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { acceptsSourceWatchFile, startSourceWatcher } from "../electron/source-watcher.mjs";

test("source watcher filters temp files and debounces a real change", async () => {
  const root = mkdtempSync(join(tmpdir(), "yoraito-watch-"));
  const watches = join(root, "watches");
  const source = join(root, "inbox");
  const { mkdirSync } = await import("node:fs");
  mkdirSync(source);
  assert.equal(acceptsSourceWatchFile({ extensions: [".csv"] }, "orders.csv"), true);
  assert.equal(acceptsSourceWatchFile({ extensions: [".csv"] }, "orders.tmp"), false);
  const runs = [];
  const watcher = startSourceWatcher({
    dir: watches,
    debounceMs: 40,
    run: async (watch, change) => { runs.push({ watchId: watch.id, change }); return { status: "ok" }; },
  });
  try {
    await watcher.save({ id: "inbox", path: source, flowId: "orders-flow", extensions: [".csv"] });
    await new Promise((resolve) => setTimeout(resolve, 80));
    writeFileSync(join(source, "orders.csv"), "a,b\n1,2\n");
    for (let attempt = 0; attempt < 50 && runs.length === 0; attempt += 1) await new Promise((resolve) => setTimeout(resolve, 50));
    assert.equal(runs.length, 1);
    assert.equal(runs[0].watchId, "inbox");
    assert.equal(runs[0].change.filename, "orders.csv");
  } finally {
    watcher.stop();
    rmSync(root, { recursive: true, force: true });
  }
});
