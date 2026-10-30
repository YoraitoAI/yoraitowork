/** @jsxImportSource react */
import * as React from "react";
import { createRoot } from "react-dom/client";

import { BrandMark, EvidenceChip, Money, ProvenanceLine, StatusPill } from "./brand";
import { routeFinanceQuestion, type CopilotRoute } from "./finance/copilot";
import { financeTools } from "./finance/tools";

const MLX = {
  baseUrl: "http://127.0.0.1:11500",
  model: "mlx-community/Qwen3.5-4B-MLX-4bit",
};

const SUGGESTIONS = [
  ["What is our working capital and cash conversion cycle?", "working-capital"],
  ["Value the company at 8x EBITDA", "valuation"],
  ["How concentrated are our customers?", "concentration"],
  ["Is earnings quality high?", "qoe"],
  ["Show our margins and return on equity", "ratios"],
  ["What would a merger synergy be?", "synergy"],
] as const;

type Result = {
  route: CopilotRoute;
  data: Record<string, unknown>;
  hash: string;
};

async function resultHash(value: unknown): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(JSON.stringify(value)),
  );
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};
}

function numberValue(value: unknown): number {
  return typeof value === "number" ? value : 0;
}

function Summary({ result }: { result: Result }) {
  const data = result.data;
  if (result.route.intent === "working_capital") {
    return (
      <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
        {[
          ["DSO", numberValue(data.dso), "days"],
          ["DIO", numberValue(data.dio), "days"],
          ["DPO", numberValue(data.dpo), "days"],
          ["CCC", numberValue(data.cash_conversion_cycle), "days"],
          ["NWC", numberValue(data.net_working_capital), "currency"],
        ].map(([label, value, kind]) => (
          <div key={String(label)} className="rounded-lg border border-[var(--dls-border)] p-3">
            <p className="font-mono text-[10px] uppercase tracking-[0.05em] text-[var(--dls-text-secondary)]">{label}</p>
            {kind === "currency" ? <Money value={Number(value)} className="text-[20px]" /> : <p className="text-[20px] font-semibold">{Number(value)} <span className="text-[11px] font-normal">{kind}</span></p>}
          </div>
        ))}
      </div>
    );
  }
  if (result.route.intent === "valuation") {
    const summary = asRecord(data.summary);
    return (
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {[
          ["EV low", numberValue(summary.ev_low)],
          ["EV mid", numberValue(summary.ev_mid)],
          ["EV high", numberValue(summary.ev_high)],
          ["Equity mid", numberValue(summary.equity_mid)],
        ].map(([label, value]) => (
          <div key={String(label)} className="rounded-lg border border-[var(--dls-border)] p-3">
            <p className="font-mono text-[10px] uppercase tracking-[0.05em] text-[var(--dls-text-secondary)]">{label}</p>
            <Money value={Number(value)} className="text-[20px]" />
          </div>
        ))}
      </div>
    );
  }
  if (result.route.intent === "concentration") {
    return (
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {[
          ["HHI", numberValue(data.hhi)],
          ["Top 1 %", numberValue(data.top_1)],
          ["Top 3 %", numberValue(data.top_3)],
          ["Entities", numberValue(data.entity_count)],
        ].map(([label, value]) => (
          <div key={String(label)} className="rounded-lg border border-[var(--dls-border)] p-3">
            <p className="font-mono text-[10px] uppercase tracking-[0.05em] text-[var(--dls-text-secondary)]">{label}</p>
            <p className="text-[20px] font-semibold">{Number(value)}</p>
          </div>
        ))}
      </div>
    );
  }
  if (result.route.intent === "quality_of_earnings") {
    return (
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {[
          ["Quality score", numberValue(data.quality_score)],
          ["Cash conversion", numberValue(data.cash_conversion)],
          ["Accrual ratio", numberValue(data.accrual_ratio)],
        ].map(([label, value]) => (
          <div key={String(label)} className="rounded-lg border border-[var(--dls-border)] p-3">
            <p className="font-mono text-[10px] uppercase tracking-[0.05em] text-[var(--dls-text-secondary)]">{label}</p>
            <p className="text-[20px] font-semibold">{Number(value)}</p>
          </div>
        ))}
        <div className="rounded-lg border border-[var(--dls-border)] p-3">
          <p className="font-mono text-[10px] uppercase tracking-[0.05em] text-[var(--dls-text-secondary)]">Rating</p>
          <StatusPill status={String(data.quality_rating) === "high" ? "completed" : String(data.quality_rating) === "low" ? "blocked" : "in_review"} label={String(data.quality_rating)} />
        </div>
      </div>
    );
  }
  if (result.route.intent === "synergy") {
    return (
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {[
          ["Annual synergy", numberValue(data.total_annual_synergy)],
          ["NPV", numberValue(data.npv)],
          ["One-time", numberValue(data.one_time_costs)],
          ["Payback years", numberValue(data.payback_years)],
        ].map(([label, value]) => (
          <div key={String(label)} className="rounded-lg border border-[var(--dls-border)] p-3">
            <p className="font-mono text-[10px] uppercase tracking-[0.05em] text-[var(--dls-text-secondary)]">{label}</p>
            {label === "Payback years" ? <p className="text-[20px] font-semibold">{Number(value) || ">5"} yrs</p> : <Money value={Number(value)} className="text-[20px]" />}
          </div>
        ))}
      </div>
    );
  }
  if (result.route.intent === "ratios") {
    const periods = asRecord(data.periods);
    const fy = asRecord(periods.FY26);
    return (
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {[
          ["Gross margin", numberValue(fy.gross_margin), "%"],
          ["Net margin", numberValue(fy.net_margin), "%"],
          ["ROE", numberValue(fy.roe), "%"],
          ["Current ratio", numberValue(fy.current_ratio), "x"],
        ].map(([label, value, suffix]) => (
          <div key={String(label)} className="rounded-lg border border-[var(--dls-border)] p-3">
            <p className="font-mono text-[10px] uppercase tracking-[0.05em] text-[var(--dls-text-secondary)]">{label}</p>
            <p className="text-[20px] font-semibold">{Number(value)}<span className="text-[11px] font-normal">{suffix}</span></p>
          </div>
        ))}
      </div>
    );
  }
  const changes = Array.isArray(data.changes) ? data.changes : [];
  return (
    <div className="rounded-lg border border-[var(--dls-border)] p-3">
      <p className="font-mono text-[10px] uppercase tracking-[0.05em] text-[var(--dls-text-secondary)]">Total change</p>
      <p className="text-[20px] font-semibold">{numberValue(data.total_change_pct)}%</p>
      <p className="mt-1 text-[11px] text-[var(--dls-text-secondary)]">{changes.length} periods</p>
    </div>
  );
}

export function FinanceCopilotPreview() {
  const [question, setQuestion] = React.useState("");
  const [result, setResult] = React.useState<Result | null>(null);
  const [error, setError] = React.useState("");
  const [running, setRunning] = React.useState(false);
  const [modelStatus, setModelStatus] = React.useState<"idle" | "ready" | "error">("idle");
  const [answer, setAnswer] = React.useState("");
  const [explaining, setExplaining] = React.useState(false);

  const run = async (text: string) => {
    setQuestion(text);
    setError("");
    setAnswer("");
    setResult(null);
    const route = routeFinanceQuestion(text);
    if (!route) {
      setError("I can answer working capital, ratios, valuation, concentration, quality of earnings, synergy, and trend questions.");
      return;
    }
    setRunning(true);
    try {
      const data = asRecord(await financeTools.call(route.tool, route.args));
      setResult({ route, data, hash: await resultHash(data) });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Tool failed.");
    } finally {
      setRunning(false);
    }
  };

  const testModel = async () => {
    const probe = (await financeTools.call("finance.local_model.probe", {
      config: { baseUrl: MLX.baseUrl, model: MLX.model, timeoutMs: 10_000 },
    })) as { ok: boolean; message?: string };
    setModelStatus(probe.ok ? "ready" : "error");
    if (!probe.ok) setError(probe.message ?? "Local model unavailable.");
  };

  const explain = async () => {
    if (!result) return;
    setExplaining(true);
    try {
      const reply = (await financeTools.call("finance.local_model.chat", {
        config: { baseUrl: MLX.baseUrl, model: MLX.model, timeoutMs: 60_000 },
        messages: [
          { role: "system", content: "You are a finance analyst. Explain the tool result in two short sentences. Do not invent numbers." },
          { role: "user", content: `Question: ${question}\nTool: ${result.route.tool}\nResult: ${JSON.stringify(result.data)}` },
        ],
      })) as { content: string };
      setAnswer(reply.content);
    } catch (cause) {
      setAnswer(cause instanceof Error ? cause.message : "Local model failed.");
    } finally {
      setExplaining(false);
    }
  };

  return (
    <main className="min-h-screen bg-[var(--dls-background)] px-8 py-8 text-[var(--dls-text-primary)]" data-testid="copilot-preview">
      <div className="mx-auto max-w-5xl">
        <header className="flex flex-wrap items-center justify-between gap-4">
          <BrandMark />
          <span className="rounded-full border border-[var(--dls-border)] px-2.5 py-1 font-mono text-[10px] uppercase tracking-[0.05em] text-[var(--dls-text-secondary)]">
            Finance copilot · read-only
          </span>
        </header>

        <div className="mt-12 max-w-3xl">
          <p className="font-mono text-[11px] uppercase tracking-[0.08em] text-[var(--yoraito-gold-ink)]">
            Ask in plain English
          </p>
          <h1 className="mt-3 text-[36px] leading-tight font-semibold tracking-[-0.02em]">
            The answer comes with the tool.
          </h1>
          <p className="mt-3 text-[14px] leading-6 text-[var(--dls-text-secondary)]">
            No menus. Ask a finance question; the copilot routes it to a deterministic tool, shows the
            tool and the result, and can ask the local model to explain it.
          </p>
        </div>

        <form
          className="mt-8 flex flex-col gap-3 sm:flex-row"
          onSubmit={(event) => {
            event.preventDefault();
            void run(question);
          }}
        >
          <input
            data-testid="copilot-input"
            value={question}
            onChange={(event) => setQuestion(event.target.value)}
            placeholder="What is our working capital and cash conversion cycle?"
            className="min-w-0 flex-1 rounded-lg border border-[var(--dls-border)] bg-[var(--dls-surface)] px-3 py-2.5 text-[14px]"
          />
          <button
            type="submit"
            data-testid="copilot-submit"
            disabled={running}
            className="rounded-lg bg-[var(--dls-accent)] px-5 py-2.5 text-[13px] font-semibold text-[var(--dls-accent-fg)] disabled:opacity-50"
          >
            {running ? "Working…" : "Ask"}
          </button>
        </form>

        <div className="mt-3 flex flex-wrap gap-2">
          {SUGGESTIONS.map(([text, id]) => (
            <button
              key={id}
              type="button"
              data-testid={`suggest-${id}`}
              onClick={() => void run(text)}
              className="rounded-full border border-[var(--dls-border)] px-3 py-1.5 text-[11px] text-[var(--dls-text-secondary)] hover:bg-[var(--dls-hover)]"
            >
              {text}
            </button>
          ))}
        </div>

        {error ? <p className="mt-4 text-[12px] text-[var(--yoraito-rust)]" data-testid="copilot-error">{error}</p> : null}

        {result ? (
          <section className="mt-8 rounded-xl border border-[var(--dls-border)] bg-[var(--dls-surface)] p-5 shadow-[var(--dls-card-shadow)]" data-testid="copilot-result">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <p className="font-mono text-[10px] uppercase tracking-[0.05em] text-[var(--yoraito-gold-ink)]">
                  {result.route.label} · {result.route.tool}
                </p>
                <h2 className="mt-1 text-[20px] font-semibold">{question}</h2>
              </div>
              <StatusPill status="completed" label="Tool result" />
            </div>
            <div className="mt-5"><Summary result={result} /></div>
            <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--dls-border)] pt-3">
              <ProvenanceLine actor="Yoraito tool" at="30 Oct 26" source={result.route.tool} />
              <EvidenceChip artefacts={1} exceptions={0} />
            </div>
            <details className="mt-3">
              <summary className="cursor-pointer font-mono text-[10px] uppercase tracking-[0.05em] text-[var(--dls-text-secondary)]">Raw result</summary>
              <pre className="mt-2 max-h-64 overflow-auto rounded-md bg-[var(--dls-surface-muted)] p-3 font-mono text-[10px]" data-testid="copilot-raw">{JSON.stringify(result.data, null, 2)}</pre>
            </details>
            <p className="mt-2 truncate font-mono text-[10px] text-[var(--dls-text-secondary)]">{result.hash}</p>
            <div className="mt-4 flex flex-wrap items-center gap-2">
              <button type="button" data-testid="copilot-test-model" onClick={testModel} className="rounded-md border border-[var(--dls-border)] px-3 py-1.5 text-[12px]">
                Test MLX
              </button>
              <button type="button" data-testid="copilot-explain" onClick={explain} disabled={modelStatus !== "ready" || explaining} className="rounded-md bg-[var(--dls-accent)] px-3 py-1.5 text-[12px] font-semibold text-[var(--dls-accent-fg)] disabled:opacity-50">
                {explaining ? "Asking…" : "Explain with local model"}
              </button>
              <StatusPill status={modelStatus === "ready" ? "completed" : modelStatus === "error" ? "blocked" : "not_started"} label={modelStatus === "ready" ? "MLX ready" : modelStatus === "error" ? "MLX unavailable" : "MLX not tested"} />
            </div>
            {answer ? <p className="mt-3 rounded-md bg-[var(--yoraito-cream)] p-3 text-[13px] leading-6" data-testid="copilot-answer">{answer}</p> : null}
          </section>
        ) : null}
      </div>
    </main>
  );
}

if (typeof document !== "undefined") {
  const root = document.getElementById("copilot-root");
  if (root) createRoot(root).render(<FinanceCopilotPreview />);
}
