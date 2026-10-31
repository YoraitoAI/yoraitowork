import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";

import { yoraitoIsolationEnv } from "../electron/yoraito-isolation.mjs";

test("every persistent path is under the YoraitoWork user-data root", () => {
  const root = "/tmp/YoraitoWork/user-data";
  const env = yoraitoIsolationEnv(root);
  const forbidden = [
    "/.config/openwork",
    "/.local/share/opencode",
    "/.config/opencode",
    "/.openwork",
  ];
  for (const [key, value] of Object.entries(env)) {
    if (key === "OPENWORK_DESKTOP_DISTRIBUTION") continue;
    assert.ok(path.isAbsolute(value), `${key} must be absolute`);
    if (key === "OPENWORK_ELECTRON_USERDATA") {
      assert.equal(path.resolve(value), path.resolve(root));
      continue;
    }
    assert.ok(path.resolve(value).startsWith(path.resolve(root) + path.sep), `${key} escaped the root: ${value}`);
    assert.ok(!forbidden.some((suffix) => value.includes(suffix)), `${key} points at shared state: ${value}`);
  }
  assert.equal(env.OPENCODE_DB, path.join(root, "opencode", "data", "opencode.db"));
});
