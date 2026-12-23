import { createHash, createHmac, randomBytes, randomUUID } from "node:crypto";
import { link, mkdir, readFile, rename, stat, unlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createClientRegistry } from "./clients.mjs";
import { connectorStatus, envFor, validate } from "./connector-fields.mjs";
import { duckdbRuntimeEnv } from "./duckdb-runtime.mjs";
import { startFlowScheduler } from "./flow-scheduler.mjs";
import { DEFAULT_AUTH_SERVICE_URL, authorizationUrl, cancelConnectorOAuth, createPkce, exchangeAuthorizationCode, oauthConfigFromEnv, runConnectorOAuth, runHostedConnectorOAuth } from "./oauth.mjs";
import { startSourceWatcher } from "./source-watcher.mjs";
import { applyTokenHandoff, createTokenHandoff } from "./token-handoff.mjs";

// The Flows workbench (flows, runs, approvals, journals, clients, connectors, schedules, folder watches) without
// Electron. It is the same set of operations the desktop's main process offers the app over IPC
// (apps/desktop/electron/finance-workbench.mjs and its neighbours), written against a `host` so the OpenWork server
// can offer them to the web app over HTTP. The rules are the desktop's: roles come from the local actor, the
// proposer of an approval or journal cannot approve it, and nothing a form sends is trusted as the actor.
//
// host:
//   root            the finance data folder (the desktop's is <userData>/finance)
//   secrets         { encrypt(text): Promise<Buffer>|Buffer, decrypt(bytes): Promise<string>|string }
//   secretsTag      added to the names of encrypted files, so a store written by another host is never touched
//                   (the server passes ".web": connectors.web.enc, actor-signing.web.key)
//   sidecar()       { command, args, env } that starts the finance MCP server
//   serverPath      the finance MCP server file (DuckDB's shipped runtime is looked up beside it)
//   callTool(spec, tool, args)   runs one tool on a server started from `spec`; returns the parsed JSON result
//   username()      the local actor's name (defaults to the OS account)
//   openExternal(url)            opens an OAuth sign-in page
//   revealPath(path)             shows a file in its folder (absent on a server)
//   artifactRoots()              when set, artifacts may only be read from inside these folders
//   notify({ title, body })      schedule and watch results
//   env             the environment to read overrides from (defaults to process.env)
//   fetch           used for provider token exchanges (defaults to the global fetch)

export const FINANCE_ROLES = ["admin", "preparer", "reviewer", "auditor"];
const SAFE_ID = /^[A-Za-z0-9_-]+$/;
const JOURNAL_ID = /^[A-Za-z0-9_-]{1,80}$/;
const MAX_ARTIFACT_BYTES = 50 * 1024 * 1024;

const ARTIFACT_TEXT_EXTENSIONS = new Set([".csv", ".htm", ".html", ".json", ".log", ".md", ".mdx", ".mmd", ".sql", ".tsv", ".txt", ".xml", ".yaml", ".yml"]);
const ARTIFACT_CONTENT_TYPES = {
  ".csv": "text/csv; charset=utf-8",
  ".htm": "text/html; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".md": "text/markdown; charset=utf-8",
  ".mdx": "text/markdown; charset=utf-8",
  ".mmd": "text/plain; charset=utf-8",
  ".pdf": "application/pdf",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".txt": "text/plain; charset=utf-8",
  ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ".zip": "application/zip",
};

function stable(value) {
  if (Array.isArray(value)) return value.map(stable);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.keys(value).sort().map((key) => [key, stable(value[key])]));
  }
  return value;
}

function sha256(value) {
  return createHash("sha256").update(JSON.stringify(stable(value))).digest("hex");
}

// On Windows a rename onto a file another call has open at that moment fails with EPERM, EACCES or EBUSY; it
// succeeds a few milliseconds later.
const RENAME_RETRY_CODES = new Set(["EPERM", "EACCES", "EBUSY"]);

async function writeAtomic(file, data) {
  await mkdir(path.dirname(file), { recursive: true });
  const temporary = `${file}.${process.pid}.${randomUUID()}.tmp`;
  await writeFile(temporary, data, { mode: 0o600 });
  for (let attempt = 0; ; attempt += 1) {
    try {
      await rename(temporary, file);
      return;
    } catch (error) {
      if (attempt >= 20 || !RENAME_RETRY_CODES.has(error?.code)) {
        await unlink(temporary).catch(() => {});
        throw error;
      }
      await new Promise((resolve) => setTimeout(resolve, 10 * (attempt + 1)));
    }
  }
}

/**
 * Writes `file` only if it does not exist yet; false when another call wrote it first. A key must be written once:
 * replacing it would make whatever was signed or encrypted with the first one unreadable.
 */
async function createOnce(file, data) {
  await mkdir(path.dirname(file), { recursive: true });
  const temporary = `${file}.${process.pid}.${randomUUID()}.tmp`;
  await writeFile(temporary, data, { mode: 0o600 });
  try {
    await link(temporary, file);
    return true;
  } catch (error) {
    if (error?.code === "EEXIST") return false;
    throw error;
  } finally {
    await unlink(temporary).catch(() => {});
  }
}

function isInside(parent, child) {
  const relative = path.relative(path.resolve(parent), path.resolve(child));
  return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative));
}

export function createFinanceWorkbench(host) {
  if (!host?.root) throw new Error("The finance workbench needs a data folder.");
  if (!host.secrets) throw new Error("The finance workbench needs a way to encrypt stored credentials.");
  if (typeof host.callTool !== "function" || typeof host.sidecar !== "function") {
    throw new Error("The finance workbench needs a way to start the finance server.");
  }
  const root = host.root;
  const tag = host.secretsTag ?? "";
  const env0 = host.env ?? process.env;
  const username = () => String(host.username?.() ?? os.userInfo().username);
  const registry = createClientRegistry(root);

  // --- Clients ------------------------------------------------------------------------------------------------------
  async function clientEnv(clientId) {
    const scoped = await registry.env(clientId);
    if (clientId) return scoped;
    const env = {};
    for (const [key, value] of Object.entries(scoped)) env[key] = env0[key]?.trim() || value;
    return env;
  }

  // --- Connector credentials, encrypted, one store per client --------------------------------------------------------
  const connectorCache = new Map();
  const connectorFile = async (override) => {
    const file = override ?? (await clientEnv()).YORAITO_CONNECTOR_FILE;
    return tag ? file.replace(/connectors\.enc$/, `connectors${tag}.enc`) : file;
  };

  async function loadConnectors(override) {
    const file = await connectorFile(override);
    if (connectorCache.has(file)) return connectorCache.get(file);
    let encrypted;
    try { encrypted = await readFile(file); } catch (error) {
      if (error?.code === "ENOENT") { connectorCache.set(file, {}); return {}; }
      throw error;
    }
    let store;
    try {
      store = JSON.parse(await host.secrets.decrypt(encrypted));
    } catch {
      await rename(file, `${file}.unreadable-${Date.now()}`).catch(() => undefined);
      throw new Error("The saved connector credentials could not be decrypted. They were moved aside; re-enter them.");
    }
    if (!store || typeof store !== "object" || Array.isArray(store)) store = {};
    connectorCache.set(file, store);
    return store;
  }

  async function persistConnectors(value, override) {
    const file = await connectorFile(override);
    await writeAtomic(file, await host.secrets.encrypt(JSON.stringify(value)));
    connectorCache.set(file, value);
  }

  async function financeConnectorList(override) {
    return connectorStatus(await loadConnectors(override));
  }

  async function financeConnectorSave(id, config, override) {
    const store = await loadConnectors(override);
    const provided = config && typeof config === "object" ? config : {};
    const merged = { ...(store[id] ?? {}) };
    for (const [key, value] of Object.entries(provided)) {
      if (typeof value === "string" && !value.trim()) continue;
      merged[key] = value;
    }
    const next = { ...store, [id]: validate(String(id), merged) };
    await persistConnectors(next, override);
    return { ok: true, connector: connectorStatus(next).find((item) => item.id === id) };
  }

  async function financeConnectorDelete(id, override) {
    const store = await loadConnectors(override);
    const next = { ...store };
    delete next[id];
    await persistConnectors(next, override);
    return { ok: true };
  }

  async function connectorValues(id, override) {
    return { ...((await loadConnectors(override))[String(id)] ?? {}) };
  }

  // --- The local actor and the key that signs approval decisions -----------------------------------------------------
  const actorsFile = () => path.join(root, "actors.json");
  const signingKeyFile = () => path.join(root, `actor-signing${tag}.key`);
  let actors = null;
  let signingKey = null;
  let signingKeyLoading = null;

  async function loadActors() {
    if (actors) return actors;
    try {
      const parsed = JSON.parse(await readFile(actorsFile(), "utf8"));
      actors = Array.isArray(parsed) ? parsed : [];
    } catch (error) {
      if (error?.code !== "ENOENT") throw error;
      actors = [];
    }
    if (!actors.length) {
      const name = username();
      actors = [{ id: name, name, roles: [...FINANCE_ROLES] }];
      await writeAtomic(actorsFile(), JSON.stringify(actors, null, 2));
    }
    return actors;
  }

  async function financeLocalActor() {
    const list = await loadActors();
    const current = list.find((actor) => actor.name === username()) ?? list[0];
    return { username: current.name, ...structuredClone(current) };
  }

  async function financeActorSaveRoles(roles) {
    if (!Array.isArray(roles) || roles.some((role) => !FINANCE_ROLES.includes(role))) throw new Error("Invalid finance role.");
    const list = await loadActors();
    const name = username();
    const index = list.findIndex((actor) => actor.name === name);
    const next = { id: name, name, roles: [...new Set(roles)] };
    if (index === -1) list.push(next); else list[index] = next;
    actors = list;
    await writeAtomic(actorsFile(), JSON.stringify(actors, null, 2));
    return structuredClone(next);
  }

  async function readSigningKey() {
    return Buffer.from(await host.secrets.decrypt(await readFile(signingKeyFile())), "base64");
  }

  // One load at a time, and the key file is written once: approvals signed with a key that was then replaced would
  // no longer verify.
  async function loadSigningKey() {
    if (signingKey) return signingKey;
    signingKeyLoading ??= (async () => {
      try {
        return await readSigningKey();
      } catch (error) {
        if (error?.code !== "ENOENT") throw error;
      }
      const fresh = randomBytes(32);
      if (await createOnce(signingKeyFile(), await host.secrets.encrypt(fresh.toString("base64")))) return fresh;
      return readSigningKey();
    })();
    try {
      signingKey = await signingKeyLoading;
      return signingKey;
    } catch (error) {
      signingKeyLoading = null;
      throw error;
    }
  }

  async function signActorDecision(value) {
    return createHmac("sha256", await loadSigningKey()).update(JSON.stringify(value)).digest("hex");
  }

  async function actorEnv() {
    const actor = await financeLocalActor();
    return {
      YORAITO_ACTOR_ID: actor.id,
      YORAITO_ACTOR_NAME: actor.name,
      YORAITO_ACTOR_ROLES: actor.roles.join(","),
      YORAITO_ACTOR_SIGNING_KEY: (await loadSigningKey()).toString("base64"),
      YORAITO_PACK_SIGNING_KEY_DIR: root,
    };
  }

  // --- One finance-server tool call ------------------------------------------------------------------------------------
  async function call(tool, args = {}, clientId, extraEnv = {}) {
    const spec = host.sidecar();
    const env = { ...(await clientEnv(clientId)), ...(host.serverPath ? duckdbRuntimeEnv(host.serverPath, env0) : {}) };
    // A provider that replaces its refresh token when used (QuickBooks) hands the new one back through here.
    const handoff = createTokenHandoff(path.dirname(env.YORAITO_CONNECTOR_FILE ?? path.join(root, "connectors.enc")));
    const fullEnv = {
      ...spec.env,
      ...env,
      YORAITO_FINANCE_MCP_STDIO: "1",
      ...envFor(await loadConnectors(env.YORAITO_CONNECTOR_FILE)),
      ...(await actorEnv()),
      YORAITO_MODEL_SURFACE: "workbench",
      ...handoff.env,
      ...extraEnv,
    };
    let failure;
    try {
      return await host.callTool({ command: spec.command, args: spec.args, env: fullEnv }, tool, args);
    } catch (error) {
      failure = error;
      throw error;
    } finally {
      // Saved even when the call failed: the provider has already thrown the old token away.
      try {
        await applyTokenHandoff(await handoff.collect(), {
          save: (id, value) => financeConnectorSave(id, value, env.YORAITO_CONNECTOR_FILE),
          values: (id) => connectorValues(id, env.YORAITO_CONNECTOR_FILE),
        });
      } catch (saveError) {
        if (failure === undefined) throw saveError;
        console.error("[yoraito] Could not save a replaced connector token:", saveError);
      }
    }
  }

  // --- Approvals and journals: decided by a person, never by the model -----------------------------------------------
  async function financeFlowApprove(approvalId) {
    const id = String(approvalId ?? "").trim();
    if (!SAFE_ID.test(id)) throw new Error("Invalid approval id.");
    const actor = await financeLocalActor();
    if (!actor.roles.includes("reviewer") && !actor.roles.includes("admin")) throw new Error("This local actor does not have the reviewer role.");
    const dir = (await clientEnv()).YORAITO_APPROVAL_DIR;
    const file = path.join(dir, `${id}.json`);
    const approval = JSON.parse(await readFile(file, "utf8"));
    if (approval.status !== "pending") throw new Error(`Approval ${id} is ${approval.status}.`);
    if (approval.proposedBy === actor.id || approval.proposedBy === actor.name) throw new Error("The proposer cannot approve their own action.");
    const at = new Date().toISOString();
    const decisionHash = sha256({ approval: approval.payloadHash, approver: actor.id, at, decision: "approved" });
    const signature = await signActorDecision({ approval: approval.payloadHash, actorId: actor.id, role: "reviewer", at, decision: "approved" });
    const next = { ...approval, status: "approved", approvedBy: actor.name, approvedById: actor.id, approvedRole: "reviewer", approvedAt: at, decisionHash, decisionSignature: signature };
    await writeAtomic(file, JSON.stringify(next, null, 2));
    return next;
  }

  async function financeJournalPropose(journal) {
    if (!journal || typeof journal !== "object") throw new Error("A journal is required.");
    const actor = await financeLocalActor();
    if (!actor.roles.includes("preparer") && !actor.roles.includes("admin")) throw new Error("This local actor does not have the preparer role.");
    return call("finance_journal_propose_as_user", { journal }, undefined, { YORAITO_EXTRA_TOOLS: "finance.journal.propose_as_user" });
  }

  async function financeJournalApprove(proposalId) {
    const id = String(proposalId ?? "").trim();
    if (!JOURNAL_ID.test(id)) throw new Error("Invalid proposal id.");
    const actor = await financeLocalActor();
    if (!actor.roles.includes("reviewer") && !actor.roles.includes("admin")) throw new Error("This local actor does not have the reviewer role.");
    return call("finance_journal_approve", { proposalId: id, approver: actor.name }, undefined, { YORAITO_EXTRA_TOOLS: "finance.journal.approve", YORAITO_ALLOW_SELF_APPROVAL: "1" });
  }

  async function financeJournalCommit(proposalId, journal) {
    const id = String(proposalId ?? "").trim();
    if (!JOURNAL_ID.test(id)) throw new Error("Invalid proposal id.");
    const actor = await financeLocalActor();
    if (!actor.roles.includes("preparer") && !actor.roles.includes("admin")) throw new Error("This local actor does not have the preparer role.");
    return call("finance_journal_commit", { proposalId: id, journal });
  }

  // --- Run outputs ---------------------------------------------------------------------------------------------------
  function checkArtifactPath(pathInput) {
    const target = String(pathInput ?? "").trim();
    if (!target) throw new Error("An artifact path is required.");
    if (!path.isAbsolute(target)) throw new Error("An artifact path must be absolute.");
    const roots = host.artifactRoots?.();
    if (roots && !roots.some((dir) => dir && isInside(dir, target))) {
      throw new Error("This file is outside the folders the web version may read.");
    }
    return target;
  }

  async function financeArtifactStat(pathInput) {
    const target = checkArtifactPath(pathInput);
    try {
      const info = await stat(target);
      return { exists: true, isFile: info.isFile(), size: info.size, updatedAt: info.mtimeMs };
    } catch (error) {
      if (error?.code === "ENOENT") return { exists: false, isFile: false, size: 0, updatedAt: null };
      throw error;
    }
  }

  async function financeArtifactRead(pathInput) {
    const target = checkArtifactPath(pathInput);
    const info = await stat(target);
    if (!info.isFile()) throw new Error("This artifact is not a file.");
    if (info.size > MAX_ARTIFACT_BYTES) throw new Error("This artifact is larger than 50 MB. Open it externally instead.");
    const extension = path.extname(target).toLowerCase();
    const contentType = ARTIFACT_CONTENT_TYPES[extension] ?? "application/octet-stream";
    const bytes = await readFile(target);
    if (ARTIFACT_TEXT_EXTENSIONS.has(extension)) return { kind: "text", data: bytes.toString("utf8"), contentType, updatedAt: info.mtimeMs };
    return { kind: "binary", data: new Uint8Array(bytes), contentType, updatedAt: info.mtimeMs };
  }

  function financeFlowRevealArtifact(pathInput) {
    const target = String(pathInput ?? "").trim();
    if (!target) throw new Error("An artifact path is required.");
    if (!host.revealPath) throw new Error("Showing a file in its folder needs the desktop app; download it instead.");
    host.revealPath(target);
    return { ok: true, path: target };
  }

  // --- Schedules and folder watches for the active client ------------------------------------------------------------
  let scheduler = null;
  let watcher = null;
  const notify = (message) => host.notify?.(message);

  async function startBackground() {
    scheduler?.stop();
    watcher?.stop();
    const { activeId } = await registry.list();
    const env = await clientEnv(activeId);
    scheduler = startFlowScheduler({
      dir: env.YORAITO_SCHEDULE_DIR,
      run: (schedule) => financeFlowRunStored(schedule.flowId, schedule.inputs, activeId),
      notify,
    });
    watcher = startSourceWatcher({
      dir: env.YORAITO_SOURCE_WATCH_DIR,
      run: (watch, change) => financeFlowRunStored(watch.flowId, {
        ...watch.inputs,
        sourcePath: change.path,
        sourceFile: change.filename ?? "",
        sourceDetectedAt: change.detectedAt,
      }, activeId),
      notify,
    });
    return { scheduler, watcher };
  }

  function stopBackground() {
    scheduler?.stop();
    watcher?.stop();
    scheduler = null;
    watcher = null;
  }

  function financeFlowRunStored(id, inputs = {}, clientId) {
    return call("finance_flow_run_stored", { id, inputs }, clientId);
  }

  async function financeConnectorOAuth(id, openExternal = host.openExternal, app) {
    if (typeof openExternal !== "function") throw new Error("Connecting with a sign-in page is not available here.");
    const environment = { ...env0, ...envFor(await loadConnectors()) };
    const prefix = id === "quickbooks" ? "QB" : String(id).toUpperCase();
    const hasByo = Boolean(environment[`YORAITO_${prefix}_CLIENT_ID`] || environment[`YORAITO_${prefix}_CLIENT_SECRET`] || app?.clientId || app?.clientSecret);
    if (hasByo) return saveConnectorOAuth(id, await runConnectorOAuth({ id, environment: app ? { ...environment, ...(app.clientId ? { [`YORAITO_${prefix}_CLIENT_ID`]: app.clientId } : {}), ...(app.clientSecret ? { [`YORAITO_${prefix}_CLIENT_SECRET`]: app.clientSecret } : {}) } : environment, openExternal }));
    return saveConnectorOAuth(id, await runHostedConnectorOAuth({
      id,
      authServiceUrl: environment.YORAITO_AUTH_SERVICE_URL || DEFAULT_AUTH_SERVICE_URL,
      environment,
      openExternal,
      fetchImpl: host.fetch ?? fetch,
    }));
  }

  /**
   * A sign-in that returns to the server's own public address instead of a listener on this computer's loopback
   * address, so a person can connect a provider from a browser on another computer. `redirectUri` must be registered
   * with the provider's app. Returns the sign-in page, the state the provider sends back, and `finish(params)`, which
   * checks that state, exchanges the code and saves the connector exactly as the loopback sign-in does.
   */
  async function startConnectorOAuthRedirect(id, redirectUri) {
    const environment = { ...env0, ...envFor(await loadConnectors()) };
    const config = oauthConfigFromEnv(id, environment);
    const state = randomBytes(24).toString("base64url");
    const pkce = config.pkce ? await createPkce() : undefined;
    const url = authorizationUrl(config, { redirectUri, state, challenge: pkce?.challenge });
    let used = false;
    return {
      url,
      state,
      async finish(params) {
        if (used) throw new Error("This sign-in has already been used.");
        used = true;
        if (params.error) throw new Error(String(params.error_description || params.error));
        if (params.state !== state) throw new Error("OAuth state did not match.");
        if (!params.code) throw new Error("OAuth callback had no authorization code.");
        const tokens = await exchangeAuthorizationCode(config, { code: params.code, redirectUri, verifier: pkce?.verifier }, host.fetch ?? fetch);
        return saveConnectorOAuth(id, { config, tokens, params });
      },
    };
  }

  async function saveConnectorOAuth(id, result) {
    const existing = await connectorValues(id);
    if (id === "quickbooks") {
      const realmId = result.params.realmId;
      if (!realmId) throw new Error("QuickBooks did not return a realm ID.");
      existing.realmId = realmId;
    }
    if (id === "gusto" && result.tokens.raw?.company_id && !existing.companyId) existing.companyId = String(result.tokens.raw.company_id);
    const scope = result.tokens.scope || result.config.scope;
    if (result.config.hosted) {
      const next = {
        ...existing,
        hosted: true,
        refreshToken: result.tokens.refreshToken || existing.refreshToken,
        ...(scope ? { scope } : {}),
      };
      delete next.clientId;
      delete next.clientSecret;
      await financeConnectorDelete(id);
      const saved = await financeConnectorSave(id, next);
      return { ok: true, connector: saved.connector };
    }
    const saved = await financeConnectorSave(id, {
      ...existing,
      hosted: false,
      clientId: result.config.clientId,
      clientSecret: result.config.clientSecret,
      refreshToken: result.tokens.refreshToken || existing.refreshToken,
      ...(scope ? { scope } : {}),
    });
    return { ok: true, connector: saved.connector };
  }

  const commands = {
    financeFlowList: () => call("finance_flow_list"),
    financeCapabilityList: (query = {}) => call("finance_capability_list", query),
    financeSourceList: () => call("source_list"),
    financeSourceSync: (input) => call("source_sync", input),
    financeArtifactRead,
    financeArtifactStat,
    financeFlowRuns: (flowId) => call("finance_flow_runs", flowId ? { flowId } : {}),
    financeFlowApprovals: (runId) => call("finance_flow_approvals", runId ? { runId } : {}),
    financeFlowApprove,
    financeJournalPropose,
    financeJournalList: () => call("finance_journal_list", {}),
    financeJournalApprove,
    financeJournalCommit,
    financeActorSaveRoles,
    financeClientList: () => registry.list(),
    financeClientCreate: (input) => registry.create(input ?? {}),
    financeClientSetActive: async (id) => {
      const client = await registry.setActive(id);
      connectorCache.clear();
      if (scheduler || watcher) await startBackground();
      return client;
    },
    financeFlowResume: (runId, approvalId) => call("finance_flow_resume", { runId, approvalId }),
    financeLocalActor,
    financeConnectorHealth: (id) => call("finance_connector_health", { id }),
    financeConnectorList: () => financeConnectorList(),
    financeConnectorSave: (id, config) => financeConnectorSave(id, config),
    financeConnectorDelete: (id) => financeConnectorDelete(id),
    financeConnectorOAuth: (id) => financeConnectorOAuth(id),
    financeConnectorOAuthCancel: (id) => cancelConnectorOAuth(id),
    financeDecisionList: () => call("decision_list"),
    financeDecisionRecord: (id, decision, actor) => call("decision_record", { id, decision, actor }),
    financeFlowDrafts: () => call("finance_flow_drafts"),
    financeFlowDraft: (flow) => call("finance_flow_draft", { flow }),
    financeFlowLocalDraft: (input) => call("finance_flow_local_draft", input),
    financeFlowCapture: (input) => call("finance_flow_capture_session", input),
    financeFlowEvidence: (runId) => call("finance_flow_evidence", { runId }),
    financeDataSnapshotList: async () => (await call("finance_operation_run", { op: "data.snapshots", input: {} }))?.output ?? { snapshots: [] },
    financeDataSnapshotInspect: async (snapshotId) => {
      const id = String(snapshotId ?? "").trim();
      if (!SAFE_ID.test(id)) throw new Error("Invalid snapshot id.");
      return (await call("finance_operation_run", { op: "data.inspect", input: { snapshotId: id } }))?.output ?? null;
    },
    financeFlowFreeze: (flow, approvalId) => call("finance_flow_freeze", { flow, ...(approvalId ? { approvalId } : {}) }),
    financeFlowRunStored: (id, inputs) => financeFlowRunStored(id, inputs),
    financeFlowRevealArtifact,
    financeScheduleList: () => scheduler?.list() ?? [],
    financeScheduleSave: (schedule) => {
      if (!scheduler) throw new Error("Schedules are not running on this server.");
      return scheduler.save(schedule);
    },
    financeScheduleDelete: (id) => scheduler?.remove(id),
    financeScheduleRunDue: () => scheduler?.tick() ?? [],
    financeSourceWatchList: () => watcher?.list() ?? [],
    financeSourceWatchSave: (watch) => {
      if (!watcher) throw new Error("Folder watches are not running on this server.");
      return watcher.save(watch);
    },
    financeSourceWatchDelete: (id) => watcher?.remove(id),
    financeSourceWatchRestart: () => watcher?.restart() ?? null,
    financeBrowserDemo: () => {
      throw new Error("Recording a browser demonstration needs the desktop app.");
    },
  };

  return {
    root,
    commands,
    /** Runs one workbench command by its desktop name. */
    async dispatch(command, args = []) {
      const handler = Object.hasOwn(commands, command) ? commands[command] : undefined;
      if (!handler) throw new Error(`Unknown finance command: ${command}`);
      return handler(...(Array.isArray(args) ? args : []));
    },
    clientEnv,
    financeConnectorOAuth,
    startConnectorOAuthRedirect,
    startBackground,
    stopBackground,
  };
}
