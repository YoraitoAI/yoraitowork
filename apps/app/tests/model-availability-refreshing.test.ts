import { describe, expect, test } from "bun:test";
import { computeModelAvailability, createUnavailableConfirmationGate } from "../src/react-app/domains/session/surface/model-availability";

// A first launch on a new profile: the local model (Ollama) appears in the catalog a few seconds after the engine
// starts, so for a while the catalog is settled without it. That must not read as "Model no longer available".
const local = { providerID: "ollama", modelID: "qwen2.5:3b" };
const context = {
  workspaceReady: true, loading: false, signedIn: false, cloudProviderSyncReady: true,
  openWorkModelsSyncing: false, restrictToCloud: false, checkRestriction: () => false,
  cloudProviderList: null, providerList: { all: [], connected: [], default: {} },
};

describe("a model missing from a catalog that is still being fetched", () => {
  test("is unavailable once the catalog has settled", () => {
    expect(computeModelAvailability(local, context)).toEqual({ status: "unavailable", reason: "model_missing" });
    expect(computeModelAvailability(local, { ...context, catalogRefreshing: false })).toEqual({ status: "unavailable", reason: "model_missing" });
  });

  test("is pending, not unavailable, while the catalog is being fetched", () => {
    expect(computeModelAvailability(local, { ...context, catalogRefreshing: true })).toEqual({ status: "pending" });
  });

  test("a provider that is not connected is also pending while the catalog is being fetched", () => {
    const restricted = { ...context, restrictToCloud: true };
    expect(computeModelAvailability(local, restricted)).toEqual({ status: "unavailable", reason: "provider_not_connected" });
    expect(computeModelAvailability(local, { ...restricted, catalogRefreshing: true })).toEqual({ status: "pending" });
  });

  test("a model that is in the catalog is available either way", () => {
    const present = { ...context, providerList: { all: [{ id: "ollama", name: "Ollama", source: "config", env: [], options: {}, models: { "qwen2.5:3b": { id: "qwen2.5:3b", name: "qwen2.5:3b" } } }], connected: ["ollama"], default: {} } };
    expect(computeModelAvailability(local, present as never)).toEqual({ status: "available" });
    expect(computeModelAvailability(local, { ...present, catalogRefreshing: true } as never)).toEqual({ status: "available" });
  });

  test("the warning appears only after the fetch ends and the denial has held for the confirmation window", () => {
    let now = 0;
    const gate = createUnavailableConfirmationGate({ now: () => now, confirmMs: 1200 });
    const shown = () => gate.confirm(local, computeModelAvailability(local, { ...context, catalogRefreshing: refreshing })).status;
    let refreshing = true;
    now = 5_000;
    expect(shown()).toBe("pending");           // fetching: pending, and the confirmation clock has not started
    refreshing = false;
    expect(shown()).toBe("pending");           // the fetch ended: the clock starts now
    now = 5_000 + 1_300;
    expect(shown()).toBe("unavailable");       // a gap that outlasts the window is real
  });
});
