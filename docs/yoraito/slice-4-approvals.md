# Slice 4 — Approvals and local journal commit

| | |
|---|---|
| Status | Core built and tested; no ERP write yet |
| Scope | Hash-bound approval, four-eyes, journal validation, local commit receipt, fake QuickBooks post/read-back/void |
| Not in scope | Real QuickBooks sandbox posting, Xero posting, approval persistence, UI approval card |

## Approval rail

`apps/app/src/finance/approvals/`

- `propose()` binds the action and payload to a SHA-256 payload hash.
- `approve()` refuses the proposer as approver (four eyes), records approver/time/decision hash.
- `reject()` closes a pending proposal.
- `verify()` refuses a payload that changed after approval.
- `markCommitted()` only moves approved → committed.
- No silent write: approval state is separate from commit.

## Journal proposal

`apps/app/src/finance/journal/`

- Validates entity, period, date, currency, memo, and at least two lines.
- Every line must have exactly one of debit/credit > 0.
- Debits must equal credits within 0.005.
- Normalizes amounts to 2 decimals and uppercases currency.
- `proposeJournal()` → approval proposal.
- `approveJournal()` → four-eyes approval.
- `commitJournal()` → verifies the exact journal hash, marks committed, returns a local receipt.

The receipt says `target: "local"` and explicitly notes that ERP posting still requires an approved connector write. This is intentional: local commit is not a QuickBooks post.

## Tests

- self-approval refused
- double approval/decision refused
- changed payload refused at commit
- balanced/unbalanced journal
- debit+credit on the same line refused
- period/date mismatch refused
- commit receipt carries payload, decision, and journal hashes

## QuickBooks write path

- `finance.quickbooks.journal_post` requires a prior human approval of the exact journal hash.
- Posts `JournalEntry`, reads it back, compares the total, then marks the approval committed.
- `finance.quickbooks.journal_void` voids with `Id` + `SyncToken` and returns a receipt.
- Tested against a fake QuickBooks server, including the posted line shape and void body.
- Not yet tested against a real QuickBooks sandbox.

## Next

1. Persist approvals and at least one approver identity.
2. Add journal proposal UI (preparer vs reviewer).
3. Test the QuickBooks write path against a sandbox realm.
