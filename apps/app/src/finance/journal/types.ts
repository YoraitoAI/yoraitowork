export type JournalLine = {
  account: string;
  accountName?: string;
  description?: string;
  debit: number;
  credit: number;
};

export type JournalInput = {
  entity: string;
  period: string;
  date: string;
  currency: string;
  memo: string;
  lines: JournalLine[];
  source?: string;
};

export type JournalTotals = {
  debit: number;
  credit: number;
  difference: number;
};

export type NormalizedJournal = JournalInput & {
  totals: JournalTotals;
};

export type JournalValidation = {
  ok: boolean;
  errors: string[];
  journal: NormalizedJournal | null;
};
