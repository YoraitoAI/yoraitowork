import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { FINANCE_FLOW_INSTRUCTION, OPENWORK_AGENT_PROMPT, withFinanceFlowInstruction } from "../src/openwork-agent-prompt";
import { buildOpenworkRuntimeConfigObjectFromSnapshot } from "../src/openwork-runtime-config";

describe("finance flow rules in the prompt", () => {
  test("states each rule the flow validator enforces", () => {
    for (const rule of [
      "finance_flow_draft before finance_flow_freeze",
      'with "table" on its data.ingest source',
      "Never name a table after a file, a year or a month",
      "{{inputs.name}}",
      "{{steps.<stepId>.snapshotId}}",
      'instead of "auto"',
      "data.contract step for each loaded table",
      "approval on every write step",
    ]) {
      expect(FINANCE_FLOW_INSTRUCTION).toContain(rule);
    }
  });

  test("leaves the prompt alone when there are no finance tools", () => {
    expect(withFinanceFlowInstruction(OPENWORK_AGENT_PROMPT, false)).toBe(OPENWORK_AGENT_PROMPT);
  });

  test("adds the rules after the prompt when there are finance tools", () => {
    const prompt = withFinanceFlowInstruction(OPENWORK_AGENT_PROMPT, true);
    expect(prompt.startsWith(OPENWORK_AGENT_PROMPT)).toBe(true);
    expect(prompt.endsWith(FINANCE_FLOW_INSTRUCTION)).toBe(true);
  });
});

describe("runtime config", () => {
  const savedServer = process.env.YORAITO_FINANCE_MCP_SERVER;
  let dir: string | undefined;
  afterEach(() => {
    if (savedServer === undefined) delete process.env.YORAITO_FINANCE_MCP_SERVER; else process.env.YORAITO_FINANCE_MCP_SERVER = savedServer;
    if (dir) rmSync(dir, { recursive: true, force: true });
    dir = undefined;
  });

  function mainAgentPrompt(): string {
    const config = buildOpenworkRuntimeConfigObjectFromSnapshot({});
    return (config.agent as Record<string, { prompt?: string }>).openwork?.prompt ?? "";
  }

  test("includes the flow rules when the finance MCP is present", () => {
    dir = mkdtempSync(join(tmpdir(), "finance-flow-prompt-"));
    const server = join(dir, "server.mjs");
    writeFileSync(server, "");
    process.env.YORAITO_FINANCE_MCP_SERVER = server;
    expect(mainAgentPrompt()).toContain(FINANCE_FLOW_INSTRUCTION);
  });

  test("leaves them out when it is not", () => {
    delete process.env.YORAITO_FINANCE_MCP_SERVER;
    expect(mainAgentPrompt()).not.toContain("Saving finance flows");
  });
});
