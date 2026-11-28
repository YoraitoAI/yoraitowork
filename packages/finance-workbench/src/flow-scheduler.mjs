// Copied unchanged from apps/desktop/electron/flow-scheduler.mjs so the server can use it without Electron; keep the two the same.
import { mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";

const TICK_MS = 30_000;

function normalize(schedule) {
  return {
    schemaVersion: 1,
    id: String(schedule.id),
    flowId: String(schedule.flowId),
    inputs: schedule.inputs && typeof schedule.inputs === "object" ? schedule.inputs : {},
    intervalMinutes: Math.max(1, Math.min(44_640, Number(schedule.intervalMinutes) || 60)),
    enabled: schedule.enabled !== false,
    lastRunAt: schedule.lastRunAt ?? null,
    lastStatus: schedule.lastStatus ?? null,
    lastError: schedule.lastError ?? null,
  };
}

async function readSchedule(dir, id) {
  try { return normalize(JSON.parse(await readFile(path.join(dir, `${id}.json`), "utf8"))); }
  catch (error) { if (error?.code === "ENOENT") return null; throw error; }
}

async function writeSchedule(dir, schedule) {
  const file = path.join(dir, `${schedule.id}.json`);
  const temporary = `${file}.${process.pid}.tmp`;
  await mkdir(dir, { recursive: true });
  await writeFile(temporary, JSON.stringify(schedule, null, 2), { mode: 0o600 });
  await rename(temporary, file);
}

export function isDue(schedule, now = new Date()) {
  if (!schedule.enabled) return false;
  if (!schedule.lastRunAt) return true;
  const last = Date.parse(schedule.lastRunAt);
  return !Number.isFinite(last) || now.getTime() - last >= schedule.intervalMinutes * 60_000;
}

/** @param {{ dir: string, run: (schedule: any) => Promise<any>, notify?: (notification: { title: string, body?: string }) => void, now?: () => Date }} options */
export function startFlowScheduler({ dir, run, notify = () => undefined, now = () => new Date() }) {
  let stopped = false;
  let tickInFlight = false;

  const list = async () => {
    let names = [];
    try { names = await readdir(dir); } catch (error) { if (error?.code !== "ENOENT") throw error; }
    const schedules = await Promise.all(names.filter((name) => name.endsWith(".json")).map(async (name) => {
      try { return JSON.parse(await readFile(path.join(dir, name), "utf8")); } catch { return null; }
    }));
    return schedules.filter(Boolean).map(normalize);
  };

  const save = async (input) => {
    const schedule = normalize(input);
    await writeSchedule(dir, schedule);
    return schedule;
  };

  const remove = async (id) => { await rm(path.join(dir, `${id}.json`), { force: true }); };

  const tick = async () => {
    if (stopped || tickInFlight) return [];
    tickInFlight = true;
    const results = [];
    try {
      const at = now();
      for (const schedule of await list()) {
        if (!isDue(schedule, at)) continue;
        let result;
        try {
          const output = await run(schedule);
          result = {
            ...schedule,
            lastRunAt: at.toISOString(),
            lastStatus: output.status === "paused" ? "needs_input" : output.status,
            lastError: output.paused?.message ?? output.error ?? null,
          };
        } catch (error) {
          result = { ...schedule, lastRunAt: at.toISOString(), lastStatus: "failed", lastError: error instanceof Error ? error.message : String(error) };
        }
        await writeSchedule(dir, result);
        results.push({ schedule: result, result });
        if (result.lastStatus === "paused") notify({ title: "Flow needs input", body: `${schedule.flowId}: ${result.lastError ?? "approval required"}` });
        if (result.lastStatus === "failed") notify({ title: "Flow failed", body: `${schedule.flowId}: ${result.lastError}` });
      }
      return results;
    } finally { tickInFlight = false; }
  };

  void tick();
  const timer = setInterval(() => { void tick(); }, TICK_MS);
  timer.unref?.();
  return { list, save, remove, tick, stop: () => { stopped = true; clearInterval(timer); } };
}
