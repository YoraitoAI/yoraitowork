import { describe, expect, test } from "bun:test";

import { createFinanceToolRegistry } from "../src/finance/tools";

describe("finance capability catalog", () => {
  test("lists existing connectors and operations without secrets", async () => {
    const registry = createFinanceToolRegistry();
    const capabilities = await registry.call("finance.capability.list", {}) as Array<{ id: string; kind: string; configured: boolean; approvalRequired: boolean }>;
    expect(capabilities.some((item) => item.id === "connector.quickbooks")).toBe(true);
    expect(capabilities.some((item) => item.id === "connector.microsoft")).toBe(true);
    expect(capabilities.some((item) => item.id === "source.local-folder")).toBe(true);
    expect(capabilities.some((item) => item.id === "source.sync")).toBe(true);
    expect(capabilities.every((item) => !("secret" in item) && !("refreshToken" in item))).toBe(true);
    expect(capabilities.find((item) => item.id === "connector.quickbooks")?.kind).toBe("connector");
  });

  test("filters by kind and text", async () => {
    const registry = createFinanceToolRegistry();
    const result = await registry.call("finance.capability.list", { kind: "connector", text: "microsoft" }) as Array<{ id: string }>;
    expect(result.map((item) => item.id)).toEqual(["connector.microsoft"]);
  });
});
