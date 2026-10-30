#!/usr/bin/env bun
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { deflateRawSync, inflateRawSync } from "node:zlib";
import { TransformStream } from "node:stream/web";
import { faker } from "@faker-js/faker";
import { writeXlsxWorkbook } from "@openwork/workbook";

// Bun 1.2 lacks Web Streams compression; the workbook writer needs it.
function zlibTransform(mode) {
  const chunks = [];
  const stream = new TransformStream({
    transform(chunk) { chunks.push(chunk); },
    flush(controller) {
      const input = Buffer.concat(chunks);
      controller.enqueue(new Uint8Array(mode === "deflate" ? deflateRawSync(input) : inflateRawSync(input)));
    },
  });
  return { readable: stream.readable, writable: stream.writable };
}
if (!("CompressionStream" in globalThis)) {
  Object.defineProperty(globalThis, "CompressionStream", {
    value: class { constructor() { const s = zlibTransform("deflate"); this.readable = s.readable; this.writable = s.writable; } },
  });
}
if (!("DecompressionStream" in globalThis)) {
  Object.defineProperty(globalThis, "DecompressionStream", {
    value: class { constructor() { const s = zlibTransform("inflate"); this.readable = s.readable; this.writable = s.writable; } },
  });
}

faker.seed(20261030);

const OUT = join(import.meta.dir, "..", "test-fixtures", "bank-rec");
await mkdir(OUT, { recursive: true });

const toDmy = (iso) => {
  const [year, month, day] = iso.split("-");
  return `${day}/${month}/${year}`;
};
const toMdy = (iso) => {
  const [year, month, day] = iso.split("-");
  return `${month}/${day}/${year}`;
};
const shift = (iso, days) => {
  const date = new Date(`${iso}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
};
const money = (value) => `₹${Math.abs(value).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const vendors = Array.from({ length: 10 }, () => faker.company.name());
const customers = Array.from({ length: 10 }, () => faker.company.name());

const clean = Array.from({ length: 20 }, (_, index) => {
  const receipt = index % 2 === 0;
  const amount = faker.number.int({ min: 2_500, max: 180_000 });
  const date = shift("2026-09-01", index);
  const name = receipt ? customers[index % customers.length] : vendors[index % vendors.length];
  const reference = `${receipt ? "RCPT" : "PAY"}-${1000 + index}`;
  return {
    date,
    amount: receipt ? amount : -amount,
    bankDescription: `${receipt ? "UPI CR" : "NEFT DR"}/${name.toUpperCase()}/${reference}`,
    ledgerDescription: `${name} ${receipt ? "receipt" : "payment"}`,
    reference,
  };
});

const timing = Array.from({ length: 2 }, (_, index) => {
  const amount = faker.number.int({ min: 10_000, max: 60_000 });
  const date = shift("2026-09-05", index * 4);
  const name = vendors[index % vendors.length];
  return {
    date,
    amount: -amount,
    ledgerDate: shift(date, 8),
    bankDescription: `IMPS/${name.toUpperCase()}/TIMING-${index}`,
    ledgerDescription: `${name} TIMING-${index} payment`,
    reference: `TIMING-${index}`,
  };
});

const mismatch = {
  date: "2026-09-20",
  amount: -25_000,
  ledgerAmount: -24_500,
  bankDescription: "RTGS/ACME SUPPLIES/MISMATCH-1",
  ledgerDescription: "Acme Supplies payment",
  reference: "MISMATCH-1",
};

const duplicate = {
  date: "2026-09-21",
  amount: -8_800,
  bankDescription: "UPI/DUPLICATE VENDOR/DUP-1",
  ledgerDescription: "Duplicate Vendor payment",
  reference: "DUP-1",
};

const unmatchedBank = {
  date: "2026-09-24",
  amount: 15_500,
  bankDescription: "UPI/UNKNOWN CUSTOMER/UNB-1",
  reference: "UNB-1",
};

const unmatchedLedger = {
  date: "2026-09-25",
  amount: -4_200,
  ledgerDescription: "Unmatched ledger payment",
  reference: "UNL-1",
};

const bankTxns = [
  ...clean,
  ...timing.map((row) => ({ ...row })),
  { ...mismatch },
  { ...duplicate },
  { ...duplicate },
  { ...unmatchedBank },
];

const ledgerTxns = [
  ...clean,
  ...timing.map((row) => ({ ...row, date: row.ledgerDate, amount: row.amount })),
  { ...mismatch, amount: mismatch.ledgerAmount },
  { ...duplicate, amount: duplicate.amount },
  { ...unmatchedLedger },
];

const hdfcHeaders = ["Date", "Narration", "Withdrawal Amt.", "Deposit Amt.", "Chq/Ref No."];
const chaseHeaders = ["Date", "Description", "Debit", "Credit", "Reference"];
const amountHeaders = ["Date", "Description", "Amount", "Reference"];
const glHeaders = ["Date", "Description", "Account", "Debit", "Credit", "Reference"];

const hdfcRows = bankTxns.map((row) => [
  toDmy(row.date),
  row.bankDescription,
  row.amount < 0 ? money(row.amount) : "",
  row.amount > 0 ? money(row.amount) : "",
  row.reference,
]);
const chaseRows = bankTxns.map((row) => [
  toMdy(row.date),
  row.bankDescription,
  row.amount < 0 ? Math.abs(row.amount).toFixed(2) : "",
  row.amount > 0 ? row.amount.toFixed(2) : "",
  row.reference,
]);
const amountRows = bankTxns.map((row) => [row.date, row.bankDescription, row.amount.toFixed(2), row.reference]);
const glRows = ledgerTxns.map((row) => [
  row.date,
  row.ledgerDescription,
  "1000 Cash at bank",
  row.amount > 0 ? row.amount.toFixed(2) : "",
  row.amount < 0 ? Math.abs(row.amount).toFixed(2) : "",
  row.reference,
]);

const csv = (rows) => [hdfcHeaders, ...rows].map((row) => row.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(",")).join("\n");
const csvGeneric = (headers, rows) => [headers, ...rows].map((row) => row.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(",")).join("\n");
const tsv = (headers, rows) => [headers, ...rows].map((row) => row.join("\t")).join("\n");

await writeFile(join(OUT, "bank-hdfc-sep-2026.csv"), csv(hdfcRows));
await writeFile(join(OUT, "bank-chase-sep-2026.csv"), csvGeneric(chaseHeaders, chaseRows));
await writeFile(join(OUT, "bank-amount-sep-2026.csv"), csvGeneric(amountHeaders, amountRows));
await writeFile(join(OUT, "bank-chase-sep-2026.tsv"), tsv(chaseHeaders, chaseRows));
await writeFile(join(OUT, "gl-qbo-sep-2026.csv"), csvGeneric(glHeaders, glRows));

const bankXlsx = await writeXlsxWorkbook([{ name: "Bank", rows: [chaseHeaders, ...chaseRows], header: true }]);
const glXlsx = await writeXlsxWorkbook([{ name: "GL", rows: [glHeaders, ...glRows], header: true }]);
await writeFile(join(OUT, "bank-chase-sep-2026.xlsx"), Buffer.from(bankXlsx.bytes));
await writeFile(join(OUT, "gl-qbo-sep-2026.xlsx"), Buffer.from(glXlsx.bytes));

const expected = {
  generatedAt: "2026-09-30",
  seed: 20261030,
  counts: {
    bank: bankTxns.length,
    ledger: ledgerTxns.length,
    matched: clean.length + 1,
    exceptions: {
      duplicate_bank: 1,
      timing_difference: 2,
      amount_mismatch: 1,
      unmatched_bank: 1,
      unmatched_ledger: 1,
    },
  },
  formats: {
    "bank-hdfc-sep-2026.csv": "DMY",
    "bank-chase-sep-2026.csv": "MDY",
    "bank-amount-sep-2026.csv": "ISO",
    "bank-chase-sep-2026.tsv": "MDY",
    "bank-chase-sep-2026.xlsx": "MDY",
  },
};
await writeFile(join(OUT, "expected.json"), JSON.stringify(expected, null, 2) + "\n");

console.log(`generated ${bankTxns.length} bank / ${ledgerTxns.length} ledger rows in ${OUT}`);
