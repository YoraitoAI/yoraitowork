import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { createNetworkPolicyHandler, installYoraitoNetworkPolicy, isLocalRequest, networkPolicyEnabled, requestSource } from "../electron/yoraito-network-policy.mjs";

test("requests that stay on this computer are allowed", () => {
  for (const url of [
    "file:///C:/Users/a/AppData/Local/Programs/app/resources/app-dist/index.html",
    "http://127.0.0.1:11434/api/tags",
    "http://localhost:8787/workspace/ws_1/events",
    "https://localhost/x",
    "http://[::1]:3000/",
    "ws://127.0.0.1:9223/devtools/page/1",
    "data:image/png;base64,AAAA",
    "blob:file:///1234",
    "devtools://devtools/bundled/inspector.html",
  ]) assert.equal(isLocalRequest(url), true, url);
});

test("anything that leaves the computer is blocked, including the favicon service", () => {
  for (const url of [
    "https://www.google.com/s2/favicons?sz=64&domain_url=https%3A%2F%2Fexample.com%2Fpage",
    "https://example.com/?note=cash-balance-123456",
    "http://api.openworklabs.com/mcp/agent",
    "wss://example.com/socket",
    "ftp://example.com/file",
  ]) assert.equal(isLocalRequest(url), false, url);
});

test("look-alike hosts and tricks do not pass as local", () => {
  for (const url of [
    "http://localhost.evil.example/",
    "http://127.0.0.1.evil.example/",
    "http://evil.example/?next=http://127.0.0.1/",
    "http://user@evil.example/",
    "https://127.0.0.2/",
    "not a url",
    "",
  ]) assert.equal(isLocalRequest(url), false, url);
});

test("the handler cancels external requests and reports only the host", () => {
  const blockedHosts = [];
  const handler = createNetworkPolicyHandler({ onBlock: (host) => blockedHosts.push(host) });
  const results = [];
  handler({ url: "https://example.com/private/path?balance=123" }, (r) => results.push(r));
  handler({ url: "http://127.0.0.1:11434/api/tags" }, (r) => results.push(r));
  assert.deepEqual(results, [{ cancel: true }, {}]);
  assert.deepEqual(blockedHosts, ["example.com"]);
  assert.ok(!blockedHosts.join(" ").includes("balance"), "the query string must never be logged");
});

test("installing writes a hosts-only log once per host, and respects the opt-out", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "yoraito-net-"));
  try {
    let registered;
    const fake = { webRequest: { onBeforeRequest: (_filter, handler) => { registered = handler; } } };
    const policy = installYoraitoNetworkPolicy(fake, { env: {}, logDir: dir });
    assert.equal(policy.installed, true);
    registered({ url: "https://a.example/x?secret=1", resourceType: "xhr", webContentsId: 3, referrer: "http://127.0.0.1:5173/session/abc?token=zzz" }, () => {});
    for (const url of ["https://a.example/y", "https://b.example/"]) registered({ url }, () => {});
    const log = fs.readFileSync(path.join(dir, "blocked-network.log"), "utf8").trim().split("\n");
    assert.equal(log.length, 2);
    assert.ok(log[0].endsWith(" a.example xhr from page http://127.0.0.1:5173"), log[0]);
    assert.ok(log[1].endsWith(" b.example unknown from main-process none"), log[1]);
    assert.ok(!fs.readFileSync(path.join(dir, "blocked-network.log"), "utf8").includes("token"));
    assert.ok(!fs.readFileSync(path.join(dir, "blocked-network.log"), "utf8").includes("secret"));
    assert.deepEqual(policy.blocked(), [["a.example", 2], ["b.example", 1]]);

    let touched = false;
    const off = installYoraitoNetworkPolicy({ webRequest: { onBeforeRequest: () => { touched = true; } } }, { env: { YORAITO_ALLOW_NETWORK: "1" }, logDir: dir });
    assert.equal(off.installed, false);
    assert.equal(touched, false);
    assert.equal(networkPolicyEnabled({ YORAITO_ALLOW_NETWORK: "0" }), true);
    assert.equal(networkPolicyEnabled({ YORAITO_ALLOW_NETWORK: " 1 " }), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("requestSource names the kind and the page origin, and never a path or query", () => {
  assert.deepEqual(requestSource({ resourceType: "fetch", webContentsId: 1, referrer: "https://app.example/a/b?c=d#e" }), { type: "fetch", from: "page", origin: "https://app.example" });
  assert.deepEqual(requestSource({ resourceType: "other" }), { type: "other", from: "main-process", origin: "none" });
  assert.deepEqual(requestSource({ webContentsId: 2, referrer: "::bad::" }), { type: "unknown", from: "page", origin: "unparseable" });
});
