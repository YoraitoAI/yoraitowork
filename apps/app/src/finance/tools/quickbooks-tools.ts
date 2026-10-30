import { z } from "zod";

import { createQuickBooksClient, quickBooksConfigFromEnv } from "../connectors/quickbooks";
import { quickBooksConnectionSchema, quickBooksResultSchema } from "./schemas";
import { defineFinanceTool } from "./registry";

const companyTool = defineFinanceTool({
  name: "finance.quickbooks.company",
  title: "QuickBooks company info",
  description: "Read the QuickBooks company profile for a connected realm. Read-only.",
  category: "statements",
  sideEffect: "network",
  inputSchema: z.object({ config: quickBooksConnectionSchema }),
  outputSchema: quickBooksResultSchema,
  async run(input) {
    return { data: await createQuickBooksClient(quickBooksConfigFromEnv(input.config)).getCompany() };
  },
});

const invoicesTool = defineFinanceTool({
  name: "finance.quickbooks.invoices",
  title: "QuickBooks invoices",
  description: "List invoices from QuickBooks, optionally since a date. Read-only.",
  category: "statements",
  sideEffect: "network",
  inputSchema: z.object({
    config: quickBooksConnectionSchema,
    since: z.string().optional(),
    limit: z.number().int().min(1).max(1000).optional(),
  }),
  outputSchema: quickBooksResultSchema,
  async run(input) {
    return {
      data: await createQuickBooksClient(quickBooksConfigFromEnv(input.config)).listInvoices({
        since: input.since,
        limit: input.limit,
      }),
    };
  },
});

const expensesTool = defineFinanceTool({
  name: "finance.quickbooks.expenses",
  title: "QuickBooks expenses",
  description: "List purchases/expenses from QuickBooks, optionally since a date. Read-only.",
  category: "statements",
  sideEffect: "network",
  inputSchema: z.object({
    config: quickBooksConnectionSchema,
    since: z.string().optional(),
    limit: z.number().int().min(1).max(1000).optional(),
  }),
  outputSchema: quickBooksResultSchema,
  async run(input) {
    return {
      data: await createQuickBooksClient(quickBooksConfigFromEnv(input.config)).listExpenses({
        since: input.since,
        limit: input.limit,
      }),
    };
  },
});

const balanceSheetTool = defineFinanceTool({
  name: "finance.quickbooks.balance_sheet",
  title: "QuickBooks balance sheet",
  description: "Read the QuickBooks balance sheet report, optionally as of a date. Read-only.",
  category: "statements",
  sideEffect: "network",
  inputSchema: z.object({
    config: quickBooksConnectionSchema,
    asOf: z.string().optional(),
  }),
  outputSchema: quickBooksResultSchema,
  async run(input) {
    return { data: await createQuickBooksClient(quickBooksConfigFromEnv(input.config)).getBalanceSheet({ asOf: input.asOf }) };
  },
});

const profitLossTool = defineFinanceTool({
  name: "finance.quickbooks.profit_loss",
  title: "QuickBooks profit & loss",
  description: "Read the QuickBooks profit and loss report for a date range. Read-only.",
  category: "statements",
  sideEffect: "network",
  inputSchema: z.object({
    config: quickBooksConnectionSchema,
    start: z.string(),
    end: z.string(),
  }),
  outputSchema: quickBooksResultSchema,
  async run(input) {
    return { data: await createQuickBooksClient(quickBooksConfigFromEnv(input.config)).getProfitLoss({ start: input.start, end: input.end }) };
  },
});

export const quickBooksTools = [
  companyTool,
  invoicesTool,
  expensesTool,
  balanceSheetTool,
  profitLossTool,
];
