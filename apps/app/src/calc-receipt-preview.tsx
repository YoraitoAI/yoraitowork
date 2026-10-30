/** @jsxImportSource react */
import * as React from "react";
import { createRoot } from "react-dom/client";

import { BrandMark, EvidenceChip, Money, ProvenanceLine, StatusPill } from "./brand";
import {
  CALC_ROWS,
  buildCalculationReceipt,
  createCalcScenario,
  verifyCalculationReceipt,
  type CalcScenarioKind,
  type CalculationEngine,
  type CalculationReceipt,
  type CalculationStatus,
} from "./finance/calc";

const ENGINE_LABEL: Record<CalculationEngine, string> = {
  builtin: "Built-in workbook",
  libreoffice: "LibreOffice headless",
  "local-office": "Local Microsoft Office",
  graph: "Microsoft Graph",
};

const STATUS: Record<CalculationStatus, { status: "completed" | "blocked" | "changes_requested"; label: string }> = {
  match: { status: "completed", label: "Matched" },
  mismatch: { status: "blocked", label: "Mismatch" },
  missing: { status: "changes_requested", label: "Missing cached value" },
};

function cellNumber(value: number | string | null | undefined): number {
  return typeof value === "number" ? value : 0;
}

export function CalcReceiptPreview() {
  const [kind, setKind] = React.useState<CalcScenarioKind>("match");
  const [engine, setEngine] = React.useState<CalculationEngine>("builtin");
  const [target, setTarget] = React.useState("D9");
  const [receipt, setReceipt] = React.useState<CalculationReceipt | null>(null);
  const [verified, setVerified] = React.useState<boolean | null>(null);
  const scenario = React.useMemo(() => createCalcScenario(kind, engine), [kind, engine]);
  const sheet = scenario.workbook.sheets[0]!;

  React.useEffect(() => {
    let cancelled = false;
    setReceipt(null);
    setVerified(null);
    buildCalculationReceipt(scenario.workbook, scenario.sheet, target, {
      engine,
      createdAt: scenario.createdAt,
    }).then((next) => {
      if (!cancelled) setReceipt(next);
    });
    return () => {
      cancelled = true;
    };
  }, [scenario, target, engine]);

  const verify = async () => {
    if (!receipt) return;
    const result = await verifyCalculationReceipt(receipt, scenario.workbook);
    setVerified(result.ok);
  };

  return (
    <main
      className="min-h-screen bg-[var(--dls-background)] px-8 py-8 text-[var(--dls-text-primary)]"
      data-testid="calc-preview"
    >
      <div className="mx-auto max-w-6xl">
        <header className="flex flex-wrap items-center justify-between gap-4">
          <BrandMark />
          <div className="flex flex-wrap items-center gap-2">
            {(["match", "stale", "missing"] as const).map((option) => (
              <button
                key={option}
                type="button"
                data-testid={`scenario-${option}`}
                onClick={() => setKind(option)}
                aria-pressed={kind === option}
                className={`rounded-md border px-3 py-1.5 text-[12px] ${
                  kind === option
                    ? "border-[var(--yoraito-gold)] bg-[var(--yoraito-cream)] text-[var(--yoraito-gold-ink)]"
                    : "border-[var(--dls-border)] bg-[var(--dls-surface)]"
                }`}
              >
                {option === "match" ? "Matched" : option === "stale" ? "Stale total" : "Missing total"}
              </button>
            ))}
          </div>
        </header>

        <div className="mt-10">
          <p className="font-mono text-[11px] uppercase tracking-[0.08em] text-[var(--yoraito-gold-ink)]">
            Calculation receipt · {scenario.sheet} · {scenario.workbook.name}
          </p>
          <h1 className="mt-3 text-[32px] leading-tight font-semibold tracking-[-0.02em]">
            Every total can show its cells.
          </h1>
          <p className="mt-3 max-w-2xl text-[14px] leading-6 text-[var(--dls-text-secondary)]">
            Click a total. The receipt names the formula, the source cells, the cached value, the
            recalculated value, and the engine that produced it.
          </p>
        </div>

        <div className="mt-8 grid gap-6 lg:grid-cols-[1.35fr_1fr]">
          <section className="overflow-hidden rounded-xl border border-[var(--dls-border)] bg-[var(--dls-surface)] shadow-[var(--dls-card-shadow)]">
            <div className="grid grid-cols-[72px_1fr_130px_130px] gap-3 border-b border-[var(--dls-border)] px-4 py-2.5 font-mono text-[11px] uppercase tracking-[0.04em] text-[var(--dls-text-secondary)]">
              <span>Code</span>
              <span>Account</span>
              <span className="text-right">Debit</span>
              <span className="text-right">Credit</span>
            </div>
            {CALC_ROWS.map((row) => (
              <div
                key={row.ref}
                className="grid grid-cols-[72px_1fr_130px_130px] items-baseline gap-3 border-b border-[var(--dls-border)] px-4 py-2.5 text-[13px]"
              >
                <span className="font-mono text-[12px] text-[var(--dls-text-secondary)]">{row.code}</span>
                <span>{row.name}</span>
                <Money value={cellNumber(sheet.cells[row.debitRef]?.value)} />
                <Money value={cellNumber(sheet.cells[row.creditRef]?.value)} />
              </div>
            ))}
            <div className="grid grid-cols-[72px_1fr_130px_130px] items-center gap-3 bg-[var(--yoraito-cream)] px-4 py-3 text-[13px] font-semibold">
              <span className="font-mono text-[11px] uppercase tracking-[0.04em] text-[var(--yoraito-gold-ink)]">
                Total
              </span>
              <span />
              <button
                type="button"
                data-testid="cell-D9"
                onClick={() => setTarget("D9")}
                className={`rounded-md px-2 py-1 text-right font-mono tabular-nums ${
                  target === "D9" ? "ring-2 ring-[var(--yoraito-gold)]" : ""
                }`}
              >
                <Money value={cellNumber(sheet.cells.D9?.value)} />
              </button>
              <button
                type="button"
                data-testid="cell-E9"
                onClick={() => setTarget("E9")}
                className={`rounded-md px-2 py-1 text-right font-mono tabular-nums ${
                  target === "E9" ? "ring-2 ring-[var(--yoraito-gold)]" : ""
                }`}
              >
                <Money value={cellNumber(sheet.cells.E9?.value)} />
              </button>
            </div>
          </section>

          <aside
            className="rounded-xl border border-[var(--dls-border)] bg-[var(--dls-surface)] p-5 shadow-[var(--dls-card-shadow)]"
            data-testid="receipt-panel"
          >
            {receipt ? (
              <>
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="font-mono text-[10px] uppercase tracking-[0.06em] text-[var(--dls-text-secondary)]">
                      Receipt {receipt.cell}
                    </p>
                    <h2 className="mt-1 text-[19px] font-semibold">Calculation receipt</h2>
                  </div>
                  <StatusPill
                    status={STATUS[receipt.status].status}
                    label={STATUS[receipt.status].label}
                  />
                </div>

                <dl className="mt-5 space-y-3 text-[13px]">
                  <div>
                    <dt className="font-mono text-[10px] uppercase tracking-[0.05em] text-[var(--dls-text-secondary)]">Formula</dt>
                    <dd className="mt-1 rounded-md bg-[var(--dls-surface-muted)] px-2 py-1.5 font-mono text-[12px]" data-testid="receipt-formula">
                      {receipt.formula}
                    </dd>
                  </div>
                  <div>
                    <dt className="font-mono text-[10px] uppercase tracking-[0.05em] text-[var(--dls-text-secondary)]">Source cells</dt>
                    <dd className="mt-1 font-mono text-[12px]" data-testid="receipt-sources">
                      {receipt.sourceCells.join(", ")}
                    </dd>
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <dt className="font-mono text-[10px] uppercase tracking-[0.05em] text-[var(--dls-text-secondary)]">Cached</dt>
                      <dd data-testid="receipt-cached"><Money value={receipt.cachedValue ?? 0} /></dd>
                    </div>
                    <div>
                      <dt className="font-mono text-[10px] uppercase tracking-[0.05em] text-[var(--dls-text-secondary)]">Recalculated</dt>
                      <dd data-testid="receipt-recalculated"><Money value={receipt.recalculatedValue} /></dd>
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <dt className="font-mono text-[10px] uppercase tracking-[0.05em] text-[var(--dls-text-secondary)]">Difference</dt>
                      <dd data-testid="receipt-difference"><Money value={receipt.difference ?? 0} /></dd>
                    </div>
                    <div>
                      <dt className="font-mono text-[10px] uppercase tracking-[0.05em] text-[var(--dls-text-secondary)]">Engine</dt>
                      <dd>
                        <select
                          data-testid="engine-select"
                          value={engine}
                          onChange={(event) => setEngine(event.target.value as CalculationEngine)}
                          className="mt-0.5 w-full rounded-md border border-[var(--dls-border)] bg-[var(--dls-surface)] px-2 py-1 text-[12px]"
                        >
                          {Object.entries(ENGINE_LABEL).map(([value, label]) => (
                            <option key={value} value={value}>{label}</option>
                          ))}
                        </select>
                      </dd>
                    </div>
                  </div>
                </dl>

                <div className="mt-5 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--dls-border)] pt-4">
                  <EvidenceChip artefacts={receipt.sourceCells.length} exceptions={receipt.status === "match" ? 0 : 1} />
                  <button
                    type="button"
                    onClick={verify}
                    className="rounded-md border border-[var(--dls-border)] px-3 py-1.5 text-[12px] font-medium"
                    data-testid="verify-receipt"
                  >
                    Verify
                  </button>
                </div>
                <div className="mt-3">
                  <ProvenanceLine actor="Yoraito" at="14 Oct 26" source={ENGINE_LABEL[receipt.engine]} />
                  <p className="mt-2 truncate font-mono text-[10px] text-[var(--dls-text-secondary)]" data-testid="receipt-hash">
                    {receipt.hash}
                  </p>
                  {verified !== null ? (
                    <p className={`mt-2 text-[12px] ${verified ? "text-[var(--yoraito-green)]" : "text-[var(--yoraito-rust)]"}`} data-testid="verify-result">
                      {verified ? "Receipt verified" : "Receipt changed"}
                    </p>
                  ) : null}
                </div>
              </>
            ) : (
              <p className="text-[13px] text-[var(--dls-text-secondary)]">Building receipt…</p>
            )}
          </aside>
        </div>
      </div>
    </main>
  );
}

if (typeof document !== "undefined") {
  const root = document.getElementById("calc-root");
  if (root) {
    const kind = new URLSearchParams(window.location.search).get("scenario");
    const valid = kind === "stale" || kind === "missing" ? kind : "match";
    createRoot(root).render(<CalcReceiptPreview key={valid} />);
  }
}
