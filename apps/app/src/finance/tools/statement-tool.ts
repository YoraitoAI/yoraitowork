import { z } from "zod";

import { parseDelimited, parseStatement, parseXlsx } from "../bank-rec/parse";
import { DEFAULT_BANK_REC_SETTINGS, type ParsedTable } from "../bank-rec/types";
import { bankRecSettingsSchema, parsedStatementSchema } from "./schemas";
import { defineFinanceTool } from "./registry";

const inputSchema = z.object({
  kind: z.enum(["bank", "ledger"]),
  format: z.enum(["csv", "tsv", "xlsx", "table"]),
  content: z.string().optional(),
  bytesBase64: z.string().optional(),
  headers: z.array(z.string()).optional(),
  rows: z.array(z.array(z.string())).optional(),
  settings: bankRecSettingsSchema.optional(),
});

function base64Bytes(value: string): Uint8Array {
  const binary = atob(value);
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

function tableFrom(input: z.infer<typeof inputSchema>): ParsedTable {
  if (input.format === "table") {
    if (!input.headers || !input.rows) throw new Error("Table input needs headers and rows.");
    return { headers: input.headers, rows: input.rows };
  }
  if (input.format === "xlsx") {
    if (!input.bytesBase64) throw new Error("XLSX input needs bytesBase64.");
    return { headers: [], rows: [] };
  }
  if (!input.content) throw new Error(`${input.format} input needs content.`);
  return parseDelimited(input.content, input.format === "tsv" ? "\t" : ",");
}

export const statementParseTool = defineFinanceTool({
  name: "finance.statement.parse",
  title: "Parse a bank or ledger statement",
  description:
    "Parse CSV, TSV, XLSX, or a table into normalized bank/ledger transactions. Detects dates, debit/credit or signed amount columns, and header aliases.",
  category: "statements",
  sideEffect: "read",
  inputSchema,
  outputSchema: parsedStatementSchema,
  async run(input) {
    const settings = input.settings ?? DEFAULT_BANK_REC_SETTINGS;
    if (input.format === "xlsx") {
      if (!input.bytesBase64) throw new Error("XLSX input needs bytesBase64.");
      const table = await parseXlsx(base64Bytes(input.bytesBase64));
      return parseStatement(input.kind, table, settings);
    }
    const table = tableFrom(input);
    return parseStatement(input.kind, table, settings);
  },
});
