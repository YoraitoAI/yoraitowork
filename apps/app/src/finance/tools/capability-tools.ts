import { z } from "zod";

import { buildCapabilityCatalog, filterCapabilities } from "../capabilities";
import { defineFinanceTool } from "./registry";
import type { FinanceToolRegistry } from "./registry";

const capabilitySchema = z.object({
  id: z.string(),
  label: z.string(),
  kind: z.enum(["operation", "connector", "source", "document", "runtime"]),
  group: z.string(),
  description: z.string(),
  canRead: z.boolean(),
  canWrite: z.boolean(),
  canSync: z.boolean(),
  canOcr: z.boolean(),
  sideEffect: z.enum(["read", "propose", "write", "network", "artifact"]).optional(),
  exposure: z.enum(["flow", "agent", "internal"]).optional(),
  approvalRequired: z.boolean(),
  configured: z.boolean(),
  localOnly: z.boolean(),
});

export function createCapabilityTools(registry: FinanceToolRegistry) {
  const list = defineFinanceTool({
    name: "finance.capability.list",
    title: "List finance capabilities",
    description: "List what this computer and the configured connectors can do: read, write, sync, OCR, approval requirements, and whether a capability stays local. Read-only; never includes secrets.",
    category: "workflow",
    sideEffect: "read",
    exposure: "agent",
    inputSchema: z.object({
      kind: z.enum(["operation", "connector", "source", "document", "runtime"]).optional(),
      group: z.string().optional(),
      text: z.string().optional(),
    }),
    outputSchema: z.array(capabilitySchema),
    async run(input) {
      return filterCapabilities(buildCapabilityCatalog(registry), input);
    },
  });
  return [list];
}
