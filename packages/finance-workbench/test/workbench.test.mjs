import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdir, mkdtemp, readFile, readdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { createFinanceWorkbench, createKeyFileSecretBox } from "../index.mjs";

async function setup(options = {}) {
  const dir = await mkdtemp(path.join(tmpdir(), "finance-workbench-"));
  const root = path.join(dir, "finance");
  const calls = [];
  const workbench = createFinanceWorkbench({
    root,
    secrets: createKeyFileSecretBox({ keyFile: path.join(root, "web-secret.key") }),
    secretsTag: ".web",
    sidecar: () => ({ command: "node", args: ["finance-server.mjs"], env: { PATH: "/bin" } }),
    callTool: async (spec, tool, args) => {
      calls.push({ spec, tool, args });
      return options.reply ? options.reply(spec, tool, args) : { tool };
    },
    username: () => options.user ?? "alex",
    artifactRoots: () => [root, path.join(dir, "workspace")],
    env: {},
  });
  return { dir, root, calls, workbench };
}

test("connector credentials are encrypted in a store of the web's own, and secrets never come back", async () => {
  const { root, workbench } = await setup();
  const clientDir = path.join(root, "clients", "default");
  await mkdir(clientDir, { recursive: true });
  await writeFile(path.join(clientDir, "connectors.enc"), "desktop safeStorage bytes");
  await workbench.dispatch("financeConnectorSave", ["quickbooks", { realmId: "123", clientId: "cid", clientSecret: "very-secret", refreshToken: "rt-1" }]);
  const [quickbooks] = (await workbench.dispatch("financeConnectorList")).filter((item) => item.id === "quickbooks");
  assert.equal(quickbooks.configured, true);
  assert.deepEqual(quickbooks.values, { realmId: "123", clientId: "cid" });
  assert.deepEqual(quickbooks.secrets, { clientSecret: true, refreshToken: true });
  const stored = await readFile(path.join(clientDir, "connectors.web.enc"));
  assert.equal(stored.includes(Buffer.from("very-secret")), false);
  assert.equal(await readFile(path.join(clientDir, "connectors.enc"), "utf8"), "desktop safeStorage bytes");
  await assert.rejects(workbench.dispatch("financeConnectorSave", ["quickbooks-ish", {}]), /Unknown connector/);
});

test("a tool call gets the client's folders, the connector values, the actor and a token hand-off", async () => {
  const { root, calls, workbench } = await setup();
  await workbench.dispatch("financeConnectorSave", ["tally", { mode: "http", company: "Demo Co", url: "http://127.0.0.1:9000" }]);
  const result = await workbench.dispatch("financeFlowRuns", ["month-end"]);
  assert.deepEqual(result, { tool: "finance_flow_runs" });
  const { spec, args } = calls.at(-1);
  assert.deepEqual(args, { flowId: "month-end" });
  assert.equal(spec.command, "node");
  assert.equal(spec.env.PATH, "/bin");
  assert.equal(spec.env.YORAITO_FLOW_DIR, path.join(root, "clients", "default", "flows"));
  assert.equal(spec.env.YORAITO_TALLY_COMPANY, "Demo Co");
  assert.equal(spec.env.YORAITO_ACTOR_NAME, "alex");
  assert.equal(spec.env.YORAITO_ACTOR_ROLES, "admin,preparer,reviewer,auditor");
  assert.equal(Buffer.from(spec.env.YORAITO_ACTOR_SIGNING_KEY, "base64").length, 32);
  assert.equal(spec.env.YORAITO_MODEL_SURFACE, "workbench");
  assert.ok(spec.env.YORAITO_TOKEN_HANDOFF_FILE && spec.env.YORAITO_TOKEN_HANDOFF_KEY);
  // The signing key is stored encrypted, under the web's own name.
  const files = await readdir(root);
  assert.ok(files.includes("actor-signing.web.key") && !files.includes("actor-signing.key"));
});

test("approvals: a reviewer approves another's action and signs it; the proposer and a non-reviewer cannot", async () => {
  const { root, workbench } = await setup();
  const approvals = path.join(root, "clients", "default", "approvals");
  await mkdir(approvals, { recursive: true });
  const write = (id, proposedBy) => writeFile(path.join(approvals, `${id}.json`), JSON.stringify({ id, status: "pending", proposedBy, payloadHash: "abc" }));
  await write("a1", "agent");
  await write("a2", "alex");
  const approved = await workbench.dispatch("financeFlowApprove", ["a1"]);
  assert.equal(approved.status, "approved");
  assert.equal(approved.approvedBy, "alex");
  assert.match(approved.decisionSignature, /^[0-9a-f]{64}$/);
  await assert.rejects(workbench.dispatch("financeFlowApprove", ["a1"]), /is approved/);
  await assert.rejects(workbench.dispatch("financeFlowApprove", ["a2"]), /proposer cannot approve/);
  await assert.rejects(workbench.dispatch("financeFlowApprove", ["../a2"]), /Invalid approval id/);
  await workbench.dispatch("financeActorSaveRoles", [["preparer"]]);
  await write("a3", "agent");
  await assert.rejects(workbench.dispatch("financeFlowApprove", ["a3"]), /reviewer role/);
  await assert.rejects(workbench.dispatch("financeJournalApprove", ["j1"]), /reviewer role/);
  await assert.rejects(workbench.dispatch("financeActorSaveRoles", [["owner"]]), /Invalid finance role/);
});

test("run outputs are read only from inside the allowed folders", async () => {
  const { dir, root, workbench } = await setup();
  const runs = path.join(root, "clients", "default", "runs");
  await mkdir(runs, { recursive: true });
  await writeFile(path.join(runs, "out.csv"), "a,b\n1,2\n");
  await writeFile(path.join(runs, "out.xlsx"), Buffer.from([1, 2, 3]));
  assert.deepEqual(await workbench.dispatch("financeArtifactRead", [path.join(runs, "out.csv")]), {
    kind: "text", data: "a,b\n1,2\n", contentType: "text/csv; charset=utf-8", updatedAt: (await workbench.dispatch("financeArtifactStat", [path.join(runs, "out.csv")])).updatedAt,
  });
  const binary = await workbench.dispatch("financeArtifactRead", [path.join(runs, "out.xlsx")]);
  assert.equal(binary.kind, "binary");
  assert.deepEqual([...binary.data], [1, 2, 3]);
  await writeFile(path.join(dir, "secret.txt"), "not yours");
  await assert.rejects(workbench.dispatch("financeArtifactRead", [path.join(dir, "secret.txt")]), /outside the folders/);
  await assert.rejects(workbench.dispatch("financeArtifactStat", [path.join(runs, "..", "..", "..", "..", "secret.txt")]), /outside the folders/);
  await assert.rejects(workbench.dispatch("financeArtifactRead", ["runs/out.csv"]), /must be absolute/);
  await assert.rejects(workbench.dispatch("financeFlowRevealArtifact", [path.join(runs, "out.csv")]), /desktop app/);
});

test("clients: a new client gets its own folders and connector store", async () => {
  const { root, calls, workbench } = await setup();
  await workbench.dispatch("financeConnectorSave", ["tally", { mode: "file", company: "Default Co" }]);
  const created = await workbench.dispatch("financeClientCreate", [{ name: "Ambu India", baseCurrency: "inr" }]);
  assert.equal(created.id, "ambu-india");
  assert.equal(created.baseCurrency, "INR");
  await workbench.dispatch("financeClientSetActive", ["ambu-india"]);
  const list = await workbench.dispatch("financeClientList");
  assert.equal(list.activeId, "ambu-india");
  assert.equal((await workbench.dispatch("financeConnectorList")).find((item) => item.id === "tally").configured, false);
  await workbench.dispatch("financeFlowList");
  assert.equal(calls.at(-1).spec.env.YORAITO_RUN_DIR, path.join(root, "clients", "ambu-india", "runs"));
  await assert.rejects(workbench.dispatch("financeClientSetActive", ["nobody"]), /Unknown client/);
});

test("only known commands run; the browser demonstration says it needs the desktop app", async () => {
  const { workbench } = await setup();
  await assert.rejects(workbench.dispatch("constructor"), /Unknown finance command/);
  await assert.rejects(workbench.dispatch("__proto__"), /Unknown finance command/);
  await assert.rejects(workbench.dispatch("getOpenworkUiMcpCommand"), /Unknown finance command/);
  await assert.rejects(workbench.dispatch("financeBrowserDemo", [{ action: "read" }]), /needs the desktop app/);
  await assert.rejects(workbench.dispatch("financeScheduleSave", [{ id: "s", flowId: "f" }]), /not running/);
  await workbench.startBackground();
  try {
    const saved = await workbench.dispatch("financeScheduleSave", [{ id: "nightly", flowId: "f", intervalMinutes: 60 }]);
    assert.equal(saved.id, "nightly");
    assert.equal((await workbench.dispatch("financeScheduleList")).length, 1);
  } finally {
    workbench.stopBackground();
  }
});

test("the secret box: a key from the operator wins, and another key cannot read the data", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "finance-secret-"));
  const keyBase64 = randomBytes(32).toString("base64");
  const box = createKeyFileSecretBox({ keyBase64, keyFile: path.join(dir, "unused.key") });
  const sealed = await box.encrypt("refresh-token");
  assert.equal(await box.decrypt(sealed), "refresh-token");
  await assert.rejects(readFile(path.join(dir, "unused.key")), { code: "ENOENT" });
  const other = createKeyFileSecretBox({ keyFile: path.join(dir, "other.key") });
  await assert.rejects(Promise.resolve().then(() => other.decrypt(sealed)));
  await assert.rejects(createKeyFileSecretBox({ keyBase64: "short" }).encrypt("x"), /32 bytes/);
});

test("the key file: calls that arrive together on a fresh folder all end up with the one key written", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "yoraito-key-race-"));
  const keyFile = path.join(root, "finance", "web-secret.key");
  // Two boxes stand for two workbenches (or two processes); each is asked many times at once.
  const boxes = [createKeyFileSecretBox({ keyFile }), createKeyFileSecretBox({ keyFile })];
  const sealed = await Promise.all(Array.from({ length: 16 }, (_, index) => boxes[index % 2].encrypt(`value ${index}`)));
  const reader = createKeyFileSecretBox({ keyFile });
  for (const [index, bytes] of sealed.entries()) assert.equal(await reader.decrypt(bytes), `value ${index}`);
  // No temporary files are left next to the key.
  assert.deepEqual(await readdir(path.dirname(keyFile)), ["web-secret.key"]);
});

test("the signing key: tool calls that arrive together on a fresh folder all sign with the one key written", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "finance-workbench-race-"));
  const root = path.join(dir, "finance");
  const keys = [];
  // Two workbenches on one folder stand for two server processes, as well as one asked many times at once.
  const make = () => createFinanceWorkbench({
    root,
    secrets: createKeyFileSecretBox({ keyFile: path.join(root, "web-secret.key") }),
    secretsTag: ".web",
    sidecar: () => ({ command: "node", args: ["finance-server.mjs"], env: {} }),
    callTool: async (spec) => { keys.push(spec.env.YORAITO_ACTOR_SIGNING_KEY); return {}; },
    username: () => "alex",
    artifactRoots: () => [root],
    env: {},
  });
  const benches = [make(), make()];
  await Promise.all(Array.from({ length: 12 }, (_, index) => benches[index % 2].dispatch("financeFlowRuns", ["month-end"])));
  assert.equal(keys.length, 12);
  assert.equal(new Set(keys).size, 1);
  const later = [];
  await createFinanceWorkbench({
    root,
    secrets: createKeyFileSecretBox({ keyFile: path.join(root, "web-secret.key") }),
    secretsTag: ".web",
    sidecar: () => ({ command: "node", args: [], env: {} }),
    callTool: async (spec) => { later.push(spec.env.YORAITO_ACTOR_SIGNING_KEY); return {}; },
    username: () => "alex",
    artifactRoots: () => [root],
    env: {},
  }).dispatch("financeFlowRuns", ["month-end"]);
  assert.equal(later[0], keys[0]);
  assert.equal((await readdir(root)).some((name) => name.endsWith(".tmp")), false);
});
