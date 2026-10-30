/** @jsxImportSource react */
import * as React from "react";
import { createRoot } from "react-dom/client";

import { BrandMark, EvidenceChip, Money, ProvenanceLine, StatusPill } from "./brand";
import {
  createBankRecScenario,
  type BankRecRun,
  type BankRecScenarioKind,
  type BankRecSettings,
  type BankRecTxn,
  type ParsedStatement,
  type ParsedTable,
} from "./finance/bank-rec";
import { parseDelimited, parseXlsx } from "./finance/bank-rec/parse";
import { financeTools } from "./finance/tools";

const MLX_PRESET = {
  baseUrl: "http://127.0.0.1:11500",
  model: "mlx-community/Qwen3.5-4B-MLX-4bit",
};

const SCENARIOS: { kind: BankRecScenarioKind; label: string }[] = [
  { kind: "clean", label: "Clean" },
  { kind: "timing", label: "Timing" },
  { kind: "duplicate", label: "Duplicate" },
  { kind: "amount_mismatch", label: "Amount gap" },
  { kind: "ambiguous", label: "Ambiguous" },
  { kind: "dmy", label: "HDFC DMY" },
  { kind: "amount_column", label: "Signed amount" },
  { kind: "tsv", label: "TSV" },
];

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1] ?? "");
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

async function tableFromFile(file: File): Promise<ParsedTable> {
  if (file.name.toLowerCase().endsWith(".xlsx")) {
    return parseXlsx(new Uint8Array(await file.arrayBuffer()));
  }
  const text = await file.text();
  return parseDelimited(text, file.name.toLowerCase().endsWith(".tsv") ? "\t" : ",");
}

function exceptionStatus(kind: string): "completed" | "blocked" | "changes_requested" | "in_review" {
  if (kind === "unmatched_ledger" || kind === "unmatched_bank") return "blocked";
  if (kind === "ambiguous" || kind === "duplicate_bank") return "changes_requested";
  return "in_review";
}

export function BankRecPreview() {
  const initial = React.useMemo(() => createBankRecScenario("clean"), []);
  const [kind, setKind] = React.useState<BankRecScenarioKind>("clean");
  const [bankTable, setBankTable] = React.useState<ParsedTable>(initial.bank);
  const [ledgerTable, setLedgerTable] = React.useState<ParsedTable>(initial.ledger);
  const [settings, setSettings] = React.useState<BankRecSettings>(initial.settings);
  const [run, setRun] = React.useState<BankRecRun | null>(null);
  const [bank, setBank] = React.useState<ParsedStatement | null>(null);
  const [ledger, setLedger] = React.useState<ParsedStatement | null>(null);
  const [selectedMatchId, setSelectedMatchId] = React.useState<string | null>(null);
  const [selectedExceptionId, setSelectedExceptionId] = React.useState<string | null>(null);
  const [running, setRunning] = React.useState(false);
  const [error, setError] = React.useState("");

  const [modelBaseUrl, setModelBaseUrl] = React.useState(MLX_PRESET.baseUrl);
  const [modelName, setModelName] = React.useState(MLX_PRESET.model);
  const [modelStatus, setModelStatus] = React.useState<"idle" | "testing" | "ready" | "error">("idle");
  const [modelMessage, setModelMessage] = React.useState("");
  const [explanation, setExplanation] = React.useState("");
  const [explaining, setExplaining] = React.useState(false);

  const selectedMatch = run?.matches.find((match) => match.id === selectedMatchId) ?? null;
  const selectedException = run?.exceptions.find((exception) => exception.id === selectedExceptionId) ?? null;

  const loadScenario = (next: BankRecScenarioKind) => {
    const scenario = createBankRecScenario(next);
    setKind(next);
    setBankTable(scenario.bank);
    setLedgerTable(scenario.ledger);
    setSettings(scenario.settings);
    setRun(null);
    setBank(null);
    setLedger(null);
    setSelectedMatchId(null);
    setSelectedExceptionId(null);
    setExplanation("");
    setError("");
  };

  const runReconciliation = async () => {
    setRunning(true);
    setError("");
    try {
      const parsedBank = (await financeTools.call("finance.statement.parse", {
        kind: "bank",
        format: "table",
        headers: bankTable.headers,
        rows: bankTable.rows,
        settings,
      })) as ParsedStatement;
      const parsedLedger = (await financeTools.call("finance.statement.parse", {
        kind: "ledger",
        format: "table",
        headers: ledgerTable.headers,
        rows: ledgerTable.rows,
        settings,
      })) as ParsedStatement;
      const result = (await financeTools.call("finance.bank_rec.match", {
        bank: parsedBank.rows,
        ledger: parsedLedger.rows,
        settings,
        createdAt: "2026-10-30T00:00:00.000Z",
      })) as BankRecRun;
      setBank(parsedBank);
      setLedger(parsedLedger);
      setRun(result);
      setSelectedMatchId(result.matches[0]?.id ?? null);
      setSelectedExceptionId(result.exceptions[0]?.id ?? null);
      setExplanation("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Reconciliation failed.");
    } finally {
      setRunning(false);
    }
  };

  const testLocalModel = async () => {
    setModelStatus("testing");
    setModelMessage("");
    const probe = (await financeTools.call("finance.local_model.probe", {
      config: { baseUrl: modelBaseUrl, model: modelName, timeoutMs: 10_000 },
    })) as { ok: boolean; model?: string; message?: string };
    if (probe.ok) {
      setModelStatus("ready");
      setModelMessage(`Connected · ${probe.model}`);
    } else {
      setModelStatus("error");
      setModelMessage(probe.message ?? "Local model is not available.");
    }
  };

  const explainSelection = async () => {
    if (modelStatus !== "ready" || (!selectedMatch && !selectedException)) return;
    setExplaining(true);
    setExplanation("");
    const detail = selectedMatch
      ? `Match: bank ${selectedMatch.bank.date} ${selectedMatch.bank.description} ${selectedMatch.bank.amount}; ledger ${selectedMatch.ledger.date} ${selectedMatch.ledger.description} ${selectedMatch.ledger.amount}; rule ${selectedMatch.rule}; score ${selectedMatch.score.toFixed(2)}.`
      : `Exception ${selectedException?.kind}: ${selectedException?.message} Bank ${selectedException?.bank?.description ?? "none"} ${selectedException?.bank?.amount ?? ""}; ledger ${selectedException?.ledger?.description ?? "none"} ${selectedException?.ledger?.amount ?? ""}.`;
    try {
      const reply = (await financeTools.call("finance.local_model.chat", {
        config: { baseUrl: modelBaseUrl, model: modelName, timeoutMs: 60_000 },
        messages: [
          {
            role: "system",
            content:
              "You are a finance reconciliation assistant. Explain the match or exception in two short sentences. Do not invent numbers.",
          },
          { role: "user", content: `${detail} What should the reviewer check next?` },
        ],
      })) as { content: string };
      setExplanation(reply.content);
    } catch (cause) {
      setExplanation(cause instanceof Error ? cause.message : "Local model failed.");
    } finally {
      setExplaining(false);
    }
  };

  const upload = async (side: "bank" | "ledger", file: File | null) => {
    if (!file) return;
    setError("");
    try {
      const table = await tableFromFile(file);
      if (side === "bank") setBankTable(table);
      else setLedgerTable(table);
      setKind("clean");
      setRun(null);
      setSelectedMatchId(null);
      setSelectedExceptionId(null);
      setExplanation("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not read the file.");
    }
  };

  return (
    <main
      className="min-h-screen bg-[var(--dls-background)] px-8 py-8 text-[var(--dls-text-primary)]"
      data-testid="bank-rec-preview"
    >
      <div className="mx-auto max-w-7xl">
        <header className="flex flex-wrap items-center justify-between gap-4">
          <BrandMark />
          <p className="font-mono text-[11px] uppercase tracking-[0.08em] text-[var(--dls-text-secondary)]">
            Bank reconciliation · user-driven
          </p>
        </header>

        <div className="mt-10">
          <p className="font-mono text-[11px] uppercase tracking-[0.08em] text-[var(--yoraito-gold-ink)]">
            Reconciliation tool · no writes
          </p>
          <h1 className="mt-3 text-[32px] leading-tight font-semibold tracking-[-0.02em]">
            Drive the match. Inspect the exceptions.
          </h1>
          <p className="mt-3 max-w-3xl text-[14px] leading-6 text-[var(--dls-text-secondary)]">
            Load a scenario or upload a CSV, TSV, or XLSX. Choose the date and amount rules, run the
            matcher, then click any match or exception to see its evidence.
          </p>
        </div>

        <section className="mt-6 flex flex-wrap items-center gap-2">
          {SCENARIOS.map((scenario) => (
            <button
              key={scenario.kind}
              type="button"
              data-testid={`scenario-${scenario.kind}`}
              onClick={() => loadScenario(scenario.kind)}
              aria-pressed={kind === scenario.kind}
              className={`rounded-md border px-3 py-1.5 text-[12px] ${
                kind === scenario.kind
                  ? "border-[var(--yoraito-gold)] bg-[var(--yoraito-cream)] text-[var(--yoraito-gold-ink)]"
                  : "border-[var(--dls-border)] bg-[var(--dls-surface)]"
              }`}
            >
              {scenario.label}
            </button>
          ))}
        </section>

        <section className="mt-5 grid gap-4 rounded-xl border border-[var(--dls-border)] bg-[var(--dls-surface)] p-4 lg:grid-cols-[1fr_1fr_auto]">
          <label className="text-[12px]">
            <span className="mb-1 block text-[var(--dls-text-secondary)]">Bank file</span>
            <input
              type="file"
              accept=".csv,.tsv,.xlsx"
              data-testid="bank-file"
              onChange={(event) => upload("bank", event.target.files?.[0] ?? null)}
              className="w-full rounded-md border border-[var(--dls-border)] bg-[var(--dls-surface)] px-2 py-1.5 text-[12px]"
            />
            <span className="mt-1 block font-mono text-[10px] text-[var(--dls-text-secondary)]">
              {bankTable.rows.length} rows · {bankTable.headers.slice(0, 4).join(" / ")}
            </span>
          </label>
          <label className="text-[12px]">
            <span className="mb-1 block text-[var(--dls-text-secondary)]">Ledger file</span>
            <input
              type="file"
              accept=".csv,.tsv,.xlsx"
              data-testid="ledger-file"
              onChange={(event) => upload("ledger", event.target.files?.[0] ?? null)}
              className="w-full rounded-md border border-[var(--dls-border)] bg-[var(--dls-surface)] px-2 py-1.5 text-[12px]"
            />
            <span className="mt-1 block font-mono text-[10px] text-[var(--dls-text-secondary)]">
              {ledgerTable.rows.length} rows · {ledgerTable.headers.slice(0, 4).join(" / ")}
            </span>
          </label>
          <div className="flex flex-wrap items-end gap-2">
            <label className="text-[12px]">
              <span className="mb-1 block text-[var(--dls-text-secondary)]">Dates</span>
              <select
                data-testid="date-format"
                value={settings.dateFormat}
                onChange={(event) =>
                  setSettings({ ...settings, dateFormat: event.target.value as BankRecSettings["dateFormat"] })
                }
                className="rounded-md border border-[var(--dls-border)] bg-[var(--dls-surface)] px-2 py-1.5 text-[12px]"
              >
                <option value="auto">Auto</option>
                <option value="DMY">DMY</option>
                <option value="MDY">MDY</option>
              </select>
            </label>
            <label className="text-[12px]">
              <span className="mb-1 block text-[var(--dls-text-secondary)]">Date window</span>
              <input
                type="number"
                min={0}
                max={31}
                value={settings.dateWindowDays}
                onChange={(event) => setSettings({ ...settings, dateWindowDays: Number(event.target.value) })}
                className="w-16 rounded-md border border-[var(--dls-border)] bg-[var(--dls-surface)] px-2 py-1.5 text-[12px]"
              />
            </label>
            <button
              type="button"
              data-testid="run-bank-rec"
              onClick={runReconciliation}
              disabled={running}
              className="rounded-md bg-[var(--dls-accent)] px-4 py-2 text-[12px] font-semibold text-[var(--dls-accent-fg)] disabled:opacity-50"
            >
              {running ? "Matching…" : "Run reconciliation"}
            </button>
          </div>
        </section>

        {error ? <p className="mt-3 text-[12px] text-[var(--yoraito-rust)]" data-testid="bank-rec-error">{error}</p> : null}

        {run ? (
          <>
            <section className="mt-6 grid grid-cols-2 gap-3 md:grid-cols-5">
              {[
                ["Bank lines", String(run.stats.bankCount)],
                ["Ledger lines", String(run.stats.ledgerCount)],
                ["Matched", String(run.stats.matched)],
                ["Auto-match", `${Math.round(run.stats.autoMatchRate * 100)}%`],
                ["Exceptions", String(run.stats.exceptionCount)],
              ].map(([label, value]) => (
                <div key={label} className="rounded-lg border border-[var(--dls-border)] bg-[var(--dls-surface)] p-3">
                  <p className="font-mono text-[10px] uppercase tracking-[0.05em] text-[var(--dls-text-secondary)]">{label}</p>
                  <p className="mt-1 text-[22px] font-semibold" data-testid={`stat-${label.toLowerCase().replace(/\s+/g, "-")}`}>{value}</p>
                </div>
              ))}
            </section>

            <div className="mt-6 grid gap-6 xl:grid-cols-[1.4fr_1fr]">
              <section className="space-y-4">
                <div className="rounded-xl border border-[var(--dls-border)] bg-[var(--dls-surface)]">
                  <div className="flex items-center justify-between border-b border-[var(--dls-border)] px-4 py-2.5">
                    <h2 className="text-[15px] font-semibold">Matches</h2>
                    <EvidenceChip artefacts={run.matches.length} exceptions={run.exceptions.length} />
                  </div>
                  <div className="max-h-[360px] overflow-auto">
                    {run.matches.map((match) => (
                      <button
                        key={match.id}
                        type="button"
                        data-testid="match-row"
                        onClick={() => {
                          setSelectedMatchId(match.id);
                          setSelectedExceptionId(null);
                          setExplanation("");
                        }}
                        className={`grid w-full grid-cols-[90px_1fr_110px_90px] items-center gap-2 border-b border-[var(--dls-border)] px-4 py-2.5 text-left text-[12px] hover:bg-[var(--dls-hover)] ${
                          selectedMatchId === match.id ? "bg-[var(--yoraito-cream)]" : ""
                        }`}
                      >
                        <span className="font-mono text-[11px] text-[var(--dls-text-secondary)]">{match.bank.date}</span>
                        <span className="truncate">{match.bank.description}</span>
                        <Money value={match.bank.amount} />
                        <span className="text-right font-mono text-[10px] text-[var(--dls-text-secondary)]">
                          {Math.round(match.score * 100)}%
                        </span>
                      </button>
                    ))}
                  </div>
                </div>

                <div className="rounded-xl border border-[var(--dls-border)] bg-[var(--dls-surface)]">
                  <div className="border-b border-[var(--dls-border)] px-4 py-2.5">
                    <h2 className="text-[15px] font-semibold">Exceptions</h2>
                  </div>
                  <div className="max-h-[300px] overflow-auto">
                    {run.exceptions.length === 0 ? (
                      <p className="px-4 py-4 text-[12px] text-[var(--dls-text-secondary)]">No exceptions.</p>
                    ) : (
                      run.exceptions.map((exception) => (
                        <button
                          key={exception.id}
                          type="button"
                          data-testid="exception-row"
                          onClick={() => {
                            setSelectedExceptionId(exception.id);
                            setSelectedMatchId(null);
                            setExplanation("");
                          }}
                          className={`flex w-full items-start justify-between gap-3 border-b border-[var(--dls-border)] px-4 py-3 text-left hover:bg-[var(--dls-hover)] ${
                            selectedExceptionId === exception.id ? "bg-[var(--yoraito-cream)]" : ""
                          }`}
                        >
                          <div className="min-w-0">
                            <p className="text-[12px] font-medium">{exception.kind.replace(/_/g, " ")}</p>
                            <p className="truncate text-[11px] text-[var(--dls-text-secondary)]">{exception.message}</p>
                          </div>
                          <StatusPill
                            status={exceptionStatus(exception.kind)}
                            label={exception.kind.replace(/_/g, " ")}
                          />
                        </button>
                      ))
                    )}
                  </div>
                </div>
              </section>

              <aside className="rounded-xl border border-[var(--dls-border)] bg-[var(--dls-surface)] p-5 shadow-[var(--dls-card-shadow)]" data-testid="evidence-panel">
                {selectedMatch ? (
                  <>
                    <div className="flex items-start justify-between gap-3">
                      <h2 className="text-[19px] font-semibold">Match evidence</h2>
                      <StatusPill status="completed" label="Matched" />
                    </div>
                    <dl className="mt-4 space-y-3 text-[12px]">
                      <div>
                        <dt className="font-mono text-[10px] uppercase tracking-[0.05em] text-[var(--dls-text-secondary)]">Bank</dt>
                        <dd>{selectedMatch.bank.date} · {selectedMatch.bank.description} · <Money value={selectedMatch.bank.amount} /></dd>
                      </div>
                      <div>
                        <dt className="font-mono text-[10px] uppercase tracking-[0.05em] text-[var(--dls-text-secondary)]">Ledger</dt>
                        <dd>{selectedMatch.ledger.date} · {selectedMatch.ledger.description} · <Money value={selectedMatch.ledger.amount} /></dd>
                      </div>
                      <div className="grid grid-cols-2 gap-3">
                        <div><dt className="text-[var(--dls-text-secondary)]">Rule</dt><dd>{selectedMatch.rule}</dd></div>
                        <div><dt className="text-[var(--dls-text-secondary)]">Score</dt><dd>{Math.round(selectedMatch.score * 100)}%</dd></div>
                        <div><dt className="text-[var(--dls-text-secondary)]">Amount gap</dt><dd><Money value={selectedMatch.amountDelta} /></dd></div>
                        <div><dt className="text-[var(--dls-text-secondary)]">Date gap</dt><dd>{selectedMatch.dateDelta} d</dd></div>
                      </div>
                    </dl>
                    <ProvenanceLine actor="Yoraito matcher" at="30 Oct 26" source="bank + ledger receipts" />
                    <p className="mt-2 truncate font-mono text-[10px] text-[var(--dls-text-secondary)]">{selectedMatch.hash}</p>
                  </>
                ) : selectedException ? (
                  <>
                    <div className="flex items-start justify-between gap-3">
                      <h2 className="text-[19px] font-semibold">Exception evidence</h2>
                      <StatusPill status={exceptionStatus(selectedException.kind)} label={selectedException.kind.replace(/_/g, " ")} />
                    </div>
                    <p className="mt-3 text-[13px]">{selectedException.message}</p>
                    <dl className="mt-4 space-y-2 text-[12px]">
                      {selectedException.bank ? (
                        <div><dt className="text-[var(--dls-text-secondary)]">Bank</dt><dd>{selectedException.bank.date} · {selectedException.bank.description} · <Money value={selectedException.bank.amount} /></dd></div>
                      ) : null}
                      {selectedException.ledger ? (
                        <div><dt className="text-[var(--dls-text-secondary)]">Ledger</dt><dd>{selectedException.ledger.date} · {selectedException.ledger.description} · <Money value={selectedException.ledger.amount} /></dd></div>
                      ) : null}
                      {selectedException.candidates.length > 0 ? (
                        <div><dt className="text-[var(--dls-text-secondary)]">Candidates</dt><dd>{selectedException.candidates.map((candidate) => `${candidate.ledgerId} (${Math.round(candidate.score * 100)}%)`).join(", ")}</dd></div>
                      ) : null}
                    </dl>
                  </>
                ) : (
                  <p className="text-[13px] text-[var(--dls-text-secondary)]">Select a match or exception.</p>
                )}

                <div className="mt-5 border-t border-[var(--dls-border)] pt-4">
                  <div className="mb-2 grid grid-cols-2 gap-2">
                    <label className="text-[10px] text-[var(--dls-text-secondary)]">
                      Endpoint
                      <input
                        data-testid="local-model-base"
                        value={modelBaseUrl}
                        onChange={(event) => setModelBaseUrl(event.target.value)}
                        className="mt-0.5 w-full rounded-md border border-[var(--dls-border)] px-2 py-1 font-mono text-[11px]"
                      />
                    </label>
                    <label className="text-[10px] text-[var(--dls-text-secondary)]">
                      Model
                      <input
                        data-testid="local-model-name"
                        value={modelName}
                        onChange={(event) => setModelName(event.target.value)}
                        className="mt-0.5 w-full rounded-md border border-[var(--dls-border)] px-2 py-1 font-mono text-[11px]"
                      />
                    </label>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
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
                      className="rounded-md border border-[var(--dls-border)] px-2 py-1 text-[11px]"
                    >
                      MLX preset
                    </button>
                    <button
                      type="button"
                      data-testid="test-local-model"
                      onClick={testLocalModel}
                      className="rounded-md border border-[var(--dls-border)] px-2 py-1 text-[11px]"
                    >
                      {modelStatus === "testing" ? "Testing…" : "Test local model"}
                    </button>
                    <button
                      type="button"
                      data-testid="explain-selection"
                      onClick={explainSelection}
                      disabled={modelStatus !== "ready" || explaining || (!selectedMatch && !selectedException)}
                      className="rounded-md bg-[var(--dls-accent)] px-2 py-1 text-[11px] font-semibold text-[var(--dls-accent-fg)] disabled:opacity-50"
                    >
                      {explaining ? "Asking…" : "Explain selection"}
                    </button>
                  </div>
                  <p className="mt-2 text-[11px] text-[var(--dls-text-secondary)]" data-testid="local-model-status">
                    {modelStatus === "idle" ? "Local model not tested." : modelStatus === "testing" ? "Testing…" : modelMessage}
                  </p>
                  {explanation ? (
                    <p className="mt-2 rounded-md bg-[var(--yoraito-cream)] p-2 text-[12px] leading-5" data-testid="local-model-answer">
                      {explanation}
                    </p>
                  ) : null}
                </div>
              </aside>
            </div>
          </>
        ) : null}

        {bank?.warnings.length || ledger?.warnings.length ? (
          <p className="mt-4 text-[11px] text-[var(--dls-text-secondary)]">
            {[...(bank?.warnings ?? []), ...(ledger?.warnings ?? [])].join(" ")}
          </p>
        ) : null}
      </div>
    </main>
  );
}

if (typeof document !== "undefined") {
  const root = document.getElementById("bank-rec-root");
  if (root) createRoot(root).render(<BankRecPreview />);
}
