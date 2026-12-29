/** @jsxImportSource react */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Check, Plus, Trash2 } from "lucide-react";

import { Button } from "@/components/ui/button";
import { desktopBridge } from "@/app/lib/desktop";
import { RecategorizationDetail } from "./recategorization-detail";
import { addLine, checkJournalForm, plainErrorMessage, emptyJournalForm, journalTotals, removeLine, setDate, setLine, type JournalFormState } from "@/finance/journal/form-model";

type Proposal = {
  id: string;
  summary: string;
  status: "pending" | "approved" | "rejected" | "committed";
  proposedBy: string;
  approvedBy?: string;
  payloadHash: string;
  payload?: { journal?: unknown; plan?: unknown };
};

const inputClass = "h-8 w-full min-w-0 rounded border border-border bg-background px-2 text-sm";
const money = (value: number) => value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });


/**
 * Prepare a journal entry with a form instead of a chat. Every field is checked with the finance server's own rules,
 * the entry is proposed under the signed-in user's name, you approve it, and only then can it be committed.
 * Nothing here involves a model, so it works the same with any model or none.
 */
export function JournalSection({ roles: givenRoles, currency }: { roles?: string[]; /** The client's own currency; undefined while it is loading. */ currency?: string }) {
  // undefined while the Flows page is still loading the local user: say nothing about roles until they are known,
  // or a first visit briefly tells the only user of the app that they cannot prepare entries.
  const rolesKnown = givenRoles !== undefined;
  const roles = givenRoles ?? [];
  const [form, setForm] = useState<JournalFormState>(() => emptyJournalForm());
  const [touched, setTouched] = useState(false);
  const [proposals, setProposals] = useState<Proposal[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ kind: "ok" | "error"; text: string } | null>(null);

  const check = useMemo(() => checkJournalForm(form), [form]);
  const totals = useMemo(() => journalTotals(form), [form]);
  const canPrepare = roles.includes("preparer") || roles.includes("admin");
  const canReview = roles.includes("reviewer") || roles.includes("admin");

  const refresh = useCallback(async () => {
    try {
      const list = await desktopBridge.financeJournalList();
      setProposals(Array.isArray(list) ? list as Proposal[] : []);
    } catch (error) {
      setNotice({ kind: "error", text: `Could not load journal entries: ${plainErrorMessage(error)}` });
    }
  }, []);
  useEffect(() => { void refresh(); }, [refresh]);
  // A new entry starts in the client's currency, also after switching client. One the person typed is kept.
  const suggested = useRef(form.currency);
  useEffect(() => {
    if (!currency) return;
    setForm((current) => (current.currency === suggested.current ? { ...current, currency } : current));
    suggested.current = currency;
  }, [currency]);

  const run = async (id: string, work: () => Promise<string>) => {
    setBusy(id); setNotice(null);
    try { setNotice({ kind: "ok", text: await work() }); await refresh(); }
    catch (error) { setNotice({ kind: "error", text: plainErrorMessage(error) }); }
    finally { setBusy(null); }
  };

  const propose = () => {
    setTouched(true);
    if (!check.ok || !check.journal) return;
    const journal = check.journal;
    void run("propose", async () => {
      const result = await desktopBridge.financeJournalPropose(journal) as { ok?: boolean; errors?: string[] };
      if (result?.ok === false) throw new Error((result.errors ?? ["The journal was refused."]).join(" "));
      setForm(emptyJournalForm(new Date(), currency ?? journal.currency));
      setTouched(false);
      return "Saved for review. Approve it below when you are ready.";
    });
  };

  const problem = (field: string) => touched ? check.problems.find((entry) => entry.field === field)?.message : undefined;
  const text = (field: string, label: string, value: string, onChange: (next: string) => void, extra: { type?: string; placeholder?: string } = {}) => (
    <label className="flex min-w-0 flex-col gap-1 text-xs text-muted-foreground">
      {label}
      <input className={inputClass} type={extra.type ?? "text"} value={value} placeholder={extra.placeholder} aria-invalid={Boolean(problem(field))} data-field={field} onChange={(event) => onChange(event.target.value)} />
      {problem(field) ? <span className="text-destructive" role="alert">{problem(field)}</span> : null}
    </label>
  );

  return (
    <section className="space-y-4 border-y border-border py-4" data-journal-section>
      <div>
        <h2 className="text-sm font-medium">Journal entry</h2>
        <p className="text-xs text-muted-foreground">Fill in the entry, save it for review, then approve it before it is committed.</p>
      </div>

      <div className="grid gap-3 sm:grid-cols-4">
        {text("entity", "Entity", form.entity, (entity) => setForm({ ...form, entity }), { placeholder: "Which company is this for?" })}
        {text("date", "Date", form.date, (date) => setForm(setDate(form, date)), { type: "date" })}
        {text("period", "Period (YYYY-MM)", form.period, (period) => setForm({ ...form, period }))}
        {text("currency", "Currency", form.currency, (currency) => setForm({ ...form, currency }))}
      </div>
      {text("memo", "Memo", form.memo, (memo) => setForm({ ...form, memo }), { placeholder: "Why is this entry being made?" })}

      <div className="space-y-2" data-journal-lines>
        <div className="hidden grid-cols-[1.4fr_1fr_8rem_8rem_2rem] gap-2 text-[11px] text-muted-foreground sm:grid"><span>Account</span><span>Description</span><span>Debit</span><span>Credit</span><span /></div>
        {form.lines.map((line, index) => {
          const n = index + 1;
          return (
            <div key={index} className="grid gap-2 sm:grid-cols-[1.4fr_1fr_8rem_8rem_2rem]" data-journal-line={n}>
              <input className={inputClass} aria-label={`Line ${n} account`} placeholder="Account" value={line.account} aria-invalid={Boolean(problem(`line-${n}-account`))} onChange={(event) => setForm(setLine(form, index, { account: event.target.value }))} />
              <input className={inputClass} aria-label={`Line ${n} description`} placeholder="Description (optional)" value={line.description} onChange={(event) => setForm(setLine(form, index, { description: event.target.value }))} />
              <input className={`${inputClass} text-right tabular-nums`} aria-label={`Line ${n} debit`} inputMode="decimal" placeholder="0.00" value={line.debit} aria-invalid={Boolean(problem(`line-${n}-debit`))} onChange={(event) => setForm(setLine(form, index, { debit: event.target.value }))} />
              <input className={`${inputClass} text-right tabular-nums`} aria-label={`Line ${n} credit`} inputMode="decimal" placeholder="0.00" value={line.credit} aria-invalid={Boolean(problem(`line-${n}-credit`))} onChange={(event) => setForm(setLine(form, index, { credit: event.target.value }))} />
              <Button type="button" variant="ghost" size="sm" aria-label={`Remove line ${n}`} disabled={form.lines.length <= 2} onClick={() => setForm(removeLine(form, index))}><Trash2 className="size-3.5" /></Button>
            </div>
          );
        })}
        <Button type="button" variant="outline" size="sm" onClick={() => setForm(addLine(form))}><Plus className="size-3.5" /> Add line</Button>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-3 text-sm" data-journal-totals>
        <div className="tabular-nums">
          Debits {money(totals.debit)} · Credits {money(totals.credit)} ·{" "}
          <span className={totals.balanced ? "text-emerald-600" : "text-destructive"}>{totals.balanced ? "Balanced" : `Out by ${money(Math.abs(totals.difference))}`}</span>
        </div>
        <Button type="button" disabled={busy === "propose" || !canPrepare} onClick={propose}>Send for review</Button>
      </div>
      {rolesKnown && !canPrepare ? <p className="text-xs text-muted-foreground">This account does not have the preparer role, so it cannot send entries for review.</p> : null}
      {touched && check.problems.length > 0 ? (
        <ul className="list-disc space-y-0.5 pl-5 text-xs text-destructive" data-journal-problems>{check.problems.map((entry, index) => <li key={index}>{entry.message}</li>)}</ul>
      ) : null}
      {notice ? <p className={notice.kind === "ok" ? "text-sm text-emerald-600" : "text-sm text-destructive"} role={notice.kind === "ok" ? "status" : "alert"}>{notice.text}</p> : null}

      <div className="space-y-2" data-journal-proposals>
        <h3 className="text-xs font-medium text-muted-foreground">Entries</h3>
        {proposals.length === 0 ? <p className="text-sm text-muted-foreground">No journal entries yet.</p> : proposals.map((proposal) => (
          <div key={proposal.id} className="flex flex-wrap items-center justify-between gap-3 border-b border-border py-3" data-journal-proposal={proposal.id} data-status={proposal.status}>
            <div className="min-w-0">
              <div className="truncate text-sm font-medium" title={proposal.summary}>{proposal.summary}</div>
              <div className="font-mono text-[11px] text-muted-foreground">{proposal.status} · proposed by {proposal.proposedBy}{proposal.approvedBy ? ` · approved by ${proposal.approvedBy}` : ""} · {proposal.payloadHash.slice(0, 12)}…</div>
            </div>
            {proposal.status === "pending" ? (
              <Button size="sm" disabled={!canReview || busy === proposal.id} title={canReview ? undefined : "Needs the reviewer role"} onClick={() => void run(proposal.id, async () => { await desktopBridge.financeJournalApprove(proposal.id); return "Approved."; })}><Check className="size-3.5" /> Approve</Button>
            ) : proposal.status === "approved" && proposal.payload?.journal ? (
              <Button size="sm" disabled={!canPrepare || busy === proposal.id} onClick={() => void run(proposal.id, async () => { await desktopBridge.financeJournalCommit(proposal.id, proposal.payload!.journal); return "Committed locally. Nothing was posted to an accounting system."; })}>Commit</Button>
            ) : null}
            <RecategorizationDetail payload={proposal.payload} status={proposal.status} />
          </div>
        ))}
      </div>
    </section>
  );
}
