"use client"

import { useEffect, useMemo, useState, type ReactElement } from "react"
import type { DynamicToolUIPart } from "ai"
import { Calculator, CheckCircle2, ChevronRight, FileText, ShieldCheck } from "lucide-react"

import { EvidenceChip, Money, ProvenanceLine, StatementTable, StatusPill } from "@/brand"
import { isQuickBooksReport, quickBooksReportToStatement, recordsToStatement, statementDataFrom, type StatementData } from "@/finance/statement-shape"
import { cn } from "@/lib/utils"

const FINANCE_PREFIX = /^yoraito[-_]finance_/

const LABELS: Record<string, string> = {
  "finance.analysis.ratios": "Ratio analysis",
  "finance.analysis.working_capital": "Working capital",
  "finance.analysis.quality_of_earnings": "Quality of earnings",
  "finance.analysis.valuation": "Valuation",
  "finance.analysis.concentration": "Concentration",
  "finance.analysis.synergy": "Synergy model",
  "finance.analysis.trend": "Trend analysis",
  "finance.quickbooks.company": "QuickBooks company",
  "finance.quickbooks.invoices": "QuickBooks invoices",
  "finance.quickbooks.expenses": "QuickBooks expenses",
  "finance.quickbooks.balance_sheet": "QuickBooks balance sheet",
  "finance.quickbooks.profit_loss": "QuickBooks P&L",
  "finance.quickbooks.trial_balance": "QuickBooks trial balance",
  "finance.quickbooks.cash_flow": "QuickBooks cash flow",
  "finance.quickbooks.accounts": "QuickBooks chart of accounts",
  "finance.quickbooks.recategorize_propose": "Recategorisation proposed",
  "finance.quickbooks.recategorize_apply": "Recategorisation applied",
  "finance.email.search": "Email search",
  "finance.email.read": "Email read",
  "finance.email.attachment": "Email attachment",
  "finance.drive.search": "Drive search",
  "finance.drive.read": "Drive read",
  "finance.drive.upload": "OneDrive archive",
  "finance.flow.run": "Flow run",
  "finance.flow.run_stored": "Saved flow run",
  "finance.flow.resume": "Flow resumed",
  "finance.flow.approve": "Flow approval",
  "finance.flow.list": "Flow library",
  "finance.flow.get": "Flow",
  "finance.flow.freeze": "Flow frozen",
  "finance.flow.runs": "Flow runs",
  "finance.flow.run_get": "Flow run",
  "finance.flow.run_state": "Paused flow",
  "finance.flow.approvals": "Flow approvals",
  "check.trial_balance": "Trial balance check",
  "report.statements": "Statement pack",
}

const MONEY_KEYS = /(value|amount|revenue|income|cash|assets|liabilities|equity|debt|cost|npv|ebitda|price|balance|capital)/i

export function isYoraitoFinanceTool(part: Pick<DynamicToolUIPart, "toolName">): boolean {
  return FINANCE_PREFIX.test(part.toolName)
}

const BY_PROJECTED = Object.fromEntries(
  Object.keys(LABELS).map((name) => [name.replace(/[^a-zA-Z0-9_-]/g, "_"), name]),
)

export function financeToolName(projected: string): string {
  const withoutServer = projected.replace(FINANCE_PREFIX, "")
  return BY_PROJECTED[withoutServer] ?? withoutServer.replaceAll("_", ".")
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null
}

export function financeToolOutput(part: DynamicToolUIPart): unknown {
  if (part.state !== "output-available") return null
  const output = (part as { output?: unknown }).output
  if (typeof output === "string") {
    try {
      return JSON.parse(output)
    } catch {
      return output
    }
  }
  const record = asRecord(output)
  const content = record?.content
  if (Array.isArray(content)) {
    const text = content.find((entry) => asRecord(entry)?.type === "text")
    const value = asRecord(text)?.text
    if (typeof value === "string") {
      try {
        return JSON.parse(value)
      } catch {
        return value
      }
    }
  }
  return output
}


/**
 * The table behind a result, read by its shape and never by the tool's name: a QuickBooks report, a result that already
 * is a statement (columns and labelled rows), or any list of records (a query, a table, a grouping). Bare or under
 * `data`. Null when the result is none of these.
 */
function statementFrom(value: unknown): StatementData | null {
  const record = asRecord(value)
  const inner = record && "data" in record ? record.data : value
  if (isQuickBooksReport(inner)) {
    try {
      return quickBooksReportToStatement(inner)
    } catch {
      return null
    }
  }
  return statementDataFrom(inner) ?? recordsToStatement(inner)
}

type BalanceCheck = { debit: number; credit: number; difference: number }

/** The result of check.trial_balance: totals that agree. Null for any other output. */
function balanceCheckFrom(value: unknown): BalanceCheck | null {
  const record = asRecord(value)
  if (!record) return null
  const { totalDebit, totalCredit, difference } = record
  return typeof totalDebit === "number" && typeof totalCredit === "number" && typeof difference === "number"
    ? { debit: totalDebit, credit: totalCredit, difference }
    : null
}

type PackFile = { path: string; format: string; detail: string }

/** The file report.statements wrote. Null for any other output. */
function packFileFrom(value: unknown): PackFile | null {
  const record = asRecord(value)
  if (!record || typeof record.path !== "string" || typeof record.format !== "string") return null
  const sheets = Array.isArray(record.sheets) ? record.sheets.length : null
  const pages = typeof record.pages === "number" ? record.pages : null
  const detail = sheets !== null ? `${sheets} ${sheets === 1 ? "sheet" : "sheets"}` : pages !== null ? `${pages} ${pages === 1 ? "page" : "pages"}` : ""
  return { path: record.path, format: record.format, detail }
}

type Metric = { label: string; value: number; money: boolean }

function metricsFrom(value: unknown): Metric[] {
  const record = asRecord(value)
  if (!record) return []
  const source = { ...record, ...(asRecord(record.summary) ?? {}) }
  return Object.entries(source)
    .filter(([, entry]) => typeof entry === "number" && Number.isFinite(entry))
    .slice(0, 6)
    .map(([key, entry]) => ({
      label: key.replaceAll("_", " ").replace(/\b\w/g, (letter) => letter.toUpperCase()),
      value: entry as number,
      money: MONEY_KEYS.test(key) && Math.abs(entry as number) >= 1000,
    }))
}

async function fingerprint(value: unknown): Promise<string> {
  try {
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(value)))
    return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("")
  } catch {
    return ""
  }
}

export function financeToolCard(part: DynamicToolUIPart): ReactElement | null {
  return part.type === "dynamic-tool" && isYoraitoFinanceTool(part)
    ? <FinanceEvidenceCard part={part} />
    : null
}

export type FinanceEvidenceCardProps = {
  part: DynamicToolUIPart
  className?: string
  /**
   * Offer to open a file the tool wrote beside the chat. Returns the action for a path it can open, or null when it
   * cannot (a relative path with no workspace root). The card never opens anything by itself.
   */
  resolveOpen?: (path: string) => (() => void) | null
}

export function FinanceEvidenceCard({ part, className, resolveOpen }: FinanceEvidenceCardProps) {
  const [hash, setHash] = useState("")
  const [open, setOpen] = useState(false)
  const output = useMemo(() => financeToolOutput(part), [part])
  const metrics = useMemo(() => metricsFrom(output), [output])
  const statement = useMemo(() => statementFrom(output), [output])
  const balance = useMemo(() => balanceCheckFrom(output), [output])
  const packFile = useMemo(() => packFileFrom(output), [output])
  const openPack = packFile && resolveOpen ? resolveOpen(packFile.path) : null
  const tool = financeToolName(part.toolName)
  const label = LABELS[tool] ?? tool.replaceAll(".", " ").replaceAll("_", " ")
  const failed = part.state === "output-error"
  const running = part.state === "input-streaming" || part.state === "input-available"

  useEffect(() => {
    if (output === null) return
    let current = true
    void fingerprint(output).then((value) => {
      if (current) setHash(value)
    })
    return () => {
      current = false
    }
  }, [output])

  return (
    <div
      className={cn("my-2 rounded-lg border border-[var(--dls-border)] bg-[var(--dls-surface)] p-3.5", className)}
      data-testid="finance-evidence-card"
      data-finance-tool={tool}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex items-start gap-2.5">
          <span className="mt-0.5 rounded-md bg-[var(--yoraito-cream)] p-1.5 text-[var(--yoraito-gold-ink)]">
            <Calculator aria-hidden="true" size={15} strokeWidth={1.75} />
          </span>
          <div>
            <p className="text-[13px] font-semibold">{label}</p>
          </div>
        </div>
        <StatusPill
          status={failed ? "blocked" : running ? "in_progress" : "completed"}
          label={failed ? "Failed" : running ? "Running" : "Verified tool result"}
        />
      </div>

      {failed ? (
        <p className="mt-3 text-[12px] text-[var(--yoraito-rust)]" data-testid="finance-evidence-error">
          {part.state === "output-error" ? part.errorText : "The tool failed."}
        </p>
      ) : statement ? (
        <div className="mt-3 border-t border-[var(--dls-border)]" data-testid="finance-evidence-statement">
          <StatementTable statement={statement} maxRows={14} />
        </div>
      ) : balance || packFile ? (
        <div className="mt-3 flex flex-col gap-2" data-testid="finance-evidence-summary">
          {balance ? (
            <p className="flex items-center gap-2 text-[13px]" data-testid="finance-evidence-balance">
              <CheckCircle2 aria-hidden="true" size={16} strokeWidth={1.5} className="text-[var(--yoraito-green-ink)]" />
              <span>
                Debits equal credits at <Money value={balance.debit} />
                {balance.difference !== 0 ? <span className="text-[var(--dls-text-secondary)]"> (difference <Money value={balance.difference} />)</span> : null}
              </span>
            </p>
          ) : null}
          {packFile ? (
            <p className="flex items-center gap-2 text-[13px]" data-testid="finance-evidence-file">
              <FileText aria-hidden="true" size={16} strokeWidth={1.5} className="text-[var(--dls-text-secondary)]" />
              <span className="font-mono text-[12px]">{packFile.path.split(/[\\/]/).pop()}</span>
              <span className="text-[var(--dls-text-secondary)]">{[packFile.format.toUpperCase(), packFile.detail].filter(Boolean).join(", ")}</span>
              {openPack ? (
                <button
                  type="button"
                  className="ml-auto inline-flex h-7 items-center rounded-md px-2 text-[12px] font-medium text-[var(--dls-text-primary)] hover:bg-[var(--dls-surface-muted)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2"
                  onClick={openPack}
                  data-testid="finance-evidence-open"
                >
                  Open beside chat
                </button>
              ) : null}
            </p>
          ) : null}
        </div>
      ) : metrics.length > 0 ? (
        <dl className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3">
          {metrics.map((metric) => (
            <div key={metric.label} className="border-t border-[var(--dls-border)] py-2">
              <dt className="text-xs text-[var(--dls-text-secondary)]">{metric.label}</dt>
              <dd className="mt-0.5 text-[15px] font-semibold">
                {metric.money ? <Money value={metric.value} /> : metric.value.toLocaleString(undefined, { maximumFractionDigits: 2 })}
              </dd>
            </div>
          ))}
        </dl>
      ) : null}

      {!failed && output !== null ? (
        <div className="mt-3">
          <button
            type="button"
            className="inline-flex items-center gap-1 text-xs text-[var(--dls-text-secondary)]"
            onClick={() => setOpen((value) => !value)}
            data-testid="finance-evidence-toggle"
          >
            <ChevronRight aria-hidden="true" size={12} className={cn("transition-transform", open && "rotate-90")} />
            Technical details
          </button>
          {open ? (
            <pre className="mt-2 max-h-56 overflow-auto rounded-md bg-[var(--dls-surface-muted)] p-2.5 font-mono text-xs" data-testid="finance-evidence-raw">
              {JSON.stringify(output, null, 2)}
            </pre>
          ) : null}
        </div>
      ) : null}

      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--dls-border)] pt-2.5">
        <ProvenanceLine actor="Yoraito tool" at="now" source={tool} verb="produced by" />
        <span className="inline-flex items-center gap-2">
          {hash ? <span className="font-mono text-xs text-[var(--dls-text-secondary)]" data-testid="finance-evidence-hash">{hash.slice(0, 16)}</span> : null}
          <ShieldCheck aria-hidden="true" size={12} className="text-[var(--yoraito-green-ink)]" />
          <EvidenceChip artefacts={1} exceptions={failed ? 1 : 0} />
        </span>
      </div>
    </div>
  )
}
