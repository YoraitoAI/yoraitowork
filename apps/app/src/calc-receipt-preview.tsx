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
import {
  LocalModelError,
  chatLocalModel,
  probeLocalModel,
} from "./finance/local-model";

const ENGINE_LABEL: Record<CalculationEngine, string> = {
  builtin: "Built-in workbook",
  libreoffice: "LibreOffice headless",
  "local-office": "Local Microsoft Office",
  graph: "Microsoft Graph",
};

const MLX_PRESET = {
  baseUrl: "http://127.0.0.1:11500",
  model: "mlx-community/Qwen3.5-4B-MLX-4bit",
};

const STATUS: Record<CalculationStatus, { status: "completed" | "blocked" | "changes_requested"; label: string }> = {
  match: { status: "completed", label: "Matched" },
  mismatch: { status: "blocked", label: "Mismatch" },
  missing: { status: "changes_requested", label: "Missing cached value" },
};

function cellNumber(value: number | string | null | undefined): number {
  return typeof value === "number" ? value : 0;
}

export function CalcReceiptPreview({ initialScenario = "match" }: { initialScenario?: CalcScenarioKind }) {
  const [kind, setKind] = React.useState<CalcScenarioKind>(initialScenario);
  const [engine, setEngine] = React.useState<CalculationEngine>("builtin");
  const [target, setTarget] = React.useState("D9");
  const [receipt, setReceipt] = React.useState<CalculationReceipt | null>(null);
  const [verified, setVerified] = React.useState<boolean | null>(null);
  const params = typeof window === "undefined" ? null : new URLSearchParams(window.location.search);
  const [modelBaseUrl, setModelBaseUrl] = React.useState(
    params?.get("modelBaseUrl") ?? MLX_PRESET.baseUrl,
  );
  const [modelName, setModelName] = React.useState(
    params?.get("model") ?? MLX_PRESET.model,
  );
  const [modelStatus, setModelStatus] = React.useState<"idle" | "testing" | "ready" | "error">("idle");
  const [modelMessage, setModelMessage] = React.useState("");
  const [explanation, setExplanation] = React.useState("");
  const [explaining, setExplaining] = React.useState(false);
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

  const testLocalModel = async () => {
    setModelStatus("testing");
    setModelMessage("");
    const probe = await probeLocalModel({ baseUrl: modelBaseUrl, model: modelName, timeoutMs: 10_000 });
    if (probe.ok) {
      setModelStatus("ready");
      setModelMessage(`Connected · ${probe.model}`);
    } else {
      setModelStatus("error");
      setModelMessage(probe.message);
    }
  };

  const explainWithLocalModel = async () => {
    if (!receipt || modelStatus !== "ready") return;
    setExplaining(true);
    setExplanation("");
    try {
      const reply = await chatLocalModel(
        { baseUrl: modelBaseUrl, model: modelName, timeoutMs: 60_000 },
        [
          {
            role: "system",
            content:
              "You are a finance audit assistant. Explain a calculation receipt in two short sentences. Do not invent numbers.",
          },
          {
            role: "user",
            content: `Receipt ${receipt.cell}: formula ${receipt.formula}; source cells ${receipt.sourceCells.join(", ")}; cached ${receipt.cachedValue}; recalculated ${receipt.recalculatedValue}; status ${receipt.status}. Explain what happened and what the reviewer should do.`,
          },
        ],
      );
      setExplanation(reply.content);
    } catch (error) {
      setExplanation(error instanceof LocalModelError ? error.message : "Local model failed.");
    } finally {
      setExplaining(false);
    }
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

        <section
          className="mt-6 rounded-xl border border-[var(--dls-border)] bg-[var(--dls-surface)] p-5 shadow-[var(--dls-card-shadow)]"
          data-testid="local-model-panel"
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <p className="font-mono text-[10px] uppercase tracking-[0.06em] text-[var(--yoraito-gold-ink)]">
                Local model · no cloud fallback
              </p>
              <h2 className="mt-1 text-[19px] font-semibold">Ask a local model to explain the receipt</h2>
              <p className="mt-1 text-[13px] text-[var(--dls-text-secondary)]">
                OpenAI-compatible: Ollama, MLX, vLLM, or LM Studio. The receipt is unchanged; the model only explains it.
              </p>
            </div>
            <span className="rounded-full border border-[var(--dls-border)] px-2.5 py-1 font-mono text-[10px] uppercase tracking-[0.05em] text-[var(--dls-text-secondary)]">
              Local only
            </span>
          </div>

          <div className="mt-4 flex flex-wrap items-center gap-2">
            <span className="font-mono text-[10px] uppercase tracking-[0.05em] text-[var(--dls-text-secondary)]">
              Preset
            </span>
            <button
              type="button"
              data-testid="preset-mlx"
              onClick={() => {
                setModelBaseUrl(MLX_PRESET.baseUrl);
                setModelName(MLX_PRESET.model);
                setModelStatus("idle");
                setModelMessage("");
                setExplanation("");
              }}
              className="rounded-md border border-[var(--dls-border)] bg-[var(--dls-surface)] px-2.5 py-1.5 text-[12px] font-medium"
            >
              MLX · Qwen3.5-4B
            </button>
            <span className="text-[11px] text-[var(--dls-text-secondary)]">
              Or enter any OpenAI-compatible endpoint. Ollama is optional, not required.
            </span>
          </div>

          <div className="mt-4 grid gap-3 lg:grid-cols-[1.2fr_1fr_auto_auto] lg:items-end">
            <label className="text-[12px]">
              <span className="mb-1 block text-[var(--dls-text-secondary)]">Endpoint</span>
              <input
                data-testid="local-model-base"
                value={modelBaseUrl}
                onChange={(event) => setModelBaseUrl(event.target.value)}
                className="w-full rounded-md border border-[var(--dls-border)] bg-[var(--dls-surface)] px-2.5 py-2 font-mono text-[12px]"
              />
            </label>
            <label className="text-[12px]">
              <span className="mb-1 block text-[var(--dls-text-secondary)]">Model</span>
              <input
                data-testid="local-model-name"
                value={modelName}
                onChange={(event) => setModelName(event.target.value)}
                className="w-full rounded-md border border-[var(--dls-border)] bg-[var(--dls-surface)] px-2.5 py-2 font-mono text-[12px]"
              />
            </label>
            <button
              type="button"
              data-testid="test-local-model"
              onClick={testLocalModel}
              className="rounded-md border border-[var(--dls-border)] bg-[var(--dls-surface)] px-3 py-2 text-[12px] font-medium"
            >
              {modelStatus === "testing" ? "Testing…" : "Test connection"}
            </button>
            <button
              type="button"
              data-testid="explain-local-model"
              onClick={explainWithLocalModel}
              disabled={modelStatus !== "ready" || explaining}
              className="rounded-md bg-[var(--dls-accent)] px-3 py-2 text-[12px] font-semibold text-[var(--dls-accent-fg)] disabled:opacity-50"
            >
              {explaining ? "Asking…" : "Explain receipt"}
            </button>
          </div>

          <p
            className={`mt-3 text-[12px] ${
              modelStatus === "error" ? "text-[var(--yoraito-rust)]" : "text-[var(--dls-text-secondary)]"
            }`}
            data-testid="local-model-status"
          >
            {modelStatus === "idle"
              ? "Not tested yet."
              : modelStatus === "testing"
                ? "Testing the local endpoint…"
                : modelMessage}
          </p>

          {explanation ? (
            <div className="mt-4 rounded-lg border border-[var(--dls-border)] bg-[var(--yoraito-cream)] p-3" data-testid="local-model-answer">
              <p className="font-mono text-[10px] uppercase tracking-[0.05em] text-[var(--yoraito-gold-ink)]">
                Local explanation
              </p>
              <p className="mt-1 text-[13px] leading-6">{explanation}</p>
            </div>
          ) : null}
        </section>
      </div>
    </main>
  );
}

if (typeof document !== "undefined") {
  const root = document.getElementById("calc-root");
  if (root) {
    const params = new URLSearchParams(window.location.search);
    const scenario = params.get("scenario");
    const initialScenario = scenario === "stale" || scenario === "missing" ? scenario : "match";
    createRoot(root).render(<CalcReceiptPreview key={initialScenario} initialScenario={initialScenario} />);
  }
}
