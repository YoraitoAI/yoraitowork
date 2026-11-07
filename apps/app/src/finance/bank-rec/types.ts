export type BankRecDateFormat = "auto" | "DMY" | "MDY";

export type BankRecSettings = {
  dateFormat: BankRecDateFormat;
  dateWindowDays: number;
  amountTolerance: number;
  mismatchPercent: number;
  minScore: number;
  /**
   * Do not require the bank narration and the ledger description to look alike before flagging a timing difference
   * or an amount mismatch. Needed for rolled-up gateway batches, whose description can never resemble a bank line.
   */
  narrationOptional?: boolean;
  /** Narration similarity (0 to 1) needed to flag a timing difference or an amount mismatch. Default 0.35. */
  narrationMinSimilarity?: number;
};

export const DEFAULT_BANK_REC_SETTINGS: BankRecSettings = {
  dateFormat: "auto",
  dateWindowDays: 3,
  amountTolerance: 0.01,
  mismatchPercent: 0.05,
  minScore: 0.55,
};

export type ParsedTable = {
  headers: string[];
  rows: string[][];
};

export type ColumnMapping = {
  date: number;
  description: number;
  amount: number | null;
  debit: number | null;
  credit: number | null;
  reference: number | null;
  account: number | null;
  /** The running-balance column, when there is one. Used to recognise balance lines in any language. */
  balance?: number | null;
};

export type BankRecTxn = {
  id: string;
  date: string;
  description: string;
  amount: number;
  reference: string;
  account: string;
  raw: string[];
};

export type ParsedStatement = {
  kind: "bank" | "ledger";
  rows: BankRecTxn[];
  mapping: ColumnMapping;
  warnings: string[];
};

export type MatchCandidate = {
  bankId: string;
  ledgerId: string;
  score: number;
  amountDelta: number;
  dateDelta: number;
  descriptionScore: number;
  reasons: string[];
};

export type BankRecMatch = {
  id: string;
  bank: BankRecTxn;
  ledger: BankRecTxn;
  score: number;
  rule: string;
  amountDelta: number;
  dateDelta: number;
  descriptionScore: number;
  reasons: string[];
  hash: string;
};

export type BankRecExceptionKind =
  | "unmatched_bank"
  | "unmatched_ledger"
  | "duplicate_bank"
  | "timing_difference"
  | "amount_mismatch"
  | "ambiguous";

export type BankRecException = {
  id: string;
  kind: BankRecExceptionKind;
  message: string;
  bank?: BankRecTxn;
  ledger?: BankRecTxn;
  candidates: MatchCandidate[];
};

export type BankRecStats = {
  bankCount: number;
  ledgerCount: number;
  matched: number;
  autoMatchRate: number;
  exceptionCount: number;
  duplicateCount: number;
  timingCount: number;
  amountMismatchCount: number;
  ambiguousCount: number;
};

export type BankRecRun = {
  id: string;
  matches: BankRecMatch[];
  exceptions: BankRecException[];
  stats: BankRecStats;
  settings: BankRecSettings;
  createdAt: string;
  hash: string;
};
