import { afterEach, describe, expect, test } from "bun:test";

import { FINANCE_QUICK_START } from "../src/components/chat/finance-quick-start";
import { FINANCE_TOOL_RULE, withFinanceToolRule } from "../src/lib/finance-prompt-rules";
import { heroSuggestions } from "../src/react-app/domains/session/chat/session-empty-hero";

describe("finance quick-start prompts", () => {
  test("every quick-start tells the model to use the finance tools", () => {
    for (const item of FINANCE_QUICK_START) expect(item.prompt.endsWith(FINANCE_TOOL_RULE)).toBe(true);
  });

  test("the rule is appended once, after the original text", () => {
    expect(withFinanceToolRule("Do X.")).toBe(`Do X. ${FINANCE_TOOL_RULE}`);
  });

  test("the rule forbids hand calculation and names the finance tools", () => {
    expect(FINANCE_TOOL_RULE).toContain("finance_*");
    expect(FINANCE_TOOL_RULE.toLowerCase()).toContain("never calculate by hand");
  });
});

describe("home screen suggestions", () => {
  const original = (globalThis as { window?: unknown }).window;
  afterEach(() => { if (original === undefined) delete (globalThis as { window?: unknown }).window; else (globalThis as { window?: unknown }).window = original; });

  test("finance suggestions carry the rule, the mailbox one does not need it", () => {
    const all = heroSuggestions(false);
    for (const title of ["Build a close flow", "Working capital", "Prepare a journal"]) expect(all.find((s) => s.title === title)?.prompt.endsWith(FINANCE_TOOL_RULE)).toBe(true);
    expect(all.find((s) => s.title === "Chase a payment")?.prompt.includes(FINANCE_TOOL_RULE)).toBe(false);
  });

  test("the Yoraito build drops the mailbox suggestion, other builds keep it", () => {
    expect(heroSuggestions(false).map((s) => s.title)).toContain("Chase a payment");
    expect(heroSuggestions(true).map((s) => s.title)).toEqual(["Build a close flow", "Working capital", "Prepare a journal"]);
  });

  test("it reads the distribution from the window when not told", () => {
    (globalThis as { window?: unknown }).window = { __OPENWORK_ELECTRON__: { meta: { distribution: { flavor: "yoraito" } } } };
    expect(heroSuggestions().map((s) => s.title)).not.toContain("Chase a payment");
  });
});
