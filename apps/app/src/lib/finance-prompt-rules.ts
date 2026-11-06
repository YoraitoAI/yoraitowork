/**
 * Appended to the finance quick-start prompts. In testing with a capable model, "calculate working capital" got the
 * numbers worked out by hand in the reply (49.8 days) instead of the finance tool's result (50), and a journal request
 * was sent to the wrong tool. Calculations must come from the tools so every figure has an evidence trail.
 */
export const FINANCE_TOOL_RULE = "Use the finance_* tools for every number and for proposing journals; never calculate by hand."

export function withFinanceToolRule(prompt: string): string {
  return `${prompt} ${FINANCE_TOOL_RULE}`
}
