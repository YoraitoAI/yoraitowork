import { describe, expect, test } from "bun:test";
import path from "node:path";

import { assertYoraitoIsolationEnv } from "../src/yoraito-isolation-guard";

const root = "/tmp/yoraito-app";
const isolated = {
  OPENWORK_DESKTOP_DISTRIBUTION: "yoraito",
  OPENWORK_ELECTRON_USERDATA: root,
  OPENWORK_SERVER_CONFIG: `${root}/openwork/server.json`,
  OPENWORK_ENV_STORE: `${root}/openwork/env.json`,
  OPENWORK_DATA_DIR: `${root}/openwork/data`,
  OPENCODE_DB: `${root}/opencode/data/opencode.db`,
  OPENCODE_CONFIG_DIR: `${root}/opencode/config`,
  XDG_CONFIG_HOME: `${root}/xdg/config`,
  XDG_DATA_HOME: `${root}/xdg/data`,
};

describe("YoraitoWork isolation guard", () => {
  test("accepts a fully isolated environment", () => {
    expect(() => assertYoraitoIsolationEnv(isolated)).not.toThrow();
  });

  test("does nothing for the OpenWork build", () => {
    expect(() => assertYoraitoIsolationEnv({})).not.toThrow();
  });

  test("fails closed when the engine DB is missing or shared", () => {
    expect(() => assertYoraitoIsolationEnv({ ...isolated, OPENCODE_DB: undefined })).toThrow("OPENCODE_DB");
    expect(() => assertYoraitoIsolationEnv({ ...isolated, OPENCODE_DB: "/Users/x/.local/share/opencode/opencode.db" })).toThrow("shared");
  });

  test("fails closed without its own data folder, where OpenCode keeps provider keys", () => {
    expect(() => assertYoraitoIsolationEnv({ ...isolated, XDG_DATA_HOME: undefined })).toThrow("XDG_DATA_HOME");
    expect(() => assertYoraitoIsolationEnv({ ...isolated, XDG_DATA_HOME: "/Users/x/.local/share" })).toThrow("escapes");
  });

  test("fails closed when a path escapes the app root", () => {
    expect(() => assertYoraitoIsolationEnv({ ...isolated, OPENWORK_SERVER_CONFIG: "/Users/x/.config/openwork/server.json" })).toThrow("escapes");
  });

  test("a folder merely named '..cache' inside the root is not an escape", () => {
    expect(() => assertYoraitoIsolationEnv({ ...isolated, OPENWORK_DATA_DIR: `${root}/..cache/data` })).not.toThrow();
    expect(() => assertYoraitoIsolationEnv({ ...isolated, OPENWORK_DATA_DIR: `${root}/../elsewhere` })).toThrow("escapes");
  });
});

describe("YoraitoWork isolation guard on Windows paths", () => {
  const winRoot = "C:\\Users\\a\\AppData\\Roaming\\com.yoraito.work";
  const win = {
    OPENWORK_DESKTOP_DISTRIBUTION: "yoraito",
    OPENWORK_ELECTRON_USERDATA: winRoot,
    OPENWORK_SERVER_CONFIG: `${winRoot}\\openwork\\server.json`,
    OPENWORK_ENV_STORE: `${winRoot}\\openwork\\env.json`,
    OPENWORK_DATA_DIR: `${winRoot}\\openwork\\data`,
    OPENCODE_DB: `${winRoot}\\opencode\\data\\opencode.db`,
    OPENCODE_CONFIG_DIR: `${winRoot}\\opencode\\config`,
    XDG_CONFIG_HOME: `${winRoot}\\xdg\\config`,
    XDG_DATA_HOME: `${winRoot}\\xdg\\data`,
  };

  test("accepts a fully isolated Windows environment", () => {
    expect(() => assertYoraitoIsolationEnv(win, path.win32)).not.toThrow();
  });

  test("rejects a state path on another drive", () => {
    // path.relative returns an absolute "D:\\..." here, which does not start with "..".
    expect(() => assertYoraitoIsolationEnv({ ...win, OPENWORK_DATA_DIR: "D:\\openwork\\data" }, path.win32)).toThrow("escapes");
  });

  test("rejects the shared OpenCode database via a backslash path", () => {
    expect(() => assertYoraitoIsolationEnv({ ...win, OPENCODE_DB: "C:\\Users\\a\\.local\\share\\opencode\\opencode.db" }, path.win32)).toThrow("shared");
    expect(() => assertYoraitoIsolationEnv({ ...win, OPENCODE_DB: "C:\\Users\\a\\.Local\\Share\\OpenCode\\opencode.db" }, path.win32)).toThrow("shared");
  });

  test("rejects a Windows path that climbs out of the root", () => {
    expect(() => assertYoraitoIsolationEnv({ ...win, OPENWORK_ENV_STORE: `${winRoot}\\..\\other\\env.json` }, path.win32)).toThrow("escapes");
  });
});
