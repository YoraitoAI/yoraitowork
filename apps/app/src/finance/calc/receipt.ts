import {
  FormulaError,
  evaluateCell,
  type WorkbookModel,
  type WorkbookSheet,
} from "./formula";

export type CalculationEngine = "builtin" | "libreoffice" | "local-office" | "graph";
export type CalculationStatus = "match" | "mismatch" | "missing";

export type CalculationReceipt = {
  id: string;
  workbookId: string;
  sheet: string;
  cell: string;
  formula: string;
  sourceCells: string[];
  cachedValue: number | null;
  recalculatedValue: number;
  difference: number | null;
  tolerance: number;
  status: CalculationStatus;
  engine: CalculationEngine;
  createdAt: string;
  hash: string;
};

export type CalculationReceiptOptions = {
  engine?: CalculationEngine;
  tolerance?: number;
  createdAt?: string;
};

function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) =>
    a.localeCompare(b),
  );
  return `{${entries.map(([key, entry]) => `${JSON.stringify(key)}:${stableStringify(entry)}`).join(",")}}`;
}

async function sha256Hex(value: string): Promise<string> {
  const bytes = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function findSheet(workbook: WorkbookModel, name: string): WorkbookSheet {
  const sheet = workbook.sheets.find((candidate) => candidate.name === name);
  if (!sheet) throw new Error(`Unknown sheet ${name}`);
  return sheet;
}

/** Build a calculation receipt for one formula cell: sources, cached, recalculated, hash. */
export async function buildCalculationReceipt(
  workbook: WorkbookModel,
  sheetName: string,
  cellRef: string,
  options: CalculationReceiptOptions = {},
): Promise<CalculationReceipt> {
  const sheet = findSheet(workbook, sheetName);
  const cell = sheet.cells[cellRef];
  if (!cell) throw new Error(`Unknown cell ${cellRef}`);
  if (!cell.formula) throw new Error(`Cell ${cellRef} has no formula`);

  const recalculated = evaluateCell(sheet, cellRef);
  const cachedValue = typeof cell.value === "number" ? cell.value : null;
  const tolerance = options.tolerance ?? 0.005;
  const difference = cachedValue === null ? null : recalculated.value - cachedValue;
  const status: CalculationStatus =
    cachedValue === null
      ? "missing"
      : Math.abs(difference ?? 0) <= tolerance
        ? "match"
        : "mismatch";

  const base = {
    workbookId: workbook.id,
    sheet: sheetName,
    cell: cellRef,
    formula: cell.formula.startsWith("=") ? cell.formula : `=${cell.formula}`,
    sourceCells: recalculated.refs,
    cachedValue,
    recalculatedValue: recalculated.value,
    difference,
    tolerance,
    status,
    engine: options.engine ?? "builtin",
    createdAt: options.createdAt ?? new Date(0).toISOString(),
  };
  const hash = await sha256Hex(stableStringify(base));

  return { ...base, id: `calc_${hash.slice(0, 16)}`, hash };
}

export type VerificationResult = {
  ok: boolean;
  reason: "match" | "hash_changed" | "formula_failed";
  rebuilt?: CalculationReceipt;
};

/** Recompute from the workbook and compare to the stored receipt. */
export async function verifyCalculationReceipt(
  receipt: CalculationReceipt,
  workbook: WorkbookModel,
): Promise<VerificationResult> {
  try {
    const rebuilt = await buildCalculationReceipt(workbook, receipt.sheet, receipt.cell, {
      engine: receipt.engine,
      tolerance: receipt.tolerance,
      createdAt: receipt.createdAt,
    });
    if (rebuilt.hash !== receipt.hash) {
      return { ok: false, reason: "hash_changed", rebuilt };
    }
    return { ok: true, reason: "match", rebuilt };
  } catch (error) {
    if (error instanceof FormulaError) return { ok: false, reason: "formula_failed" };
    throw error;
  }
}
