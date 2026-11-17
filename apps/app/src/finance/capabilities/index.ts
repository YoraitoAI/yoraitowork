import { connectorConfiguredFromEnv, connectorDefinitions, connectorIds } from "../connectors/credentials";
import type { FinanceTool, FinanceToolRegistry } from "../tools/registry";

export type CapabilityKind = "operation" | "connector" | "source" | "document" | "runtime";

export type CapabilityDescriptor = {
  id: string;
  label: string;
  kind: CapabilityKind;
  group: string;
  description: string;
  canRead: boolean;
  canWrite: boolean;
  canSync: boolean;
  canOcr: boolean;
  sideEffect?: FinanceTool["sideEffect"];
  exposure?: FinanceTool["exposure"];
  approvalRequired: boolean;
  configured: boolean;
  localOnly: boolean;
};

const connectorCapabilities: Record<string, { canRead: boolean; canWrite: boolean; canSync: boolean; localOnly: boolean }> = {
  quickbooks: { canRead: true, canWrite: true, canSync: false, localOnly: false },
  gusto: { canRead: true, canWrite: false, canSync: false, localOnly: false },
  plaid: { canRead: true, canWrite: false, canSync: false, localOnly: false },
  avalara: { canRead: true, canWrite: false, canSync: false, localOnly: false },
  google: { canRead: true, canWrite: true, canSync: false, localOnly: false },
  microsoft: { canRead: true, canWrite: true, canSync: false, localOnly: false },
  tally: { canRead: true, canWrite: true, canSync: false, localOnly: true },
};

function operationCapability(tool: FinanceTool): CapabilityDescriptor {
  return {
    id: tool.name,
    label: tool.title,
    kind: tool.name.startsWith("document.") ? "document" : "operation",
    group: tool.category,
    description: tool.description,
    canRead: tool.sideEffect === "read" || tool.sideEffect === "network",
    canWrite: tool.sideEffect === "write" || tool.sideEffect === "propose",
    canSync: false,
    canOcr: tool.name === "document.ocr",
    sideEffect: tool.sideEffect,
    exposure: tool.exposure,
    approvalRequired: tool.sideEffect === "write",
    configured: true,
    localOnly: !["network", "write"].includes(tool.sideEffect),
  };
}

export function buildCapabilityCatalog(registry: FinanceToolRegistry, environment: Record<string, string | undefined> = process.env): CapabilityDescriptor[] {
  const operations = registry.list().map((descriptor) => {
    const tool = registry.get(descriptor.name);
    if (!tool) throw new Error(`Unknown capability operation: ${descriptor.name}`);
    return operationCapability(tool);
  });
  const connectors = connectorDefinitions.map((definition) => {
    const capability = connectorCapabilities[definition.id] ?? { canRead: true, canWrite: false, canSync: false, localOnly: false };
    return {
      id: `connector.${definition.id}`,
      label: definition.label,
      kind: "connector" as const,
      group: "connectors",
      description: definition.description,
      canRead: capability.canRead,
      canWrite: capability.canWrite,
      canSync: capability.canSync,
      canOcr: false,
      approvalRequired: capability.canWrite,
      configured: connectorConfiguredFromEnv(definition.id, environment),
      localOnly: capability.localOnly,
    };
  });
  const sources = [
    { id: "source.local-folder", label: "Local folder", description: "Read files from a folder or network share on this computer.", canRead: true, canWrite: false, canSync: true, localOnly: true },
    { id: "source.manual-upload", label: "Manual upload", description: "Choose a file and use it as a flow input.", canRead: true, canWrite: false, canSync: false, localOnly: true },
  ].map((source) => ({
    ...source,
    kind: "source" as const,
    group: "sources",
    canOcr: false,
    approvalRequired: false,
    configured: true,
  }));
  return [...operations, ...connectors, ...sources];
}

export type CapabilityQuery = { kind?: CapabilityKind; group?: string; text?: string };

export function filterCapabilities(capabilities: CapabilityDescriptor[], query: CapabilityQuery = {}): CapabilityDescriptor[] {
  const text = query.text?.trim().toLowerCase();
  return capabilities.filter((capability) =>
    (!query.kind || capability.kind === query.kind)
    && (!query.group || capability.group === query.group)
    && (!text || `${capability.id} ${capability.label} ${capability.description}`.toLowerCase().includes(text)),
  );
}
