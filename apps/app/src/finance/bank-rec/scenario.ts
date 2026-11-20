import {
  DEFAULT_BANK_REC_SETTINGS,
  type BankRecSettings,
  type ParsedTable,
} from "./types";

export type BankRecScenarioKind =
  | "clean"
  | "timing"
  | "duplicate"
  | "amount_mismatch"
  | "ambiguous"
  | "dmy"
  | "amount_column"
  | "tsv";

export type BankRecExpected = {
  matched: number;
  exceptions: Partial<Record<
    "unmatched_bank" | "unmatched_ledger" | "duplicate_bank" | "timing_difference" | "amount_mismatch" | "ambiguous",
    number
  >>;
};

export type BankRecScenario = {
  id: string;
  title: string;
  description: string;
  settings: BankRecSettings;
  bank: ParsedTable;
  ledger: ParsedTable;
  expected: BankRecExpected;
  createdAt: string;
};

type BaseRow = {
  date: string;
  description: string;
  amount: number;
  reference: string;
};

const BASE: BaseRow[] = [
  { date: "2026-09-01", description: "ACME PAYMENT INV 1001", amount: 125_000, reference: "INV1001" },
  { date: "2026-09-02", description: "RENT SEPTEMBER", amount: -45_000, reference: "RENT-SEP" },
  { date: "2026-09-03", description: "UPI VENDOR A", amount: -12_500, reference: "UPI-7781" },
  { date: "2026-09-05", description: "CUSTOMER B RECEIPT", amount: 88_000, reference: "RCPT-9081" },
  { date: "2026-09-07", description: "BANK CHARGES", amount: -250, reference: "CHG-0907" },
  { date: "2026-09-09", description: "SALARY SEPTEMBER", amount: -300_000, reference: "SAL-SEP" },
  { date: "2026-09-12", description: "CUSTOMER C RECEIPT", amount: 64_000, reference: "RCPT-9120" },
  { date: "2026-09-15", description: "OFFICE SUPPLIES", amount: -7_800, reference: "SUP-1509" },
];

function shiftDate(date: string, days: number): string {
  const value = new Date(`${date}T00:00:00Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

function dmy(date: string): string {
  const [year, month, day] = date.split("-");
  return `${day}/${month}/${year}`;
}

function bankRows(rows: BaseRow[], format: "debit-credit" | "amount" | "split-dmy"): string[][] {
  return rows.map((row) => {
    if (format === "amount") {
      return [row.date, row.description, String(row.amount), row.reference];
    }
    const debit = row.amount < 0 ? String(Math.abs(row.amount)) : "";
    const credit = row.amount > 0 ? String(row.amount) : "";
    if (format === "split-dmy") {
      return [dmy(row.date), row.description, debit, credit, row.reference];
    }
    return [row.date, row.description, debit, credit, row.reference];
  });
}

function ledgerRows(rows: BaseRow[], format: "debit-credit" | "amount"): string[][] {
  return rows.map((row) => {
    if (format === "amount") {
      return [row.date, row.description, row.reference, String(row.amount)];
    }
    const debit = row.amount > 0 ? String(row.amount) : "";
    const credit = row.amount < 0 ? String(Math.abs(row.amount)) : "";
    return [row.date, row.description, "1000 Cash at bank", debit, credit, row.reference];
  });
}

const BANK_HEADERS = ["Date", "Description", "Debit", "Credit", "Reference"];
const LEDGER_HEADERS = ["Date", "Description", "Account", "Debit", "Credit", "Reference"];
const SPLIT_HEADERS = ["Date", "Narration", "Withdrawal Amt.", "Deposit Amt.", "Chq/Ref No."];
const AMOUNT_BANK_HEADERS = ["Date", "Description", "Amount", "Reference"];
const AMOUNT_LEDGER_HEADERS = ["Date", "Description", "Reference", "Amount"];

function table(headers: string[], rows: string[][]): ParsedTable {
  return { headers, rows };
}

export function createBankRecScenario(kind: BankRecScenarioKind = "clean"): BankRecScenario {
  const base = BASE.map((row) => ({ ...row }));
  const settings: BankRecSettings = { ...DEFAULT_BANK_REC_SETTINGS };

  switch (kind) {
    case "timing": {
      const ledger = base.map((row, index) => ({
        ...row,
        date: index === 1 ? shiftDate(row.date, 8) : row.date,
      }));
      return {
        id: "bank-rec-timing",
        title: "Timing difference",
        description: "One ledger line posts eight days after the bank line.",
        settings,
        bank: table(BANK_HEADERS, bankRows(base, "debit-credit")),
        ledger: table(LEDGER_HEADERS, ledgerRows(ledger, "debit-credit")),
        expected: { matched: 7, exceptions: { timing_difference: 1 } },
        createdAt: "2026-10-30T00:00:00.000Z",
      };
    }
    case "duplicate": {
      const duplicate = { ...base[2]! };
      const bank = [...base.slice(0, 3), duplicate, ...base.slice(3)];
      return {
        id: "bank-rec-duplicate",
        title: "Duplicate bank line",
        description: "The same UPI payment appears twice on the statement.",
        settings,
        bank: table(BANK_HEADERS, bankRows(bank, "debit-credit")),
        ledger: table(LEDGER_HEADERS, ledgerRows(base, "debit-credit")),
        expected: { matched: 8, exceptions: { duplicate_bank: 1 } },
        createdAt: "2026-10-30T00:00:00.000Z",
      };
    }
    case "amount_mismatch": {
      const ledger = base.map((row, index) => ({
        ...row,
        amount: index === 0 ? row.amount - 500 : row.amount,
      }));
      return {
        id: "bank-rec-amount-mismatch",
        title: "Amount mismatch",
        description: "ACME paid 124,500 against a 125,000 invoice.",
        settings,
        bank: table(BANK_HEADERS, bankRows(base, "debit-credit")),
        ledger: table(LEDGER_HEADERS, ledgerRows(ledger, "debit-credit")),
        expected: { matched: 7, exceptions: { amount_mismatch: 1 } },
        createdAt: "2026-10-30T00:00:00.000Z",
      };
    }
    case "ambiguous": {
      const ledger = [...base];
      ledger.splice(3, 0, { ...base[3]!, description: "CUSTOMER B RECEIPT", reference: "RCPT-9081-B" });
      return {
        id: "bank-rec-ambiguous",
        title: "Ambiguous match",
        description: "Two identical receipts could match one bank line.",
        settings,
        bank: table(BANK_HEADERS, bankRows(base, "debit-credit")),
        ledger: table(LEDGER_HEADERS, ledgerRows(ledger, "debit-credit")),
        expected: { matched: 7, exceptions: { ambiguous: 1 } },
        createdAt: "2026-10-30T00:00:00.000Z",
      };
    }
    case "dmy": {
      const dmySettings = { ...settings, dateFormat: "DMY" as const };
      return {
        id: "bank-rec-dmy",
        title: "Day-first statement",
        description: "DD/MM/YYYY dates, withdrawal/deposit columns, ₹ amounts.",
        settings: dmySettings,
        bank: table(SPLIT_HEADERS, bankRows(base, "split-dmy").map((row) => [
          row[0]!, row[1]!, row[2] ? `₹${row[2]}` : "", row[3] ? `₹${row[3]}` : "", row[4]!,
        ])),
        ledger: table(LEDGER_HEADERS, ledgerRows(base, "debit-credit")),
        expected: { matched: 8, exceptions: {} },
        createdAt: "2026-10-30T00:00:00.000Z",
      };
    }
    case "amount_column": {
      return {
        id: "bank-rec-amount",
        title: "Signed amount column",
        description: "Statements that expose one signed Amount column.",
        settings,
        bank: table(AMOUNT_BANK_HEADERS, bankRows(base, "amount")),
        ledger: table(AMOUNT_LEDGER_HEADERS, ledgerRows(base, "amount")),
        expected: { matched: 8, exceptions: {} },
        createdAt: "2026-10-30T00:00:00.000Z",
      };
    }
    case "tsv": {
      return {
        id: "bank-rec-tsv",
        title: "TSV export",
        description: "A tab-separated export with the same columns.",
        settings,
        bank: table(BANK_HEADERS, bankRows(base, "debit-credit")),
        ledger: table(LEDGER_HEADERS, ledgerRows(base, "debit-credit")),
        expected: { matched: 8, exceptions: {} },
        createdAt: "2026-10-30T00:00:00.000Z",
      };
    }
    case "clean":
    default:
      return {
        id: "bank-rec-clean",
        title: "Clean reconciliation",
        description: "Every bank line has one matching ledger entry.",
        settings,
        bank: table(BANK_HEADERS, bankRows(base, "debit-credit")),
        ledger: table(LEDGER_HEADERS, ledgerRows(base, "debit-credit")),
        expected: { matched: 8, exceptions: {} },
        createdAt: "2026-10-30T00:00:00.000Z",
      };
  }
}

export function scenarioToDelimited(scenario: BankRecScenario, side: "bank" | "ledger", delimiter = ","): string {
  const tableValue = scenario[side];
  const escape = (value: string) =>
    value.includes(delimiter) || value.includes('"') || value.includes("\n")
      ? `"${value.replace(/"/g, '""')}"`
      : value;
  return [tableValue.headers, ...tableValue.rows].map((row) => row.map(escape).join(delimiter)).join("\n");
}
