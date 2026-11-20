import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";

import { bundledTallyCommand, TALLY_CONNECTOR_PROGRAM } from "../electron/tally-connector.mjs";

test("the bundled connector is found under the app's resources when it was shipped", () => {
  const seen = [];
  const found = bundledTallyCommand("/app/resources", (file) => { seen.push(file); return true; });
  assert.equal(found, path.join("/app/resources", "tally-connector", TALLY_CONNECTOR_PROGRAM));
  assert.deepEqual(seen, [found]);
});

test("an install without the connector, or without a resources path, has none", () => {
  assert.equal(bundledTallyCommand("/app/resources", () => false), null);
  assert.equal(bundledTallyCommand(undefined, () => true), null);
});
