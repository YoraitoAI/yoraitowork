import assert from "node:assert/strict";
import test from "node:test";

import { resolveDesktopDistribution, YORAITO_DESKTOP_DISTRIBUTION } from "../electron/desktop-distribution.mjs";

test("yoraito is a first-class packaged distribution", () => {
  const distribution = resolveDesktopDistribution({
    isPackaged: true,
    packageFlavor: "yoraito",
    environmentFlavor: undefined,
  });
  assert.equal(distribution, YORAITO_DESKTOP_DISTRIBUTION);
  assert.equal(distribution.appName, "YoraitoWork");
  assert.equal(distribution.appIdentifier, "com.yoraito.work");
  assert.equal(distribution.protocolScheme, "yoraitowork");
});

test("packaged builds cannot be overridden by the environment", () => {
  const distribution = resolveDesktopDistribution({
    isPackaged: true,
    packageFlavor: "yoraito",
    environmentFlavor: "cloud",
  });
  assert.equal(distribution.flavor, "yoraito");
});
