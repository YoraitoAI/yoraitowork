import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";

import { yoraitoIsolationEnv } from "../electron/yoraito-isolation.mjs";

test("every persistent path is under the YoraitoWork user-data root", () => {
  const root = path.resolve("/tmp/YoraitoWork/user-data"); // resolve: on Windows this gains a drive letter
  const env = yoraitoIsolationEnv(root);
  const forbidden = [
    "/.config/openwork",
    "/.local/share/opencode",
    "/.config/opencode",
    "/.openwork",
  ];
  for (const [key, value] of Object.entries(env)) {
    if (key === "OPENWORK_DESKTOP_DISTRIBUTION") continue;
    if (key === "OPENCODE_DISABLE_MODELS_FETCH" || key === "OPENCODE_DISABLE_SHARE" || key === "OPENCODE_DISABLE_AUTOUPDATE" || key === "OPENCODE_DISABLE_LSP_DOWNLOAD" || key === "OPENWORK_AUTOMATION_RUNNER") continue;
    if (key === "OPENWORK_DISABLE_FREE_INFERENCE" || key === "OPENWORK_DISABLE_HOSTED_MODELS") continue;
    assert.ok(path.isAbsolute(value), `${key} must be absolute`);
    if (key === "OPENWORK_ELECTRON_USERDATA") {
      assert.equal(path.resolve(value), path.resolve(root));
      continue;
    }
    assert.ok(path.resolve(value).startsWith(path.resolve(root) + path.sep), `${key} escaped the root: ${value}`);
    assert.ok(!forbidden.some((suffix) => value.includes(suffix)), `${key} points at shared state: ${value}`);
  }
  assert.equal(env.OPENCODE_DB, path.join(root, "opencode", "data", "opencode.db"));
  assert.equal(env.OPENCODE_DISABLE_MODELS_FETCH, "1");
  assert.equal(env.OPENCODE_DISABLE_SHARE, "1");
  assert.equal(env.OPENCODE_DISABLE_AUTOUPDATE, "1");
  assert.equal(env.OPENCODE_DISABLE_LSP_DOWNLOAD, "1");
  assert.equal(env.OPENWORK_AUTOMATION_RUNNER, "off");
  // No hosted OpenWork model: prompts would leave the computer.
  assert.equal(env.OPENWORK_DISABLE_FREE_INFERENCE, "1");
  assert.equal(env.OPENWORK_DISABLE_HOSTED_MODELS, "1");
});
