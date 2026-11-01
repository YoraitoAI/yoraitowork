import { z } from "zod";

export const flowScheduleSchema = z.object({
  schemaVersion: z.literal(1),
  id: z.string().min(1),
  flowId: z.string().min(1),
  version: z.number().int().positive().optional(),
  inputs: z.record(z.string(), z.unknown()).default({}),
  intervalMinutes: z.number().int().positive().min(1).max(60 * 24 * 31),
  enabled: z.boolean().default(true),
  lastRunAt: z.string().nullable().optional(),
});

export type FlowSchedule = z.infer<typeof flowScheduleSchema>;

export interface ScheduleStore {
  list(): Promise<FlowSchedule[]>;
  save(schedule: FlowSchedule): Promise<FlowSchedule>;
  delete(id: string): Promise<void>;
}

export class MemoryScheduleStore implements ScheduleStore {
  private readonly schedules = new Map<string, FlowSchedule>();
  async list(): Promise<FlowSchedule[]> { return [...this.schedules.values()].map((schedule) => structuredClone(schedule)); }
  async save(schedule: FlowSchedule): Promise<FlowSchedule> { this.schedules.set(schedule.id, structuredClone(schedule)); return structuredClone(schedule); }
  async delete(id: string): Promise<void> { this.schedules.delete(id); }
}

export class FileScheduleStore implements ScheduleStore {
  constructor(private readonly dir: string) {}
  private async path(id: string): Promise<string> { const { join } = await import("node:path"); return join(this.dir, `${id}.json`); }
  async list(): Promise<FlowSchedule[]> {
    const { readdir, readFile } = await import("node:fs/promises");
    const { join } = await import("node:path");
    let names: string[] = [];
    try { names = await readdir(this.dir); } catch (error) { if ((error as { code?: string }).code !== "ENOENT") throw error; }
    const schedules = await Promise.all(names.filter((name) => name.endsWith(".json")).map(async (name) => {
      try { return JSON.parse(await readFile(join(this.dir, name), "utf8")) as FlowSchedule; } catch { return null; }
    }));
    return schedules.filter((schedule): schedule is FlowSchedule => Boolean(schedule));
  }
  async save(schedule: FlowSchedule): Promise<FlowSchedule> {
    const { mkdir, rename, writeFile } = await import("node:fs/promises");
    const path = await this.path(schedule.id);
    const temporary = `${path}.${process.pid}.tmp`;
    await mkdir(this.dir, { recursive: true });
    await writeFile(temporary, JSON.stringify(schedule, null, 2), { mode: 0o600 });
    await rename(temporary, path);
    return structuredClone(schedule);
  }
  async delete(id: string): Promise<void> { const { rm } = await import("node:fs/promises"); await rm(await this.path(id), { force: true }); }
}

export function scheduleStoreFromEnv(): ScheduleStore {
  const dir = typeof process !== "undefined" ? process.env.YORAITO_SCHEDULE_DIR?.trim() : "";
  return dir ? new FileScheduleStore(dir) : new MemoryScheduleStore();
}

export function isScheduleDue(schedule: FlowSchedule, now: Date): boolean {
  if (!schedule.enabled) return false;
  if (!schedule.lastRunAt) return true;
  const last = Date.parse(schedule.lastRunAt);
  return !Number.isFinite(last) || now.getTime() - last >= schedule.intervalMinutes * 60_000;
}

export type ScheduleRunResult = {
  scheduleId: string;
  status: "ok" | "paused" | "failed" | "skipped";
  runId?: string;
  error?: string;
};

export async function runDueSchedules(input: {
  store: ScheduleStore;
  now?: Date;
  run: (schedule: FlowSchedule) => Promise<{ status: "ok" | "paused" | "failed"; manifest?: { runId: string }; paused?: { message: string } }>;
}): Promise<ScheduleRunResult[]> {
  const now = input.now ?? new Date();
  const results: ScheduleRunResult[] = [];
  for (const schedule of await input.store.list()) {
    if (!isScheduleDue(schedule, now)) continue;
    try {
      const result = await input.run(schedule);
      await input.store.save({ ...schedule, lastRunAt: now.toISOString() });
      results.push({ scheduleId: schedule.id, status: result.status, runId: result.manifest?.runId, error: result.paused?.message });
    } catch (error) {
      results.push({ scheduleId: schedule.id, status: "failed", error: error instanceof Error ? error.message : String(error) });
    }
  }
  return results;
}
