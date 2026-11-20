import type { FinanceToolDescriptor } from "../tools/registry";

/**
 * The operation list shown to a small local model that drafts a flow, built from the tool registry itself so it cannot
 * drift from what the runner accepts: a new operation appears here with its real input fields, a removed or deprecated
 * one disappears. Nothing in this file names an operation.
 *
 * Offered: the neutral operations (not the `finance.*` connector and workflow tools) that only read or write a local
 * artifact, and that are not deprecated. Operations with a wider reach (browser, shell, connectors writes) are authored
 * in chat with the person watching, not drafted by a small model.
 */

type Schema = { type?: string | string[]; enum?: unknown[]; items?: Schema; anyOf?: Schema[]; properties?: Record<string, Schema>; required?: string[]; const?: unknown };

const MAX_FIELDS = 12;
const MAX_SUMMARY_CHARS = 150;

function shorthand(schema: Schema | undefined, depth = 0): string {
  if (!schema) return "any";
  if (schema.const !== undefined) return JSON.stringify(schema.const);
  if (schema.enum) return schema.enum.map((value) => JSON.stringify(value)).join("|");
  if (schema.anyOf) return [...new Set(schema.anyOf.map((entry) => shorthand(entry, depth)))].join("|");
  const type = Array.isArray(schema.type) ? schema.type.join("|") : schema.type;
  if (type === "array") return depth > 0 ? "array" : `[${shorthand(schema.items, depth + 1)}]`;
  if (type === "integer") return "number";
  return type ?? "any";
}

function fields(schema: Schema | undefined): string {
  const properties = Object.entries(schema?.properties ?? {});
  if (properties.length === 0) return "{}";
  const required = new Set(schema?.required ?? []);
  const shown = properties.slice(0, MAX_FIELDS).map(([name, value]) => `${name}${required.has(name) ? "" : "?"}: ${shorthand(value)}`);
  const more = properties.length - shown.length;
  return `{${shown.join(", ")}${more > 0 ? `, +${more} more` : ""}}`;
}

function outputKeys(schema: Schema | undefined): string {
  const names = Object.keys(schema?.properties ?? {});
  return names.length ? ` -> {${names.slice(0, 8).join(", ")}${names.length > 8 ? ", ..." : ""}}` : "";
}

function firstSentence(text: string): string {
  const sentence = /^.*?[.!?](?=\s|$)/s.exec(text.trim())?.[0] ?? text.trim();
  return sentence.length > MAX_SUMMARY_CHARS ? `${sentence.slice(0, MAX_SUMMARY_CHARS - 1)}…` : sentence;
}

/** True for an operation a local model may be offered when drafting a flow. */
export function isAuthorableOperation(tool: Pick<FinanceToolDescriptor, "name" | "sideEffect" | "description">): boolean {
  return !tool.name.startsWith("finance.")
    && (tool.sideEffect === "read" || tool.sideEffect === "artifact")
    && !/^DEPRECATED\b/.test(tool.description);
}

/** One line per authorable operation: its name, its real input fields, the keys it returns and what it does. */
export function operationCatalog(tools: Pick<FinanceToolDescriptor, "name" | "sideEffect" | "description" | "inputSchema" | "outputSchema">[]): string {
  return tools
    .filter(isAuthorableOperation)
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((tool) => `- ${tool.name} ${fields(tool.inputSchema as Schema)}${outputKeys(tool.outputSchema as Schema)}: ${firstSentence(tool.description)}`)
    .join("\n");
}
