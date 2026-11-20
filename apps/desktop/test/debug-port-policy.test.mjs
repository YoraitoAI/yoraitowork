import assert from "node:assert/strict";
import test from "node:test";

import { debugPortPolicy } from "../electron/debug-port-policy.mjs";

test("a Yoraito build opens no debug port unless one is named", () => {
  assert.deepEqual(debugPortPolicy({ flavor: "yoraito", explicit: undefined }), { mode: "off" });
  assert.deepEqual(debugPortPolicy({ flavor: "yoraito", explicit: "" }), { mode: "off" });
  assert.deepEqual(debugPortPolicy({ flavor: "yoraito", explicit: "0" }), { mode: "off" });
  assert.deepEqual(debugPortPolicy({ flavor: "yoraito", explicit: "nonsense" }), { mode: "off" });
});

test("a named port is used in every build", () => {
  assert.deepEqual(debugPortPolicy({ flavor: "yoraito", explicit: "9361" }), { mode: "explicit", port: 9361 });
  assert.deepEqual(debugPortPolicy({ flavor: "openwork", explicit: " 9830 " }), { mode: "explicit", port: 9830 });
});

test("other builds keep probing for a free port", () => {
  assert.deepEqual(debugPortPolicy({ flavor: "openwork", explicit: undefined }), { mode: "probe" });
});
