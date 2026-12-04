import { existsSync } from "node:fs";
import { mkdir, readFile, rename, rm, symlink, writeFile } from "node:fs/promises";
import path from "node:path";

const LEGACY = ["flows", "runs", "run-states", "approvals", "journal-approvals", "replay", "drafts", "decisions", "schedules", "connectors.enc", "browser-demonstration.json", "ledger.jsonl"];

function safeId(value) {
  const id = String(value ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 64);
  if (!id) throw new Error("Client id is required.");
  return id;
}

export function createClientRegistry(root) {
  const registryPath = path.join(root, "clients.json");
  const activePath = path.join(root, "active-client.json");
  const clientsRoot = path.join(root, "clients");
  let cached = null;

  const read = async () => {
    if (cached) return cached;
    let clients = [];
    try { clients = JSON.parse(await readFile(registryPath, "utf8")); } catch (error) { if (error?.code !== "ENOENT") throw error; }
    if (!Array.isArray(clients) || clients.length === 0) {
      const id = "default";
      clients = [{ id, name: "My company", baseCurrency: "USD", createdAt: new Date().toISOString() }];
      await writeFile(registryPath, JSON.stringify(clients, null, 2), { mode: 0o600 }).catch(async () => { await mkdir(root, { recursive: true }); await writeFile(registryPath, JSON.stringify(clients, null, 2), { mode: 0o600 }); });
      if (!process.env.YORAITO_FLOW_DIR?.trim() && !process.env.YORAITO_RUN_DIR?.trim()) await migrateLegacy(root, path.join(clientsRoot, id));
    }
    await syncActiveLink(root, await readActive(clients, activePath));
    cached = clients;
    return clients;
  };

  const activeId = async () => {
    const clients = await read();
    return readActive(clients, activePath);
  };

  const clientEnv = async (id) => {
    const selected = id ?? await activeId();
    const base = path.join(clientsRoot, selected);
    const name = (await read()).find((client) => client.id === selected)?.name;
    return {
      YORAITO_CLIENT_ID: selected,
      // Names the client's folder under the results folder a flow saves to when the person does not choose one.
      ...(name ? { YORAITO_CLIENT_NAME: String(name) } : {}),
      YORAITO_FLOW_DIR: path.join(base, "flows"),
      YORAITO_RUN_DIR: path.join(base, "runs"),
      YORAITO_RUN_STATE_DIR: path.join(base, "run-states"),
      YORAITO_APPROVAL_DIR: path.join(base, "approvals"),
      YORAITO_JOURNAL_APPROVAL_DIR: path.join(base, "journal-approvals"),
      YORAITO_LEDGER_PATH: path.join(base, "ledger.jsonl"),
      YORAITO_REPLAY_DIR: path.join(base, "replay"),
      YORAITO_DRAFT_DIR: path.join(base, "drafts"),
      YORAITO_SOURCE_DIR: path.join(base, "sources"),
      YORAITO_SOURCE_WATCH_DIR: path.join(base, "source-watches"),
      YORAITO_SOURCE_CACHE_DIR: path.join(base, "source-cache"),
      YORAITO_OCR_CACHE_DIR: path.join(base, "ocr-cache"),
      YORAITO_DECISION_DIR: path.join(base, "decisions"),
      YORAITO_SCHEDULE_DIR: path.join(base, "schedules"),
      YORAITO_DATA_DIR: path.join(base, "data"),
      YORAITO_TALLY_IDEMPOTENCY_DIR: path.join(base, "tally"),
      YORAITO_CONNECTOR_FILE: path.join(base, "connectors.enc"),
      YORAITO_BROWSER_DEMO_FILE: path.join(base, "browser-demonstration.json"),
    };
  };

  return {
    async list() {
      const clients = await read();
      const active = await activeId();
      return { activeId: active, clients: clients.map((client) => ({ ...client, active: client.id === active })) };
    },
    async active() {
      const clients = await read();
      const id = await activeId();
      return { ...clients.find((client) => client.id === id), active: true };
    },
    async create(input) {
      const clients = await read();
      const id = safeId(input.id || input.name);
      if (clients.some((client) => client.id === id)) throw new Error(`Client ${id} already exists.`);
      const client = { id, name: String(input.name || id), baseCurrency: String(input.baseCurrency || "USD").toUpperCase().slice(0, 3), createdAt: new Date().toISOString() };
      clients.push(client);
      await mkdir(root, { recursive: true });
      await writeFile(registryPath, JSON.stringify(clients, null, 2), { mode: 0o600 });
      cached = clients;
      await mkdir(path.join(clientsRoot, id), { recursive: true });
      return client;
    },
    async setActive(id) {
      const clients = await read();
      if (!clients.some((client) => client.id === id)) throw new Error(`Unknown client: ${id}`);
      await mkdir(root, { recursive: true });
      await writeFile(activePath, JSON.stringify({ id, at: new Date().toISOString() }, null, 2), { mode: 0o600 });
      await syncActiveLink(root, id);
      return { ...clients.find((client) => client.id === id), active: true };
    },
    activeId,
    env: clientEnv,
  };
}

async function readActive(clients, activePath) {
  try {
    const parsed = JSON.parse(await readFile(activePath, "utf8"));
    if (clients.some((client) => client.id === parsed?.id)) return parsed.id;
  } catch (error) { if (error?.code !== "ENOENT") throw error; }
  return clients[0].id;
}

async function syncActiveLink(root, id) {
  const link = path.join(root, "active");
  await mkdir(path.join(root, "clients", id), { recursive: true });
  await rm(link, { recursive: true, force: true }).catch(() => undefined);
  try {
    await symlink(path.join("clients", id), link, process.platform === "win32" ? "junction" : "dir");
  } catch {
    // The direct client env still isolates the workbench; the chat MCP may
    // need an app restart on filesystems without symlink support.
  }
}

async function migrateLegacy(root, destination) {
  if (existsSync(destination)) {
    const { readdir } = await import("node:fs/promises");
    if ((await readdir(destination)).length > 0) return;
  }
  let moved = false;
  for (const name of LEGACY) {
    const from = path.join(root, name);
    if (!existsSync(from)) continue;
    await mkdir(destination, { recursive: true });
    try { await rename(from, path.join(destination, name)); moved = true; } catch { /* leave legacy data in place */ }
  }
  return moved;
}
