import { z } from "zod";
import { avalaraConfigFromEnv, createAvalaraClient } from "../connectors/avalara/client";
import { defineFinanceTool } from "./registry";

const calculateTax = defineFinanceTool({
  name: "finance.avalara.calculate_tax",
  title: "Calculate sales tax",
  description: "Calculate sales tax for a proposed invoice with Avalara AvaTax. Does not commit the transaction.",
  category: "statements",
  sideEffect: "network",
  inputSchema: z.object({
    date: z.string().min(1),
    customerCode: z.string().min(1),
    address: z.object({ line1: z.string().optional(), city: z.string().optional(), region: z.string().optional(), postalCode: z.string().optional(), country: z.string().optional() }),
    lines: z.array(z.object({ number: z.string().optional(), amount: z.number(), quantity: z.number().optional(), description: z.string().optional(), taxCode: z.string().optional() })).min(1),
    description: z.string().optional(),
  }),
  outputSchema: z.unknown(),
  async run(input) { return createAvalaraClient(avalaraConfigFromEnv()).calculateTax(input); },
});

export const taxTools = [calculateTax];
