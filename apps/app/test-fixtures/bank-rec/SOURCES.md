# Bank-rec fixture sources

The rows are **synthetic**. No customer statement or ledger was downloaded or copied.

Headers and layouts are modelled on common exports:

| File | Layout |
|---|---|
| `bank-hdfc-sep-2026.csv` | HDFC-style: `Date, Narration, Withdrawal Amt., Deposit Amt., Chq/Ref No.`; DMY; ₹ amounts |
| `bank-chase-sep-2026.csv` | Chase-style: `Date, Description, Debit, Credit, Reference`; MDY |
| `bank-amount-sep-2026.csv` | Signed amount: `Date, Description, Amount, Reference` |
| `bank-chase-sep-2026.tsv` | Same Chase layout, tab-separated |
| `gl-qbo-sep-2026.csv` | QuickBooks-style GL: `Date, Description, Account, Debit, Credit, Reference` |
| `*.xlsx` | The same tables in a workbook |

`generate-bank-rec-fixtures.mjs` seeds faker with `20261030`, then writes the CSVs, TSV, XLSX files, and `expected.json`. It is deterministic; re-run it with:

```bash
pnpm --filter @openwork/app fixtures:bank-rec
```

The generator creates 20 clean matches, 2 timing differences, 1 duplicate bank line, 1 amount mismatch, 1 unmatched bank line, and 1 unmatched ledger line. Expected: 21 matches and 6 exceptions.
