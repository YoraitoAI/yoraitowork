/** @jsxImportSource react */
import * as React from "react";
import { createRoot } from "react-dom/client";

import { useEffect, useState } from "react";

import {
  BrandMark,
  EvidenceChip,
  Money,
  ProvenanceLine,
  StatusPill,
  type TaskStatus,
} from "./brand";

const SWATCHES = [
  ["Ink", "#0b1e3d", "var(--yoraito-ink)"],
  ["Structure", "#1c2b4a", "var(--yoraito-structure)"],
  ["Gold", "#c9a24b", "var(--yoraito-gold)"],
  ["Gold ink", "#92701f", "var(--yoraito-gold-ink)"],
  ["Paper", "#f7f8fa", "var(--yoraito-paper)"],
  ["Cream", "#f7f3ea", "var(--yoraito-cream)"],
  ["Green", "#2f6b4f", "var(--yoraito-green)"],
  ["Rust", "#b24a38", "var(--yoraito-rust)"],
] as const;

const STATUSES: TaskStatus[] = [
  "not_started",
  "in_progress",
  "blocked",
  "submitted",
  "in_review",
  "changes_requested",
  "completed",
  "waived",
];

const MOVEMENTS = [
  { label: "Cash at bank", current: 1240500, prior: 1102300 },
  { label: "Accounts receivable", current: 482300.5, prior: 511200 },
  { label: "Accrued liabilities", current: -184900, prior: -160000 },
  { label: "Foreign exchange", current: 0, prior: 0 },
];

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="border-t border-[var(--dls-border)] py-8">
      <h2 className="mb-5 text-[19px] font-semibold tracking-[-0.01em]">{title}</h2>
      {children}
    </section>
  );
}

export function BrandPreview() {
  const [theme, setTheme] = useState<"light" | "dark">("light");

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  return (
    <main
      className="min-h-screen bg-[var(--dls-background)] px-8 py-10 text-[var(--dls-text-primary)]"
      data-testid="brand-preview"
    >
      <div className="mx-auto max-w-5xl">
        <header className="flex flex-wrap items-center justify-between gap-4">
          <BrandMark />
          <div className="flex items-center gap-2">
            <p className="mr-2 font-mono text-[11px] uppercase tracking-[0.08em] text-[var(--dls-text-secondary)]">
              Brand system · v1 · 30 Oct 2026
            </p>
            <button
              type="button"
              data-testid="theme-light"
              onClick={() => setTheme("light")}
              className="rounded-md border border-[var(--dls-border)] px-2 py-1 text-[12px]"
              aria-pressed={theme === "light"}
            >
              Light
            </button>
            <button
              type="button"
              data-testid="theme-dark"
              onClick={() => setTheme("dark")}
              className="rounded-md border border-[var(--dls-border)] px-2 py-1 text-[12px]"
              aria-pressed={theme === "dark"}
            >
              Dark
            </button>
          </div>
        </header>

        <div className="mt-14 max-w-3xl" data-testid="brand-hero">
          <p className="font-mono text-[11px] uppercase tracking-[0.08em] text-[var(--yoraito-gold-ink)]">
            The finance team's agent workspace
          </p>
          <h1 className="mt-4 text-[42px] leading-[1.08] font-semibold tracking-[-0.03em]">
            Every number has a receipt.
          </h1>
          <p className="mt-5 max-w-2xl text-[16px] leading-7 text-[var(--dls-text-secondary)]">
            Close, cash, AP/AR, FP&A, and audit in one chat-first workspace on top of the ERP you
            already use. The agent does the work; you approve; the rail proves it.
          </p>
          <div className="mt-7 flex flex-wrap items-center gap-3">
            <button className="rounded-lg bg-[var(--dls-accent)] px-4 py-2 text-[13px] font-semibold text-[var(--dls-accent-fg)]">
              Run a close
            </button>
            <button className="rounded-lg border border-[var(--dls-border)] bg-[var(--dls-surface)] px-4 py-2 text-[13px] font-semibold">
              Show your work
            </button>
            <EvidenceChip artefacts={3} exceptions={1} />
          </div>
        </div>

        <Section title="Palette">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {SWATCHES.map(([name, hex, css]) => (
              <div key={name} className="rounded-lg border border-[var(--dls-border)] p-3">
                <div className="h-14 rounded-md" style={{ background: css }} />
                <p className="mt-3 text-[13px] font-medium">{name}</p>
                <p className="font-mono text-[11px] text-[var(--dls-text-secondary)]">{hex}</p>
              </div>
            ))}
          </div>
        </Section>

        <Section title="Type and amounts">
          <div className="grid gap-8 lg:grid-cols-[1.1fr_1fr]">
            <div className="space-y-4">
              <p className="text-[28px] leading-9 font-semibold tracking-[-0.02em]">Page title</p>
              <p className="text-[19px] leading-7 font-semibold">Section title</p>
              <p className="text-[14px] leading-6">
                Body copy. Inter for every interface surface, at a tight tracking that holds up over
                a long close.
              </p>
              <p className="font-mono text-[11px] uppercase tracking-[0.04em] text-[var(--dls-text-secondary)]">
                Column header · period 2026-09 · entity IN-01
              </p>
            </div>
            <div className="rounded-lg border border-[var(--dls-border)] bg-[var(--dls-surface)]">
              <div className="grid grid-cols-[1fr_auto_auto] gap-4 border-b border-[var(--dls-border)] px-4 py-2.5 font-mono text-[11px] uppercase tracking-[0.04em] text-[var(--dls-text-secondary)]">
                <span>Account</span>
                <span className="text-right">Current</span>
                <span className="text-right">Prior</span>
              </div>
              {MOVEMENTS.map((row) => (
                <div
                  key={row.label}
                  className="grid grid-cols-[1fr_auto_auto] items-baseline gap-4 border-b border-[var(--dls-border)] px-4 py-2.5 text-[13px] last:border-b-0"
                >
                  <span>{row.label}</span>
                  <Money value={row.current} data-testid="money-current" />
                  <Money value={row.prior} className="text-[var(--dls-text-secondary)]" />
                </div>
              ))}
            </div>
          </div>
        </Section>

        <Section title="Status">
          <div className="flex flex-wrap gap-2">
            {STATUSES.map((status) => (
              <StatusPill key={status} status={status} />
            ))}
          </div>
          <p className="mt-4 text-[12px] text-[var(--dls-text-secondary)]">
            Icon + text + colour, never colour alone. Changes requested is sand, not rust: a return,
            not a failure.
          </p>
        </Section>

        <Section title="Run card">
          <div className="rounded-xl border border-[var(--dls-border)] bg-[var(--dls-surface)] p-5 shadow-[var(--dls-card-shadow)]">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="font-mono text-[11px] uppercase tracking-[0.05em] text-[var(--yoraito-gold-ink)]">
                  Run · 2026-09 · HDFC
                </p>
                <h3 className="mt-1 text-[19px] font-semibold">Bank reconciliation</h3>
              </div>
              <StatusPill status="in_review" />
            </div>
            <ol className="mt-5 space-y-3">
              {[
                ["Read statement", "HDFC-Sep.csv · 1,204 rows"],
                ["Matched to ledger", "1,136 matched · 68 exceptions"],
                ["Proposed journals", "3 entries · 2 approved · 1 needs review"],
              ].map(([title, detail], index) => (
                <li key={title} className="flex items-start gap-3">
                  <span className="mt-0.5 grid size-6 place-items-center rounded-full bg-[var(--yoraito-cream)] font-mono text-[11px] text-[var(--yoraito-gold-ink)]">
                    {index + 1}
                  </span>
                  <div>
                    <p className="text-[13px] font-medium">{title}</p>
                    <p className="font-mono text-[11px] text-[var(--dls-text-secondary)]">{detail}</p>
                  </div>
                </li>
              ))}
            </ol>
            <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-[var(--dls-border)] pt-4">
              <ProvenanceLine actor="J. Adeyemi" at="14 Oct 26" source="Xero TB v4" />
              <div className="flex items-center gap-2">
                <EvidenceChip artefacts={3} exceptions={1} />
                <button className="rounded-lg bg-[var(--dls-accent)] px-3 py-1.5 text-[12px] font-semibold text-[var(--dls-accent-fg)]">
                  Approve
                </button>
              </div>
            </div>
          </div>
        </Section>
      </div>
    </main>
  );
}

if (typeof document !== "undefined") {
  const root = document.getElementById("brand-root");
  if (root) {
    createRoot(root).render(<BrandPreview />);
  }
}
