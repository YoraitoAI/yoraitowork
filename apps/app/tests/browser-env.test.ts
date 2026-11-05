import { describe, expect, test } from "bun:test";
import { browserCandidates, chromeEnvironment } from "../src/finance/operations/browser";

describe("chromeEnvironment", () => {
  test("keeps the small Unix allowlist and drops secrets", () => {
    const env = chromeEnvironment({ PATH: "/bin", HOME: "/home/a", OPENAI_API_KEY: "secret", QB_TOKEN: "secret" }, "linux");
    expect(env).toEqual({ PATH: "/bin", HOME: "/home/a" });
  });

  test("matches Windows variable names case-insensitively", () => {
    const env = chromeEnvironment({
      Path: "C:\\Windows", SystemRoot: "C:\\Windows", LOCALAPPDATA: "C:\\Users\\a\\AppData\\Local",
      USERPROFILE: "C:\\Users\\a", TEMP: "C:\\Temp", OPENAI_API_KEY: "secret",
    }, "win32");
    expect(Object.keys(env).sort()).toEqual(["LOCALAPPDATA", "Path", "SystemRoot", "TEMP", "USERPROFILE"]);
    expect(env.OPENAI_API_KEY).toBeUndefined();
  });

  test("a Windows 'Path' is not dropped (Unix-only matching would lose it)", () => {
    expect(chromeEnvironment({ Path: "C:\\Windows" }, "linux")).toEqual({});
    expect(chromeEnvironment({ Path: "C:\\Windows" }, "win32")).toEqual({ Path: "C:\\Windows" });
  });
});

describe("browserCandidates", () => {
  test("YORAITO_BROWSER_PATH overrides the search", () => {
    expect(browserCandidates({ YORAITO_BROWSER_PATH: "/opt/chrome" }, "win32")).toEqual(["/opt/chrome"]);
  });

  test("Windows tries system Chrome, per-user Chrome, then Edge", () => {
    const list = browserCandidates({ PROGRAMFILES: "C:\\Program Files", "PROGRAMFILES(X86)": "C:\\Program Files (x86)", LOCALAPPDATA: "C:\\Users\\a\\AppData\\Local" }, "win32");
    expect(list).toContain("C:\\Users\\a\\AppData\\Local\\Google\\Chrome\\Application\\chrome.exe");
    expect(list.at(-1)).toBe("C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe");
    expect(list.some((path) => path.includes("msedge.exe"))).toBe(true);
  });

  test("Linux and Mac lists are unchanged", () => {
    expect(browserCandidates({}, "linux")[0]).toBe("/usr/bin/google-chrome");
    expect(browserCandidates({}, "darwin")[0]).toContain("Google Chrome.app");
  });
});
