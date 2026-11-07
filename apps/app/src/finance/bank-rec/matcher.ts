import {
  DEFAULT_BANK_REC_SETTINGS,
  type BankRecException,
  type BankRecExceptionKind,
  type BankRecMatch,
  type BankRecRun,
  type BankRecSettings,
  type BankRecTxn,
  type MatchCandidate,
} from "./types";

const STOPWORDS = new Set([
  "UPI", "NEFT", "IMPS", "RTGS", "ACH", "REF", "REFERENCE", "TXN", "TRANSACTION",
  "PAYMENT", "PAY", "TRANSFER", "TO", "FROM", "BY", "VIA", "CHQ", "CHEQUE",
  "INV", "INVOICE", "NO", "AND", "THE", "OF",
]);

export function normalizeDescription(value: string): string {
  return value
    .toUpperCase()
    .replace(/[^A-Z0-9 ]+/g, " ")
    .split(/\s+/)
    .filter((word) => word.length > 1 && !STOPWORDS.has(word))
    .join(" ")
    .trim();
}

function tokens(value: string): Set<string> {
  return new Set(normalizeDescription(value).split(" ").filter(Boolean));
}

export function descriptionSimilarity(left: string, right: string): number {
  const a = normalizeDescription(left);
  const b = normalizeDescription(right);
  if (!a || !b) return 0;
  if (a === b) return 1;
  if (a.includes(b) || b.includes(a)) return 0.85;
  const leftTokens = tokens(left);
  const rightTokens = tokens(right);
  let shared = 0;
  for (const token of leftTokens) if (rightTokens.has(token)) shared += 1;
  const union = leftTokens.size + rightTokens.size - shared;
  return union === 0 ? 0 : shared / union;
}

export function daysBetween(left: string, right: string): number {
  const a = Date.parse(`${left}T00:00:00Z`);
  const b = Date.parse(`${right}T00:00:00Z`);
  return Math.abs(Math.round((a - b) / 86_400_000));
}

async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function stable(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`;
  const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b));
  return `{${entries.map(([key, entry]) => `${JSON.stringify(key)}:${stable(entry)}`).join(",")}}`;
}

type Scored = MatchCandidate & { bank: BankRecTxn; ledger: BankRecTxn };

function scorePair(bank: BankRecTxn, ledger: BankRecTxn, settings: BankRecSettings): Scored | null {
  const amountDelta = Math.abs(bank.amount - ledger.amount);
  // Auto-match only within the exact tolerance. Percent-sized differences are
  // exceptions, not silent matches: a reconciliation must not absorb a 500 gap.
  if (amountDelta > settings.amountTolerance) return null;

  const dateDelta = daysBetween(bank.date, ledger.date);
  if (dateDelta > settings.dateWindowDays) return null;

  const descriptionScore = descriptionSimilarity(bank.description, ledger.description);
  const amountScore = 1;
  const dateScore = 1 - dateDelta / (settings.dateWindowDays + 1);
  const referenceScore =
    bank.reference && ledger.reference
      ? bank.reference.replace(/\W/g, "").toUpperCase() === ledger.reference.replace(/\W/g, "").toUpperCase()
        ? 1
        : 0
      : 0;

  const score = Math.min(
    1,
    0.5 * amountScore + 0.25 * dateScore + 0.25 * descriptionScore + (referenceScore ? 0.1 : 0),
  );
  if (score < settings.minScore) return null;

  const reasons = [
    "amount exact",
    `date within ${dateDelta} day${dateDelta === 1 ? "" : "s"}`,
    `narration ${descriptionScore.toFixed(2)}`,
    ...(referenceScore ? ["reference match"] : []),
  ];

  return {
    bankId: bank.id,
    ledgerId: ledger.id,
    score,
    amountDelta,
    dateDelta,
    descriptionScore,
    reasons,
    bank,
    ledger,
  };
}

function ruleFor(candidate: Scored, settings: BankRecSettings): string {
  if (candidate.amountDelta <= settings.amountTolerance && candidate.dateDelta === 0) {
    return candidate.reasons.includes("reference match") ? "reference + amount + date" : "amount + date";
  }
  if (candidate.amountDelta <= settings.amountTolerance) return "amount + date window";
  return "amount tolerance + date window";
}

export type BankRecOptions = {
  createdAt?: string;
};

function narrationFits(settings: BankRecSettings, bank: BankRecTxn, ledger: BankRecTxn): boolean {
  return settings.narrationOptional === true || descriptionSimilarity(bank.description, ledger.description) >= (settings.narrationMinSimilarity ?? 0.35);
}

export async function runBankReconciliation(
  bank: BankRecTxn[],
  ledger: BankRecTxn[],
  settings: BankRecSettings = DEFAULT_BANK_REC_SETTINGS,
  options: BankRecOptions = {},
): Promise<BankRecRun> {
  const candidates: Scored[] = [];
  for (const bankTxn of bank) {
    for (const ledgerTxn of ledger) {
      const scored = scorePair(bankTxn, ledgerTxn, settings);
      if (scored) candidates.push(scored);
    }
  }

  const byBank = new Map<string, Scored[]>();
  for (const candidate of candidates) {
    const list = byBank.get(candidate.bankId) ?? [];
    list.push(candidate);
    byBank.set(candidate.bankId, list);
  }

  const ambiguousBankIds = new Set<string>();
  for (const [bankId, list] of byBank) {
    const sorted = [...list].sort((a, b) => b.score - a.score);
    if (sorted.length > 1 && sorted[0]!.score - sorted[1]!.score < 0.03) {
      ambiguousBankIds.add(bankId);
    }
  }

  const usedBank = new Set<string>();
  const usedLedger = new Set<string>();
  const matches: BankRecMatch[] = [];
  const sorted = [...candidates].sort(
    (a, b) =>
      b.score - a.score ||
      a.amountDelta - b.amountDelta ||
      a.dateDelta - b.dateDelta ||
      a.bankId.localeCompare(b.bankId) ||
      a.ledgerId.localeCompare(b.ledgerId),
  );

  for (const candidate of sorted) {
    if (usedBank.has(candidate.bankId) || usedLedger.has(candidate.ledgerId)) continue;
    if (ambiguousBankIds.has(candidate.bankId)) continue;
    usedBank.add(candidate.bankId);
    usedLedger.add(candidate.ledgerId);
    const rule = ruleFor(candidate, settings);
    const hash = await sha256Hex(
      stable({
        bankId: candidate.bankId,
        ledgerId: candidate.ledgerId,
        amount: candidate.bank.amount,
        date: candidate.bank.date,
        rule,
        score: candidate.score.toFixed(4),
      }),
    );
    matches.push({
      id: `match_${hash.slice(0, 16)}`,
      bank: candidate.bank,
      ledger: candidate.ledger,
      score: candidate.score,
      rule,
      amountDelta: candidate.amountDelta,
      dateDelta: candidate.dateDelta,
      descriptionScore: candidate.descriptionScore,
      reasons: candidate.reasons,
      hash,
    });
  }

  const exceptions: BankRecException[] = [];
  const claimedLedger = new Set<string>();
  const duplicateKey = (txn: BankRecTxn) =>
    `${txn.date}|${txn.amount.toFixed(2)}|${normalizeDescription(txn.description)}`;
  const bankDuplicates = new Map<string, BankRecTxn[]>();
  for (const txn of bank) {
    const key = duplicateKey(txn);
    bankDuplicates.set(key, [...(bankDuplicates.get(key) ?? []), txn]);
  }

  const push = (kind: BankRecExceptionKind, message: string, bankTxn?: BankRecTxn, ledgerTxn?: BankRecTxn, list: MatchCandidate[] = []) => {
    exceptions.push({
      id: `exc_${exceptions.length + 1}_${kind}`,
      kind,
      message,
      bank: bankTxn,
      ledger: ledgerTxn,
      candidates: list,
    });
  };

  for (const bankTxn of bank) {
    if (usedBank.has(bankTxn.id)) continue;
    const dupes = bankDuplicates.get(duplicateKey(bankTxn)) ?? [];
    if (dupes.length > 1) {
      push("duplicate_bank", "Duplicate bank line: same date, amount, and narration.", bankTxn);
      continue;
    }
    if (ambiguousBankIds.has(bankTxn.id)) {
      const candidatesForBank = byBank.get(bankTxn.id) ?? [];
      candidatesForBank.forEach((candidate) => claimedLedger.add(candidate.ledgerId));
      push("ambiguous", "More than one ledger entry fits this bank line.", bankTxn, undefined, candidatesForBank);
      continue;
    }
    const timing = ledger.find(
      (ledgerTxn) =>
        !usedLedger.has(ledgerTxn.id) &&
        Math.abs(ledgerTxn.amount - bankTxn.amount) <= settings.amountTolerance &&
        narrationFits(settings, bankTxn, ledgerTxn) &&
        daysBetween(bankTxn.date, ledgerTxn.date) > settings.dateWindowDays &&
        daysBetween(bankTxn.date, ledgerTxn.date) <= settings.dateWindowDays * 4,
    );
    if (timing) {
      claimedLedger.add(timing.id);
      push("timing_difference", "Amount and narration agree, but the dates are outside the window.", bankTxn, timing);
      continue;
    }
    // The closest amount wins, so a deposit is not paired with a batch that fits another deposit far better.
    const mismatch = ledger
      .filter(
        (ledgerTxn) =>
          !usedLedger.has(ledgerTxn.id) &&
          !claimedLedger.has(ledgerTxn.id) &&
          daysBetween(bankTxn.date, ledgerTxn.date) <= settings.dateWindowDays &&
          narrationFits(settings, bankTxn, ledgerTxn) &&
          Math.abs(ledgerTxn.amount - bankTxn.amount) <=
            Math.max(settings.amountTolerance, Math.abs(bankTxn.amount) * settings.mismatchPercent),
      )
      .sort((a, b) => Math.abs(a.amount - bankTxn.amount) - Math.abs(b.amount - bankTxn.amount))[0];
    if (mismatch) {
      claimedLedger.add(mismatch.id);
      push("amount_mismatch", "Narration and date agree, but the amount differs.", bankTxn, mismatch);
      continue;
    }
    push("unmatched_bank", "No ledger entry fits this bank line.", bankTxn);
  }

  for (const ledgerTxn of ledger) {
    if (usedLedger.has(ledgerTxn.id) || claimedLedger.has(ledgerTxn.id)) continue;
    push("unmatched_ledger", "No bank line fits this ledger entry.", undefined, ledgerTxn);
  }

  const stats = {
    bankCount: bank.length,
    ledgerCount: ledger.length,
    matched: matches.length,
    autoMatchRate: bank.length === 0 ? 0 : matches.length / bank.length,
    exceptionCount: exceptions.length,
    duplicateCount: exceptions.filter((exception) => exception.kind === "duplicate_bank").length,
    timingCount: exceptions.filter((exception) => exception.kind === "timing_difference").length,
    amountMismatchCount: exceptions.filter((exception) => exception.kind === "amount_mismatch").length,
    ambiguousCount: exceptions.filter((exception) => exception.kind === "ambiguous").length,
  };
  const createdAt = options.createdAt ?? "2026-10-30T00:00:00.000Z";
  const hash = await sha256Hex(
    stable({
      matches: matches.map((match) => match.hash),
      exceptions: exceptions.map((exception) => ({
        kind: exception.kind,
        bank: exception.bank?.id,
        ledger: exception.ledger?.id,
      })),
      settings,
      createdAt,
    }),
  );

  return {
    id: `bankrec_${hash.slice(0, 16)}`,
    matches,
    exceptions,
    stats,
    settings,
    createdAt,
    hash,
  };
}
