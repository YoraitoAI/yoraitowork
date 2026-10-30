import { describe, expect, test } from "bun:test";

import {
  buildPilotReport,
  createPilotSession,
  markPilotTask,
} from "../src/pilot/session";

describe("pilot session", () => {
  test("starts read-only with five tasks", () => {
    const session = createPilotSession();
    expect(session.mode).toBe("read_only");
    expect(session.tasks).toHaveLength(5);
    expect(session.tasks.every((task) => task.status === "not_started")).toBe(true);
  });

  test("marks a task done and reports progress", () => {
    const session = markPilotTask(createPilotSession(), "calc", "done");
    const report = buildPilotReport(session);
    expect(report.summary.done).toBe(1);
    expect(report.summary.total).toBe(5);
    expect(report.summary.completion).toBe(0.2);
  });

  test("records a blocked task separately", () => {
    const session = markPilotTask(createPilotSession(), "watch-me", "blocked");
    const report = buildPilotReport(session);
    expect(report.summary.done).toBe(0);
    expect(report.summary.blocked).toBe(1);
  });

  test("keeps overrides without dropping the task list", () => {
    const session = createPilotSession({
      tasks: { brand: { status: "done", note: "looks right" } },
      feedback: "pilot note",
    });
    expect(session.tasks).toHaveLength(5);
    expect(session.tasks[0]?.status).toBe("done");
    expect(session.tasks[0]?.note).toBe("looks right");
    expect(session.feedback).toBe("pilot note");
  });

  test("is deterministic for the default session", () => {
    expect(createPilotSession()).toEqual(createPilotSession());
  });
});
