# Slice 3 — Bank reconciliation

| | |
|---|---|
| Branch | `yoraito/slice-1-brand` |
| Status | Built; unit tests, fixtures, typecheck, app build, and two Playwright demos pass |
| Scope | Multi-format parsing, deterministic matching, exception queue, receipts, user-driven UI, local-model explanation |
| Not in scope | Ledger writes, period lock, ERP connector; next slices |

## Modular tools

The UI and the future agent use the same registry (`financeTools`):

- `finance.statement.parse` — CSV/TSV/XLSX/table → normalized bank/ledger rows.
- `finance.bank_rec.match` — deterministic one-to-one matching → matches, exceptions, stats, run hash.
- `finance.calculation.receipt` — Slice 2 receipt.
- `finance.local_model.probe` / `finance.local_model.chat`.

Each tool has a Zod input/output schema, a side-effect label (`read`/`network`), and an MCP tool descriptor (`financeTools.mcpTools()`). The LLM composes tools; it does not need a bespoke recon endpoint.

## Formats

- CSV, TSV, XLSX.
- Date formats: ISO, DMY, MDY, named months.
- Amount layouts: Debit/Credit, Withdrawal/Deposit, signed Amount.
- Header aliases: Date/Transaction date, Description/Narration/Particulars, Debit/Withdrawal, Credit/Deposit, Reference/Chq/UTR, Account/GL account.
- Currency symbols, thousands separators, parentheses negatives, trailing minus.

## Matching and exceptions

- One-to-one greedy by score: amount exact, date window, narration similarity, reference boost.
- Auto-match only within the exact amount tolerance; percent-sized gaps become exceptions, not silent matches.
- Exceptions: unmatched bank, unmatched ledger, duplicate bank, timing difference, amount mismatch, ambiguous.
- Every match has a receipt hash. Every run has a stable hash. No writes.

## Fixtures and scenario factory

- `createBankRecScenario(kind)` for clean, timing, duplicate, amount mismatch, ambiguous, DMY, signed amount, TSV.
- Faker generator (`fixtures:bank-rec`, seed `20261030`) writes 26 bank / 25 ledger rows and expected counts across CSV/TSV/XLSX.
- Expected: 21 matches, 6 exceptions (2 timing, 1 duplicate, 1 amount mismatch, 1 unmatched bank, 1 unmatched ledger).
- No customer data downloaded; layouts are modelled on common bank/QBO exports.

## Verification

```bash
pnpm --filter @openwork/app typecheck
pnpm --filter @openwork/app test:bank-rec   # 37 pass
pnpm --filter @openwork/app build
pnpm --filter @openwork/app demo:bank-rec    # 2 pass
```

Demos: `docs/yoraito/bank-rec/`.

## Capability check

Additive only: new tools, fixtures, page, tests, demo. No OpenWork route, provider, tool, MCP path, or automation removed.

## Next

- Pilot installable build for design partner (read-only, browser watch-me mode if no ERP/CRP access).
- Then journal approval/posting, recipes, browser portal, multi-client.
