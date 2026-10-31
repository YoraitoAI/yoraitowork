import { describe, expect, test } from "bun:test";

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

  test("fails closed when a path escapes the app root", () => {
    expect(() => assertYoraitoIsolationEnv({ ...isolated, OPENWORK_SERVER_CONFIG: "/Users/x/.config/openwork/server.json" })).toThrow("escapes");
  });
});
