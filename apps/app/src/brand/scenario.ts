import type { TaskStatus } from "./StatusPill";

export type BrandMovement = {
  label: string;
  current: number;
  prior: number;
};

export type BrandRunStep = {
  title: string;
  detail: string;
};

export type BrandRun = {
  period: string;
  entity: string;
  title: string;
  status: TaskStatus;
  steps: BrandRunStep[];
  actor: string;
  at: string;
  source: string;
  artefacts: number;
  exceptions: number;
};

export type BrandScenario = {
  eyebrow: string;
  title: string;
  tagline: string;
  date: string;
  theme: "light" | "dark";
  movements: BrandMovement[];
  run: BrandRun;
};

const DEFAULT_SCENARIO: BrandScenario = {
  eyebrow: "The finance team's agent workspace",
  title: "Every number has a receipt.",
  tagline:
    "Close, cash, AP/AR, FP&A, and audit in one chat-first workspace on top of the ERP you already use. The agent does the work; you approve; the rail proves it.",
  date: "30 Oct 2026",
  theme: "light",
  movements: [
    { label: "Cash at bank", current: 1240500, prior: 1102300 },
    { label: "Accounts receivable", current: 482300.5, prior: 511200 },
    { label: "Accrued liabilities", current: -184900, prior: -160000 },
    { label: "Foreign exchange", current: 0, prior: 0 },
  ],
  run: {
    period: "2026-09",
    entity: "Example Bank",
    title: "Bank reconciliation",
    status: "in_review",
    steps: [
      { title: "Read statement", detail: "statement-sep.csv · 1,204 rows" },
      { title: "Matched to ledger", detail: "1,136 matched · 68 exceptions" },
      { title: "Proposed journals", detail: "3 entries · 2 approved · 1 needs review" },
    ],
    actor: "J. Adeyemi",
    at: "14 Oct 26",
    source: "Xero TB v4",
    artefacts: 3,
    exceptions: 1,
  },
};

export type BrandScenarioOverrides = {
  eyebrow?: string;
  title?: string;
  tagline?: string;
  date?: string;
  theme?: "light" | "dark";
  movements?: BrandMovement[];
  run?: Partial<BrandRun>;
};

/** Deterministic fixture for the brand board; production code never uses it. */
export function createBrandScenario(overrides: BrandScenarioOverrides = {}): BrandScenario {
  const run = { ...DEFAULT_SCENARIO.run, ...overrides.run };
  return {
    ...DEFAULT_SCENARIO,
    ...overrides,
    movements: (overrides.movements ?? DEFAULT_SCENARIO.movements).map((row) => ({ ...row })),
    run: { ...run, steps: run.steps.map((step) => ({ ...step })) },
  };
}

/** Failure/drift case: blocked run, a returned step, and zero exceptions. */
export function createBrandFailureScenario(
  overrides: BrandScenarioOverrides = {},
): BrandScenario {
  return createBrandScenario({
    title: "A blocked close still shows its work.",
    tagline:
      "The statement changed shape. The run stopped, asked one question, and kept the evidence instead of guessing.",
    ...overrides,
    run: {
      status: "blocked",
      steps: [
        { title: "Read statement", detail: "statement-oct.csv · header changed" },
        { title: "Mapping needed", detail: "1 column renamed · user confirmation required" },
        { title: "No posting", detail: "0 journals proposed · 0 rows written" },
      ],
      exceptions: 0,
      ...overrides.run,
    },
  });
}
