import { z } from "zod";
import { createGustoClient, gustoConfigFromEnv } from "../connectors/gusto/client";
import { defineFinanceTool } from "./registry";

const employees = defineFinanceTool({
  name: "finance.gusto.employees",
  title: "Gusto employees",
  description: "List employees for the connected Gusto company. Read-only; credentials stay in the desktop credential store.",
  category: "statements",
  sideEffect: "network",
  inputSchema: z.object({}),
  outputSchema: z.unknown(),
  async run() { return createGustoClient(gustoConfigFromEnv()).listEmployees(); },
});

const payrolls = defineFinanceTool({
  name: "finance.gusto.payrolls",
  title: "Gusto payrolls",
  description: "List Gusto payrolls, optionally for a date range. Read-only.",
  category: "statements",
  sideEffect: "network",
  inputSchema: z.object({ start: z.string().optional(), end: z.string().optional(), limit: z.number().int().min(1).max(100).optional() }),
  outputSchema: z.unknown(),
  async run(input) { return createGustoClient(gustoConfigFromEnv()).listPayrolls(input); },
});

const payroll = defineFinanceTool({
  name: "finance.gusto.payroll",
  title: "Gusto payroll detail",
  description: "Read one Gusto payroll by id. Read-only.",
  category: "statements",
  sideEffect: "network",
  inputSchema: z.object({ id: z.string().min(1) }),
  outputSchema: z.unknown(),
  async run(input) { return createGustoClient(gustoConfigFromEnv()).getPayroll(input.id); },
});

export const payrollTools = [employees, payrolls, payroll];
