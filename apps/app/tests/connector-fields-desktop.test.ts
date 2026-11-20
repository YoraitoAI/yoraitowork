import { describe, expect, test } from "bun:test";

import { connectorDefinitions, connectorEnv, type ConnectorStore } from "../src/finance/connectors/credentials";
// The desktop saves connector settings and passes them to the finance server; its list must keep every field the form shows.
import { FIELDS, envFor, validate } from "../../desktop/electron/finance-connector-fields.mjs";

const filled = (id: string): Record<string, string | boolean> =>
  Object.fromEntries(connectorDefinitions.find((definition) => definition.id === id)!.fields.map((field) => [field.key, field.kind === "boolean" ? true : `value-${field.key}`]));

describe("desktop connector fields match the app's", () => {
  test("every field the form shows is one the desktop saves", () => {
    for (const definition of connectorDefinitions) {
      for (const field of definition.fields) expect(`${definition.id}.${field.key}: ${(FIELDS as Record<string, string[]>)[definition.id]?.includes(field.key)}`).toBe(`${definition.id}.${field.key}: true`);
    }
  });

  test("a fully filled connector is saved whole and reaches the finance server under the same names as in the app", () => {
    for (const definition of connectorDefinitions) {
      const saved = validate(definition.id, filled(definition.id));
      expect(saved).toEqual(filled(definition.id));
      const store = { [definition.id]: saved } as ConnectorStore;
      expect(envFor(store)).toEqual(connectorEnv(store, {}));
    }
  });

  test("Tally's connector command reaches the finance server", () => {
    const saved = validate("tally", { mode: "http", company: "Example Co", command: "C:\\tools\\yoraito-tally-mcp.exe" });
    expect(envFor({ tally: saved })).toMatchObject({ YORAITO_TALLY_MODE: "http", YORAITO_TALLY_COMPANY: "Example Co", YORAITO_TALLY_MCP_COMMAND: "C:\\tools\\yoraito-tally-mcp.exe" });
  });
});
