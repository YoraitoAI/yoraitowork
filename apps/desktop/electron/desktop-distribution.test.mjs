import { test } from "node:test";
import assert from "node:assert/strict";
import { financeToolsEnabled, resolveDesktopDistribution } from "./desktop-distribution.mjs";

function flavor(name) {
  return resolveDesktopDistribution({ isPackaged: true, packageFlavor: name, environmentFlavor: undefined });
}

test("the finance tools are configured only for the YoraitoWork flavor", () => {
  assert.equal(financeToolsEnabled(flavor("yoraito")), true);
  for (const other of [undefined, "", "public", "cloud", "enterprise"]) {
    assert.equal(financeToolsEnabled(flavor(other)), false, `flavor ${String(other)}`);
  }
  assert.equal(financeToolsEnabled(undefined), false);
});
