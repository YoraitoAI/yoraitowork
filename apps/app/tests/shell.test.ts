import { describe, expect, test } from "bun:test";
import { shellRunTool } from "../src/finance/operations/shell";

describe("shell.run", () => {
  test("runs a bounded command and returns a hash", async () => {
    const result = await shellRunTool.run({ command: "printf 'ok'", timeoutMs: 5_000 }) as { stdout: string; code: number; commandHash: string };
    expect(result.stdout).toBe("ok");
    expect(result.code).toBe(0);
    expect(result.commandHash).toHaveLength(64);
  });
});
