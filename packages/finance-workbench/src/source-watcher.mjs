// Copied unchanged from apps/desktop/electron/source-watcher.mjs so the server can use it without Electron; keep the two the same.
import { watch as watchFile } from "node:fs";
import { mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";

function normalize(watch) {
  return {
    schemaVersion: 1,
    id: String(watch.id),
    path: String(watch.path),
    flowId: String(watch.flowId),
    inputs: watch.inputs && typeof watch.inputs === "object" && !Array.isArray(watch.inputs) ? watch.inputs : {},
    recursive: watch.recursive !== false,
    enabled: watch.enabled !== false,
    extensions: Array.isArray(watch.extensions) ? watch.extensions.map(String) : [],
    lastEventAt: watch.lastEventAt ?? null,
    lastStatus: watch.lastStatus ?? null,
    lastError: watch.lastError ?? null,
  };
}

async function readWatch(dir, id) {
  try { return normalize(JSON.parse(await readFile(path.join(dir, `${id}.json`), "utf8"))); }
  catch (error) { if (error?.code === "ENOENT") return null; throw error; }
}

async function writeWatch(dir, watch) {
  const file = path.join(dir, `${watch.id}.json`);
  const temporary = `${file}.${process.pid}.tmp`;
  await mkdir(dir, { recursive: true });
  await writeFile(temporary, JSON.stringify(watch, null, 2), { mode: 0o600 });
  await rename(temporary, file);
}

function accepted(watch, filename) {
  if (!filename) return true;
  const name = String(filename).replace(/\\/g, "/").split("/").pop() ?? "";
  if (name.startsWith(".") || /(^~\$)|(\.tmp|\.part|\.crdownload|\.download)$/i.test(name)) return false;
  if (!watch.extensions.length) return true;
  return watch.extensions.some((extension) => name.toLowerCase().endsWith(extension.startsWith(".") ? extension.toLowerCase() : `.${extension.toLowerCase()}`));
}

export function startSourceWatcher({ dir, run, notify = (_notification = {}) => undefined, debounceMs = 1000, logger = console }) {
  let stopped = false;
  const active = new Map();
  const timers = new Map();
  const running = new Set();

  const list = async () => {
    let names = [];
    try { names = await readdir(dir); } catch (error) { if (error?.code !== "ENOENT") throw error; }
    const watches = await Promise.all(names.filter((name) => name.endsWith(".json")).map(async (name) => {
      try { return JSON.parse(await readFile(path.join(dir, name), "utf8")); } catch { return null; }
    }));
    return watches.filter(Boolean).map(normalize);
  };

  const save = async (input) => {
    const watch = normalize(input);
    await writeWatch(dir, watch);
    await restart();
    return watch;
  };

  const remove = async (id) => {
    active.get(id)?.close();
    active.delete(id);
    const timer = timers.get(id);
    if (timer) clearTimeout(timer);
    timers.delete(id);
    await rm(path.join(dir, `${id}.json`), { force: true });
  };

  const fire = async (watch, filename) => {
    if (running.has(watch.id)) return;
    running.add(watch.id);
    try {
      const output = await run(watch, { path: watch.path, filename: filename ?? null, detectedAt: new Date().toISOString() });
      await writeWatch(dir, {
        ...watch,
        lastEventAt: new Date().toISOString(),
        lastStatus: output?.status === "paused" ? "needs_input" : output?.status ?? "ok",
        lastError: output?.paused?.message ?? output?.error ?? null,
      });
      if (output?.status === "paused") notify({ title: "Flow needs input", body: `${watch.flowId}: ${output.paused?.message ?? "approval required"}` });
      if (output?.status === "failed") notify({ title: "Flow failed", body: `${watch.flowId}: ${output.error ?? "source run failed"}` });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      await writeWatch(dir, { ...watch, lastEventAt: new Date().toISOString(), lastStatus: "failed", lastError: message });
      notify({ title: "Flow failed", body: `${watch.flowId}: ${message}` });
    } finally {
      running.delete(watch.id);
    }
  };

  const attach = (watch) => {
    if (!watch.enabled || active.has(watch.id)) return;
    try {
      const watcher = watchFile(watch.path, { recursive: watch.recursive }, (_eventType, filename) => {
        if (stopped || !accepted(watch, filename)) return;
        const timer = timers.get(watch.id);
        if (timer) clearTimeout(timer);
        timers.set(watch.id, setTimeout(() => { timers.delete(watch.id); void fire(watch, filename); }, debounceMs));
      });
      watcher.on?.("error", (error) => logger.error?.(`[yoraito] source watcher ${watch.id}:`, error));
      active.set(watch.id, watcher);
    } catch (error) {
      logger.error?.(`[yoraito] could not watch ${watch.path}:`, error);
    }
  };

  const restart = async () => {
    for (const watcher of active.values()) watcher.close();
    active.clear();
    for (const timer of timers.values()) clearTimeout(timer);
    timers.clear();
    if (!stopped) for (const watch of await list()) attach(watch);
  };

  void restart();
  return { list, save, remove, restart, stop: () => { stopped = true; for (const watcher of active.values()) watcher.close(); active.clear(); for (const timer of timers.values()) clearTimeout(timer); timers.clear(); } };
}

export { accepted as acceptsSourceWatchFile, normalize as normalizeSourceWatch };
