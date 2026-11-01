import { describe, expect, test } from "bun:test";
import { isScheduleDue, MemoryScheduleStore, runDueSchedules, type FlowSchedule } from "../src/finance/flows/scheduler";

const schedule: FlowSchedule = { schemaVersion: 1, id: "daily", flowId: "flow", inputs: {}, intervalMinutes: 60, enabled: true, lastRunAt: null };

describe("local flow scheduler", () => {
  test("runs due schedules once and records the run time", async () => {
    const store = new MemoryScheduleStore();
    await store.save(schedule);
    let runs = 0;
    const first = await runDueSchedules({ store, now: new Date("2026-10-31T10:00:00.000Z"), run: async () => { runs += 1; return { status: "ok", manifest: { runId: "run_1" } }; } });
    const second = await runDueSchedules({ store, now: new Date("2026-10-31T10:30:00.000Z"), run: async () => { runs += 1; return { status: "ok", manifest: { runId: "run_2" } }; } });
    const third = await runDueSchedules({ store, now: new Date("2026-10-31T11:00:00.000Z"), run: async () => { runs += 1; return { status: "ok", manifest: { runId: "run_3" } }; } });
    expect(first[0]?.runId).toBe("run_1");
    expect(second).toHaveLength(0);
    expect(third[0]?.runId).toBe("run_3");
    expect(runs).toBe(2);
    expect(isScheduleDue((await store.list())[0]!, new Date("2026-10-31T11:30:00.000Z"))).toBe(false);
  });
});

describe("scheduler needs-input state", () => {
  test("marks paused runs as needs_input and records the error", async () => {
    const store = new MemoryScheduleStore();
    await store.save(schedule);
    const results = await runDueSchedules({ store, now: new Date("2026-10-31T10:00:00.000Z"), run: async () => ({ status: "paused", paused: { message: "approval required" } }) });
    expect(results[0]?.status).toBe("paused");
    expect(results[0]?.error).toBe("approval required");
  });
});
