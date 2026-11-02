import { z } from "zod";
import { createPlaidClient, plaidConfigFromEnv } from "../connectors/plaid/client";
import { defineFinanceTool } from "./registry";

const accounts = defineFinanceTool({
  name: "finance.bank.accounts",
  title: "Bank feed accounts",
  description: "List accounts from the connected bank feed. Read-only.",
  category: "statements",
  sideEffect: "network",
  inputSchema: z.object({}),
  outputSchema: z.unknown(),
  async run() { return createPlaidClient(plaidConfigFromEnv()).accounts(); },
});

const transactions = defineFinanceTool({
  name: "finance.bank.transactions",
  title: "Bank feed transactions",
  description: "List bank transactions for a date range. Read-only.",
  category: "statements",
  sideEffect: "network",
  inputSchema: z.object({ start: z.string().min(1), end: z.string().min(1), limit: z.number().int().min(1).max(500).optional() }),
  outputSchema: z.unknown(),
  async run(input) { return createPlaidClient(plaidConfigFromEnv()).transactions(input); },
});

export const bankFeedTools = [accounts, transactions];
