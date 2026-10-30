import { describe, expect, test } from "bun:test";

import {
  createBrandFailureScenario,
  createBrandScenario,
} from "../src/brand/scenario";

describe("createBrandScenario", () => {
  test("returns a deterministic happy-path fixture", () => {
    const scenario = createBrandScenario();
    expect(scenario.title).toBe("Every number has a receipt.");
    expect(scenario.run.status).toBe("in_review");
    expect(scenario.run.steps).toHaveLength(3);
    expect(scenario.movements[0]?.current).toBe(1240500);
  });

  test("overrides a nested run field without dropping the rest", () => {
    const scenario = createBrandScenario({ run: { status: "completed" } });
    expect(scenario.run.status).toBe("completed");
    expect(scenario.run.title).toBe("Bank reconciliation");
    expect(scenario.run.steps).toHaveLength(3);
  });

  test("does not share mutable arrays between calls", () => {
    const first = createBrandScenario();
    const second = createBrandScenario();
    first.movements.push({ label: "Mutated", current: 1, prior: 0 });
    expect(second.movements).toHaveLength(4);
  });
});

describe("createBrandFailureScenario", () => {
  test("is a blocked, zero-write drift case", () => {
    const scenario = createBrandFailureScenario();
    expect(scenario.run.status).toBe("blocked");
    expect(scenario.run.exceptions).toBe(0);
    expect(scenario.title).toContain("blocked");
    expect(scenario.run.steps.map((step) => step.title)).toContain("Mapping needed");
  });

  test("still allows a caller to override the failure state", () => {
    const scenario = createBrandFailureScenario({ run: { exceptions: 2 } });
    expect(scenario.run.status).toBe("blocked");
    expect(scenario.run.exceptions).toBe(2);
  });
});
