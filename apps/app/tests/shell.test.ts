import { describe, expect, test } from "bun:test";
import { shellInvocation, shellRunTool } from "../src/finance/operations/shell";

describe("shell.run", () => {
  test("runs a bounded command and returns a hash", async () => {
    // `echo` exists in both bash and cmd.exe, so this runs on every platform.
    const result = await shellRunTool.run({ command: "echo ok", timeoutMs: 5_000 }) as { stdout: string; code: number; commandHash: string };
    expect(result.stdout.trim()).toBe("ok");
    expect(result.code).toBe(0);
    expect(result.commandHash).toHaveLength(64);
  });

  test("reports a failing command's exit code", async () => {
    const result = await shellRunTool.run({ command: "exit 3", timeoutMs: 5_000 }) as { code: number };
    expect(result.code).toBe(3);
  });
});

describe("shellInvocation", () => {
  test("uses bash on Mac and Linux", () => {
    expect(shellInvocation("ls -la", "linux")).toEqual({ file: "bash", args: ["-lc", "ls -la"], verbatim: false });
    expect(shellInvocation("ls -la", "darwin").file).toBe("bash");
  });

  test("uses cmd.exe on Windows with the command quoted verbatim", () => {
    expect(shellInvocation('dir "C:\\My Files"', "win32", {})).toEqual({
      file: "cmd.exe",
      args: ["/d", "/s", "/c", '"dir "C:\\My Files""'],
      verbatim: true,
    });
  });

  test("honours ComSpec on Windows", () => {
    expect(shellInvocation("dir", "win32", { ComSpec: "C:\\Windows\\System32\\cmd.exe" }).file).toBe("C:\\Windows\\System32\\cmd.exe");
  });
});
